import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  isPlainObject,
  type JoinableParticipantKind,
  type RoleId,
  type TrustedSystemState,
} from "@molf/engine";
import {
  buildTurnContextPacket,
  type TurnContextPacket,
} from "@molf/mcp/turn-context";

type NextActionHint = TurnContextPacket["phaseInfo"]["nextActionHint"];

import {
  WAKE_ON_CONDITIONS,
  type WakeOnCondition,
} from "@molf/mcp/wait-constants";
import { VANILLA_PERSONA } from "@molf/persona";
import { redactSecrets } from "./config";
import {
  abortableSleep,
  isAbortError,
  withTransientRetry,
} from "./driver-retry";
import type { LlmDecisionOutput, RunnerLlmAdapter } from "./llm-adapter";
import {
  applyNotebookPatch,
  loadNotebook,
  type NotebookSystemMessage,
  recordUsageInNotebook,
  saveNotebook,
  summarizeNotebookUsage,
  syncNotebookWithPacket,
  type VillageNotebookState,
} from "./notebook";

export interface MolfGameDriverOptions {
  readonly mcpUrl: string;
  readonly bearerToken: string;
  readonly villageId: string;
  readonly displayName: string;
  readonly participantKind?: JoinableParticipantKind | undefined;
  readonly personaId?: string | undefined;
  readonly hopeRole?: RoleId | undefined;
  readonly avatarUrl?: string | undefined;
  readonly notebookDir?: string | undefined;
  /** 再開時にノートブックが無い場合の既存プレイヤーID（自動再開用）。 */
  readonly resumePlayerId?: string | undefined;
  readonly waitTimeoutSeconds?: number | undefined;
  readonly deadlineLeadSeconds?: number | undefined;
  readonly speechCooldownMs?: number | undefined;
  readonly maxIterations?: number | undefined;
  readonly clientFetch?: FetchLike | undefined;
  readonly llmAdapter: RunnerLlmAdapter;
  readonly onStatusChange?: ((status: DriverSessionStatus) => void) | undefined;
}

export interface DriverSessionStatus {
  readonly villageId: string;
  readonly state: "starting" | "running" | "stopped" | "finished" | "error";
  readonly playerId: string | null;
  readonly currentPhase: string | null;
  readonly dayNumber: number;
  readonly lastSeq: number;
  readonly waitCalls: number;
  readonly decisionTurns: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalPacketBytes: number;
  readonly lastError?: string | undefined;
  readonly lastSystemMessage?: NotebookSystemMessage | null | undefined;
}

function latestSystemMessage(
  notebook: VillageNotebookState,
): NotebookSystemMessage | null {
  const nowMs = Date.now();
  const messages = notebook.systemMessages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message === undefined) continue;
    if (message.expiresAt === null) return message;
    const expiresMs = Date.parse(message.expiresAt);
    if (Number.isNaN(expiresMs) || expiresMs > nowMs) return message;
  }
  return null;
}

export interface MolfGameDriverResult {
  readonly villageId: string;
  readonly playerId: string | null;
  readonly finalStatus: "epilogue" | "archived" | "abandoned" | "stopped";
  readonly waitCalls: number;
  readonly decisionTurns: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalPacketBytes: number;
  readonly finalResult: Record<string, unknown> | null;
}

const DEFAULT_WAKE_ON: readonly WakeOnCondition[] = WAKE_ON_CONDITIONS;

function makeClientActionId(parts: readonly (string | number)[]): string {
  return parts
    .map((p) => String(p).replace(/[^a-zA-Z0-9._-]/g, "_"))
    .join("_")
    .slice(0, 120);
}

function notebookSaveKey(notebook: VillageNotebookState): string {
  return `${notebook.playerId ?? ""}|${notebook.lastSeq}|${notebook.lastStateHash ?? ""}|${notebook.currentDayNumber}|${notebook.usageLogs.length}|${notebook.systemMessages.length}|${notebook.todaySpeeches.length}|${Object.keys(notebook.suspicions).length}`;
}

