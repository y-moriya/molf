import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * 参加済み村の永続記録。ランナー再起動時の自動再開と不在警告に使う。
 * トークンなどの秘密は保存しない（村ID・プレイヤーID・表示名・人格IDのみ）。
 */
export type ManagedSessionOrigin = "runner" | "discovered";

export interface StoredVillageSession {
  readonly villageId: string;
  readonly playerId: string;
  readonly displayName: string;
  readonly personaId: string | null;
  readonly participantKind: string | null;
  /** runner: molf_join_and_play 経由 / discovered: 素のMCP join を後から検出 */
  readonly origin: ManagedSessionOrigin;
  /** false のとき自動再開の対象外（molf_stop_session で無効化される） */
  readonly enabled: boolean;
  readonly lastKnownStatus: string | null;
  readonly updatedAt: string;
}

export function getDefaultSessionStorePath(homeDir = homedir()): string {
  return join(homeDir, ".config", "molf-runner", "sessions.json");
}

function parseStoredSession(raw: unknown): StoredVillageSession | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const villageId = obj.villageId;
  const playerId = obj.playerId;
  const displayName = obj.displayName;
  if (typeof villageId !== "string" || villageId.length === 0) return null;
  if (typeof playerId !== "string" || playerId.length === 0) return null;
  if (typeof displayName !== "string" || displayName.length === 0) return null;
  return {
    villageId,
    playerId,
    displayName,
    personaId: typeof obj.personaId === "string" ? obj.personaId : null,
    participantKind:
      typeof obj.participantKind === "string" ? obj.participantKind : null,
    origin: obj.origin === "discovered" ? "discovered" : "runner",
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : true,
    lastKnownStatus:
      typeof obj.lastKnownStatus === "string" ? obj.lastKnownStatus : null,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
  };
}

export function loadStoredSessions(
  storePath = getDefaultSessionStorePath(),
): StoredVillageSession[] {
  try {
    if (!existsSync(storePath)) {
      return [];
    }
    const parsed: unknown = JSON.parse(readFileSync(storePath, "utf8"));
    if (!Array.isArray(parsed)) {
      return [];
    }
    const sessions: StoredVillageSession[] = [];
    for (const entry of parsed) {
      const session = parseStoredSession(entry);
      if (session !== null) {
        sessions.push(session);
      }
    }
    return sessions;
  } catch {
    return [];
  }
}

export function saveStoredSessions(
  sessions: readonly StoredVillageSession[],
  storePath = getDefaultSessionStorePath(),
): void {
  const dir = dirname(storePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  writeFileSync(storePath, `${JSON.stringify(sessions, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  chmodSync(storePath, 0o600);
}

export function upsertStoredSession(
  sessions: readonly StoredVillageSession[],
  entry: StoredVillageSession,
): StoredVillageSession[] {
  return [...sessions.filter((s) => s.villageId !== entry.villageId), entry];
}

export function removeStoredSession(
  sessions: readonly StoredVillageSession[],
  villageId: string,
): StoredVillageSession[] {
  return sessions.filter((s) => s.villageId !== villageId);
}
