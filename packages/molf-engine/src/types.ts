export type VillageId = string & { readonly __brand: "VillageId" };
export type PlayerId = string & { readonly __brand: "PlayerId" };
export type UserId = string & { readonly __brand: "UserId" };
export type PersonaId = string & { readonly __brand: "PersonaId" };

export type EventSeq = number & { readonly __brand: "EventSeq" };

export type ClientActionId = string & { readonly __brand: "ClientActionId" };

export function isNonEmptyIdentifier(value: string): boolean {
  if (value.length < 1 || value.length > 128) {
    return false;
  }
  if (value.trim() !== value) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return false;
    }
  }
  return true;
}

function isBrandedVillageId(value: string): value is VillageId {
  return isNonEmptyIdentifier(value);
}

function isBrandedPlayerId(value: string): value is PlayerId {
  return isNonEmptyIdentifier(value);
}

function isBrandedUserId(value: string): value is UserId {
  return isNonEmptyIdentifier(value);
}

function isBrandedPersonaId(value: string): value is PersonaId {
  return isNonEmptyIdentifier(value);
}

function isBrandedClientActionId(value: string): value is ClientActionId {
  return isNonEmptyIdentifier(value);
}

function isBrandedEventSeq(value: number): value is EventSeq {
  return Number.isSafeInteger(value) && value >= 1;
}

export function parseVillageId(raw: string): VillageId | null {
  return isBrandedVillageId(raw) ? raw : null;
}

export function parsePlayerId(raw: string): PlayerId | null {
  return isBrandedPlayerId(raw) ? raw : null;
}

export function parseUserId(raw: string): UserId | null {
  return isBrandedUserId(raw) ? raw : null;
}

export function parsePersonaId(raw: string): PersonaId | null {
  return isBrandedPersonaId(raw) ? raw : null;
}

export function parseClientActionId(raw: string): ClientActionId | null {
  return isBrandedClientActionId(raw) ? raw : null;
}

export function parseEventSeq(raw: number): EventSeq | null {
  return isBrandedEventSeq(raw) ? raw : null;
}

export function makePlayerId(index: number): PlayerId {
  if (!Number.isSafeInteger(index) || index < 0) {
    throw new RangeError(`Invalid player index: ${index}`);
  }
  const raw = `p_${String(index).padStart(2, "0")}`;
  const parsed = parsePlayerId(raw);
  if (parsed === null) {
    throw new RangeError(`Generated invalid PlayerId: ${raw}`);
  }
  return parsed;
}

export function makeEventSeq(seq: number): EventSeq {
  const parsed = parseEventSeq(seq);
  if (parsed === null) {
    throw new RangeError(`Invalid EventSeq: ${seq}`);
  }
  return parsed;
}

export const ROLE_IDS = [
  "villager",
  "werewolf",
  "madman",
  "seer",
  "medium",
  "bodyguard",
] as const;

export const PARTICIPANT_KINDS = ["human", "ai_agent", "bot", "npc"] as const;
export type ParticipantKind = (typeof PARTICIPANT_KINDS)[number];
export type JoinableParticipantKind = Exclude<ParticipantKind, "npc">;

export type RoleId = (typeof ROLE_IDS)[number];

export const CAMP_IDS = ["villager", "werewolf"] as const;
export type CampId = (typeof CAMP_IDS)[number];

export const SPECIES_RESULTS = ["human", "werewolf"] as const;
export type SpeciesResult = (typeof SPECIES_RESULTS)[number];

export const VILLAGE_STATUSES = [
  "recruiting",
  "playing",
  "epilogue",
  "archived",
  "abandoned",
] as const;
export type VillageStatus = (typeof VILLAGE_STATUSES)[number];

export const GAME_PHASES = ["night", "day", "vote"] as const;
export type GamePhase = (typeof GAME_PHASES)[number];

export const EVENT_PHASES = [...GAME_PHASES, "recruiting", "epilogue"] as const;
export type EventPhase = (typeof EVENT_PHASES)[number];

