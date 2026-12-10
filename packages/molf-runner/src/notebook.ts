import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TurnContextPacket } from "@molf/mcp";
import { getDefaultNotebookDir } from "./config";

export const NOTEBOOK_LIMITS = {
  maxSuspicionPlayers: 20,
  maxReasonLength: 160,
  maxTodaySpeeches: 60,
  maxTokenUsageRecords: 500,
} as const;

export interface SuspicionMemoEntry {
  readonly playerId: string;
  readonly level: "high" | "medium" | "low" | "trusted";
  readonly reason: string;
  readonly updatedAtDay: number;
}

export interface RunnerTurnUsageLog {
  readonly dayNumber: number;
  readonly phase: string;
  readonly wakeReason: string;
  readonly adapterKind: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly packetBytes: number;
  readonly recordedAt: string;
}

export interface NotebookSystemMessage {
  readonly seq: number;
  readonly messageId: string;
  readonly title: string;
  readonly body: string;
  readonly expiresAt: string | null;
  readonly receivedAt: string;
}

export interface VillageNotebookState {
  readonly schemaVersion: 1;
  readonly villageId: string;
  readonly playerId: string | null;
  readonly lastSeq: number;
  readonly lastStateHash: string | null;
  readonly currentDayNumber: number;
  readonly fixedFacts: {
    readonly selfRole: string | null;
    readonly privateAbilityHistory: TurnContextPacket["self"]["privateAbilityHistory"];
    readonly dayDigests: TurnContextPacket["fixedLedger"]["dayDigests"];
    readonly voteHistory: TurnContextPacket["fixedLedger"]["voteHistory"];
    readonly roleClaims: TurnContextPacket["fixedLedger"]["roleClaims"];
    readonly claimedResults: TurnContextPacket["fixedLedger"]["claimedResults"];
  };
  readonly suspicions: Readonly<Record<string, SuspicionMemoEntry>>;
  readonly todaySpeeches: readonly {
    readonly seq: number;
    readonly speakerId: string;
    readonly speakerName: string;
    readonly content: string;
  }[];
  readonly usageLogs: readonly RunnerTurnUsageLog[];
  readonly systemMessages: readonly NotebookSystemMessage[];
  readonly updatedAt: string;
}

export function getNotebookFilePath(
  villageId: string,
  notebookDir = getDefaultNotebookDir(),
): string {
  const safeId = villageId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return join(notebookDir, `${safeId}.json`);
}

export function createEmptyNotebook(villageId: string): VillageNotebookState {
  return {
    schemaVersion: 1,
    villageId,
    playerId: null,
    lastSeq: 0,
    lastStateHash: null,
    currentDayNumber: 0,
    fixedFacts: {
      selfRole: null,
      privateAbilityHistory: [],
      dayDigests: [],
      voteHistory: [],
      roleClaims: [],
      claimedResults: [],
    },
    suspicions: {},
    todaySpeeches: [],
    usageLogs: [],
    systemMessages: [],
    updatedAt: new Date().toISOString(),
  };
}

export function loadNotebook(
  villageId: string,
  notebookDir?: string,
): VillageNotebookState {
  const filePath = getNotebookFilePath(villageId, notebookDir);
  if (!existsSync(filePath)) {
    return createEmptyNotebook(villageId);
  }
  const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed) ||
    (parsed as Record<string, unknown>).schemaVersion !== 1
  ) {
    return createEmptyNotebook(villageId);
  }
  const notebook = parsed as VillageNotebookState;
  const rawMessages: unknown = notebook.systemMessages;
  const systemMessages = Array.isArray(rawMessages)
    ? rawMessages.filter(
        (m): m is NotebookSystemMessage =>
          typeof m === "object" &&
          m !== null &&
          typeof (m as NotebookSystemMessage).seq === "number" &&
          typeof (m as NotebookSystemMessage).title === "string" &&
          typeof (m as NotebookSystemMessage).body === "string",
      )
    : [];
  return { ...notebook, systemMessages };
}

