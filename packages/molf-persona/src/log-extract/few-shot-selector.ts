import {
  type FewShotExample,
  PERSONA_LIMITS,
  SITUATION_TAGS,
  type SituationTag,
} from "../types";
import {
  ANCHOR_PATTERN,
  FOCUS_AXIS_DEFS,
  type NormalizedLogEntry,
  truncateText,
} from "./corpus-metrics";

const ROLE_TERM_RE = /(人狼|占い|霊能|狩人|狂人|白|黒)/;
const BULLET_CHAR_RE = /[■●・◆▼]/;
const QUESTION_MARK_RE = /[？?]/;
const GREETING_PREFIX_RE =
  /^[\s　]*(おはよう|おやすみ|こんにちは|こんばんは|よろしく|おつかれ|お疲れ|ただいま)/;
const LAUGHTER_RE = /[wｗ]{3,}/;

interface ScoredEntry {
  readonly entry: NormalizedLogEntry;
  readonly score: number;
}

export function scoreSampleForSituation(
  entry: NormalizedLogEntry,
  tag: SituationTag,
): number {
  const text = entry.anonymized;
  let score = 0;

  if (text.length >= 35 && text.length <= 145) {
    score += 4;
  } else if (text.length >= 22 && text.length <= 185) {
    score += 2;
  } else if (text.length < 18) {
    score -= 4;
  }

  let domainHits = 0;
  for (const def of FOCUS_AXIS_DEFS) {
    if (def.regex.test(text)) {
      domainHits += 1;
    }
  }
  score += Math.min(domainHits, 3) * 3;
  if (ROLE_TERM_RE.test(text)) {
    score += 2;
  }

  if (ANCHOR_PATTERN.test(text) || BULLET_CHAR_RE.test(text)) {
    score += 2;
  }
  if (
    (tag === "earlyDay" || tag === "midDay" || tag === "underSuspicion") &&
    QUESTION_MARK_RE.test(text)
  ) {
    score += 1;
  }

  const isDayOrAction = tag !== "prologue" && tag !== "epilogue";
  const hasGreetingOrLaughterOnly =
    domainHits === 0 &&
    (GREETING_PREFIX_RE.test(text) || LAUGHTER_RE.test(text));
  if (isDayOrAction && hasGreetingOrLaughterOnly) {
    score -= 5;
  }

  return score;
}

function getOrComputeScore(
  entry: NormalizedLogEntry,
  tag: SituationTag,
  cache?: Map<NormalizedLogEntry, Map<SituationTag, number>>,
): number {
  if (cache === undefined) {
    return scoreSampleForSituation(entry, tag);
  }
  let byTag = cache.get(entry);
  if (byTag === undefined) {
    byTag = new Map<SituationTag, number>();
    cache.set(entry, byTag);
  }
  const existing = byTag.get(tag);
  if (existing !== undefined) {
    return existing;
  }
  const computed = scoreSampleForSituation(entry, tag);
  byTag.set(tag, computed);
  return computed;
}

function selectRankedDiverseScored(
  entries: readonly NormalizedLogEntry[],
  tag: SituationTag,
  limit: number,
  excludedUtterances?: ReadonlySet<string>,
  scoreCache?: Map<NormalizedLogEntry, Map<SituationTag, number>>,
): ScoredEntry[] {
  const scored: ScoredEntry[] = [];
  for (const entry of entries) {
    if (excludedUtterances?.has(entry.anonymized)) {
      continue;
    }
    scored.push({
      entry,
      score: getOrComputeScore(entry, tag, scoreCache),
    });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return b.entry.anonymized.length - a.entry.anonymized.length;
  });

  const selected: ScoredEntry[] = [];
  const seenText = new Set<string>();
  const usedVillages = new Set<string>();

  for (const item of scored) {
    if (selected.length >= limit) {
      break;
    }
    if (
      seenText.has(item.entry.anonymized) ||
      usedVillages.has(item.entry.villageUrl)
    ) {
      continue;
    }
    selected.push(item);
    seenText.add(item.entry.anonymized);
    usedVillages.add(item.entry.villageUrl);
  }

  for (const item of scored) {
    if (selected.length >= limit) {
      break;
    }
    if (seenText.has(item.entry.anonymized)) {
      continue;
    }
    selected.push(item);
    seenText.add(item.entry.anonymized);
  }

  return selected;
}