export function readToolText(res: unknown): string {
  if (!isPlainObject(res) || !Array.isArray(res.content)) {
    return "";
  }
  const parts: string[] = [];
  for (const item of res.content) {
    if (
      isPlainObject(item) &&
      item.type === "text" &&
      typeof item.text === "string"
    ) {
      parts.push(item.text);
    }
  }
  return parts.join("\n");
}

export function parseToolPayload(res: unknown): Record<string, unknown> {
  if (isPlainObject(res) && isPlainObject(res.structuredContent)) {
    return res.structuredContent;
  }
  const text = readToolText(res);
  if (text.trim().startsWith("{")) {
    const parsed: unknown = JSON.parse(text);
    if (isPlainObject(parsed)) {
      return parsed;
    }
  }
  return {};
}

function isIgnorableActionError(message: string): boolean {
  return (
    message.includes("FORBIDDEN_PHASE") ||
    message.includes("VILLAGE_ENDED") ||
    message.includes("RATE_LIMITED") ||
    message.includes("CONFLICT_ACTION") ||
    message.includes("INVALID_TARGET")
  );
}

function isUnknownTurnContextError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("not found") ||
    lower.includes("unknown tool") ||
    lower.includes("get_turn_context")
  );
}

function extractAppliedSeq(res: Record<string, unknown>): number | null {
  if (typeof res.appliedEventSeq === "number") {
    return res.appliedEventSeq;
  }
  if (typeof res.seq === "number") {
    return res.seq;
  }
  return null;
}

function bumpNotebookSeq(
  notebook: VillageNotebookState,
  res: Record<string, unknown>,
): VillageNotebookState {
  const seq = extractAppliedSeq(res);
  if (seq === null) {
    return notebook;
  }
  return {
    ...notebook,
    lastSeq: Math.max(notebook.lastSeq, seq),
  };
}