export function saveNotebook(
  state: VillageNotebookState,
  notebookDir?: string,
): void {
  const filePath = getNotebookFilePath(state.villageId, notebookDir);
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  writeFileSync(
    filePath,
    `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
}

export function syncNotebookWithPacket(
  notebook: VillageNotebookState,
  packet: TurnContextPacket,
): VillageNotebookState {
  const dayChanged = packet.phaseInfo.dayNumber !== notebook.currentDayNumber;
  const trimmedSpeeches = packet.todaySpeeches
    .slice(-NOTEBOOK_LIMITS.maxTodaySpeeches)
    .map((s) => ({
      seq: s.seq,
      speakerId: s.speakerId,
      speakerName: s.speakerName,
      content: s.content,
    }));
  const receivedAt = new Date().toISOString();
  const bySeq = new Map<number, NotebookSystemMessage>();
  for (const existing of notebook.systemMessages ?? []) {
    bySeq.set(existing.seq, existing);
  }
  for (const message of packet.systemMessages) {
    if (!bySeq.has(message.seq)) {
      bySeq.set(message.seq, {
        seq: message.seq,
        messageId: message.messageId,
        title: message.title,
        body: message.body,
        expiresAt: message.expiresAt,
        receivedAt,
      });
    }
  }
  const mergedSystemMessages = [...bySeq.values()]
    .sort((a, b) => a.seq - b.seq)
    .slice(-10);

  return {
    ...notebook,
    playerId: packet.self.playerId ?? notebook.playerId,
    lastSeq: Math.max(notebook.lastSeq, packet.latestSeq),
    lastStateHash: packet.stateHash,
    currentDayNumber: packet.phaseInfo.dayNumber,
    fixedFacts: {
      selfRole: packet.self.role,
      privateAbilityHistory: packet.self.privateAbilityHistory,
      dayDigests: packet.fixedLedger.dayDigests,
      voteHistory: packet.fixedLedger.voteHistory,
      roleClaims: packet.fixedLedger.roleClaims,
      claimedResults: packet.fixedLedger.claimedResults,
    },
    todaySpeeches: dayChanged ? trimmedSpeeches : trimmedSpeeches,
    systemMessages: mergedSystemMessages,
    updatedAt: new Date().toISOString(),
  };
}

export function applyNotebookPatch(
  notebook: VillageNotebookState,
  patch:
    | {
        readonly suspicions?:
          | readonly {
              readonly playerId: string;
              readonly level: "high" | "medium" | "low" | "trusted";
              readonly reason: string;
            }[]
          | undefined;
      }
    | null
    | undefined,
  dayNumber: number,
): VillageNotebookState {
  if (!patch?.suspicions || patch.suspicions.length === 0) {
    return notebook;
  }

  const nextMap: Record<string, SuspicionMemoEntry> = {
    ...notebook.suspicions,
  };
  for (const item of patch.suspicions) {
    nextMap[item.playerId] = {
      playerId: item.playerId,
      level: item.level,
      reason: item.reason.slice(0, NOTEBOOK_LIMITS.maxReasonLength),
      updatedAtDay: dayNumber,
    };
  }

  const entries = Object.entries(nextMap);
  if (entries.length > NOTEBOOK_LIMITS.maxSuspicionPlayers) {
    entries.sort((a, b) => b[1].updatedAtDay - a[1].updatedAtDay);
    const trimmed = Object.fromEntries(
      entries.slice(0, NOTEBOOK_LIMITS.maxSuspicionPlayers),
    );
    return {
      ...notebook,
      suspicions: trimmed,
    };
  }

  return {
    ...notebook,
    suspicions: nextMap,
  };
}

export function recordUsageInNotebook(
  notebook: VillageNotebookState,
  log: RunnerTurnUsageLog,
): VillageNotebookState {
  const nextLogs = [...notebook.usageLogs, log].slice(
    -NOTEBOOK_LIMITS.maxTokenUsageRecords,
  );
  return {
    ...notebook,
    usageLogs: nextLogs,
  };
}

export function summarizeNotebookUsage(notebook: VillageNotebookState): {
  readonly turns: number;
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  readonly totalPacketBytes: number;
} {
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalPacketBytes = 0;
  for (const entry of notebook.usageLogs) {
    totalInputTokens += entry.inputTokens;
    totalOutputTokens += entry.outputTokens;
    totalPacketBytes += entry.packetBytes;
  }
  return {
    turns: notebook.usageLogs.length,
    totalInputTokens,
    totalOutputTokens,
    totalPacketBytes,
  };
}
