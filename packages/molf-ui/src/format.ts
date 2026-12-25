import { ROLE_IDS, ROLE_LABELS } from "@molf/engine";
import type {
  CampId,
  NightActionKind,
  ParticipantKind,
  PlayerId,
  RoleId,
  SpeechChannel,
  TrustedSystemState,
  VillageStatus,
  VisibleEvent,
} from "./types";

export { ROLE_LABELS };

export const STATUS_LABELS: Readonly<Record<VillageStatus, string>> = {
  recruiting: "募集中",
  playing: "進行中",
  epilogue: "エピローグ",
  archived: "アーカイブ済み",
  abandoned: "廃村",
};

export const PHASE_LABELS: Readonly<Record<string, string>> = {
  recruiting: "募集待ち",
  night: "夜フェーズ",
  day: "昼フェーズ（議論）",
  vote: "投票フェーズ",
  epilogue: "エピローグ（全公開）",
};

export const CHANNEL_LABELS: Readonly<Record<SpeechChannel, string>> = {
  public: "公開発言",
  wolf: "人狼の囁き",
  monologue: "独り言",
  grave: "霊界チャット",
};

export const NIGHT_ACTION_LABELS: Readonly<Record<NightActionKind, string>> = {
  fortune: "占い先を指定",
  guard: "護衛先を指定",
  attack: "襲撃先を指定",
};

export const PARTICIPANT_KIND_LABELS: Readonly<
  Record<ParticipantKind, string>
> = {
  human: "人間",
  ai_agent: "AI",
  bot: "Bot",
  npc: "NPC",
};

export function isPersonaDisclosed(status: VillageStatus): boolean {
  return status === "epilogue" || status === "archived";
}

export function formatEventClock(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

export function formatEventTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return "";
  }
  return formatEventClock(new Date(ms));
}

export function formatRoleLabel(role: RoleId | null): string {
  if (role === null) {
    return "非公開";
  }
  return ROLE_LABELS[role];
}

export function formatDurationJa(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins === 0) {
    return `${secs}秒`;
  }
  return secs === 0 ? `${mins}分` : `${mins}分${secs}秒`;
}

export interface VillageSettingsView {
  readonly capacity: number;
  readonly dayLabel: string;
  readonly voteLabel: string;
  readonly nightLabel: string;
  readonly openVoteLabel: string;
  readonly composition: readonly {
    readonly role: RoleId;
    readonly label: string;
    readonly count: number;
  }[];
}

const PERSONA_NAME_FALLBACKS: Readonly<Record<string, string>> = {
  "vanilla-standard-01": "Vanilla（標準）",
  "log-euro-01": "ゆーろ",
  "log-gimlet-01": "牛男爵",
  "log-00doll-01": "00doll",
  "log-aice-01": "AICE",
  "log-gemini-01": "gemini",
  "log-huma-01": "huma",
  "log-mitsuhashi-01": "三橋",
  "log-yuu-01": "幽",
  "log-ann-01": "ann",
};

export function formatPersonaName(
  status: VillageStatus,
  player: TrustedSystemState["players"][number],
  personaNames: Readonly<Record<string, string>>,
): string | null {
  if (!isPersonaDisclosed(status)) {
    return null;
  }
  const personaId = player.personaId;
  if (personaId !== undefined && personaId !== null && personaId.length > 0) {
    return (
      personaNames[personaId] ?? PERSONA_NAME_FALLBACKS[personaId] ?? personaId
    );
  }
  if (player.participantKind === "ai_agent") {
    return PERSONA_NAME_FALLBACKS["vanilla-standard-01"] ?? null;
  }
  return null;
}

export function formatVillageSettings(
  state: TrustedSystemState,
): VillageSettingsView {
  const composition = ROLE_IDS.map((role) => ({
    role,
    label: ROLE_LABELS[role],
    count: state.config.roleComposition[role] ?? 0,
  }));
  return {
    capacity: composition.reduce((sum, row) => sum + row.count, 0),
    dayLabel: formatDurationJa(state.config.dayDurationMs),
    voteLabel: formatDurationJa(state.config.voteDurationMs),
    nightLabel: formatDurationJa(state.config.nightDurationMs),
    openVoteLabel: state.config.openVote ? "公開投票あり" : "無記名投票",
    composition,
  };
}