export function buildAnonymizedSamplesBySituation(
  entriesBySituation: Readonly<
    Record<SituationTag, readonly NormalizedLogEntry[]>
  >,
  scoreCache: Map<NormalizedLogEntry, Map<SituationTag, number>>,
): Record<SituationTag, string[]> {
  const result: Record<SituationTag, string[]> = {
    prologue: [],
    earlyDay: [],
    midDay: [],
    lateDay: [],
    underSuspicion: [],
    voteDecision: [],
    nightAction: [],
    wolfWhisper: [],
    epilogue: [],
  };
  for (const tag of SITUATION_TAGS) {
    result[tag] = selectRankedDiverseScored(
      entriesBySituation[tag],
      tag,
      24,
      undefined,
      scoreCache,
    ).map((item) => item.entry.anonymized);
  }
  return result;
}

export function selectFewShotExamples(options: {
  readonly normalizedEntries: readonly NormalizedLogEntry[];
  readonly entriesBySituation: Readonly<
    Record<SituationTag, readonly NormalizedLogEntry[]>
  >;
  readonly minLen: number;
  readonly maxLen: number;
  readonly scoreCache: Map<NormalizedLogEntry, Map<SituationTag, number>>;
}): FewShotExample[] {
  const { normalizedEntries, entriesBySituation, minLen, maxLen, scoreCache } =
    options;
  const fewShotExamples: FewShotExample[] = [];
  let totalFewShotChars = 0;

  const usedFewShotUtterances = new Set<string>();
  const usedFewShotVillages = new Set<string>();

  for (const tag of SITUATION_TAGS) {
    if (fewShotExamples.length >= PERSONA_LIMITS.fewShotExamplesMaxCount) {
      break;
    }
    const candidates = selectRankedDiverseScored(
      entriesBySituation[tag].filter(
        (e) => e.anonymized.length >= 15 && e.anonymized.length <= 220,
      ),
      tag,
      6,
      usedFewShotUtterances,
      scoreCache,
    );
    const topScore = candidates[0]?.score ?? 0;
    const minDiversityScore = Math.max(4, topScore - 4);
    const chosenEntry =
      candidates.find(
        (item) =>
          !usedFewShotVillages.has(item.entry.villageUrl) &&
          item.score >= minDiversityScore,
      )?.entry ??
      candidates[0]?.entry ??
      selectRankedDiverseScored(
        entriesBySituation[tag],
        tag,
        1,
        usedFewShotUtterances,
        scoreCache,
      )[0]?.entry;
    if (chosenEntry === undefined) {
      continue;
    }
    usedFewShotUtterances.add(chosenEntry.anonymized);
    usedFewShotVillages.add(chosenEntry.villageUrl);
    const utterance = truncateText(
      chosenEntry.anonymized,
      Math.min(200, PERSONA_LIMITS.fewShotUtteranceMax),
    );
    if (
      totalFewShotChars + utterance.length >
      PERSONA_LIMITS.fewShotTotalUtteranceCharsMax
    ) {
      continue;
    }
    fewShotExamples.push({
      situation: tag,
      context: truncateText(
        `実ログ由来（${tag}）`,
        PERSONA_LIMITS.fewShotContextMax,
      ),
      utterance,
      note: truncateText(
        `P25=${minLen}〜P75=${maxLen}字の文体参考`,
        PERSONA_LIMITS.fewShotNoteMax,
      ),
    });
    totalFewShotChars += utterance.length;
  }

  const supplementalPool = normalizedEntries.filter(
    (e) =>
      e.anonymized.length >= 25 &&
      e.anonymized.length <= 180 &&
      !usedFewShotUtterances.has(e.anonymized) &&
      getOrComputeScore(e, e.situation, scoreCache) >= 2,
  );
  const supplemental = selectRankedDiverseScored(
    supplementalPool,
    "midDay",
    PERSONA_LIMITS.fewShotExamplesMaxCount,
    usedFewShotUtterances,
    scoreCache,
  );
  for (const item of supplemental) {
    if (fewShotExamples.length >= PERSONA_LIMITS.fewShotExamplesMaxCount) {
      break;
    }
    const { entry } = item;
    if (
      totalFewShotChars + entry.anonymized.length >
      PERSONA_LIMITS.fewShotTotalUtteranceCharsMax
    ) {
      break;
    }
    usedFewShotUtterances.add(entry.anonymized);
    fewShotExamples.push({
      situation: entry.situation,
      context: truncateText(
        `追加参考（${entry.situation}）`,
        PERSONA_LIMITS.fewShotContextMax,
      ),
      utterance: entry.anonymized,
    });
    totalFewShotChars += entry.anonymized.length;
  }

  return fewShotExamples;
}
