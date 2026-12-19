import { getTotalSeats } from "@molf/engine";
import {
  formatPersonaName,
  formatPhaseBannerTitle,
  formatVisibleEvent,
  ROLE_LABELS,
} from "../format";
import type { PlayerId, TrustedSystemState, VisibleEvent } from "../types";
import type { PlayerVisuals } from "../village-helpers";
import type {
  LogFilter,
  MobileUiMode,
  MvMessage,
  MvParticipant,
} from "./types";

function cleanSpeakerName(stateName: string): string {
  return stateName.replace(/\s*\([^)]*\)\s*$/, "");
}

export function deriveMobileUiMode(
  state: TrustedSystemState | null,
): MobileUiMode {
  if (state === null) return "playing";
  if (state.status === "recruiting") return "recruiting";
  if (
    state.status === "epilogue" ||
    state.status === "archived" ||
    state.status === "abandoned"
  ) {
    return "ended";
  }
  return "playing";
}

export function deriveMobilePhaseMeta(
  state: TrustedSystemState | null,
  events: readonly VisibleEvent[],
  villageId: string,
) {
  const phaseEndsAtIso = state !== null ? state.phaseEndsAt : null;
  const phaseDurationMs =
    state === null || state.status !== "playing"
      ? null
      : state.phase === "day"
        ? state.config.dayDurationMs
        : state.phase === "vote"
          ? state.config.voteDurationMs
          : state.phase === "night"
            ? state.config.nightDurationMs
            : null;
  const dayNumber = state?.dayNumber ?? 0;
  const phaseShort =
    state?.status === "epilogue"
      ? "エピローグ"
      : state?.status === "archived"
        ? "アーカイブ"
        : state?.status === "abandoned"
          ? "廃村"
          : state?.phase === "night"
            ? "夜"
            : state?.phase === "vote"
              ? "投票"
              : state?.status === "recruiting"
                ? "募集"
                : "昼";
  const createdEvent = events.find((e) => e.payload.kind === "village_created");
  const villageTitle =
    createdEvent !== undefined &&
    createdEvent.payload.kind === "village_created"
      ? createdEvent.payload.name
      : (state?.villageId ?? villageId);
  const isEndedStatus =
    state?.status === "epilogue" ||
    state?.status === "archived" ||
    state?.status === "abandoned";
  const phaseLabel =
    state !== null && isEndedStatus
      ? formatPhaseBannerTitle(state)
      : state?.phase === "night"
        ? "夜の行動"
        : state?.phase === "vote"
          ? "投票受付中"
          : state?.status === "recruiting"
            ? "参加者募集中"
            : "昼の議論";
  const logAppBarTitle =
    state !== null && state.status !== "playing"
      ? `${formatPhaseBannerTitle(state)}｜${villageTitle}`
      : `${dayNumber}日目・${phaseShort}｜${villageTitle}`;

  return {
    phaseEndsAtIso,
    phaseDurationMs,
    dayNumber,
    phaseShort,
    createdEvent,
    villageTitle,
    isEndedStatus,
    phaseLabel,
    logAppBarTitle,
  };
}

export function buildMobileMessages(params: {
  readonly players: TrustedSystemState["players"] | null;
  readonly events: readonly VisibleEvent[];
  readonly playerNameMap: ReadonlyMap<PlayerId, string>;
  readonly resolvePlayerVisuals: (
    playerId: PlayerId | undefined,
  ) => PlayerVisuals;
  readonly selfPlayerId: PlayerId | null;
}): readonly MvMessage[] {
  const { players, events, playerNameMap, resolvePlayerVisuals, selfPlayerId } =
    params;
  if (players === null) return [];
  return events.flatMap((ev): readonly MvMessage[] => {
    const item = formatVisibleEvent(ev, null, playerNameMap);
    if (item.category === "secret") return [];
    const time = item.formattedTime;
    if (item.category === "speech") {
      const name = cleanSpeakerName(item.speakerName ?? "");
      const suffix =
        item.channel === "monologue"
          ? "・独り言"
          : item.channel === "wolf"
            ? "・囁き"
            : item.channel === "grave"
              ? "・霊界"
              : "";
      const visual = resolvePlayerVisuals(item.speakerId);
      return [
        {
          id: `seq-${item.seq}`,
          dayNumber: item.dayNumber,
          kind: item.channel ?? "public",
          speakerId: item.speakerId ?? null,
          speakerName: name,
          avatarUrl: visual.avatarUrl,
          participantKind: visual.participantKind,
          title:
            time.length > 0
              ? `${name}${suffix}（${time}）`
              : `${name}${suffix}`,
          body: item.body,
          icon:
            item.speakerId !== null && item.speakerId === selfPlayerId
              ? "face"
              : "person",
        },
      ];
    }
    return [
      {
        id: `seq-${item.seq}`,
        dayNumber: item.dayNumber,
        kind: "system",
        speakerId: null,
        speakerName: null,
        avatarUrl: null,
        participantKind: null,
        title: time.length > 0 ? `${item.title}（${time}）` : item.title,
        body: item.body,
        icon: "campaign",
      },
    ];
  });
}

