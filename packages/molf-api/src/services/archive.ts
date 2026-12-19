import {
  type ApiError,
  type ArchiveSummary,
  type GameEventEnvelope,
  isPlainObject,
  type VillageId,
  type VillageState,
} from "@molf/engine";
import {
  parseArchiveSummary,
  parseEventsJsonl,
  parseJsonUnknown,
  reconstructStateFromArchive,
} from "../validation";

const ARCHIVE_CACHE_MAX_ENTRIES = 16;
const ARCHIVE_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const ARCHIVE_METADATA_TTL_MS = 60_000;
const ARCHIVE_METADATA_MAX_ENTRIES = 64;

interface CachedArchiveEntry {
  readonly summary: ArchiveSummary;
  readonly events: readonly GameEventEnvelope[];
  readonly state: VillageState;
  readonly byteSize: number;
}

interface BucketArchiveCache {
  readonly entries: Map<string, CachedArchiveEntry>;
  totalBytes: number;
}

interface TtlStringMapEntry {
  readonly values: Record<string, string>;
  readonly fetchedAtMs: number;
}

const r2ArchiveCache = new WeakMap<R2Bucket, BucketArchiveCache>();
const avatarLookupCache = new WeakMap<
  D1Database,
  Map<string, TtlStringMapEntry>
>();
const personaNameLookupCache = new WeakMap<
  D1Database,
  Map<string, TtlStringMapEntry>
>();

function getOrCreateTtlMap(
  store: WeakMap<D1Database, Map<string, TtlStringMapEntry>>,
  db: D1Database,
): Map<string, TtlStringMapEntry> {
  let map = store.get(db);
  if (map === undefined) {
    map = new Map();
    store.set(db, map);
  }
  return map;
}

function setTtlEntry(
  map: Map<string, TtlStringMapEntry>,
  key: string,
  values: Record<string, string>,
  nowMs: number,
): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= ARCHIVE_METADATA_MAX_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, { values, fetchedAtMs: nowMs });
}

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
  const cached = bucketCache?.entries.get(prefix);
  if (bucketCache !== undefined && cached !== undefined) {
    bucketCache.entries.delete(prefix);
    bucketCache.entries.set(prefix, cached);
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
    const byteSize = (summaryText.length + eventsText.length) * 2;
    if (byteSize <= ARCHIVE_CACHE_MAX_BYTES) {
      if (bucketCache === undefined) {
        bucketCache = { entries: new Map(), totalBytes: 0 };
        r2ArchiveCache.set(bucket, bucketCache);
      }
      while (
        bucketCache.entries.size >= ARCHIVE_CACHE_MAX_ENTRIES ||
        bucketCache.totalBytes + byteSize > ARCHIVE_CACHE_MAX_BYTES
      ) {
        const oldest = bucketCache.entries.entries().next().value;
        if (oldest === undefined) {
          break;
        }
        const [oldestKey, oldestEntry] = oldest;
        bucketCache.entries.delete(oldestKey);
        bucketCache.totalBytes -= oldestEntry.byteSize;
      }
      bucketCache.entries.set(prefix, { summary, events, state, byteSize });
      bucketCache.totalBytes += byteSize;
    }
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
  const pairs: { playerId: string; userId: string }[] = [];
  const uniqueUserIds = new Set<string>();
  for (const player of stateObj.players) {
    if (
      isPlainObject(player) &&
      typeof player.playerId === "string" &&
      player.playerId.length > 0 &&
      typeof player.userId === "string" &&
      player.userId.length > 0
    ) {
      pairs.push({ playerId: player.playerId, userId: player.userId });
      uniqueUserIds.add(player.userId);
    }
  }
  if (pairs.length === 0) {
    return {};
  }

  const userIds = [...uniqueUserIds];
  const cacheKey = userIds.slice().sort().join(",");
  const cacheMap = getOrCreateTtlMap(avatarLookupCache, db);
  const nowMs = Date.now();
  const cached = cacheMap.get(cacheKey);
  let byUserId: Record<string, string>;
  if (
    cached !== undefined &&
    nowMs - cached.fetchedAtMs < ARCHIVE_METADATA_TTL_MS
  ) {
    byUserId = cached.values;
  } else {
    const placeholders = userIds.map(() => "?").join(", ");
    const dbRes = await db
      .prepare(`SELECT id, avatar_url FROM users WHERE id IN (${placeholders})`)
      .bind(...userIds)
      .all();

    byUserId = {};
    for (const row of dbRes.results) {
      if (
        typeof row.id === "string" &&
        typeof row.avatar_url === "string" &&
        row.avatar_url.length > 0
      ) {
        byUserId[row.id] = row.avatar_url;
      }
    }
    setTtlEntry(cacheMap, cacheKey, byUserId, nowMs);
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
  const uniquePersonaIds = new Set<string>();
  for (const entry of stateObj.players) {
    if (!isPlainObject(entry)) {
      continue;
    }
    const personaId = entry.personaId;
    if (typeof personaId === "string" && personaId.length > 0) {
      uniquePersonaIds.add(personaId);
    }
  }
  if (uniquePersonaIds.size === 0) {
    return {};
  }

  const personaIds = [...uniquePersonaIds];
  const cacheKey = personaIds.slice().sort().join(",");
  const cacheMap = getOrCreateTtlMap(personaNameLookupCache, db);
  const nowMs = Date.now();
  const cached = cacheMap.get(cacheKey);
  if (
    cached !== undefined &&
    nowMs - cached.fetchedAtMs < ARCHIVE_METADATA_TTL_MS
  ) {
    return cached.values;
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
  setTtlEntry(cacheMap, cacheKey, result, nowMs);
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
