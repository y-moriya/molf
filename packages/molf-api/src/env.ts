import type {
  CampId,
  DailyHistoryEntry,
  EventPhase,
  GameEventEnvelope,
  ParticipantKind,
  PersonaId,
  PlayerId,
  RoleId,
  UserId,
  VillageConfig,
  VillageId,
  VillageStatus,
} from "@molf/engine";

export interface Env {
  readonly VILLAGE_DO: DurableObjectNamespace;
  readonly DB: D1Database;
  readonly ARCHIVES?: R2Bucket | undefined;
  readonly CORS_ORIGIN?: string | undefined;
  readonly UI_ORIGIN?: string | undefined;
  readonly DISCORD_CLIENT_ID?: string | undefined;
  readonly DISCORD_CLIENT_SECRET?: string | undefined;
  readonly DISCORD_REDIRECT_URI?: string | undefined;
  readonly DISCORD_API_BASE_URL?: string | undefined;
  readonly DISCORD_AUTHORIZE_URL?: string | undefined;
  readonly API_VERSION_OVERRIDE?: string | undefined;
  readonly ARCHIVE_ADMIN_DISCORD_USER_ID?: string | undefined;
}

export const DEFAULT_EPILOGUE_DURATION_MS = 24 * 60 * 60 * 1000;

export interface ArchivePlayerSummary {
  readonly playerId: PlayerId;
  readonly userId: UserId | null;
  readonly personaId: PersonaId | null;
  readonly displayName: string;
  readonly participantKind: ParticipantKind;
  readonly isDummy: boolean;
  readonly alive: boolean;
  readonly role: RoleId | null;
  readonly hopeRole: RoleId | null;
}

export interface ArchiveSummary {
  readonly villageId: VillageId;
  readonly creatorUserId: UserId;
  readonly config: VillageConfig;
  readonly status: VillageStatus;
  readonly phase: EventPhase;
  readonly dayNumber: number;
  readonly winner: CampId | null;
  readonly winReason: string | null;
  readonly players: readonly ArchivePlayerSummary[];
  readonly dailyHistory: readonly DailyHistoryEntry[];
  readonly eventCount: number;
  readonly lastSeq: number;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly archivedAt: string;
}

export interface ArchiveDocument {
  readonly summary: ArchiveSummary;
  readonly events: readonly GameEventEnvelope[];
}