export function buildMobileParticipants(params: {
  readonly state: TrustedSystemState | null;
  readonly events: readonly VisibleEvent[];
  readonly personaNames: Readonly<Record<string, string>>;
  readonly resolvePlayerVisuals: (
    playerId: PlayerId | undefined,
  ) => PlayerVisuals;
}): readonly MvParticipant[] {
  const { state, events, personaNames, resolvePlayerVisuals } = params;
  if (state === null) return [];
  const counts = new Map<string, number>();
  const coById = new Map<string, string>();
  for (const ev of events) {
    const p = ev.payload;
    if (
      p.kind === "speech_public" ||
      p.kind === "speech_monologue" ||
      p.kind === "speech_wolf" ||
      p.kind === "speech_grave"
    ) {
      counts.set(p.speakerId, (counts.get(p.speakerId) ?? 0) + 1);
      if (p.kind === "speech_public") {
        const m = p.content.match(
          /(占い師|霊能者|狩人|人狼|狂人|村人)\s*CO|COします|占い師CO|霊能者CO/,
        );
        if (m !== null && !coById.has(p.speakerId)) {
          coById.set(p.speakerId, `${m[1] ?? "役職"}CO`);
        }
      }
    }
  }
  const selfPlayerId = state.you.playerId;
  return state.players.map((pl) => {
    const isSelf = pl.playerId === selfPlayerId;
    const co = coById.get(pl.playerId) ?? null;
    const count = counts.get(pl.playerId) ?? 0;
    const roleLabel =
      pl.role !== null
        ? ROLE_LABELS[pl.role]
        : (co ?? (pl.alive ? "未CO" : ""));
    const personaLabel = formatPersonaName(state.status, pl, personaNames);
    const sub = `${
      pl.alive
        ? `生存・${isSelf && pl.role !== null ? ROLE_LABELS[pl.role] : roleLabel}｜発言 ${count}`
        : `死亡｜発言 ${count}`
    }${personaLabel !== null ? `｜人格: ${personaLabel}` : ""}`;
    const visual = resolvePlayerVisuals(pl.playerId);
    return {
      id: pl.playerId,
      name: pl.displayName,
      alive: pl.alive,
      sub,
      icon: !pl.alive ? "person_off" : isSelf ? "face" : "person",
      isSelf,
      co,
      speechCount: count,
      avatarUrl: visual.avatarUrl,
      participantKind: visual.participantKind,
    };
  });
}

export function countParticipantStats(participants: readonly MvParticipant[]): {
  readonly aliveCount: number;
  readonly deadCount: number;
  readonly coCount: number;
} {
  let aliveCount = 0;
  let coCount = 0;
  for (const p of participants) {
    if (p.alive) aliveCount += 1;
    if (p.co !== null) coCount += 1;
  }
  return {
    aliveCount,
    deadCount: participants.length - aliveCount,
    coCount,
  };
}

export function filterMobileMessages(params: {
  readonly messages: readonly MvMessage[];
  readonly participants: readonly MvParticipant[];
  readonly logFilter: LogFilter;
  readonly speakerFilterId: string | null;
  readonly dayFilter: number | null;
  readonly searchQuery: string;
}): readonly MvMessage[] {
  const {
    messages,
    participants,
    logFilter,
    speakerFilterId,
    dayFilter,
    searchQuery,
  } = params;
  const aliveIds = new Set(
    participants.filter((p) => p.alive).map((p) => p.id),
  );
  const q = searchQuery.trim();
  return messages.filter((msg) => {
    if (dayFilter !== null && msg.dayNumber !== dayFilter) return false;
    if (speakerFilterId !== null && msg.speakerId !== speakerFilterId)
      return false;
    if (q.length > 0 && !msg.body.includes(q) && !msg.title.includes(q))
      return false;
    if (logFilter === "system") return msg.kind === "system";
    if (logFilter === "monologue") return msg.kind === "monologue";
    if (logFilter === "alive")
      return (
        msg.kind === "public" &&
        (msg.speakerId === null || aliveIds.has(msg.speakerId))
      );
    return true;
  });
}

export function formatMobileRulesSummary(params: {
  readonly state: TrustedSystemState | null;
  readonly createdEvent: VisibleEvent | undefined;
  readonly participantCount: number;
}): string {
  const { state, createdEvent, participantCount } = params;
  const liveComp = state?.config.roleComposition;
  if (liveComp !== undefined) {
    return `${getTotalSeats(liveComp)}人村・配役（狼${liveComp.werewolf} 占${liveComp.seer} 霊${liveComp.medium} 狩${liveComp.bodyguard} 狂${liveComp.madman} 村${liveComp.villager}）`;
  }
  if (
    createdEvent !== undefined &&
    createdEvent.payload.kind === "village_created"
  ) {
    const c = createdEvent.payload.roleComposition;
    return `${createdEvent.payload.maxPlayers}人村・配役（狼${c.werewolf} 占${c.seer} 霊${c.medium} 狩${c.bodyguard} 狂${c.madman} 村${c.villager}）`;
  }
  return `${participantCount}人村`;
}