export const SPEECH_CHANNELS = [
  "public",
  "wolf",
  "monologue",
  "grave",
] as const;
export type SpeechChannel = (typeof SPEECH_CHANNELS)[number];

export const NIGHT_ACTION_KINDS = ["fortune", "guard", "attack"] as const;
export type NightActionKind = (typeof NIGHT_ACTION_KINDS)[number];

export interface Principal {
  readonly userId: UserId;
  readonly authMethod: "discord_oauth" | "api_token";
  readonly tokenId?: string | undefined;
  readonly defaultPersonaId?: string | null | undefined;
}

export type Viewer =
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "user"; readonly userId: UserId };

export type VisibilityScope =
  | { readonly kind: "public" }
  | { readonly kind: "player"; readonly playerId: PlayerId }
  | { readonly kind: "wolves" }
  | { readonly kind: "medium" }
  | { readonly kind: "dead" }
  | { readonly kind: "epilogue_only" };

export type GameEvent =
  | {
      readonly kind: "village_created";
      readonly name: string;
      readonly creatorUserId: UserId;
      readonly maxPlayers: number;
      readonly roleComposition: Readonly<Record<RoleId, number>>;
    }
  | {
      readonly kind: "village_settings_updated";
      readonly dayDurationMs: number;
      readonly voteDurationMs: number;
      readonly nightDurationMs: number;
      readonly openVote: boolean;
      readonly roleComposition: Readonly<Record<RoleId, number>>;
    }
  | {
      readonly kind: "player_joined";
      readonly playerId: PlayerId;
      readonly userId: UserId;
      readonly displayName: string;
      readonly participantKind: ParticipantKind;
    }
  | {
      readonly kind: "player_left";
      readonly playerId: PlayerId;
      readonly reason: "voluntary" | "kicked" | "abandoned";
    }
  | {
      readonly kind: "game_started";
      readonly participants: readonly {
        readonly playerId: PlayerId;
        readonly displayName: string;
      }[];
      readonly initialPhase: GamePhase;
      readonly phaseEndsAt: string;
    }
  | {
      readonly kind: "phase_changed";
      readonly fromPhase: GamePhase;
      readonly toPhase: GamePhase;
      readonly dayNumber: number;
      readonly phaseEndsAt: string;
    }
  | {
      readonly kind: "game_ended";
      readonly winner: CampId;
      readonly reason: string;
      readonly revealedRoles: readonly {
        readonly playerId: PlayerId;
        readonly role: RoleId;
        readonly alive: boolean;
      }[];
    }
  | {
      readonly kind: "speech_public";
      readonly speakerId: PlayerId;
      readonly content: string;
      readonly replyToSeq?: EventSeq | undefined;
    }
  | {
      readonly kind: "speech_wolf";
      readonly speakerId: PlayerId;
      readonly content: string;
      readonly replyToSeq?: EventSeq | undefined;
    }
  | {
      readonly kind: "speech_wolf_howl";
      readonly speakerId: PlayerId;
    }
  | {
      readonly kind: "speech_monologue";
      readonly speakerId: PlayerId;
      readonly content: string;
      readonly replyToSeq?: EventSeq | undefined;
    }
  | {
      readonly kind: "speech_grave";
      readonly speakerId: PlayerId;
      readonly content: string;
      readonly replyToSeq?: EventSeq | undefined;
    }
  | {
      readonly kind: "role_assigned";
      readonly playerId: PlayerId;
      readonly role: RoleId;
    }
  | {
      readonly kind: "wolf_roster_revealed";
      readonly wolfPlayerIds: readonly PlayerId[];
    }
  | {
      readonly kind: "fortune_result";
      readonly seerPlayerId: PlayerId;
      readonly targetPlayerId: PlayerId;
      readonly result: SpeciesResult;
    }
  | {
      readonly kind: "medium_result";
      readonly mediumPlayerId: PlayerId;
      readonly executedPlayerId: PlayerId;
      readonly result: SpeciesResult;
    }
  | {
      readonly kind: "guard_submitted";
      readonly bodyguardPlayerId: PlayerId;
      readonly targetPlayerId: PlayerId;
    }
  | {
      readonly kind: "night_action_submitted";
      readonly actorPlayerId: PlayerId;
      readonly actionKind: NightActionKind;
      readonly targetPlayerId: PlayerId;
    }
  | {
      readonly kind: "vote_submitted";
      readonly voterPlayerId: PlayerId;
      readonly targetPlayerId: PlayerId;
    }
  | {
      readonly kind: "vote_tallied";
      readonly counts: readonly {
        readonly targetPlayerId: PlayerId;
        readonly count: number;
      }[];
      readonly ballots: readonly {
        readonly voterPlayerId: PlayerId;
        readonly targetPlayerId: PlayerId;
      }[];
    }
  | {
      readonly kind: "player_executed";
      readonly playerId: PlayerId;
    }
  | {
      readonly kind: "player_sudden_death";
      readonly playerId: PlayerId;
      readonly reason: "inactivity" | "disconnect_timeout";
    }
  | {
      readonly kind: "night_victims_revealed";
      readonly victimPlayerIds: readonly PlayerId[];
    }
  | {
      readonly kind: "wolf_attack_selected";
      readonly selectedByPlayerId: PlayerId;
      readonly targetPlayerId: PlayerId;
    }
  | {
      readonly kind: "day_digest";
      readonly dayNumber: number;
      readonly executedPlayerId: PlayerId | null;
      readonly victimPlayerIds: readonly PlayerId[];
      readonly voteCounts: readonly {
        readonly targetPlayerId: PlayerId;
        readonly count: number;
      }[];
      readonly voteBallots: readonly {
        readonly voterPlayerId: PlayerId;
        readonly targetPlayerId: PlayerId;
      }[];
      readonly alivePlayerIds: readonly PlayerId[];
    }
  | {
      // 運営からのシステムメッセージ。プレイヤーは作成できず、内部経路でのみ追加される。
      readonly kind: "system_message";
      readonly messageId: string;
      readonly title: string;
      readonly body: string;
      readonly expiresAt: string | null;
    };

