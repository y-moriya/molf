import {
  PERSONA_LIMITS,
  type PersonaDocument,
  type PersonaId,
  type RoleId,
  type RoleTendency,
  type SituationTag,
} from "../types";
import { parsePersonaDocument } from "../validation";
import {
  anonymizeUtterance,
  buildAnonymizationTokens,
  sanitizePersonaText,
} from "./anonymize";
import {
  clamp,
  classifySpeechSituation,
  computePercentile,
  type ExtractedStyleStats,
  type NormalizedLogEntry,
  summarizeTextCorpus,
  truncateText,
} from "./corpus-metrics";
import {
  buildAnonymizedSamplesBySituation,
  selectFewShotExamples,
} from "./few-shot-selector";
import {
  buildRoleProfile,
  buildRoleTendency,
  type RoleSpeechProfile,
} from "./role-profiler";
import type { ExtractedVillageLog } from "./types";

export interface BuildPersonaFromLogsInput {
  readonly id: PersonaId;
  readonly name: string;
  readonly targetPlayerId: string;
  readonly targetCharacterName: string;
  readonly logs: readonly ExtractedVillageLog[];
  readonly fetchedAt: string;
  readonly sourceIdentifier?: string | undefined;
  // 短期ログのように極端に短い発言が多い材料では、文体統計と例文が
  // 短文に寄る。この文字数未満の発言を統計・例文選定から除外する補正用。
  readonly minSpeechCharsForStyle?: number | undefined;
}

export interface BuildPersonaFromLogsResult {
  readonly persona: PersonaDocument;
  readonly stats: ExtractedStyleStats;
  readonly roleProfiles: Readonly<Record<RoleId, RoleSpeechProfile>>;
  readonly anonymizedSamplesBySituation: Readonly<
    Record<SituationTag, readonly string[]>
  >;
}

const DEFAULT_AI_NG_WORDS = [
  "AIとして",
  "言語モデルとして",
  "システム上",
  "建設的な議論",
  "多角的な視点",
  "総合的に判断すると",
  "一概には言えません",
  "おっしゃる通りです",
  "ご指摘ありがとうございます",
  "結論から言うと",
] as const;

