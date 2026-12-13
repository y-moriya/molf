import type {
  ApiError,
  ArchiveSummary,
  GameEventEnvelope,
  VillageId,
  VillageState,
} from "@molf/engine";
import {
  isPlainObject,
  parseArchiveSummary,
  parseEventsJsonl,
  parseJsonUnknown,
  reconstructStateFromArchive,
} from "../validation";

const ARCHIVE_CACHE_MAX_ENTRIES = 16;

interface CachedArchiveEntry {
  readonly summary: ArchiveSummary;
  readonly events: readonly GameEventEnvelope[];
  readonly state: VillageState;
}

const r2ArchiveCache = new WeakMap<R2Bucket, Map<string, CachedArchiveEntry>>();

export async function loadArchiveFromR2(
  bucket: R2Bucket | undefined,
  villageId: VillageId,
  r2Prefix: string | null,
): Promise<
  | {
      readonly ok: true;
      readonly summary: ArchiveSummary;
      readonly events: readonly GameEventEnvelope[];
      readonly state: VillageState;
    }
  | { readonly ok: false; readonly error: ApiError }
> {
  if (bucket === undefined) {
    return {
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "Archive storage (R2) is not configured",
        retryable: false,
      },
    };
  }
  const prefix = r2Prefix ?? `archives/${villageId}`;
  let bucketCache = r2ArchiveCache.get(bucket);
  const cached = bucketCache?.get(prefix);
  if (bucketCache !== undefined && cached !== undefined) {
    bucketCache.delete(prefix);
    bucketCache.set(prefix, cached);
    return {
      ok: true,
      summary: cached.summary,
      events: cached.events,
      state: cached.state,
    };
  }

  const [summaryObj, eventsObj] = await Promise.all([
    bucket.get(`${prefix}/summary.json`),
    bucket.get(`${prefix}/events.jsonl`),
  ]);
  if (summaryObj === null || eventsObj === null) {
    return {
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "Archive files not found",
        retryable: false,
      },
    };
  }

  try {
    const [summaryText, eventsText] = await Promise.all([
      summaryObj.text(),
      eventsObj.text(),
    ]);
    const summary = parseArchiveSummary(parseJsonUnknown(summaryText));
    const events = parseEventsJsonl(eventsText);
    if (summary === null || events === null) {
      return {
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: "Corrupted archive data",
          retryable: false,
        },
      };
    }
    const state = reconstructStateFromArchive(summary, events);
    if (bucketCache === undefined) {
      bucketCache = new Map();
      r2ArchiveCache.set(bucket, bucketCache);
    }
    if (bucketCache.size >= ARCHIVE_CACHE_MAX_ENTRIES) {
      const oldestKey = bucketCache.keys().next().value;
      if (oldestKey !== undefined) {
        bucketCache.delete(oldestKey);
      }
    }
    bucketCache.set(prefix, { summary, events, state });
    return { ok: true, summary, events, state };
  } catch {
    return {
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "Failed to read archive data",
        retryable: false,
      },
    };
  }
}

export async function forwardDoJsonResponse(
  doRes: Response,
): Promise<Response> {
  const bodyText = await doRes.text();
  return new Response(bodyText, {
    status: doRes.status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export async function loadUserAvatarsForState(
  db: D1Database,
  stateObj: unknown,
): Promise<Record<string, string>> {
  if (!isPlainObject(stateObj) || !Array.isArray(stateObj.players)) {
    return {};
  }
  // playerId -> userId の対応を取り、戻り値は playerId キーで返す。
  // 投影で userId が伏せられている対戦中でも、DO が解決した場合は
  // そちらを優先するため、ここは開示済みの場合のフォールバック。
  const pairs: { playerId: string; userId: string }[] = [];
  const seen = new Set<string>();
  for (const player of stateObj.players) {
    if (
      isPlainObject(player) &&
      typeof player.playerId === "string" &&
      player.playerId.length > 0 &&
      typeof player.userId === "string" &&
      player.userId.length > 0 &&
      !seen.has(player.userId)
    ) {
      seen.add(player.userId);
      pairs.push({ playerId: player.playerId, userId: player.userId });
    }
  }
  if (pairs.length === 0) {
    return {};
  }

  const userIds = pairs.map((p) => p.userId);
  const placeholders = userIds.map(() => "?").join(", ");
  const dbRes = await db
    .prepare(`SELECT id, avatar_url FROM users WHERE id IN (${placeholders})`)
    .bind(...userIds)
    .all();

  const byUserId: Record<string, string> = {};
  for (const row of dbRes.results) {
    if (
      typeof row.id === "string" &&
      typeof row.avatar_url === "string" &&
      row.avatar_url.length > 0
    ) {
      byUserId[row.id] = row.avatar_url;
    }
  }
  const avatars: Record<string, string> = {};
  for (const pair of pairs) {
    const url = byUserId[pair.userId];
    if (url !== undefined) {
      avatars[pair.playerId] = url;
    }
  }
  return avatars;
}

function pickStringRecord(value: unknown): Record<string, string> | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" && entry.length > 0) {
      out[key] = entry;
    }
  }
  return out;
}

export async function loadPersonaNamesForState(
  db: D1Database,
  stateObj: unknown,
): Promise<Record<string, string>> {
  if (!isPlainObject(stateObj) || !Array.isArray(stateObj.players)) {
    return {};
  }
  const personaIds: string[] = [];
  for (const entry of stateObj.players) {
    if (!isPlainObject(entry)) {
      continue;
    }
    const personaId = entry.personaId;
    if (
      typeof personaId === "string" &&
      personaId.length > 0 &&
      !personaIds.includes(personaId)
    ) {
      personaIds.push(personaId);
    }
  }
  if (personaIds.length === 0) {
    return {};
  }
  const placeholders = personaIds.map(() => "?").join(", ");
  const rows = await db
    .prepare(`SELECT id, name FROM personas WHERE id IN (${placeholders})`)
    .bind(...personaIds)
    .all<{ id: string; name: string }>();
  const result: Record<string, string> = {};
  for (const row of rows.results ?? []) {
    if (typeof row.id === "string" && typeof row.name === "string") {
      result[row.id] = row.name;
    }
  }
  return result;
}

export async function forwardDoSnapshotWithAvatars(
  db: D1Database,
  doRes: Response,
  includeAvatars = true,
): Promise<Response> {
  if (
    !doRes.ok ||
    !includeAvatars ||
    doRes.headers.get("X-Molf-Enriched") === "1"
  ) {
    return forwardDoJsonResponse(doRes);
  }
  const bodyText = await doRes.text();
  const parsed = parseJsonUnknown(bodyText);
  if (!isPlainObject(parsed)) {
    return new Response(bodyText, {
      status: doRes.status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const userAvatars =
    pickStringRecord(parsed.userAvatars) ??
    (await loadUserAvatarsForState(db, parsed.trustedSystemState));
  const stateObj = isPlainObject(parsed.trustedSystemState)
    ? parsed.trustedSystemState
    : null;
  const shouldLoadPersonaNames =
    stateObj !== null &&
    (stateObj.status === "epilogue" || stateObj.status === "archived");
  const personaNames = shouldLoadPersonaNames
    ? await loadPersonaNamesForState(db, stateObj)
    : {};
  return new Response(
    JSON.stringify({ ...parsed, userAvatars, personaNames }),
    {
      status: doRes.status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    },
  );
}
