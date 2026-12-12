import type {
  AuthUser,
  NightActionKind,
  ParticipantKind,
  PlayerId,
  RoleId,
  TrustedSystemState,
  VillageStatus,
} from "./types";

export const VILLAGE_STATUS_FILTERS: readonly {
  readonly value: "all" | "active" | VillageStatus;
  readonly label: string;
}[] = [
  { value: "active", label: "アクティブ" },
  { value: "all", label: "すべて" },
  { value: "recruiting", label: "募集中" },
  { value: "playing", label: "進行中" },
  { value: "epilogue", label: "エピローグ" },
  { value: "archived", label: "アーカイブ" },
];

export const DEFAULT_VILLAGE_COMPOSITION: Readonly<Record<RoleId, number>> = {
  villager: 3,
  werewolf: 1,
  madman: 1,
  seer: 1,
  medium: 1,
  bodyguard: 1,
};

export const ROLE_EDITOR_ORDER: readonly RoleId[] = [
  "villager",
  "werewolf",
  "seer",
  "medium",
  "bodyguard",
  "madman",
];

export function validateVillageSettings(input: {
  readonly daySec: number;
  readonly voteSec: number;
  readonly nightSec: number;
  readonly composition: Readonly<Record<RoleId, number>>;
  readonly participantCount: number;
}): { readonly totalSeats: number; readonly warning: string | null } {
  const { daySec, voteSec, nightSec, composition, participantCount } = input;
  const totalSeats = ROLE_EDITOR_ORDER.reduce(
    (sum, role) => sum + (composition[role] ?? 0),
    0,
  );
  if (!(daySec >= 1) || !(voteSec >= 1) || !(nightSec >= 1)) {
    return { totalSeats, warning: "時間は1秒以上で入力してください。" };
  }
  if (composition.werewolf < 1) {
    return { totalSeats, warning: "人狼は1人以上必要です。" };
  }
  if (composition.villager < 1) {
    return { totalSeats, warning: "村人は1人以上必要です。" };
  }
  if (totalSeats < 2 * composition.werewolf + 2) {
    return {
      totalSeats,
      warning: `合計は人狼の2倍+2（${2 * composition.werewolf + 2}名）以上必要です。`,
    };
  }
  if (totalSeats < participantCount) {
    return {
      totalSeats,
      warning: `現在の参加者（${participantCount}名）より少ない配役には設定できません。`,
    };
  }
  return { totalSeats, warning: null };
}

export function resolvePlayerVisuals(
  state: TrustedSystemState | null,
  userAvatars: Readonly<Record<string, string>>,
  user: AuthUser | null,
  playerId: PlayerId | string | null | undefined,
): {
  readonly avatarUrl: string | null;
  readonly participantKind: ParticipantKind | null;
} {
  if (state === null || playerId === undefined || playerId === null) {
    return { avatarUrl: null, participantKind: null };
  }
  const player = state.players.find((p) => p.playerId === playerId);
  if (player === undefined) {
    return { avatarUrl: null, participantKind: null };
  }
  const isSelf = player.playerId === state.you.playerId;
  const disclosedUserAvatar =
    userAvatars[player.playerId] ??
    (player.userId !== null ? (userAvatars[player.userId] ?? null) : null);
  const avatarUrl =
    disclosedUserAvatar ?? (isSelf ? (user?.avatarUrl ?? null) : null);
  return {
    avatarUrl,
    participantKind: player.participantKind ?? null,
  };
}

export function selectVoteTargets(
  state: TrustedSystemState | null,
): readonly TrustedSystemState["players"][number][] {
  if (state === null) {
    return [];
  }
  return state.players.filter(
    (p) => p.alive && p.playerId !== state.you.playerId,
  );
}

export function selectNightActionTargets(
  state: TrustedSystemState | null,
  nightActionKind: NightActionKind | null,
): readonly TrustedSystemState["players"][number][] {
  if (state === null || nightActionKind === null) {
    return [];
  }
  const wolfMates = new Set(state.you.wolfMateIds);
  return state.players.filter((p) => {
    if (!p.alive || p.playerId === state.you.playerId) {
      return false;
    }
    if (nightActionKind === "attack" && wolfMates.has(p.playerId)) {
      return false;
    }
    return true;
  });
}
