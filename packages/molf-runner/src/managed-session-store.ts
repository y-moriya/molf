import {
  loadStoredSessions,
  type ManagedSessionOrigin,
  type StoredVillageSession,
  saveStoredSessions,
} from "./session-store";

export interface PersistSessionStatusInput {
  readonly villageId: string;
  readonly displayName: string;
  readonly personaId?: string | undefined;
  readonly participantKind?: "ai_agent" | "bot" | undefined;
  readonly origin: ManagedSessionOrigin;
}

export class ManagedSessionManager {
  private readonly persistedSessions = new Map<string, StoredVillageSession>();
  private cacheSeeded = false;
  readonly storePath: string;

  constructor(storePath: string) {
    this.storePath = storePath;
  }

  loadFromDisk(): StoredVillageSession[] {
    return loadStoredSessions(this.storePath);
  }

  private ensureCache(): void {
    if (this.cacheSeeded) {
      return;
    }
    for (const stored of loadStoredSessions(this.storePath)) {
      this.persistedSessions.set(stored.villageId, stored);
    }
    this.cacheSeeded = true;
  }

  private persistBestEffort(next: readonly StoredVillageSession[]): void {
    try {
      saveStoredSessions(next, this.storePath);
    } catch {
      // 記録の保存はベストエフォート（ドライバ自体は継続する）
    }
  }

  replaceAll(stored: readonly StoredVillageSession[]): void {
    this.persistedSessions.clear();
    for (const entry of stored) {
      this.persistedSessions.set(entry.villageId, entry);
    }
    this.cacheSeeded = true;
    this.persistBestEffort(stored);
  }

  persist(entry: StoredVillageSession): void {
    this.ensureCache();
    this.persistedSessions.set(entry.villageId, entry);
    this.persistBestEffort(Array.from(this.persistedSessions.values()));
  }

  remove(villageId: string): void {
    this.ensureCache();
    this.persistedSessions.delete(villageId);
    this.persistBestEffort(Array.from(this.persistedSessions.values()));
  }

  persistFromStatus(
    params: PersistSessionStatusInput,
    playerId: string | null,
  ): void {
    if (playerId === null || playerId.length === 0) {
      return;
    }
    this.ensureCache();
    const existing = this.persistedSessions.get(params.villageId);
    const nextPersonaId = params.personaId ?? existing?.personaId ?? null;
    const nextParticipantKind =
      params.participantKind ?? existing?.participantKind ?? null;
    const nextOrigin = existing?.origin ?? params.origin;
    const nextEnabled = existing?.enabled ?? true;
    const nextLastKnownStatus = existing?.lastKnownStatus ?? null;
    if (
      existing !== undefined &&
      existing.villageId === params.villageId &&
      existing.playerId === playerId &&
      existing.displayName === params.displayName &&
      existing.personaId === nextPersonaId &&
      existing.participantKind === nextParticipantKind &&
      existing.origin === nextOrigin &&
      existing.enabled === nextEnabled &&
      existing.lastKnownStatus === nextLastKnownStatus
    ) {
      return;
    }
    this.persist({
      villageId: params.villageId,
      playerId,
      displayName: params.displayName,
      personaId: nextPersonaId,
      participantKind: nextParticipantKind,
      origin: nextOrigin,
      enabled: nextEnabled,
      lastKnownStatus: nextLastKnownStatus,
      updatedAt: new Date().toISOString(),
    });
  }

  disableSession(villageId: string, stopPlayerId: string | null): void {
    this.ensureCache();
    const existing = this.persistedSessions.get(villageId);
    this.persist({
      villageId,
      playerId: existing?.playerId ?? stopPlayerId ?? "",
      displayName: existing?.displayName ?? "Muse-Player",
      personaId: existing?.personaId ?? null,
      participantKind: existing?.participantKind ?? null,
      origin: existing?.origin ?? "runner",
      enabled: false,
      lastKnownStatus: existing?.lastKnownStatus ?? null,
      updatedAt: new Date().toISOString(),
    });
  }
}
