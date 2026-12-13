import type {
  CampId,
  EventPhase,
  EventSeq,
  GameEvent,
  NightActionKind,
  ParticipantKind,
  PersonaId,
  PlayerId,
  RoleId,
  SpeechChannel,
  TrustedSystemState,
  UserId,
  VillageId,
  VillageStatus,
  VisibleEvent,
} from "@molf/engine";

export type {
  CampId,
  EventPhase,
  EventSeq,
  GameEvent,
  NightActionKind,
  ParticipantKind,
  PersonaId,
  PlayerId,
  RoleId,
  SpeechChannel,
  TrustedSystemState,
  UserId,
  VillageId,
  VillageStatus,
  VisibleEvent,
};

// 村アーカイブ操作を許可する運営者のDiscordユーザーID（API側の認可と一致させる）
export const ARCHIVE_ADMIN_DISCORD_USER_ID = "278096992876494849";

// 村一覧の初期表示「アクティブ」に含めるステータス（廃村とアーカイブ済みを除く）
export const ACTIVE_VILLAGE_STATUSES: readonly VillageStatus[] = [
  "recruiting",
  "playing",
  "epilogue",
];

export interface AuthUser {
  readonly userId: string;
  readonly discordUserId: string | null;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly role: string;
  readonly authMethod: "discord_oauth" | "api_token";
}

export interface VillageIndexItem {
  readonly id: VillageId;
  readonly title: string;
  readonly status: VillageStatus;
  readonly playerCount: number;
  readonly maxPlayers: number;
  readonly createdBy: string;
  readonly r2Prefix: string | null;
  readonly createdAt: string;
  readonly archivedAt: string | null;
}

export interface VillageSnapshotResponse {
  readonly latestSeq: number;
  readonly hasMoreEvents: boolean;
  readonly nextAfterSeq?: number | undefined;
  readonly trustedSystemState: TrustedSystemState;
  readonly events: readonly VisibleEvent[];
  readonly userAvatars?: Readonly<Record<string, string>> | undefined;
  readonly personaNames?: Readonly<Record<string, string>> | undefined;
}

export interface ApiTokenMetadata {
  readonly id: string;
  readonly tokenPrefix: string;
  readonly name: string;
  readonly scope: string;
  readonly defaultPersonaId: string | null;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
  readonly createdAt: string;
}

export interface CreateApiTokenResponse {
  readonly token: string;
  readonly metadata: ApiTokenMetadata;
}

export type DeviceAuthCodeStatus =
  | "pending"
  | "consumed"
  | "expired"
  | "revoked";

export interface DeviceAuthCodeMetadata {
  readonly id: string;
  readonly codeHint: string;
  readonly tokenName: string;
  readonly defaultPersonaId: string | null;
  readonly expiresAt: string;
  readonly consumedAt: string | null;
  readonly revokedAt: string | null;
  readonly issuedTokenId: string | null;
  readonly createdAt: string;
  readonly status: DeviceAuthCodeStatus;
}

export interface CreateDeviceAuthCodeResponse {
  readonly code: string;
  readonly expiresInSeconds: number;
  readonly metadata: DeviceAuthCodeMetadata;
}

export interface SystemMessageInput {
  readonly scope: "all" | "village";
  readonly villageId?: string | undefined;
  readonly title: string;
  readonly body: string;
  readonly expiresAt?: string | null | undefined;
}

export interface SystemMessageRecipientPreview {
  readonly villageId: string;
  readonly title: string;
  readonly status: string;
  readonly deliverable: boolean;
}

export interface SystemMessagePreview {
  readonly scope: string;
  readonly villageId: string | null;
  readonly title: string;
  readonly expiresAt: string | null;
  readonly recipientCount: number;
  readonly recipients: readonly SystemMessageRecipientPreview[];
}

export interface SystemMessageDeliveryResult {
  readonly villageId: string;
  readonly status: string;
  readonly seq: number | null;
}

export interface SystemMessageCreateResult {
  readonly ok: boolean;
  readonly broadcastId: string;
  readonly scope: string;
  readonly villageId: string | null;
  readonly createdAt: string;
  readonly deliveredCount: number;
  readonly failedCount: number;
  readonly skippedCount: number;
  readonly deliveries: readonly SystemMessageDeliveryResult[];
}

export interface SystemBroadcastRecord {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly scope: string;
  readonly villageId: string | null;
  readonly expiresAt: string | null;
  readonly createdByUserId: string;
  readonly createdAt: string;
  readonly deliveries: readonly {
    readonly village_id: string;
    readonly event_seq: number | null;
    readonly status: string;
    readonly detail: string | null;
    readonly delivered_at: string;
  }[];
}

export interface VillageArchiveSummary {
  readonly villageId: VillageId;
  readonly winner: CampId | null;
  readonly winReason: string | null;
  readonly status: VillageStatus;
  readonly players: readonly {
    readonly playerId: PlayerId;
    readonly userId: UserId | null;
    readonly displayName: string;
    readonly participantKind: ParticipantKind;
    readonly isDummy: boolean;
    readonly alive: boolean;
    readonly role: RoleId | null;
  }[];
  readonly archivedAt: string;
}

export interface WsServerMessage {
  readonly type: "events" | "archived" | "error";
  readonly events?: readonly VisibleEvent[] | undefined;
  readonly latestSeq?: number | undefined;
  readonly userAvatars?: Readonly<Record<string, string>> | undefined;
  readonly trustedSystemState?: TrustedSystemState | undefined;
  readonly villageId?: VillageId | undefined;
  readonly archivedAt?: string | undefined;
  readonly message?: string | undefined;
}
