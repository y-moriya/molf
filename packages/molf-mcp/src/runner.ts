import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { RoleId } from "@molf/engine";
import { type PersonaDocument, parsePersonaDocument } from "@molf/persona";
import type { StructuredContextPayload } from "./context";

export interface RunnerToolCallResult {
  readonly isError: boolean;
  readonly text: string;
  readonly structuredContent: Record<string, unknown> | undefined;
}

export type RunnerCallToolFn = (
  name: string,
  args: Record<string, unknown>,
) => Promise<RunnerToolCallResult>;

export interface DecideTurnInput {
  readonly persona: PersonaDocument;
  readonly personaPrompt: string;
  readonly playPromptText: string;
  readonly context: StructuredContextPayload;
  readonly callTool: RunnerCallToolFn;
}

export type DecideTurnFn = (input: DecideTurnInput) => Promise<void>;

export interface RunExternalAgentMatchOptions {
  readonly mcpUrl: string;
  readonly bearerToken: string;
  readonly villageId: string;
  readonly displayName: string;
  readonly participantKind?: "ai_agent" | "bot" | undefined;
  readonly personaId?: string | undefined;
  readonly avatarUrl?: string | undefined;
  readonly hopeRole?: RoleId | undefined;
  readonly waitTimeoutSeconds?: number | undefined;
  readonly maxIterations?: number | undefined;
  readonly decideTurn: DecideTurnFn;
  readonly onEvent?:
    | ((context: StructuredContextPayload) => void | Promise<void>)
    | undefined;
  readonly onProgress?:
    | ((progress: {
        readonly progress: number;
        readonly total?: number | undefined;
        readonly message?: string | undefined;
      }) => void)
    | undefined;
  readonly clientFetch?: FetchLike | undefined;
}

