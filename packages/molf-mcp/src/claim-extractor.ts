import type {
  EventSeq,
  PlayerId,
  RoleId,
  SpeciesResult,
  TrustedSystemState,
  VisibleEvent,
} from "@molf/engine";

export interface StructuredRoleClaim {
  readonly seq: EventSeq;
  readonly dayNumber: number;
  readonly speakerId: PlayerId;
  readonly speakerName: string;
  readonly claimedRole: RoleId;
  readonly excerpt: string;
  readonly verified: false;
}

export interface StructuredClaimResult {
  readonly seq: EventSeq;
  readonly dayNumber: number;
  readonly speakerId: PlayerId;
  readonly speakerName: string;
  readonly claimedRole: "seer" | "medium";
  readonly targetPlayerId: PlayerId;
  readonly targetName: string;
  readonly species: SpeciesResult;
  readonly verified: false;
}

const UNTRUSTED_TAG_OPEN_OR_CLOSE = /<(\/?untrusted_player_message)/gi;
const SYSTEM_TAG_OPEN_OR_CLOSE = /<(\/?system)(?=[\s>]|$)/gi;

export function escapeUntrustedMessage(content: string): string {
  return content
    .replace(UNTRUSTED_TAG_OPEN_OR_CLOSE, "&lt;$1")
    .replace(SYSTEM_TAG_OPEN_OR_CLOSE, "&lt;$1");
}

export function makePlayerNameMap(
  players: TrustedSystemState["players"],
): ReadonlyMap<PlayerId, string> {
  const map = new Map<PlayerId, string>();
  for (const player of players) {
    map.set(player.playerId, player.displayName);
  }
  return map;
}

const CO_PREFILTER_PATTERN = /(?:CO|ＣＯ|カミングアウト)/i;

const ROLE_CLAIM_PATTERNS: readonly {
  readonly role: RoleId;
  readonly pattern: RegExp;
}[] = [
  {
    role: "seer",
    pattern:
      /(?:(?:真\s*)?(?:占い師|占い)\s*(?:CO|ＣＯ|カミングアウト)|(?:CO|ＣＯ|カミングアウト)\s*[:：]?\s*(?:真\s*)?(?:占い師|占い)|\b(?:seer|fortune(?:\s*teller)?)\s+co\b)/i,
  },
  {
    role: "medium",
    pattern:
      /(?:(?:真\s*)?(?:霊能者|霊能|霊媒師|霊媒)\s*(?:CO|ＣＯ|カミングアウト)|(?:CO|ＣＯ|カミングアウト)\s*[:：]?\s*(?:真\s*)?(?:霊能者|霊能|霊媒師|霊媒)|\bmedium\s+co\b)/i,
  },
  {
    role: "bodyguard",
    pattern:
      /(?:(?:真\s*)?(?:狩人|騎士)\s*(?:CO|ＣＯ|カミングアウト)|(?:CO|ＣＯ|カミングアウト)\s*[:：]?\s*(?:真\s*)?(?:狩人|騎士)|\b(?:bodyguard|hunter|knight)\s+co\b)/i,
  },
  {
    role: "werewolf",
    pattern:
      /(?:(?:人狼|狼)\s*(?:CO|ＣＯ|カミングアウト)|(?:CO|ＣＯ|カミングアウト)\s*[:：]?\s*(?:人狼|狼)|\bwerewolf\s+co\b)/i,
  },
  {
    role: "madman",
    pattern:
      /(?:狂人\s*(?:CO|ＣＯ|カミングアウト)|(?:CO|ＣＯ|カミングアウト)\s*[:：]?\s*狂人|\bmadman\s+co\b)/i,
  },
  {
    role: "villager",
    pattern:
      /(?:(?:素村|村人)\s*(?:CO|ＣＯ|カミングアウト)|(?:CO|ＣＯ|カミングアウト)\s*[:：]?\s*(?:素村|村人)|\bvillager\s+co\b)/i,
  },
];

function buildExcerpt(content: string, matchIndex: number): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  const maxLen = 120;
  if (normalized.length <= maxLen) {
    return escapeUntrustedMessage(normalized);
  }
  const start = Math.max(0, matchIndex - 20);
  const slice = normalized.slice(start, start + maxLen);
  const prefix = start > 0 ? "..." : "";
  const suffix = start + maxLen < normalized.length ? "..." : "";
  return escapeUntrustedMessage(`${prefix}${slice}${suffix}`);
}

const SENTENCE_SPLIT_PATTERN = /([。！？!?\n]+|(?<!\d)\.(?!\d))/;
const QUOTED_SPAN_PATTERN =
  /「[^」\n]*」|『[^』\n]*』|"[^"\n]*"|(?<!\w)'[^'\n]*'(?!\w)/g;