export interface GameEventEnvelope {
  readonly seq: EventSeq;
  readonly villageId: VillageId;
  readonly occurredAt: string;
  readonly phase: EventPhase;
  readonly dayNumber: number;
  readonly visibility: VisibilityScope;
  readonly payload: GameEvent;
}

export interface MaskedPlayerJoinedEvent {
  readonly kind: "player_joined";
  readonly playerId: PlayerId;
  readonly userId: UserId | null;
  readonly displayName: string;
  readonly participantKind: ParticipantKind | null;
}

export type VisibleGameEvent =
  | Exclude<GameEvent, { readonly kind: "player_joined" }>
  | MaskedPlayerJoinedEvent;

export interface VisibleEvent {
  readonly seq: EventSeq;
  readonly villageId: VillageId;
  readonly occurredAt: string;
  readonly phase: EventPhase;
  readonly dayNumber: number;
  readonly payload: VisibleGameEvent;
}

export interface DailyHistoryEntry {
  readonly dayNumber: number;
  readonly executedPlayerId: PlayerId | null;
  readonly victimPlayerIds: readonly PlayerId[];
}

export interface PrivateAbilityHistoryEntry {
  readonly dayNumber: number;
  readonly kind: "fortune" | "medium" | "guard";
  readonly targetPlayerId: PlayerId;
  readonly result?: SpeciesResult | undefined;
}

export interface AbilityHistoryRecord {
  readonly dayNumber: number;
  readonly actorPlayerId: PlayerId;
  readonly kind: "fortune" | "medium" | "guard";
  readonly targetPlayerId: PlayerId;
  readonly result?: SpeciesResult | undefined;
}