export interface RunExternalAgentMatchResult {
  readonly villageId: string;
  readonly playerId: string | null;
  readonly finalStatus: "epilogue" | "archived" | "abandoned";
  readonly waitCalls: number;
  readonly decideTurnCalls: number;
  readonly finalResult: Record<string, unknown> | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractTextFromContent(content: unknown): string {
  if (!Array.isArray(content)) {
    return "";
  }
  const parts: string[] = [];
  for (const item of content) {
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

function isStructuredContextPayload(
  raw: unknown,
): raw is StructuredContextPayload {
  return (
    isPlainObject(raw) &&
    (isPlainObject(raw.trustedSystemState) || isPlainObject(raw.stateDiff)) &&
    typeof raw.latestSeq === "number" &&
    typeof raw.hasMoreEvents === "boolean" &&
    Array.isArray(raw.structuredVoteHistory) &&
    Array.isArray(raw.structuredClaims) &&
    Array.isArray(raw.untrustedPlayerMessages) &&
    Array.isArray(raw.events) &&
    isPlainObject(raw.nextActionHint) &&
    typeof raw.nextActionHint.actionRequired === "boolean"
  );
}

function getContextStateRef(context: StructuredContextPayload) {
  const ref = context.trustedSystemState ?? context.stateDiff;
  if (ref === undefined) {
    throw new Error(
      "Tool response missing both trustedSystemState and stateDiff",
    );
  }
  return ref;
}

function parseStructuredContext(
  raw: Record<string, unknown> | undefined,
): StructuredContextPayload {
  if (!isStructuredContextPayload(raw)) {
    throw new Error("Tool response did not include valid structuredContext");
  }
  return raw;
}

function readNumericField(
  obj: Record<string, unknown> | undefined,
  key: string,
): number | null {
  if (obj === undefined) {
    return null;
  }
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function shouldInvokeDecideTurn(context: StructuredContextPayload): boolean {
  const state = getContextStateRef(context);
  if (state.status !== "playing") {
    return false;
  }

  if (context.nextActionHint.actionRequired) {
    return true;
  }

  if (context.timedOut === true) {
    return false;
  }

  if (state.phase === "day") {
    if (state.you.alive === true) {
      return (
        context.events.length > 0 || context.untrustedPlayerMessages.length > 0
      );
    }
    return context.untrustedPlayerMessages.some((m) => m.channel === "grave");
  }

  if (
    state.phase === "night" &&
    state.you.alive === true &&
    state.you.role === "werewolf"
  ) {
    return context.untrustedPlayerMessages.some((m) => m.channel === "wolf");
  }

  return false;
}

export async function runExternalAgentMatch(
  options: RunExternalAgentMatchOptions,
): Promise<RunExternalAgentMatchResult> {
  const client = new Client(
    { name: "molf-external-runner", version: "0.1.0" },
    { capabilities: {} },
  );

  const transport = new StreamableHTTPClientTransport(new URL(options.mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${options.bearerToken}`,
      },
    },
    ...(options.clientFetch !== undefined
      ? { fetch: options.clientFetch }
      : {}),
  });

  await client.connect(transport);

  let waitCalls = 0;
  let decideTurnCalls = 0;
  let trackedAfterSeq = 0;
  let knownPlayerId: string | null = null;

  const callToolRaw = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<RunnerToolCallResult> => {
    const res = await client.callTool({ name, arguments: args }, undefined, {
      resetTimeoutOnProgress: true,
      timeout: 60_000,
      ...(options.onProgress !== undefined
        ? {
            onprogress: (progress) => {
              options.onProgress?.({
                progress: progress.progress,
                ...(progress.total !== undefined
                  ? { total: progress.total }
                  : {}),
                ...(progress.message !== undefined
                  ? { message: progress.message }
                  : {}),
              });
            },
          }
        : {}),
    });

    const text = extractTextFromContent(res.content);
    const structuredContent = isPlainObject(res.structuredContent)
      ? res.structuredContent
      : undefined;

    if (res.isError === true) {
      throw new Error(`MCP tool ${name} failed: ${text}`);
    }

    const seqFromAction =
      readNumericField(structuredContent, "appliedEventSeq") ??
      readNumericField(structuredContent, "seq");
    if (
      seqFromAction !== null &&
      (name === "post_speech" ||
        name === "cast_vote" ||
        name === "submit_night_action")
    ) {
      trackedAfterSeq = Math.max(trackedAfterSeq, seqFromAction);
    }

    return {
      isError: false,
      text,
      structuredContent,
    };
  };

  try {
    const personaToolResult = await callToolRaw(
      "get_persona",
      options.personaId !== undefined ? { personaId: options.personaId } : {},
    );
    const personaRaw = personaToolResult.structuredContent?.persona;
    const parsedPersona = parsePersonaDocument(personaRaw);
    if (!parsedPersona.ok) {
      throw new Error(
        `Invalid persona returned by get_persona: ${parsedPersona.errors.join("; ")}`,
      );
    }
    const persona = parsedPersona.value;
    const personaPrompt =
      typeof personaToolResult.structuredContent?.personaPrompt === "string"
        ? personaToolResult.structuredContent.personaPrompt
        : personaToolResult.text;

    const promptArgs: Record<string, string> = {
      villageId: options.villageId,
      personaId: persona.id,
    };
    const promptResponse = await client.getPrompt({
      name: "play_werewolf",
      arguments: promptArgs,
    });
    const playPromptText = promptResponse.messages
      .map((msg) => (msg.content.type === "text" ? msg.content.text : ""))
      .filter((text) => text.length > 0)
      .join("\n\n");

    let initialContext: StructuredContextPayload | null = null;
    try {
      const joinArgs: Record<string, unknown> = {
        villageId: options.villageId,
        displayName: options.displayName,
        ...(options.participantKind !== undefined
          ? { participantKind: options.participantKind }
          : {}),
        ...(options.personaId !== undefined
          ? { personaId: options.personaId }
          : {}),
        ...(options.hopeRole !== undefined
          ? { hopeRole: options.hopeRole }
          : {}),
        ...(options.avatarUrl !== undefined
          ? { avatarUrl: options.avatarUrl }
          : {}),
      };
      const joined = await callToolRaw("join_village", joinArgs);
      if (typeof joined.structuredContent?.playerId === "string") {
        knownPlayerId = joined.structuredContent.playerId;
      }
      const joinedSeq = readNumericField(
        joined.structuredContent,
        "appliedEventSeq",
      );
      if (joinedSeq !== null) {
        trackedAfterSeq = Math.max(trackedAfterSeq, joinedSeq);
      }
    } catch (joinError) {
      const stateCheck = await callToolRaw("get_game_state", {
        villageId: options.villageId,
      });
      const parsedState = parseStructuredContext(stateCheck.structuredContent);
      const parsedRef = getContextStateRef(parsedState);
      if (parsedRef.you.playerId === null) {
        throw joinError;
      }
      initialContext = parsedState;
      knownPlayerId = parsedRef.you.playerId;
      trackedAfterSeq = Math.max(trackedAfterSeq, parsedState.latestSeq);
    }

    if (initialContext === null) {
      const stateResult = await callToolRaw("get_game_state", {
        villageId: options.villageId,
      });
      initialContext = parseStructuredContext(stateResult.structuredContent);
      knownPlayerId =
        getContextStateRef(initialContext).you.playerId ?? knownPlayerId;
      trackedAfterSeq = Math.max(trackedAfterSeq, initialContext.latestSeq);
    }

    let currentContext = initialContext;
    if (shouldInvokeDecideTurn(currentContext)) {
      decideTurnCalls += 1;
      await options.decideTurn({
        persona,
        personaPrompt,
        playPromptText,
        context: currentContext,
        callTool: callToolRaw,
      });
    }

    const maxIterations = options.maxIterations ?? 500;
    for (let iter = 0; iter < maxIterations; iter += 1) {
      const status = getContextStateRef(currentContext).status;
      if (status === "epilogue" || status === "archived") {
        const resultTool = await callToolRaw("get_game_result", {
          villageId: options.villageId,
        });
        return {
          villageId: options.villageId,
          playerId: knownPlayerId,
          finalStatus: status,
          waitCalls,
          decideTurnCalls,
          finalResult: resultTool.structuredContent ?? null,
        };
      }
      if (status === "abandoned") {
        return {
          villageId: options.villageId,
          playerId: knownPlayerId,
          finalStatus: "abandoned",
          waitCalls,
          decideTurnCalls,
          finalResult: null,
        };
      }

      waitCalls += 1;
      const waitResult = await callToolRaw("wait_for_events", {
        villageId: options.villageId,
        afterSeq: trackedAfterSeq,
        ...(options.waitTimeoutSeconds !== undefined
          ? { timeoutSeconds: options.waitTimeoutSeconds }
          : {}),
      });

      currentContext = parseStructuredContext(waitResult.structuredContent);
      const currentRef = getContextStateRef(currentContext);
      knownPlayerId = currentRef.you.playerId ?? knownPlayerId;

      if (currentContext.events.length > 0) {
        const lastEvent =
          currentContext.events[currentContext.events.length - 1];
        if (lastEvent !== undefined) {
          trackedAfterSeq = Math.max(trackedAfterSeq, lastEvent.seq);
        }
        await options.onEvent?.(currentContext);
      } else {
        trackedAfterSeq = Math.max(trackedAfterSeq, currentContext.latestSeq);
      }

      const nextStatus = currentRef.status;
      if (nextStatus === "epilogue" || nextStatus === "archived") {
        const resultTool = await callToolRaw("get_game_result", {
          villageId: options.villageId,
        });
        return {
          villageId: options.villageId,
          playerId: knownPlayerId,
          finalStatus: nextStatus,
          waitCalls,
          decideTurnCalls,
          finalResult: resultTool.structuredContent ?? null,
        };
      }
      if (nextStatus === "abandoned") {
        return {
          villageId: options.villageId,
          playerId: knownPlayerId,
          finalStatus: "abandoned",
          waitCalls,
          decideTurnCalls,
          finalResult: null,
        };
      }

      if (shouldInvokeDecideTurn(currentContext)) {
        decideTurnCalls += 1;
        await options.decideTurn({
          persona,
          personaPrompt,
          playPromptText,
          context: currentContext,
          callTool: callToolRaw,
        });
      }
    }

    throw new Error(
      `External runner exceeded maxIterations (${maxIterations}) before game ended`,
    );
  } finally {
    await client.close();
  }
}