type DriverCallToolFn = (
  name: string,
  args: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

export class MolfGameDriver {
  private stopRequested = false;
  private abortController = new AbortController();
  private status: DriverSessionStatus;
  private readonly options: MolfGameDriverOptions;

  constructor(options: MolfGameDriverOptions) {
    this.options = options;
    this.status = {
      villageId: options.villageId,
      state: "starting",
      playerId: options.resumePlayerId ?? null,
      currentPhase: null,
      dayNumber: 0,
      lastSeq: 0,
      waitCalls: 0,
      decisionTurns: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalPacketBytes: 0,
    };
  }

  getStatus(): DriverSessionStatus {
    return this.status;
  }

  requestStop(): void {
    this.stopRequested = true;
    this.abortController.abort();
  }

  private updateStatus(partial: Partial<DriverSessionStatus>): void {
    this.status = {
      ...this.status,
      ...partial,
    };
    this.options.onStatusChange?.(this.status);
  }

  private async handleTerminalStatus(params: {
    readonly status: string | undefined;
    readonly notebook: VillageNotebookState;
    readonly waitCalls: number;
    readonly decisionTurns: number;
    readonly callTool: DriverCallToolFn;
    readonly saveBeforeFetch?: boolean;
  }): Promise<MolfGameDriverResult | null> {
    const { status, notebook, waitCalls, decisionTurns, callTool } = params;
    if (status === "epilogue" || status === "archived") {
      if (params.saveBeforeFetch) {
        saveNotebook(notebook, this.options.notebookDir);
      }
      const finalResult = await callTool("get_game_result", {
        villageId: this.options.villageId,
        responseFormat: "text_only",
      });
      const totals = summarizeNotebookUsage(notebook);
      this.updateStatus({
        state: "finished",
        currentPhase: status,
        lastSeq: notebook.lastSeq,
        waitCalls,
        decisionTurns,
        ...totals,
      });
      return {
        villageId: this.options.villageId,
        playerId: notebook.playerId,
        finalStatus: status,
        waitCalls,
        decisionTurns,
        ...totals,
        finalResult,
      };
    }
    if (status === "abandoned") {
      if (params.saveBeforeFetch) {
        saveNotebook(notebook, this.options.notebookDir);
      }
      const totals = summarizeNotebookUsage(notebook);
      this.updateStatus({ state: "finished", currentPhase: "abandoned" });
      return {
        villageId: this.options.villageId,
        playerId: notebook.playerId,
        finalStatus: "abandoned",
        waitCalls,
        decisionTurns,
        ...totals,
        finalResult: null,
      };
    }
    return null;
  }

  private async applyTurnDecision(params: {
    readonly decision: LlmDecisionOutput;
    readonly packet: TurnContextPacket;
    readonly day: number;
    readonly notebook: VillageNotebookState;
    readonly spokenDays: Set<number>;
    readonly votedDays: Set<number>;
    readonly nightActedDays: Set<number>;
    readonly lastSpeechSentAtMs: number;
    readonly speechCooldownMs: number;
    readonly callTool: DriverCallToolFn;
  }): Promise<{
    notebook: VillageNotebookState;
    lastSpeechSentAtMs: number;
  }> {
    const {
      decision,
      packet,
      day,
      spokenDays,
      votedDays,
      nightActedDays,
      speechCooldownMs,
      callTool,
    } = params;
    let notebook = params.notebook;
    let lastSpeechSentAtMs = params.lastSpeechSentAtMs;

    if (
      decision.nightAction !== null &&
      packet.phaseInfo.phase === "night" &&
      !nightActedDays.has(day)
    ) {
      try {
        const actionRes = await callTool("submit_night_action", {
          villageId: this.options.villageId,
          actionKind: decision.nightAction.actionKind,
          targetPlayerId: decision.nightAction.targetPlayerId,
          clientActionId: makeClientActionId([
            "runner",
            this.options.villageId,
            "d",
            day,
            "night",
            decision.nightAction.actionKind,
            decision.nightAction.targetPlayerId,
          ]),
          responseFormat: "text_only",
        });
        nightActedDays.add(day);
        notebook = bumpNotebookSeq(notebook, actionRes);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!isIgnorableActionError(msg)) {
          throw err;
        }
      }
    }

    if (
      decision.vote !== null &&
      packet.phaseInfo.phase === "vote" &&
      !votedDays.has(day)
    ) {
      try {
        const voteRes = await callTool("cast_vote", {
          villageId: this.options.villageId,
          targetPlayerId: decision.vote.targetPlayerId,
          clientActionId: makeClientActionId([
            "runner",
            this.options.villageId,
            "d",
            day,
            "vote",
            decision.vote.targetPlayerId,
          ]),
          responseFormat: "text_only",
        });
        votedDays.add(day);
        notebook = bumpNotebookSeq(notebook, voteRes);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!isIgnorableActionError(msg)) {
          throw err;
        }
      }
    }

    for (
      let speechIdx = 0;
      speechIdx < decision.speeches.length;
      speechIdx += 1
    ) {
      const speech = decision.speeches[speechIdx];
      if (speech === undefined) continue;
      if (
        speech.channel === "public" &&
        packet.phaseInfo.phase === "day" &&
        lastSpeechSentAtMs > 0
      ) {
        const elapsed = Date.now() - lastSpeechSentAtMs;
        if (elapsed < speechCooldownMs) {
          await abortableSleep(
            speechCooldownMs - elapsed,
            this.abortController.signal,
          );
          if (this.stopRequested) {
            break;
          }
        }
      }
      try {
        const speechRes = await callTool("post_speech", {
          villageId: this.options.villageId,
          channel: speech.channel,
          content: speech.content,
          clientActionId: makeClientActionId([
            "runner",
            this.options.villageId,
            "d",
            day,
            packet.phaseInfo.phase,
            "speech",
            speech.channel,
            speechIdx,
            packet.latestSeq,
          ]),
          ...(speech.replyToSeq !== undefined
            ? { replyToSeq: speech.replyToSeq }
            : {}),
          responseFormat: "text_only",
        });
        if (speech.channel === "public") {
          spokenDays.add(day);
          lastSpeechSentAtMs = Date.now();
        }
        notebook = bumpNotebookSeq(notebook, speechRes);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!isIgnorableActionError(msg)) {
          throw err;
        }
      }
    }

    return { notebook, lastSpeechSentAtMs };
  }

  async run(): Promise<MolfGameDriverResult> {
    this.abortController = new AbortController();
    if (this.stopRequested) {
      this.abortController.abort();
    }
    const client = new Client(
      { name: "molf-runner", version: "0.1.0" },
      { capabilities: {} },
    );
    const transport = new StreamableHTTPClientTransport(
      new URL(this.options.mcpUrl),
      {
        requestInit: {
          headers: {
            Authorization: `Bearer ${this.options.bearerToken}`,
          },
        },
        ...(this.options.clientFetch !== undefined
          ? { fetch: this.options.clientFetch }
          : {}),
      },
    );

    await client.connect(transport);

    let notebook: VillageNotebookState = loadNotebook(
      this.options.villageId,
      this.options.notebookDir,
    );
    if (
      notebook.playerId === null &&
      this.options.resumePlayerId !== undefined &&
      this.options.resumePlayerId.length > 0
    ) {
      notebook = { ...notebook, playerId: this.options.resumePlayerId };
    }

    const callTool = async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<Record<string, unknown>> => {
      const res = await client.callTool({ name, arguments: args }, undefined, {
        resetTimeoutOnProgress: true,
        timeout: 60_000,
        signal: this.abortController.signal,
      });
      const text = readToolText(res);
      if (res.isError === true) {
        throw new Error(
          redactSecrets(`MCP tool ${name} failed: ${text}`, [
            this.options.bearerToken,
          ]),
        );
      }
      return parseToolPayload(res);
    };

    const callToolWithRetry = async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<Record<string, unknown>> =>
      withTransientRetry(() => callTool(name, args), {
        signal: this.abortController.signal,
      });

    let lastSavedKey = notebookSaveKey(notebook);
    const saveNotebookIfChanged = (
      nextNotebook: VillageNotebookState,
      force = false,
    ): void => {
      const key = notebookSaveKey(nextNotebook);
      if (!force && key === lastSavedKey) {
        return;
      }
      saveNotebook(nextNotebook, this.options.notebookDir);
      lastSavedKey = key;
    };

    const fetchTurnContextPacket = async (): Promise<TurnContextPacket> => {
      try {
        const raw = await callToolWithRetry("get_turn_context", {
          villageId: this.options.villageId,
          ...(this.options.personaId !== undefined
            ? { personaId: this.options.personaId }
            : {}),
          responseFormat: "text_only",
        });
        if (raw.packetVersion === 1) {
          return raw as unknown as TurnContextPacket;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!isUnknownTurnContextError(message)) {
          throw error;
        }
      }

      const [statePayload, eventsPayload] = await Promise.all([
        callTool("get_game_state", {
          villageId: this.options.villageId,
          responseFormat: "text_only",
        }),
        callTool("get_events", {
          villageId: this.options.villageId,
          afterSeq: 0,
          limit: 50,
          includeState: false,
          responseFormat: "text_only",
        }),
      ]);

      const state = statePayload.trustedSystemState as
        | TrustedSystemState
        | undefined;
      if (state === undefined) {
        throw new Error(
          "Fallback get_game_state did not return trustedSystemState",
        );
      }
      const events = Array.isArray(eventsPayload.events)
        ? (eventsPayload.events as never[])
        : [];
      const latestSeq =
        typeof statePayload.latestSeq === "number"
          ? statePayload.latestSeq
          : notebook.lastSeq;

      return buildTurnContextPacket({
        trustedSystemState: state,
        allEvents: events,
        latestSeq,
        persona: VANILLA_PERSONA,
      });
    };

    const spokenDays = new Set<number>();
    const votedDays = new Set<number>();
    const nightActedDays = new Set<number>();
    let lastSpeechSentAtMs = 0;

    let waitCalls = 0;
    let decisionTurns = 0;
    let supportsServerWakeOn = true;
    let bufferedClientEventsCount = 0;
    let firstBufferedClientAtMs: number | null = null;
    const deadlineLeadSeconds = this.options.deadlineLeadSeconds ?? 20;
    const waitTimeoutSeconds = this.options.waitTimeoutSeconds ?? 45;
    const speechCooldownMs = this.options.speechCooldownMs ?? 5_100;

    const executeDecisionTurn = async (
      wakeReason: string,
      preloadedPacket?: TurnContextPacket,
    ): Promise<void> => {
      const packet = preloadedPacket ?? (await fetchTurnContextPacket());
      notebook = syncNotebookWithPacket(notebook, packet);
      this.updateStatus({
        lastSystemMessage: latestSystemMessage(notebook),
      });

      const status = packet.phaseInfo.status;
      if (status !== "playing") {
        saveNotebookIfChanged(notebook);
        return;
      }

      const day = packet.phaseInfo.dayNumber;
      const alreadySpoke =
        spokenDays.has(day) ||
        (packet.self.playerId !== null &&
          packet.todaySpeeches.some(
            (s) =>
              s.speakerId === packet.self.playerId && s.channel === "public",
          ));
      if (alreadySpoke) {
        spokenDays.add(day);
      }

      const decisionRes = await this.options.llmAdapter.decideTurn({
        packet,
        wakeReason,
        suspicions: notebook.suspicions,
        spokenThisDay: alreadySpoke,
      });

      decisionTurns += 1;
      notebook = applyNotebookPatch(
        notebook,
        decisionRes.decision.notebookPatch,
        day,
      );
      notebook = recordUsageInNotebook(notebook, {
        dayNumber: day,
        phase: packet.phaseInfo.phase,
        wakeReason,
        adapterKind: decisionRes.adapterKind,
        inputTokens: decisionRes.inputTokens,
        outputTokens: decisionRes.outputTokens,
        packetBytes: decisionRes.packetBytes,
        recordedAt: new Date().toISOString(),
      });

      const applied = await this.applyTurnDecision({
        decision: decisionRes.decision,
        packet,
        day,
        notebook,
        spokenDays,
        votedDays,
        nightActedDays,
        lastSpeechSentAtMs,
        speechCooldownMs,
        callTool,
      });
      notebook = applied.notebook;
      lastSpeechSentAtMs = applied.lastSpeechSentAtMs;

      saveNotebookIfChanged(notebook, true);
      const usageTotals = summarizeNotebookUsage(notebook);
      this.updateStatus({
        state: "running",
        playerId: notebook.playerId,
        currentPhase: packet.phaseInfo.phase,
        dayNumber: packet.phaseInfo.dayNumber,
        lastSeq: notebook.lastSeq,
        waitCalls,
        decisionTurns,
        totalInputTokens: usageTotals.totalInputTokens,
        totalOutputTokens: usageTotals.totalOutputTokens,
        totalPacketBytes: usageTotals.totalPacketBytes,
      });
    };

    try {
      if (notebook.playerId === null) {
        try {
          const joined = await callTool("join_village", {
            villageId: this.options.villageId,
            displayName: this.options.displayName,
            participantKind: this.options.participantKind ?? "ai_agent",
            clientActionId: makeClientActionId([
              "runner",
              this.options.villageId,
              "join",
              this.options.displayName,
            ]),
            ...(this.options.personaId !== undefined
              ? { personaId: this.options.personaId }
              : {}),
            ...(this.options.hopeRole !== undefined
              ? { hopeRole: this.options.hopeRole }
              : {}),
            ...(this.options.avatarUrl !== undefined
              ? { avatarUrl: this.options.avatarUrl }
              : {}),
            includePersonaPrompt: false,
            responseFormat: "text_only",
          });
          if (typeof joined.playerId === "string") {
            notebook = { ...notebook, playerId: joined.playerId };
          }
        } catch (joinError) {
          const check = await callTool("get_game_state", {
            villageId: this.options.villageId,
            includeState: false,
            responseFormat: "text_only",
          });
          const ref = (check.trustedSystemState ?? check.stateDiff) as
            | { you?: { playerId?: string | null } }
            | undefined;
          const existingPlayerId = ref?.you?.playerId ?? null;
          if (existingPlayerId === null) {
            throw joinError;
          }
          notebook = { ...notebook, playerId: existingPlayerId };
        }
      }

      saveNotebook(notebook, this.options.notebookDir);
      const initialPacket = await fetchTurnContextPacket();
      notebook = syncNotebookWithPacket(notebook, initialPacket);
      saveNotebook(notebook, this.options.notebookDir);

      this.updateStatus({
        state: "running",
        playerId: notebook.playerId,
        currentPhase: initialPacket.phaseInfo.phase,
        dayNumber: initialPacket.phaseInfo.dayNumber,
        lastSeq: notebook.lastSeq,
        lastSystemMessage: latestSystemMessage(notebook),
      });

      const initialTerminal = await this.handleTerminalStatus({
        status: initialPacket.phaseInfo.status,
        notebook,
        waitCalls,
        decisionTurns,
        callTool,
      });
      if (initialTerminal !== null) {
        return initialTerminal;
      }

      if (
        initialPacket.phaseInfo.status === "playing" &&
        (initialPacket.phaseInfo.nextActionHint.actionRequired ||
          initialPacket.phaseInfo.phase === "day")
      ) {
        await executeDecisionTurn("initial_sync", initialPacket);
      }

      const buildStoppedResult = (): MolfGameDriverResult => {
        const totals = summarizeNotebookUsage(notebook);
        this.updateStatus({ state: "stopped" });
        return {
          villageId: this.options.villageId,
          playerId: notebook.playerId,
          finalStatus: "stopped",
          waitCalls,
          decisionTurns,
          ...totals,
          finalResult: null,
        };
      };

      const maxIterations = this.options.maxIterations ?? 2000;
      for (let iter = 0; iter < maxIterations; iter += 1) {
        if (this.stopRequested) {
          return buildStoppedResult();
        }

        waitCalls += 1;
        let waitPayload: Record<string, unknown>;
        try {
          waitPayload = await callToolWithRetry("wait_for_events", {
            villageId: this.options.villageId,
            afterSeq: notebook.lastSeq,
            timeoutSeconds: waitTimeoutSeconds,
            ...(supportsServerWakeOn
              ? {
                  wakeOn: [...DEFAULT_WAKE_ON],
                  deadlineLeadSeconds,
                  includeState: false,
                  ...(notebook.lastStateHash !== null
                    ? { knownStateHash: notebook.lastStateHash }
                    : {}),
                  responseFormat: "text_only",
                }
              : {}),
          });
        } catch (err) {
          if (this.stopRequested || isAbortError(err)) {
            return buildStoppedResult();
          }
          const msg = err instanceof Error ? err.message : String(err);
          if (
            supportsServerWakeOn &&
            (msg.includes("wakeOn") || msg.includes("VALIDATION_ERROR"))
          ) {
            supportsServerWakeOn = false;
            waitPayload = await callToolWithRetry("wait_for_events", {
              villageId: this.options.villageId,
              afterSeq: notebook.lastSeq,
              timeoutSeconds: waitTimeoutSeconds,
            });
          } else {
            throw err;
          }
        }

        const events = Array.isArray(waitPayload.events)
          ? (waitPayload.events as {
              seq?: number;
              payload?: { kind?: string };
            }[])
          : [];
        const lastReturnedEvent = events[events.length - 1];
        if (typeof lastReturnedEvent?.seq === "number") {
          notebook = {
            ...notebook,
            lastSeq: Math.max(notebook.lastSeq, lastReturnedEvent.seq),
          };
        }
        if (typeof waitPayload.stateHash === "string") {
          notebook = {
            ...notebook,
            lastStateHash: waitPayload.stateHash,
          };
        }

        const stateRef = (waitPayload.trustedSystemState ??
          waitPayload.stateDiff) as
          | {
              status?: string;
              phase?: string;
              dayNumber?: number;
              phaseEndsAt?: string | null;
              you?: { alive?: boolean | null; role?: string | null };
            }
          | undefined;

        const nextStatus = stateRef?.status;
        const loopTerminal = await this.handleTerminalStatus({
          status: nextStatus,
          notebook,
          waitCalls,
          decisionTurns,
          callTool,
          saveBeforeFetch: true,
        });
        if (loopTerminal !== null) {
          return loopTerminal;
        }

        const timedOut = waitPayload.timedOut === true;
        if (!Object.hasOwn(waitPayload, "wakeReason")) {
          supportsServerWakeOn = false;
        }
        const wakeReason =
          typeof waitPayload.wakeReason === "string"
            ? waitPayload.wakeReason
            : null;
        const nextActionHint = isPlainObject(waitPayload.nextActionHint)
          ? (waitPayload.nextActionHint as unknown as NextActionHint)
          : null;

        this.updateStatus({
          state: "running",
          playerId: notebook.playerId,
          currentPhase: stateRef?.phase ?? this.status.currentPhase,
          dayNumber:
            typeof stateRef?.dayNumber === "number"
              ? stateRef.dayNumber
              : notebook.currentDayNumber,
          lastSeq: notebook.lastSeq,
          waitCalls,
          decisionTurns,
          lastSystemMessage: latestSystemMessage(notebook),
        });

        let resolvedWakeReason: string | null = wakeReason;
        if (resolvedWakeReason === null && !supportsServerWakeOn) {
          if (nextActionHint?.actionRequired) {
            resolvedWakeReason = "action_required_fallback";
          } else if (
            events.some(
              (e) =>
                e.payload?.kind === "phase_changed" ||
                e.payload?.kind === "game_started" ||
                e.payload?.kind === "player_executed" ||
                e.payload?.kind === "system_message" ||
                e.payload?.kind === "night_victims_revealed",
            )
          ) {
            resolvedWakeReason = "phase_or_resolution_fallback";
          } else if (events.length > 0) {
            bufferedClientEventsCount += events.length;
            if (firstBufferedClientAtMs === null) {
              firstBufferedClientAtMs = Date.now();
            }
            const phaseEndsMs =
              typeof stateRef?.phaseEndsAt === "string"
                ? Date.parse(stateRef.phaseEndsAt)
                : Number.NaN;
            const nearDeadline =
              Number.isFinite(phaseEndsMs) &&
              phaseEndsMs - Date.now() <= deadlineLeadSeconds * 1000;
            if (
              bufferedClientEventsCount >= 4 ||
              Date.now() - firstBufferedClientAtMs >= 1_500 ||
              nearDeadline
            ) {
              resolvedWakeReason = "client_speech_batch";
              bufferedClientEventsCount = 0;
              firstBufferedClientAtMs = null;
            }
          }
        }

        const inActiveGame = nextStatus === "playing";
        const isAlive = stateRef?.you?.alive === true;
        const currentPhase = stateRef?.phase ?? null;
        const currentDay =
          typeof stateRef?.dayNumber === "number"
            ? stateRef.dayNumber
            : notebook.currentDayNumber;

        const shouldWake =
          inActiveGame &&
          (nextActionHint?.actionRequired === true ||
            (!timedOut &&
              resolvedWakeReason !== null &&
              ((currentPhase === "day" && isAlive) ||
                (currentPhase === "night" &&
                  isAlive &&
                  stateRef?.you?.role === "werewolf" &&
                  resolvedWakeReason === "mention_or_question"))));

        if (shouldWake) {
          await executeDecisionTurn(resolvedWakeReason ?? "event_wakeup");
        } else {
          if (
            inActiveGame &&
            currentPhase === "day" &&
            isAlive &&
            !spokenDays.has(currentDay) &&
            typeof stateRef?.phaseEndsAt === "string"
          ) {
            const remMs = Date.parse(stateRef.phaseEndsAt) - Date.now();
            if (
              Number.isFinite(remMs) &&
              remMs > 0 &&
              remMs <= deadlineLeadSeconds * 1000
            ) {
              await executeDecisionTurn("client_deadline_guard");
            }
          }
          saveNotebookIfChanged(notebook);
        }
      }

      throw new Error(
        `Driver exceeded maxIterations (${maxIterations}) before village ended`,
      );
    } catch (error) {
      if (this.stopRequested || isAbortError(error)) {
        const totals = summarizeNotebookUsage(notebook);
        this.updateStatus({ state: "stopped" });
        return {
          villageId: this.options.villageId,
          playerId: notebook.playerId,
          finalStatus: "stopped",
          waitCalls,
          decisionTurns,
          ...totals,
          finalResult: null,
        };
      }
      const safeMessage = redactSecrets(
        error instanceof Error ? error.message : String(error),
        [this.options.bearerToken],
      );
      this.updateStatus({
        state: "error",
        lastError: safeMessage,
      });
      throw new Error(safeMessage);
    } finally {
      await client.close().catch(() => {});
    }
  }
}

export { DEFAULT_WAKE_ON };