export function buildPersonaFromExtractedLogs(
  input: BuildPersonaFromLogsInput,
): BuildPersonaFromLogsResult {
  const normalizedEntries: NormalizedLogEntry[] = [];

  const speechesByRole: Record<RoleId, number> = {
    villager: 0,
    werewolf: 0,
    madman: 0,
    seer: 0,
    medium: 0,
    bodyguard: 0,
  };
  const speechesBySituation: Record<SituationTag, number> = {
    prologue: 0,
    earlyDay: 0,
    midDay: 0,
    lateDay: 0,
    underSuspicion: 0,
    voteDecision: 0,
    nightAction: 0,
    wolfWhisper: 0,
    epilogue: 0,
  };
  const entriesBySituation: Record<SituationTag, NormalizedLogEntry[]> = {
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

  const minSpeechChars = input.minSpeechCharsForStyle ?? 0;
  for (const log of input.logs) {
    const precomputedTokens = buildAnonymizationTokens(
      log.otherParticipantNames,
    );
    for (const speech of log.speeches) {
      const anonymized = anonymizeUtterance(
        speech.content,
        log.otherParticipantNames,
        precomputedTokens,
      );
      if (anonymized.length === 0 || anonymized.length < minSpeechChars) {
        continue;
      }
      const situation = classifySpeechSituation(speech);
      const role = speech.roleHint ?? log.role;
      const entry: NormalizedLogEntry = {
        speech,
        villageUrl: log.villageUrl,
        anonymized,
        situation,
        role,
      };
      normalizedEntries.push(entry);
      entriesBySituation[situation].push(entry);
      speechesBySituation[situation] += 1;
      if (role !== null) {
        speechesByRole[role] += 1;
      }
    }
  }

  const scoreCache = new Map<NormalizedLogEntry, Map<SituationTag, number>>();
  const anonymizedSamplesBySituation = buildAnonymizedSamplesBySituation(
    entriesBySituation,
    scoreCache,
  );

  if (normalizedEntries.length === 0) {
    throw new Error(
      `Cannot build PersonaDocument: 0 speeches extracted for ${input.targetCharacterName}`,
    );
  }

  const lengths = normalizedEntries
    .map((e) => e.anonymized.length)
    .sort((a, b) => a - b);
  const totalChars = lengths.reduce((sum, n) => sum + n, 0);
  const avgChars = Math.round(totalChars / lengths.length);
  const rawP25 = computePercentile(lengths, 0.25);
  const rawP75 = computePercentile(lengths, 0.75);
  const minLen = clamp(rawP25, PERSONA_LIMITS.lengthRangeMin, 260);
  const maxLen = clamp(
    Math.max(rawP75, minLen + 40),
    minLen,
    PERSONA_LIMITS.lengthRangeMax,
  );

  const corpus = summarizeTextCorpus(
    normalizedEntries.map((e) => e.anonymized),
  );
  const {
    firstPersonCounts,
    endingCounts,
    catchphraseCounts,
    politeRatio,
    questionRatio,
    exclamationRatio,
    bulletRatio: bulletListRatio,
    sanCount,
  } = corpus;

  const topFirstPersons = [...firstPersonCounts.entries()]
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([token, count]) => ({ token, count }));

  const firstPerson = topFirstPersons[0]?.token ?? "私";

  const topSentenceEndings = [...endingCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([ending, count]) => ({ ending, count }));

  const sentenceEndings =
    topSentenceEndings.length > 0
      ? topSentenceEndings.map((e) => e.ending)
      : ["ですね", "かな", "かも", "と思います"];

  const topCatchphrases = [...catchphraseCounts.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([phrase, count]) => ({ phrase, count }));

  const toneDesc =
    politeRatio >= 0.65
      ? "落ち着いた敬体ベースで論理と感覚を整理する口調。"
      : politeRatio <= 0.35
        ? "フランクな常体ベースでテンポよくツッコミや整理を入れる口調。"
        : "状況に応じて敬体と常体を柔軟に混ぜる自然体な口調。";
  const toneExtras = [
    questionRatio >= 0.25 ? "相手への問いかけを多めに使う。" : "",
    bulletListRatio >= 0.08 ? "論点整理では箇条書き記号を交える。" : "",
  ]
    .filter((s) => s.length > 0)
    .join("");
  const tone = truncateText(`${toneDesc}${toneExtras}`, PERSONA_LIMITS.toneMax);

  const secondPersonStyle =
    sanCount >= Math.max(2, Math.floor(normalizedEntries.length * 0.08))
      ? "名前＋さん（状況により短縮名呼び）"
      : "名前呼びまたは文脈に応じた二人称";

  const observedPhrases = new Set(topCatchphrases.map((c) => c.phrase));
  const ngWords = DEFAULT_AI_NG_WORDS.filter((w) => !observedPhrases.has(w));

  const entriesForRole = (role: RoleId): NormalizedLogEntry[] =>
    normalizedEntries.filter((e) => e.role === role);

  const roleProfiles: Record<RoleId, RoleSpeechProfile> = {
    villager: buildRoleProfile(
      "villager",
      entriesForRole("villager"),
      avgChars,
      politeRatio,
    ),
    seer: buildRoleProfile(
      "seer",
      entriesForRole("seer"),
      avgChars,
      politeRatio,
    ),
    medium: buildRoleProfile(
      "medium",
      entriesForRole("medium"),
      avgChars,
      politeRatio,
    ),
    bodyguard: buildRoleProfile(
      "bodyguard",
      entriesForRole("bodyguard"),
      avgChars,
      politeRatio,
    ),
    werewolf: buildRoleProfile(
      "werewolf",
      entriesForRole("werewolf"),
      avgChars,
      politeRatio,
    ),
    madman: buildRoleProfile(
      "madman",
      entriesForRole("madman"),
      avgChars,
      politeRatio,
    ),
  };

  const baseline = { avgChars, politeRatio, questionRatio };
  const roleTendencies: Record<RoleId, RoleTendency> = {
    villager: buildRoleTendency(
      "villager",
      roleProfiles.villager,
      firstPerson,
      baseline,
    ),
    seer: buildRoleTendency("seer", roleProfiles.seer, firstPerson, baseline),
    medium: buildRoleTendency(
      "medium",
      roleProfiles.medium,
      firstPerson,
      baseline,
    ),
    bodyguard: buildRoleTendency(
      "bodyguard",
      roleProfiles.bodyguard,
      firstPerson,
      baseline,
    ),
    werewolf: buildRoleTendency(
      "werewolf",
      roleProfiles.werewolf,
      firstPerson,
      baseline,
    ),
    madman: buildRoleTendency(
      "madman",
      roleProfiles.madman,
      firstPerson,
      baseline,
    ),
  };

  const usedHeuristicSamples = new Set<string>();
  const pickHeuristicExample = (
    tag: SituationTag,
    fallback: string,
  ): string => {
    const list = anonymizedSamplesBySituation[tag];
    const sample =
      list.find(
        (s) =>
          s.length >= 18 && s.length <= 140 && !usedHeuristicSamples.has(s),
      ) ??
      list.find((s) => s.length >= 18 && s.length <= 140) ??
      list[0];
    if (sample !== undefined) {
      usedHeuristicSamples.add(sample);
    }
    if (sample === undefined) {
      return fallback;
    }
    return truncateText(
      `実ログ傾向(${speechesBySituation[tag]}件): ${fallback} 例「${sample}」`,
      PERSONA_LIMITS.situationHeuristicMax,
    );
  };

  const situationHeuristics: Record<SituationTag, string> = {
    prologue: pickHeuristicExample(
      "prologue",
      "軽く場の空気を掴む雑談や挨拶から入り、参加者の距離感を測る。",
    ),
    earlyDay: pickHeuristicExample(
      "earlyDay",
      "仮定を増やしすぎず、気になった発言や動きを1〜2点挙げて質問を投げる。",
    ),
    midDay: pickHeuristicExample(
      "midDay",
      "CO状況と投票・発言の噛み合わせを整理し、違和感の残る位置を比較する。",
    ),
    lateDay: pickHeuristicExample(
      "lateDay",
      "残存人狼数と吊り余裕を数え、誰を吊るべきか端的な根拠を示す。",
    ),
    underSuspicion: pickHeuristicExample(
      "underSuspicion",
      "感情的に反発しすぎず、指摘箇所への自分の見解と他候補をセットで返す。",
    ),
    voteDecision: pickHeuristicExample(
      "voteDecision",
      "その日の議論で最も矛盾や違和感の残った対象を選び、投票理由を一言添える。",
    ),
    nightAction: pickHeuristicExample(
      "nightAction",
      "翌日の盤面が最も整理しやすくなる位置を冷静に選んで能力を行使する。",
    ),
    wolfWhisper: pickHeuristicExample(
      "wolfWhisper",
      "仲間のラインと翌日の騙り・噛み狙いを短く確認し、認識を揃える。",
    ),
    epilogue: pickHeuristicExample(
      "epilogue",
      "勝敗に関わらず印象的な場面や動きを振り返り、同村者を労う。",
    ),
  };

  const fewShotExamples = selectFewShotExamples({
    normalizedEntries,
    entriesBySituation,
    minLen,
    maxLen,
    scoreCache,
  });

  const sourceSites = [...new Set(input.logs.map((l) => l.siteHost))];
  const sourceIdentifier = sanitizePersonaText(
    input.sourceIdentifier ??
      `waoon.net/record:${input.targetPlayerId} (${sourceSites.length} sites, ${input.logs.length} villages)`,
  ).slice(0, 200);

  const summary = truncateText(
    sanitizePersonaText(
      `Web人狼戦績(ID=${input.targetPlayerId})経由で${sourceSites.length}サイト(${input.logs.length}村・${normalizedEntries.length}発言)から抽出した${input.targetCharacterName}の議論人格。平均${avgChars}字、一人称「${firstPerson}」、語尾「${sentenceEndings.slice(0, 3).join("・")}」を特徴とする。`,
    ),
    PERSONA_LIMITS.summaryMax,
  );

  const candidate: PersonaDocument = {
    schemaVersion: 1,
    id: input.id,
    name: sanitizePersonaText(input.name).slice(0, PERSONA_LIMITS.nameMax),
    source: "log-extract",
    summary,
    createdAt: input.fetchedAt,
    updatedAt: input.fetchedAt,
    speakingStyle: {
      firstPerson: sanitizePersonaText(firstPerson).slice(
        0,
        PERSONA_LIMITS.firstPersonMax,
      ),
      secondPersonStyle: sanitizePersonaText(secondPersonStyle).slice(
        0,
        PERSONA_LIMITS.secondPersonStyleMax,
      ),
      tone: sanitizePersonaText(tone).slice(0, PERSONA_LIMITS.toneMax),
      sentenceEndings: sentenceEndings
        .map((e) =>
          sanitizePersonaText(e).slice(0, PERSONA_LIMITS.sentenceEndingMax),
        )
        .filter((e) => e.length > 0)
        .slice(0, PERSONA_LIMITS.sentenceEndingsMaxCount),
      lengthRangeChars: { min: minLen, max: maxLen },
      catchphrases: topCatchphrases
        .map((p) =>
          sanitizePersonaText(p.phrase).slice(0, PERSONA_LIMITS.catchphraseMax),
        )
        .filter((p) => p.length > 0)
        .slice(0, PERSONA_LIMITS.catchphrasesMaxCount),
      ngWords: ngWords.slice(0, PERSONA_LIMITS.ngWordsMaxCount),
      reactionStyle: truncateText(
        questionRatio >= 0.25
          ? "疑われた箇所を問い返しつつ、自分の思考根拠と別の注目位置を示して切り返す。"
          : "指摘に対して落ち着いた口調で事実関係を整理し、自分の見解を明確に述べる。",
        PERSONA_LIMITS.reactionStyleMax,
      ),
    },
    roleTendencies,
    situationHeuristics,
    fewShotExamples,
    provenance: {
      kind: "log-extract",
      sourceIdentifier,
      anonymized: true,
      extractedMessageCount: normalizedEntries.length,
      targetCharacterName: sanitizePersonaText(input.targetCharacterName).slice(
        0,
        PERSONA_LIMITS.nameMax,
      ),
      fetchedAt: input.fetchedAt,
      sourceSites,
      targetPlayerId: sanitizePersonaText(input.targetPlayerId).slice(
        0,
        PERSONA_LIMITS.nameMax,
      ),
    },
  };

  const validated = parsePersonaDocument(candidate);
  if (!validated.ok) {
    throw new Error(
      `Generated PersonaDocument failed validation: ${validated.errors.join("; ")}`,
    );
  }

  return {
    persona: validated.value,
    stats: {
      totalSpeeches: normalizedEntries.length,
      totalVillages: input.logs.length,
      totalChars,
      avgChars,
      p25Chars: rawP25,
      p75Chars: rawP75,
      politeRatio,
      questionRatio,
      exclamationRatio,
      bulletListRatio,
      topFirstPersons,
      topSentenceEndings,
      topCatchphrases,
      speechesByRole,
      speechesBySituation,
    },
    roleProfiles,
    anonymizedSamplesBySituation,
  };
}
