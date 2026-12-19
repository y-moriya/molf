import type { EventPhase, PlayerId, VillageId } from "@molf/engine";

export const RESPONSE_FORMATS = [
  "legacy",
  "text_only",
  "compact_structured",
] as const;

export type ResponseFormat = (typeof RESPONSE_FORMATS)[number];

export function estimateTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  let asciiCount = 0;
  let nonAsciiCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      asciiCount += 1;
    } else {
      nonAsciiCount += 1;
    }
  }
  return Math.max(1, Math.ceil(asciiCount / 4 + nonAsciiCount * 1.1));
}

const TEXT_ENCODER = new TextEncoder();

export function measureUtf8Bytes(text: string): number {
  return TEXT_ENCODER.encode(text).length;
}

export interface McpUsageRecord {
  readonly villageId: VillageId | null;
  readonly playerId: PlayerId | null;
  readonly phase: EventPhase | null;
  readonly dayNumber: number | null;
  readonly toolName: string;
  readonly responseFormat: ResponseFormat;
  readonly responseBytes: number;
  readonly estimatedTokens: number;
  readonly recordedAt: string;
}

export interface UsageBucketSummary {
  readonly callCount: number;
  readonly totalBytes: number;
  readonly totalEstimatedTokens: number;
}

export interface McpUsageSummary {
  readonly totalCalls: number;
  readonly totalBytes: number;
  readonly totalEstimatedTokens: number;
  readonly byVillage: Readonly<Record<string, UsageBucketSummary>>;
  readonly byPlayer: Readonly<Record<string, UsageBucketSummary>>;
  readonly byPhase: Readonly<Record<string, UsageBucketSummary>>;
  readonly byTool: Readonly<Record<string, UsageBucketSummary>>;
  readonly records: readonly McpUsageRecord[];
}

function accumulateBucket(
  map: Map<
    string,
    { callCount: number; totalBytes: number; totalEstimatedTokens: number }
  >,
  key: string,
  bytes: number,
  tokens: number,
): void {
  const existing = map.get(key) ?? {
    callCount: 0,
    totalBytes: 0,
    totalEstimatedTokens: 0,
  };
  existing.callCount += 1;
  existing.totalBytes += bytes;
  existing.totalEstimatedTokens += tokens;
  map.set(key, existing);
}

export class McpUsageRecorder {
  private readonly records: McpUsageRecord[] = [];
  private head = 0;
  private readonly maxRecords: number;

  constructor(maxRecords = 5000) {
    this.maxRecords = Math.max(1, maxRecords);
  }

  record(input: {
    readonly villageId?: VillageId | null | undefined;
    readonly playerId?: PlayerId | null | undefined;
    readonly phase?: EventPhase | null | undefined;
    readonly dayNumber?: number | null | undefined;
    readonly toolName: string;
    readonly responseFormat: ResponseFormat;
    readonly serializedPayloadText: string;
    readonly nowIso?: string | undefined;
  }): McpUsageRecord {
    const responseBytes = measureUtf8Bytes(input.serializedPayloadText);
    const estimatedTokens = estimateTokens(input.serializedPayloadText);
    const entry: McpUsageRecord = {
      villageId: input.villageId ?? null,
      playerId: input.playerId ?? null,
      phase: input.phase ?? null,
      dayNumber: input.dayNumber ?? null,
      toolName: input.toolName,
      responseFormat: input.responseFormat,
      responseBytes,
      estimatedTokens,
      recordedAt: input.nowIso ?? new Date().toISOString(),
    };
    this.records.push(entry);
    if (this.records.length - this.head > this.maxRecords) {
      this.head += 1;
      if (
        this.head >= this.maxRecords &&
        this.head * 2 >= this.records.length
      ) {
        this.records.splice(0, this.head);
        this.head = 0;
      }
    }
    return entry;
  }

  clear(): void {
    this.records.length = 0;
    this.head = 0;
  }

  summarize(filter?: {
    readonly villageId?: string | undefined;
  }): McpUsageSummary {
    const filterVillageId = filter?.villageId;
    const filtered: McpUsageRecord[] = [];
    for (let i = this.head; i < this.records.length; i += 1) {
      const record = this.records[i];
      if (
        record !== undefined &&
        (filterVillageId === undefined || record.villageId === filterVillageId)
      ) {
        filtered.push(record);
      }
    }

    let totalBytes = 0;
    let totalEstimatedTokens = 0;
    const byVillage = new Map<
      string,
      { callCount: number; totalBytes: number; totalEstimatedTokens: number }
    >();
    const byPlayer = new Map<
      string,
      { callCount: number; totalBytes: number; totalEstimatedTokens: number }
    >();
    const byPhase = new Map<
      string,
      { callCount: number; totalBytes: number; totalEstimatedTokens: number }
    >();
    const byTool = new Map<
      string,
      { callCount: number; totalBytes: number; totalEstimatedTokens: number }
    >();

    for (const r of filtered) {
      totalBytes += r.responseBytes;
      totalEstimatedTokens += r.estimatedTokens;
      accumulateBucket(
        byVillage,
        r.villageId ?? "none",
        r.responseBytes,
        r.estimatedTokens,
      );
      accumulateBucket(
        byPlayer,
        r.playerId ?? "anonymous",
        r.responseBytes,
        r.estimatedTokens,
      );
      const phaseKey =
        r.phase !== null
          ? `${r.phase}:day${String(r.dayNumber ?? 0)}`
          : "unknown";
      accumulateBucket(byPhase, phaseKey, r.responseBytes, r.estimatedTokens);
      accumulateBucket(byTool, r.toolName, r.responseBytes, r.estimatedTokens);
    }

    return {
      totalCalls: filtered.length,
      totalBytes,
      totalEstimatedTokens,
      byVillage: Object.fromEntries(byVillage),
      byPlayer: Object.fromEntries(byPlayer),
      byPhase: Object.fromEntries(byPhase),
      byTool: Object.fromEntries(byTool),
      records: filtered,
    };
  }
}