const SELF_SUBJECT_SUFFIX_PATTERN =
  /(?:私|わたし|わたくし|僕|ぼく|ボク|俺|おれ|自分|当方|こちら)(?:は|が|も|こそ|から)?\s*$|\b(?:i\s+am|i'm|i\s+will|i'll)\s+$/i;
const THIRD_PARTY_PREFIX_PATTERN =
  /(?<!真)の\s*$|(?:さん|くん|ちゃん|氏)(?:が|は|の|も|って)?\s*$|(?:'s|\b(?:a|an|the|their|his|her|that|this|any|another|no))\s+$/i;
const HYPOTHETICAL_OR_OTHER_INTRO_PATTERN =
  /(?:もし|仮に|誰かが|誰かの|誰か|他人が|他者の|他人の|みんなの|みんなが|対抗の|対抗が)/;
const POST_CLAIM_EXCLUSION_PATTERN =
  /^\s*(?:が|を|と|も|の|へ|に(?:つい|対し|関し|よ)|は(?!私|僕|俺|ボク|自分)|って|なんて|という|とか|など|なら|だったら|だとしたら|について|次第|待ち|希望|お願い|前提|軸|ベース|視点|結果|真偽|対抗|人数|出(?:る|た|て|ない|ます|揃)|ある|あり|ない|して(?:も|くれ|ほしい|いた|たら)|した(?:人|方|みたい|らしい|か)|する(?:なら|人|方|か|と)|か(?:な|も)?(?:$|\s|[、,])|ですか|ますか|でしょうか|[?？]|かもしれない|かも|っぽい|みたい|らしい|(?:は|を|も)?(?:し(?:ない|ません|なかった|なくて|ず)|でき(?:ない|ません)|じゃ(?:ない|ありません)|では(?:ない|ありません)|せず|なし)|\b(?:looks?|seems?|is\s+not|isn't)\b)/i;

function splitSentenceSpans(content: string): readonly {
  readonly raw: string;
  readonly endsWithQuestion: boolean;
}[] {
  const parts = content.split(SENTENCE_SPLIT_PATTERN);
  const spans: { readonly raw: string; readonly endsWithQuestion: boolean }[] =
    [];
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i] ?? "";
    if (raw.trim().length === 0) {
      continue;
    }
    const delimiter = parts[i + 1] ?? "";
    spans.push({
      raw,
      endsWithQuestion: /[?？]/.test(delimiter),
    });
  }
  return spans;
}

function maskQuotedSpans(sentence: string): string {
  return sentence.replace(QUOTED_SPAN_PATTERN, (match) =>
    " ".repeat(match.length),
  );
}

interface NamedPlayer {
  readonly playerId: PlayerId;
  readonly displayName: string;
}

function isThirdPartyOrTopicReference(
  maskedSentence: string,
  matchIndex: number,
  matchedLength: number,
  namedPlayers: readonly NamedPlayer[],
  speakerId: PlayerId,
): boolean {
  const before = maskedSentence.slice(0, matchIndex);
  const beforeClause = before.split(/[、,，;；]/).pop() ?? before;
  const after = maskedSentence.slice(matchIndex + matchedLength);

  if (POST_CLAIM_EXCLUSION_PATTERN.test(after)) {
    return true;
  }

  if (!SELF_SUBJECT_SUFFIX_PATTERN.test(beforeClause)) {
    if (
      THIRD_PARTY_PREFIX_PATTERN.test(beforeClause) ||
      HYPOTHETICAL_OR_OTHER_INTRO_PATTERN.test(beforeClause)
    ) {
      return true;
    }
    for (const player of namedPlayers) {
      if (
        player.playerId !== speakerId &&
        beforeClause.includes(player.displayName)
      ) {
        return true;
      }
    }
  }

  return false;
}

export function extractRoleClaims(
  events: readonly VisibleEvent[],
  players: TrustedSystemState["players"],
  playerNameMap?: ReadonlyMap<PlayerId, string>,
): readonly StructuredRoleClaim[] {
  const names = playerNameMap ?? makePlayerNameMap(players);
  const namedPlayers: NamedPlayer[] = [];
  for (const player of players) {
    if (player.displayName.length >= 2) {
      namedPlayers.push({
        playerId: player.playerId,
        displayName: player.displayName,
      });
    }
  }
  const claims: StructuredRoleClaim[] = [];

  for (const event of events) {
    if (event.payload.kind !== "speech_public") {
      continue;
    }
    const { speakerId, content } = event.payload;
    if (!CO_PREFILTER_PATTERN.test(content)) {
      continue;
    }
    const speakerName = names.get(speakerId) ?? speakerId;

    const matchedRolesForEvent = new Set<RoleId>();

    for (const span of splitSentenceSpans(content)) {
      if (span.endsWithQuestion) {
        continue;
      }
      const maskedSentence = maskQuotedSpans(span.raw);

      for (const { role, pattern } of ROLE_CLAIM_PATTERNS) {
        if (matchedRolesForEvent.has(role)) {
          continue;
        }
        const match = pattern.exec(maskedSentence);
        if (match === null) {
          continue;
        }
        if (
          isThirdPartyOrTopicReference(
            maskedSentence,
            match.index,
            match[0].length,
            namedPlayers,
            speakerId,
          )
        ) {
          continue;
        }
        matchedRolesForEvent.add(role);
        claims.push({
          seq: event.seq,
          dayNumber: event.dayNumber,
          speakerId,
          speakerName,
          claimedRole: role,
          excerpt: buildExcerpt(span.raw, match.index),
          verified: false,
        });
      }
    }
  }

  return claims;
}

const CLAIM_RESULT_HYPOTHETICAL_OR_QUESTION_PATTERN =
  /(?:なら|だったら|だとしたら|だったらいい|かどうか|もし|仮に|か\s*$|[?？]|話だと|軸に|と言っていた|らしい|みたい|とのこと|そう(?:です)?ね)/;
const WHITE_RESULT_PATTERN =
  /(?:白(?:判定|確|出し)?|人間(?:判定)?|村人陣営|was\s+human|not\s+werewolf)/i;
const BLACK_RESULT_PATTERN =
  /(?:黒(?:判定|確|出し)?|人狼(?:判定)?|狼(?:判定)?|was\s+werewolf)/i;

export function extractClaimedResults(
  events: readonly VisibleEvent[],
  players: TrustedSystemState["players"],
  claims: readonly StructuredRoleClaim[],
  playerNameMap?: ReadonlyMap<PlayerId, string>,
): readonly StructuredClaimResult[] {
  const names = playerNameMap ?? makePlayerNameMap(players);
  const claimedRoleBySpeaker = new Map<PlayerId, "seer" | "medium">();
  const firstClaimSeqBySpeaker = new Map<PlayerId, number>();
  for (const claim of claims) {
    if (claim.claimedRole === "seer" || claim.claimedRole === "medium") {
      claimedRoleBySpeaker.set(claim.speakerId, claim.claimedRole);
      if (!firstClaimSeqBySpeaker.has(claim.speakerId)) {
        firstClaimSeqBySpeaker.set(claim.speakerId, claim.seq);
      }
    }
  }
  if (claimedRoleBySpeaker.size === 0) {
    return [];
  }

  const results: StructuredClaimResult[] = [];
  for (const event of events) {
    if (event.payload.kind !== "speech_public") {
      continue;
    }
    const speakerId = event.payload.speakerId;
    const claimedRole = claimedRoleBySpeaker.get(speakerId);
    if (claimedRole === undefined) {
      continue;
    }
    const firstClaimSeq = firstClaimSeqBySpeaker.get(speakerId);
    if (firstClaimSeq !== undefined && event.seq < firstClaimSeq) {
      continue;
    }

    const speakerName = names.get(speakerId) ?? speakerId;
    for (const span of splitSentenceSpans(event.payload.content)) {
      if (span.endsWithQuestion) {
        continue;
      }
      const masked = maskQuotedSpans(span.raw);
      if (CLAIM_RESULT_HYPOTHETICAL_OR_QUESTION_PATTERN.test(masked)) {
        continue;
      }

      let species: SpeciesResult | null = null;
      if (BLACK_RESULT_PATTERN.test(masked)) {
        species = "werewolf";
      } else if (WHITE_RESULT_PATTERN.test(masked)) {
        species = "human";
      }
      if (species === null) {
        continue;
      }

      for (const candidate of players) {
        if (candidate.playerId === speakerId) {
          continue;
        }
        const matchedByName =
          candidate.displayName.length >= 2 &&
          masked.includes(candidate.displayName);
        const matchedById = masked.includes(candidate.playerId);
        if (!matchedByName && !matchedById) {
          continue;
        }
        results.push({
          seq: event.seq,
          dayNumber: event.dayNumber,
          speakerId,
          speakerName,
          claimedRole,
          targetPlayerId: candidate.playerId,
          targetName: candidate.displayName,
          species,
          verified: false,
        });
      }
    }
  }

  return results;
}