export function formatCampLabel(camp: CampId): string {
  return camp === "werewolf" ? "人狼陣営" : "村人陣営";
}

export function formatSpeciesLabel(species: "human" | "werewolf"): string {
  return species === "werewolf" ? "人狼（黒）" : "人間（白）";
}

export function formatPhaseBannerTitle(state: TrustedSystemState): string {
  if (state.status === "recruiting") {
    return "募集中（開始待ち）";
  }
  if (state.status === "epilogue") {
    return `エピローグ（Day ${state.dayNumber} で決着）`;
  }
  if (state.status === "archived") {
    return `アーカイブ済み（全ログ公開）`;
  }
  if (state.status === "abandoned") {
    return "廃村（終了）";
  }
  const phaseLabel = PHASE_LABELS[state.phase] ?? state.phase;
  return `Day ${state.dayNumber} / ${phaseLabel}`;
}

export function formatRemainingTime(
  phaseEndsAt: string | null,
  nowMs: number,
): string {
  if (phaseEndsAt === null) {
    return "--:--";
  }
  const endMs = Date.parse(phaseEndsAt);
  if (!Number.isFinite(endMs)) {
    return "--:--";
  }
  const diffSec = Math.max(0, Math.ceil((endMs - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface ActionGuide {
  readonly badge: string;
  readonly headline: string;
  readonly urgency: "action" | "waiting" | "spectator" | "ended";
  readonly allowedChannels: readonly SpeechChannel[];
  readonly canVote: boolean;
  readonly alreadyVoted: boolean;
  readonly nightActionKind: NightActionKind | null;
  readonly alreadyActedNight: boolean;
  readonly canJoin: boolean;
  readonly canLeave: boolean;
  readonly canStart: boolean;
}

export function deriveActionGuide(
  state: TrustedSystemState | null,
  isLoggedIn: boolean,
  isAdmin = false,
): ActionGuide {
  if (state === null) {
    return {
      badge: "読込中",
      headline: "村の状態を読み込んでいます。",
      urgency: "waiting",
      allowedChannels: [],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: null,
      alreadyActedNight: false,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  const selfPlayer =
    state.you.playerId !== null
      ? (state.players.find((p) => p.playerId === state.you.playerId) ?? null)
      : null;

  if (state.status === "recruiting") {
    if (!isLoggedIn) {
      return {
        badge: "観戦中（未ログイン）",
        headline:
          "参加するには右上の「Discordでログイン」から認証してください。",
        urgency: "spectator",
        allowedChannels: [],
        canVote: false,
        alreadyVoted: false,
        nightActionKind: null,
        alreadyActedNight: false,
        canJoin: false,
        canLeave: false,
        canStart: false,
      };
    }
    const totalSeats = Object.values(state.config.roleComposition).reduce(
      (sum, count) => sum + count,
      0,
    );
    if (selfPlayer === null && isAdmin && state.players.length >= totalSeats) {
      return {
        badge: "開始待ち（管理者）",
        headline: "全員揃っています。管理者としてこの村を開始できます。",
        urgency: "waiting",
        allowedChannels: [],
        canVote: false,
        alreadyVoted: false,
        nightActionKind: null,
        alreadyActedNight: false,
        canJoin: false,
        canLeave: false,
        canStart: true,
      };
    }
    if (selfPlayer === null) {
      return {
        badge: "参加可能",
        headline: "表示名を入力してこの村へ参加してください。",
        urgency: "action",
        allowedChannels: [],
        canVote: false,
        alreadyVoted: false,
        nightActionKind: null,
        alreadyActedNight: false,
        canJoin: true,
        canLeave: false,
        canStart: false,
      };
    }
    return {
      badge: "参加済み（開始待ち）",
      headline:
        "他プレイヤーの参加を待っています。全員揃ったらゲームを開始できます。待つ間は公開チャットで発言できます。",
      urgency: "waiting",
      allowedChannels: ["public"],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: null,
      alreadyActedNight: false,
      canJoin: false,
      canLeave: true,
      canStart: true,
    };
  }

  if (state.status === "epilogue" || state.status === "archived") {
    return {
      badge: state.status === "archived" ? "アーカイブ" : "終局（全公開）",
      headline:
        "ゲームが終了しました。人狼の囁き・霊界・独り言・役職配役を含む全ログを確認および再生できます。",
      urgency: "ended",
      allowedChannels:
        state.status === "epilogue" && selfPlayer !== null ? ["public"] : [],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: null,
      alreadyActedNight: false,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  if (state.status === "abandoned") {
    return {
      badge: "廃村",
      headline: "この村は開始前または進行中に解散・終了しました。",
      urgency: "ended",
      allowedChannels: [],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: null,
      alreadyActedNight: false,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  if (selfPlayer === null) {
    return {
      badge: "観戦中",
      headline:
        "観戦モードで閲覧中です（進行中の秘匿情報や各プレイヤーの役職は非表示です）。",
      urgency: "spectator",
      allowedChannels: [],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: null,
      alreadyActedNight: false,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  if (!selfPlayer.alive) {
    return {
      badge: "死亡（霊界）",
      headline:
        "あなたはすでに死亡しています。霊界チャットでのみ発言できます（生存者の秘匿情報は終局まで非公開です）。",
      urgency: "waiting",
      allowedChannels: ["grave"],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: null,
      alreadyActedNight: false,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  if (state.phase === "day") {
    return {
      badge: "あなたのターン（議論）",
      headline:
        "昼の議論フェーズです。公開チャットで発言し、投票候補を相談してください。",
      urgency: "action",
      allowedChannels: ["public", "monologue"],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: null,
      alreadyActedNight: false,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  if (state.phase === "vote") {
    const alreadyVoted = selfPlayer.voted === true;
    return {
      badge: alreadyVoted ? "投票済み" : "要行動：投票",
      headline: alreadyVoted
        ? "投票を送信済みです。締切前なら投票先を変更できます（全員投票で進行します）。"
        : "投票フェーズです。処刑したいプレイヤーを1名選んで投票してください。",
      urgency: alreadyVoted ? "waiting" : "action",
      allowedChannels: ["monologue"],
      canVote: true,
      alreadyVoted,
      nightActionKind: null,
      alreadyActedNight: false,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  // Night phase (alive)
  const role = state.you.role;
  const alreadyActedNight = selfPlayer.acted === true;

  if (role === "seer") {
    return {
      badge: alreadyActedNight ? "占い済み" : "要行動：占い",
      headline: alreadyActedNight
        ? "今夜の占い先を送信済みです。夜明けまでお待ちください。"
        : "夜フェーズです。今夜占うプレイヤーを1名選んで送信してください。",
      urgency: alreadyActedNight ? "waiting" : "action",
      allowedChannels: ["monologue"],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: "fortune",
      alreadyActedNight,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  if (role === "bodyguard") {
    if (state.dayNumber <= 1) {
      return {
        badge: "夜（初日待機）",
        headline:
          "初日夜は護衛を行えません（ダミー襲撃）。夜明けまでお待ちください。",
        urgency: "waiting",
        allowedChannels: ["monologue"],
        canVote: false,
        alreadyVoted: false,
        nightActionKind: null,
        alreadyActedNight: false,
        canJoin: false,
        canLeave: false,
        canStart: false,
      };
    }
    return {
      badge: alreadyActedNight ? "護衛設定済み" : "要行動：護衛",
      headline: alreadyActedNight
        ? "今夜の護衛先を送信済みです。夜明けまでお待ちください。"
        : "夜フェーズです。今夜護衛するプレイヤーを1名選んで送信してください。",
      urgency: alreadyActedNight ? "waiting" : "action",
      allowedChannels: ["monologue"],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: "guard",
      alreadyActedNight,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  if (role === "werewolf") {
    if (state.dayNumber <= 1) {
      return {
        badge: "夜（人狼囁き可）",
        headline:
          "初日夜はダミーが自動襲撃されます。人狼チャットで作戦相談が可能です。",
        urgency: "waiting",
        allowedChannels: ["wolf", "monologue"],
        canVote: false,
        alreadyVoted: false,
        nightActionKind: null,
        alreadyActedNight: false,
        canJoin: false,
        canLeave: false,
        canStart: false,
      };
    }
    return {
      badge: alreadyActedNight ? "襲撃先設定済み" : "要行動：襲撃",
      headline: alreadyActedNight
        ? "今夜の襲撃先を設定済みです。人狼チャットで相談できます。"
        : "夜フェーズです。今夜襲撃するプレイヤーを1名選んでください（人狼チャット可）。",
      urgency: alreadyActedNight ? "waiting" : "action",
      allowedChannels: ["wolf", "monologue"],
      canVote: false,
      alreadyVoted: false,
      nightActionKind: "attack",
      alreadyActedNight,
      canJoin: false,
      canLeave: false,
      canStart: false,
    };
  }

  return {
    badge: "夜（待機中）",
    headline: "夜フェーズが進行中です。夜明けまでお待ちください。",
    urgency: "waiting",
    allowedChannels: ["monologue"],
    canVote: false,
    alreadyVoted: false,
    nightActionKind: null,
    alreadyActedNight: false,
    canJoin: false,
    canLeave: false,
    canStart: false,
  };
}

export interface VoteTalliedRow {
  readonly targetId: PlayerId;
  readonly targetLabel: string;
  readonly count: number;
  readonly voters: readonly string[];
  readonly isTop: boolean;
}

export interface VoteTalliedTableData {
  readonly dayNumber: number;
  readonly totalVotes: number;
  readonly openVote: boolean;
  readonly rows: readonly VoteTalliedRow[];
}

export interface RenderedEventItem {
  readonly seq: number;
  readonly occurredAt: string;
  readonly formattedTime: string;
  readonly dayNumber: number;
  readonly category: "speech" | "system" | "secret";
  readonly channel?: SpeechChannel | undefined;
  readonly speakerId?: PlayerId | undefined;
  readonly speakerName?: string | undefined;
  readonly title: string;
  readonly body: string;
  readonly voteTable?: VoteTalliedTableData | undefined;
  readonly systemMessage?: boolean | undefined;
}

const formattedEventCache = new WeakMap<
  VisibleEvent,
  {
    readonly mapRef: ReadonlyMap<PlayerId, string>;
    readonly item: RenderedEventItem;
  }
>();

export function buildPlayerNameMap(
  players: TrustedSystemState["players"] | null | undefined,
): ReadonlyMap<PlayerId, string> {
  const map = new Map<PlayerId, string>();
  if (players == null) {
    return map;
  }
  for (const player of players) {
    map.set(player.playerId, `${player.displayName} (${player.playerId})`);
  }
  return map;
}

export function formatPlayerNameWithId(
  state: TrustedSystemState | null,
  playerId: PlayerId,
  playerNameMap?: ReadonlyMap<PlayerId, string>,
): string {
  const mapped = playerNameMap?.get(playerId);
  if (mapped !== undefined) {
    return mapped;
  }
  const found = state?.players.find((p) => p.playerId === playerId);
  return found !== undefined ? `${found.displayName} (${playerId})` : playerId;
}

function findPlayerName(
  state: TrustedSystemState | null,
  playerId: PlayerId,
  playerNameMap?: ReadonlyMap<PlayerId, string>,
): string {
  return formatPlayerNameWithId(state, playerId, playerNameMap);
}

export function formatVisibleEvent(
  event: VisibleEvent,
  state: TrustedSystemState | null,
  playerNameMap?: ReadonlyMap<PlayerId, string>,
): RenderedEventItem {
  if (state === null && playerNameMap !== undefined) {
    const cached = formattedEventCache.get(event);
    if (cached !== undefined && cached.mapRef === playerNameMap) {
      return cached.item;
    }
  }

  const item = computeFormattedEvent(event, state, playerNameMap);
  if (state === null && playerNameMap !== undefined) {
    formattedEventCache.set(event, { mapRef: playerNameMap, item });
  }
  return item;
}

function computeFormattedEvent(
  event: VisibleEvent,
  state: TrustedSystemState | null,
  playerNameMap?: ReadonlyMap<PlayerId, string>,
): RenderedEventItem {
  const p = event.payload;
  const base = {
    seq: event.seq,
    occurredAt: event.occurredAt,
    formattedTime: formatEventTime(event.occurredAt),
    dayNumber: event.dayNumber,
  };

  switch (p.kind) {
    case "speech_public":
    case "speech_wolf":
    case "speech_monologue":
    case "speech_grave": {
      const channel: SpeechChannel =
        p.kind === "speech_public"
          ? "public"
          : p.kind === "speech_wolf"
            ? "wolf"
            : p.kind === "speech_monologue"
              ? "monologue"
              : "grave";
      const speakerName = findPlayerName(state, p.speakerId, playerNameMap);
      return {
        ...base,
        category: "speech",
        channel,
        speakerId: p.speakerId,
        speakerName,
        title: `${speakerName} · ${CHANNEL_LABELS[channel]}`,
        body: p.content,
      };
    }
    case "village_created":
      return {
        ...base,
        category: "system",
        title: "村が作成されました",
        body: `村名「${p.name}」（定員 ${p.maxPlayers} 名）`,
      };
    case "village_settings_updated": {
      const totalSeats = Object.values(p.roleComposition).reduce(
        (sum, count) => sum + count,
        0,
      );
      return {
        ...base,
        category: "system",
        title: "村の設定が変更されました",
        body: `定員 ${totalSeats} 名・投票の公開：${p.openVote ? "公開" : "非公開"}`,
      };
    }
    case "player_joined":
      return {
        ...base,
        category: "system",
        title: "参加",
        body: `${p.displayName} (${p.playerId}) が入村しました`,
      };
    case "player_left":
      return {
        ...base,
        category: "system",
        title: "退出",
        body: `${findPlayerName(state, p.playerId, playerNameMap)} が退出しました (${p.reason})`,
      };
    case "game_started":
      return {
        ...base,
        category: "system",
        title: "ゲーム開始",
        body: `${p.participants.length} 名でゲームを開始しました。初日夜へ進みます。`,
      };
    case "phase_changed":
      return {
        ...base,
        category: "system",
        title: "フェーズ遷移",
        body: `Day ${p.dayNumber}: ${PHASE_LABELS[p.toPhase] ?? p.toPhase} へ移行しました`,
      };
    case "game_ended":
      return {
        ...base,
        category: "system",
        title: `ゲーム決着: ${formatCampLabel(p.winner)}の勝利`,
        body: p.reason,
      };
    case "vote_tallied": {
      const votersByTarget = new Map<PlayerId, string[]>();
      for (const b of p.ballots) {
        const list = votersByTarget.get(b.targetPlayerId) ?? [];
        list.push(findPlayerName(state, b.voterPlayerId, playerNameMap));
        votersByTarget.set(b.targetPlayerId, list);
      }
      const sortedCounts = [...p.counts].sort((a, b) => b.count - a.count);
      const topCount = sortedCounts[0]?.count ?? 0;
      const rows: VoteTalliedRow[] = sortedCounts.map((c) => ({
        targetId: c.targetPlayerId,
        targetLabel: findPlayerName(state, c.targetPlayerId, playerNameMap),
        count: c.count,
        voters: votersByTarget.get(c.targetPlayerId) ?? [],
        isTop: c.count === topCount && topCount > 0,
      }));
      const totalVotes = sortedCounts.reduce((acc, c) => acc + c.count, 0);
      const summary = sortedCounts
        .map(
          (c) =>
            `${findPlayerName(state, c.targetPlayerId, playerNameMap)}: ${c.count}票`,
        )
        .join(" / ");
      return {
        ...base,
        category: "system",
        title: `開票結果 (Day ${event.dayNumber})`,
        body: summary || "投票なし",
        voteTable: {
          dayNumber: event.dayNumber,
          totalVotes,
          openVote: p.ballots.length > 0,
          rows,
        },
      };
    }
    case "player_executed":
      return {
        ...base,
        category: "system",
        title: "処刑確定",
        body: `${findPlayerName(state, p.playerId, playerNameMap)} が処刑されました。`,
      };
    case "player_sudden_death":
      return {
        ...base,
        category: "system",
        title: "突然死",
        body: `${findPlayerName(state, p.playerId, playerNameMap)} が突然死しました (${p.reason})。`,
      };
    case "night_victims_revealed":
      return {
        ...base,
        category: "system",
        title: "夜明けの犠牲者",
        body:
          p.victimPlayerIds.length > 0
            ? `${p.victimPlayerIds.map((id) => findPlayerName(state, id, playerNameMap)).join("、")} が無残な姿で発見されました。`
            : "今夜の犠牲者はいませんでした。",
      };
    case "day_digest": {
      const execLabel =
        p.executedPlayerId !== null
          ? findPlayerName(state, p.executedPlayerId, playerNameMap)
          : "なし";
      const vicLabel =
        p.victimPlayerIds.length > 0
          ? p.victimPlayerIds
              .map((id) => findPlayerName(state, id, playerNameMap))
              .join("、")
          : "なし";
      return {
        ...base,
        category: "system",
        title: `Day ${p.dayNumber} ダイジェスト`,
        body: `処刑: ${execLabel} / 襲撃犠牲: ${vicLabel} / 残り生存 ${p.alivePlayerIds.length} 名`,
      };
    }
    case "role_assigned":
      return {
        ...base,
        category: "secret",
        title: "役職通知",
        body: `${findPlayerName(state, p.playerId, playerNameMap)} の役職は「${ROLE_LABELS[p.role]}」です。`,
      };
    case "wolf_roster_revealed":
      return {
        ...base,
        category: "secret",
        title: "人狼陣営の確認",
        body: `人狼: ${p.wolfPlayerIds.map((id) => findPlayerName(state, id, playerNameMap)).join("、")}`,
      };
    case "fortune_result":
      return {
        ...base,
        category: "secret",
        title: "占い結果",
        body: `${findPlayerName(state, p.seerPlayerId, playerNameMap)} の占い: ${findPlayerName(state, p.targetPlayerId, playerNameMap)} は ${formatSpeciesLabel(p.result)}`,
      };
    case "medium_result":
      return {
        ...base,
        category: "secret",
        title: "霊能結果",
        body: `${findPlayerName(state, p.mediumPlayerId, playerNameMap)} の霊能: ${findPlayerName(state, p.executedPlayerId, playerNameMap)} は ${formatSpeciesLabel(p.result)}`,
      };
    case "guard_submitted":
      return {
        ...base,
        category: "secret",
        title: "護衛指定",
        body: `${findPlayerName(state, p.bodyguardPlayerId, playerNameMap)} が ${findPlayerName(state, p.targetPlayerId, playerNameMap)} を護衛指定しました。`,
      };
    case "night_action_submitted":
      return {
        ...base,
        category: "secret",
        title: "夜行動受理",
        body: `${findPlayerName(state, p.actorPlayerId, playerNameMap)} が ${NIGHT_ACTION_LABELS[p.actionKind]} → ${findPlayerName(state, p.targetPlayerId, playerNameMap)}`,
      };
    case "vote_submitted":
      return {
        ...base,
        category: "secret",
        title: "投票受付",
        body: `${findPlayerName(state, p.voterPlayerId, playerNameMap)} → ${findPlayerName(state, p.targetPlayerId, playerNameMap)}`,
      };
    case "wolf_attack_selected":
      return {
        ...base,
        category: "secret",
        title: "襲撃候補選択",
        body: `${findPlayerName(state, p.selectedByPlayerId, playerNameMap)} が襲撃先に ${findPlayerName(state, p.targetPlayerId, playerNameMap)} を選択しました。`,
      };
    case "speech_wolf_howl":
      return {
        ...base,
        category: "system",
        title: "遠吠え",
        body: "どこからか人狼の遠吠えが聞こえた…。",
      };
    case "system_message":
      return {
        ...base,
        category: "system",
        title: p.title,
        body: p.body,
        systemMessage: true,
      };
  }
}