export interface LatestVoteTally {
  readonly dayNumber: number;
  readonly counts: readonly {
    readonly targetPlayerId: PlayerId;
    readonly count: number;
  }[];
  readonly ballots: readonly {
    readonly voterPlayerId: PlayerId;
    readonly targetPlayerId: PlayerId;
  }[];
}

export interface ApplyCommandOptions {
  readonly replyTargetEnvelope?: GameEventEnvelope | null | undefined;
}

export interface TrustedSystemState {
  readonly villageId: VillageId;
  // 村の作成者（開始前の設定変更UIの表示判定用。投影では常に埋まる）
  readonly creatorUserId?: UserId | undefined;
  readonly status: VillageStatus;
  readonly phase: EventPhase;
  readonly dayNumber: number;
  readonly phaseEndsAt: string | null;
  readonly you: {
    readonly playerId: PlayerId | null;
    readonly alive: boolean | null;
    readonly role: RoleId | null;
    readonly wolfMateIds: readonly PlayerId[];
    readonly dailySpeechCount?: number | undefined;
  };
  readonly players: readonly {
    readonly playerId: PlayerId;
    readonly displayName: string;
    readonly alive: boolean;
    readonly role: RoleId | null;
    readonly voted: boolean | null;
    readonly acted: boolean | null;
    readonly userId: UserId | null;
    readonly participantKind: ParticipantKind | null;
    // ベースにしているペルソナID（エピローグ/アーカイブ時のみ開示。それ以外は null）
    readonly personaId?: PersonaId | null | undefined;
  }[];
  // 村の設定は公開情報（配役編成・フェーズ時間・公開投票の有無）
  readonly config: {
    readonly roleComposition: Readonly<Record<RoleId, number>>;
    readonly dayDurationMs: number;
    readonly voteDurationMs: number;
    readonly nightDurationMs: number;
    readonly openVote: boolean;
  };
  readonly dailyHistory: readonly DailyHistoryEntry[];
  readonly privateAbilityHistory: readonly PrivateAbilityHistoryEntry[];
}

export const DEFAULT_VILLAGE_CONFIG_VALUES = {
  openVote: true,
  dummyDisplayName: "初日犠牲者",
  dayDurationMs: 300_000,
  voteDurationMs: 60_000,
  nightDurationMs: 60_000,
  speechCooldownMs: 5_000,
  maxSpeechLength: 300,
  maxDailySpeeches: 30,
} as const;

export interface VillageConfig {
  readonly name: string;
  readonly roleComposition: Readonly<Record<RoleId, number>>;
  readonly openVote: boolean;
  readonly dummyDisplayName: string;
  readonly dayDurationMs: number;
  readonly voteDurationMs: number;
  readonly nightDurationMs: number;
  readonly speechCooldownMs: number;
  readonly maxSpeechLength: number;
  readonly maxDailySpeeches: number;
}

export interface PlayerState {
  readonly playerId: PlayerId;
  readonly userId: UserId | null;
  readonly personaId: PersonaId | null;
  readonly displayName: string;
  readonly participantKind: ParticipantKind;
  readonly isDummy: boolean;
  readonly alive: boolean;
  readonly role: RoleId | null;
  readonly hopeRole: RoleId | null;
  readonly dailySpeechCount: number;
  readonly lastSpeechAtMs: number | null;
}

export interface SubmittedNightAction {
  readonly actionKind: NightActionKind;
  readonly targetPlayerId: PlayerId;
}

export interface ProcessedActionRecord {
  readonly fingerprint: string;
  readonly emittedEvents: readonly GameEventEnvelope[];
}

