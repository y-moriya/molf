import type {
  CampId,
  DailyHistoryEntry,
  EventPhase,
  ParticipantKind,
  PersonaId,
  PlayerId,
  RoleId,
  UserId,
  VillageConfig,
  VillageId,
  VillageStatus,
} from "./types";

export interface VillageSummary {
  readonly id: string;
  readonly title: string;
  readonly status: VillageStatus;
  readonly playerCount: number;
  readonly maxPlayers: number;
  readonly createdBy: string;
  readonly r2Prefix: string | null;
  readonly createdAt: string;
  readonly archivedAt: string | null;
}

export interface JoinedVillageSummary extends VillageSummary {
  readonly playerId: string;
  readonly playerDisplayName?: string | undefined;
  readonly personaId?: string | null | undefined;
  readonly participantKind?: string | null | undefined;
}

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

export interface AuthUserSummary {
  readonly userId: string;
  readonly discordUserId: string | null;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly role: string;
  readonly authMethod: "discord_oauth" | "api_token";
  readonly isAdmin?: boolean | undefined;
}