export interface VillageState {
  readonly villageId: VillageId;
  readonly creatorUserId: UserId;
  readonly config: VillageConfig;
  readonly status: VillageStatus;
  readonly phase: EventPhase;
  readonly dayNumber: number;
  readonly phaseEndsAtMs: number | null;
  readonly rngState: number;
  readonly nextSeq: number;
  readonly nextPlayerIndex: number;
  readonly players: readonly PlayerState[];
  readonly votes: Readonly<Record<PlayerId, PlayerId>>;
  readonly nightActions: Readonly<Record<PlayerId, SubmittedNightAction>>;
  readonly dailyHistory: readonly DailyHistoryEntry[];
  readonly events: readonly GameEventEnvelope[];
  readonly processedActions: Readonly<Record<string, ProcessedActionRecord>>;
  readonly abilityRecords?: readonly AbilityHistoryRecord[] | undefined;
  readonly latestVoteTally?: LatestVoteTally | undefined;
}

export type VillageCommand =
  | {
      readonly kind: "join_village";
      readonly clientActionId: ClientActionId;
      readonly actor: Principal;
      readonly displayName: string;
      readonly participantKind: JoinableParticipantKind;
      readonly personaId?: PersonaId | undefined;
      readonly hopeRole?: RoleId | undefined;
    }
  | {
      readonly kind: "leave_village";
      readonly clientActionId: ClientActionId;
      readonly actor: Principal;
    }
  | {
      readonly kind: "start_game";
      readonly clientActionId: ClientActionId;
      readonly actor: Principal;
      // API境界でのみ設定される。運営管理者による開始を許可する内部フラグ。
      readonly startedByAdmin?: boolean | undefined;
    }
  | {
      readonly kind: "update_village_settings";
      readonly clientActionId: ClientActionId;
      readonly actor: Principal;
      readonly dayDurationMs?: number | undefined;
      readonly voteDurationMs?: number | undefined;
      readonly nightDurationMs?: number | undefined;
      readonly openVote?: boolean | undefined;
      readonly roleComposition?: Readonly<Record<RoleId, number>> | undefined;
    }
  | {
      readonly kind: "post_speech";
      readonly clientActionId: ClientActionId;
      readonly actor: Principal;
      readonly channel: SpeechChannel;
      readonly content: string;
      readonly replyToSeq?: EventSeq | undefined;
    }
  | {
      readonly kind: "cast_vote";
      readonly clientActionId: ClientActionId;
      readonly actor: Principal;
      readonly targetPlayerId: PlayerId;
    }
  | {
      readonly kind: "submit_night_action";
      readonly clientActionId: ClientActionId;
      readonly actor: Principal;
      readonly actionKind: NightActionKind;
      readonly targetPlayerId: PlayerId;
    }
  | {
      readonly kind: "advance_phase";
      readonly clientActionId?: ClientActionId | undefined;
      readonly expectedPhase?: GamePhase | undefined;
      readonly expectedDayNumber?: number | undefined;
    }
  | {
      readonly kind: "close_epilogue";
      readonly clientActionId?: ClientActionId | undefined;
    }
  | {
      readonly kind: "abandon_village";
      readonly clientActionId?: ClientActionId | undefined;
      readonly actor: Principal | "system";
      readonly reason:
        | "creator_disbanded"
        | "recruiting_timeout"
        | "all_left"
        | "stalled";
    };

export const ERROR_CODES = [
  "UNAUTHORIZED",
  "FORBIDDEN_ROLE",
  "FORBIDDEN_PHASE",
  "RATE_LIMITED",
  "INVALID_TARGET",
  "CONFLICT_ACTION",
  "VILLAGE_FULL",
  "ALREADY_STARTED",
  "VALIDATION_ERROR",
  "NOT_FOUND",
  "VILLAGE_ENDED",
  "API_VERSION_MISMATCH",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly retryable: boolean;
  readonly details?: Readonly<Record<string, unknown>> | undefined;
}

export type EngineResult =
  | {
      readonly ok: true;
      readonly state: VillageState;
      readonly emittedEvents: readonly GameEventEnvelope[];
      readonly deduplicated: boolean;
    }
  | {
      readonly ok: false;
      readonly error: ApiError;
    };
