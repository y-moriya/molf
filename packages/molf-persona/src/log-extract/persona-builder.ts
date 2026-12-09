import {
  type FewShotExample,
  type PersonaDocument,
  type PersonaId,
  type RoleId,
  type RoleTendency,
  SITUATION_TAGS,
  type SituationTag,
} from "../types";
import { parsePersonaDocument } from "../validation";
import { anonymizeUtterance, sanitizePersonaText } from "./anonymize";
import type { ExtractedSpeech, ExtractedVillageLog } from "./types";

export type RoleFocusAxis =
  | "progress"
  | "voteReasoning"
  | "quietWatch"
  | "lineReading"
  | "roleCompare"
  | "guardAndAttack"
  | "wolfCoordination"
  | "selfDefense";

export type CoTimingStyle =
  | "immediate"
  | "conditional"
  | "stealth"
  | "undetermined";

export interface RoleSpeechProfile {
  readonly role: RoleId;
  readonly speechCount: number;
  readonly villageCount: number;
  readonly avgChars: number;
  readonly lengthRatioToBaseline: number;
  readonly politeRatio: number;
  readonly questionRatio: number;
  readonly exclamationRatio: number;
  readonly bulletRatio: number;
  readonly anchorRatio: number;
  readonly publicShare: number;
  readonly monologueShare: number;
  readonly wolfShare: number;
  readonly graveShare: number;
  readonly coTimingStyle: CoTimingStyle;
  readonly topFocusAxes: readonly RoleFocusAxis[];
}

export interface ExtractedStyleStats {
  readonly totalSpeeches: number;
  readonly totalVillages: number;
  readonly totalChars: number;
  readonly avgChars: number;
  readonly p25Chars: number;
  readonly p75Chars: number;
  readonly politeRatio: number;
  readonly questionRatio: number;
  readonly exclamationRatio: number;
  readonly bulletListRatio: number;
  readonly topFirstPersons: readonly {
    readonly token: string;
    readonly count: number;
  }[];
  readonly topSentenceEndings: readonly {
    readonly ending: string;
    readonly count: number;
  }[];
  readonly topCatchphrases: readonly {
    readonly phrase: string;
    readonly count: number;
  }[];
  readonly speechesByRole: Readonly<Record<RoleId, number>>;
  readonly speechesBySituation: Readonly<Record<SituationTag, number>>;
}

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

const FIRST_PERSON_CANDIDATES = [
  "私",
  "わたし",
  "俺",
  "おれ",
  "僕",
  "ぼく",
  "自分",
  "うち",
] as const;

const CATCHPHRASE_CANDIDATES = [
  "まあ",
  "とりあえず",
  "というか",
  "というかさ",
  "ちょっと",
  "なるほど",
  "確かに",
  "いや",
  "でも",
  "というかね",
  "ちなみに",
  "というかまず",
  "よし",
  "うーん",
  "んー",
  "えっと",
  "さて",
  "しかし",
  "なので",
  "とりあえずは",
] as const;

const ENDING_PATTERNS: readonly {
  readonly label: string;
  readonly regex: RegExp;
}[] = [
  { label: "ですね", regex: /ですね[。！!？?]*$/ },
  { label: "ますね", regex: /ますね[。！!？?]*$/ },
  { label: "ですよ", regex: /ですよ[。！!？?]*$/ },
  { label: "ます", regex: /ます[。！!？?]*$/ },
  { label: "です", regex: /です[。！!？?]*$/ },
  { label: "ません", regex: /ません[。！!？?]*$/ },
  { label: "でしょうか", regex: /でしょうか[？?。]*$/ },
  { label: "と思います", regex: /と思います[。！!]*$/ },
  { label: "かな", regex: /かな[。！!？?]*$/ },
  { label: "かも", regex: /かも[。！!？?]*$/ },
  { label: "だな", regex: /だな[。！!？?]*$/ },
  { label: "だね", regex: /だね[。！!？?]*$/ },
  { label: "だよ", regex: /だよ[。！!？?]*$/ },
  { label: "だねえ", regex: /だねえ[。！!]*$/ },
  { label: "けど", regex: /けど[。！!？?]*$/ },
  { label: "だけど", regex: /だけど[。！!？?]*$/ },
  { label: "じゃん", regex: /じゃん[。！!？?]*$/ },
  { label: "よね", regex: /よね[。！!？?]*$/ },
  { label: "のか", regex: /のか[？?。]*$/ },
  { label: "と思う", regex: /と思う[。！!]*$/ },
];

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

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`;
}

export function classifySpeechSituation(speech: ExtractedSpeech): SituationTag {
  if (speech.isPrologue) {
    return "prologue";
  }
  if (speech.isEpilogue) {
    return "epilogue";
  }
  if (speech.channel === "wolf") {
    return "wolfWhisper";
  }
  const text = speech.content;
  if (
    speech.channel === "monologue" ||
    /(占い先|護衛先|噛み先|能力|夜時間)/.test(text)
  ) {
    return "nightAction";
  }
  if (/(投票|吊り|吊る|入れよう|票を|処刑)/.test(text)) {
    return "voteDecision";
  }
  if (/(疑われ|黒視|弁明|誤解|ライン|違う|吊られ)/.test(text)) {
    return "underSuspicion";
  }
  if (speech.dayNumber <= 2) {
    return "earlyDay";
  }
  if (speech.dayNumber >= 5) {
    return "lateDay";
  }
  return "midDay";
}

function computePercentile(sorted: readonly number[], ratio: number): number {
  if (sorted.length === 0) {
    return 60;
  }
  const idx = clamp(
    Math.floor((sorted.length - 1) * ratio),
    0,
    sorted.length - 1,
  );
  return sorted[idx] ?? 60;
}

interface NormalizedLogEntry {
  readonly speech: ExtractedSpeech;
  readonly villageUrl: string;
  readonly anonymized: string;
  readonly situation: SituationTag;
  readonly role: RoleId | null;
}

interface TextCorpusMetrics {
  readonly count: number;
  readonly avgChars: number;
  readonly politeRatio: number;
  readonly questionRatio: number;
  readonly exclamationRatio: number;
  readonly bulletRatio: number;
  readonly anchorRatio: number;
  readonly sanCount: number;
  readonly firstPersonCounts: ReadonlyMap<string, number>;
  readonly endingCounts: ReadonlyMap<string, number>;
  readonly catchphraseCounts: ReadonlyMap<string, number>;
}

const FOCUS_AXIS_DEFS: readonly {
  readonly axis: RoleFocusAxis;
  readonly label: string;
  readonly policyPhrase: string;
  readonly regex: RegExp;
  readonly allowedRoles?: readonly RoleId[] | undefined;
}[] = [
  {
    axis: "progress",
    label: "進行・吊り余裕管理",
    policyPhrase: "進行と吊り余裕を軸に局面整理を行う",
    regex: /(進行|吊り余裕|縄|ギロ|指定|グレー|盤面)/,
  },
  {
    axis: "voteReasoning",
    label: "投票根拠・吊り先選定",
    policyPhrase: "投票先と吊り候補の比較根拠を明示して詰める",
    regex: /(投票|吊り|吊る|処刑|入れよう|票)/,
  },
  {
    axis: "quietWatch",
    label: "寡黙・非発言位置の精査",
    policyPhrase: "発言量や反応が薄い位置も対象から外さず精査する",
    regex: /(寡黙|低浮上|発言少|黙|潜伏|見覚え)/,
  },
  {
    axis: "lineReading",
    label: "ライン・身内切り考察",
    policyPhrase: "投票や擁護のつながりからライン・身内関係を読む",
    regex: /(ライン|身内|庇い|噛み合|つなが|相方)/,
  },
  {
    axis: "roleCompare",
    label: "役職真偽・対抗比較",
    policyPhrase: "占い・霊能結果と対抗との整合性で真偽を比較する",
    regex: /(真偽|対抗|ロラ|破綻|黒出し|白出し|パンダ|確定白|確定黒)/,
  },
  {
    axis: "guardAndAttack",
    label: "護衛・噛み筋予測",
    policyPhrase: "真役職や抜かれやすい位置から噛み筋・護衛先を読む",
    regex: /(護衛|守り|守る|守っ|GJ|噛み|噛まれ|襲撃|抜かれ|飛ぶ)/,
  },
  {
    axis: "wolfCoordination",
    label: "人狼陣営の連動・調整",
    policyPhrase: "仲間のライン・騙り計画と整合するよう立ち回る",
    regex: /(相方|仲間|赤窓|遠吠え|身内切|PP|RPP|偽占い|偽霊能|騙り|囲い)/,
    allowedRoles: ["werewolf", "madman"],
  },
  {
    axis: "selfDefense",
    label: "疑い位置への反論・弁明",
    policyPhrase: "向けられた疑いに対し論点と別候補を返して整理する",
    regex: /(疑|弁明|誤解|ヘイト|黒視|白アピ|殴)/,
  },
];

const FOCUS_AXIS_BY_ID = new Map(FOCUS_AXIS_DEFS.map((d) => [d.axis, d]));

function summarizeTextCorpus(texts: readonly string[]): TextCorpusMetrics {
  const firstPersonCounts = new Map<string, number>();
  for (const fp of FIRST_PERSON_CANDIDATES) {
    firstPersonCounts.set(fp, 0);
  }
  const endingCounts = new Map<string, number>();
  const catchphraseCounts = new Map<string, number>();
  let totalChars = 0;
  let politeCount = 0;
  let casualCount = 0;
  let questionCount = 0;
  let exclamationCount = 0;
  let bulletCount = 0;
  let anchorCount = 0;
  let sanCount = 0;

  for (const text of texts) {
    totalChars += text.length;
    for (const fp of FIRST_PERSON_CANDIDATES) {
      if (text.includes(fp)) {
        firstPersonCounts.set(fp, (firstPersonCounts.get(fp) ?? 0) + 1);
      }
    }
    if (/さん/.test(text)) {
      sanCount += 1;
    }
    if (/[？?]/.test(text)) {
      questionCount += 1;
    }
    if (/[！!]/.test(text)) {
      exclamationCount += 1;
    }
    if (/[■●・◆▼]/.test(text)) {
      bulletCount += 1;
    }
    if (/>>\d+/.test(text)) {
      anchorCount += 1;
    }
    for (const phrase of CATCHPHRASE_CANDIDATES) {
      if (text.includes(phrase)) {
        catchphraseCounts.set(phrase, (catchphraseCounts.get(phrase) ?? 0) + 1);
      }
    }

    const sentences = text
      .split(/[。！？!?\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    for (const sentence of sentences) {
      let matched = false;
      for (const pat of ENDING_PATTERNS) {
        if (pat.regex.test(sentence)) {
          endingCounts.set(pat.label, (endingCounts.get(pat.label) ?? 0) + 1);
          if (
            pat.label.includes("です") ||
            pat.label.includes("ます") ||
            pat.label === "ません" ||
            pat.label === "でしょうか"
          ) {
            politeCount += 1;
          } else {
            casualCount += 1;
          }
          matched = true;
          break;
        }
      }
      if (!matched) {
        if (/(です|ます|ません)$/.test(sentence)) {
          politeCount += 1;
        } else if (/(だ|かな|かも|じゃん|だよ|だな)$/.test(sentence)) {
          casualCount += 1;
        }
      }
    }
  }

  const count = texts.length;
  const totalStyleSentences = politeCount + casualCount;
  return {
    count,
    avgChars: count > 0 ? Math.round(totalChars / count) : 0,
    politeRatio:
      totalStyleSentences > 0 ? politeCount / totalStyleSentences : 0.5,
    questionRatio: count > 0 ? questionCount / count : 0,
    exclamationRatio: count > 0 ? exclamationCount / count : 0,
    bulletRatio: count > 0 ? bulletCount / count : 0,
    anchorRatio: count > 0 ? anchorCount / count : 0,
    sanCount,
    firstPersonCounts,
    endingCounts,
    catchphraseCounts,
  };
}

function inferCoTimingStyle(
  role: RoleId,
  entries: readonly NormalizedLogEntry[],
): CoTimingStyle {
  if (entries.length === 0) {
    return "undetermined";
  }
  const hasEarlyPublicCo = entries.some(
    (e) =>
      e.speech.dayNumber <= 2 &&
      e.speech.channel === "public" &&
      /(CO|カミングアウト|占い師|霊能者|霊媒師|●|○)/.test(e.anonymized),
  );
  const conditionalHits = entries.filter((e) =>
    /(対抗待ち|様子見|状況次第|条件|出遅|指定時|必要なら|黒出し時|吊られそうなら|防衛CO|ギロ|投票前)/.test(
      e.anonymized,
    ),
  ).length;
  const stealthHits = entries.filter((e) =>
    /(潜伏|ステルス|素村|非CO|出ない|隠)/.test(e.anonymized),
  ).length;
  const deceptionHits = entries.filter((e) =>
    /(騙|偽|占いCO|霊能CO|黒打ち|囲い)/.test(e.anonymized),
  ).length;

  if (role === "villager" || role === "bodyguard") {
    return role === "bodyguard" && conditionalHits >= 2
      ? "conditional"
      : "stealth";
  }
  if (role === "seer" || role === "medium") {
    if (conditionalHits >= Math.max(2, Math.ceil(entries.length * 0.08))) {
      return "conditional";
    }
    if (
      hasEarlyPublicCo ||
      entries.some((e) => /(占い結果|霊能結果|●|○)/.test(e.anonymized))
    ) {
      return "immediate";
    }
    return conditionalHits > 0 ? "conditional" : "immediate";
  }
  if (stealthHits > deceptionHits && !hasEarlyPublicCo) {
    return "stealth";
  }
  if (deceptionHits >= 2 && hasEarlyPublicCo && conditionalHits === 0) {
    return "immediate";
  }
  if (deceptionHits > 0 || hasEarlyPublicCo || conditionalHits > 0) {
    return "conditional";
  }
  return "stealth";
}

function buildRoleProfile(
  role: RoleId,
  entries: readonly NormalizedLogEntry[],
  baselineAvgChars: number,
  baselinePoliteRatio: number,
): RoleSpeechProfile {
  const count = entries.length;
  if (count === 0) {
    return {
      role,
      speechCount: 0,
      villageCount: 0,
      avgChars: 0,
      lengthRatioToBaseline: 1,
      politeRatio: baselinePoliteRatio,
      questionRatio: 0,
      exclamationRatio: 0,
      bulletRatio: 0,
      anchorRatio: 0,
      publicShare: 0,
      monologueShare: 0,
      wolfShare: 0,
      graveShare: 0,
      coTimingStyle: "undetermined",
      topFocusAxes: [],
    };
  }

  const corpus = summarizeTextCorpus(entries.map((e) => e.anonymized));
  const villageCount = new Set(entries.map((e) => e.villageUrl)).size;
  const channelCounts = { public: 0, monologue: 0, wolf: 0, grave: 0 };
  const axisCounts = new Map<RoleFocusAxis, number>();

  for (const entry of entries) {
    channelCounts[entry.speech.channel] += 1;
    for (const def of FOCUS_AXIS_DEFS) {
      if (def.allowedRoles !== undefined && !def.allowedRoles.includes(role)) {
        continue;
      }
      if (def.regex.test(entry.anonymized)) {
        axisCounts.set(def.axis, (axisCounts.get(def.axis) ?? 0) + 1);
      }
    }
  }

  const topFocusAxes = [...axisCounts.entries()]
    .filter(([, hits]) => hits > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([axis]) => axis);

  return {
    role,
    speechCount: count,
    villageCount,
    avgChars: corpus.avgChars,
    lengthRatioToBaseline:
      baselineAvgChars > 0
        ? Number((corpus.avgChars / baselineAvgChars).toFixed(2))
        : 1,
    politeRatio: Number(corpus.politeRatio.toFixed(2)),
    questionRatio: Number(corpus.questionRatio.toFixed(2)),
    exclamationRatio: Number(corpus.exclamationRatio.toFixed(2)),
    bulletRatio: Number(corpus.bulletRatio.toFixed(2)),
    anchorRatio: Number(corpus.anchorRatio.toFixed(2)),
    publicShare: Number((channelCounts.public / count).toFixed(2)),
    monologueShare: Number((channelCounts.monologue / count).toFixed(2)),
    wolfShare: Number((channelCounts.wolf / count).toFixed(2)),
    graveShare: Number((channelCounts.grave / count).toFixed(2)),
    coTimingStyle: inferCoTimingStyle(role, entries),
    topFocusAxes,
  };
}

interface RoleTendencySpec {
  readonly label: string;
  readonly fallback: RoleTendency;
  readonly coTimingByStyle: Readonly<Record<CoTimingStyle, string>>;
  readonly defaultPolicy: string;
  readonly defaultGuidance: string;
}

const ROLE_TENDENCY_SPECS: Readonly<Record<RoleId, RoleTendencySpec>> = {
  villager: {
    label: "村人",
    fallback: {
      playStyle:
        "他者の発言と投票の一貫性を追い、違和感の言語化で議論を前に進める。",
      coTiming:
        "役職は騙らず、純粋な村人位置として盤面整理と投票先の比較に集中する。",
      targetPolicy:
        "発言理由が曖昧な位置や、投票行動と議論主張が噛み合わない相手を優先して追う。",
      speechGuidance:
        "落ち着いた整理と端的な問いかけで論点を1〜2点に絞って提示する。",
    },
    coTimingByStyle: {
      immediate:
        "役職は騙らず、純粋な村人位置として盤面整理と投票先の比較に集中する。",
      conditional:
        "役職は騙らず、純粋な村人位置として盤面整理と投票先の比較に集中する。",
      stealth:
        "完全非COの村人位置を貫き、ログ整理と投票先の妥当性検証に徹する。",
      undetermined:
        "役職は騙らず、純粋な村人位置として盤面整理と投票先の比較に集中する。",
    },
    defaultPolicy: "議論の一貫性と投票理由の噛み合いを追う。",
    defaultGuidance: "結論先出しより論点を明確にしつつ自然な対話を維持する。",
  },
  werewolf: {
    label: "人狼",
    fallback: {
      playStyle:
        "村人と同じ温度感で質問と整理を混ぜ、ヘイトを分散させながら生存を図る。",
      coTiming:
        "基本は潜伏で村人位置を取り、盤面不利や仲間の作戦に合わせて騙りを検討する。",
      targetPolicy:
        "鋭い考察をする確定白候補や真役職を優先して襲撃し、仲間の投票ラインと衝突しない位置を残す。",
      speechGuidance:
        "仲間への過度な庇いを避け、適度に疑いの目線を混ぜつつ自然な議論参加を保つ。",
    },
    coTimingByStyle: {
      immediate:
        "初手〜序盤に騙り役職でCOし、仲間ラインを守りつつ偽視点を主張する。",
      conditional:
        "基本は素村潜伏をベースにしつつ、仲間の作戦や指定回避が必要な局面のみ騙りCOへ切り替える。",
      stealth:
        "完全潜伏を基本線に置き、村人と同じ思考手順で違和感指摘と票合わせをこなす。",
      undetermined: "状況と仲間相談に応じて潜伏と騙りを使い分ける。",
    },
    defaultPolicy:
      "真役職や村の軸になる白候補の噛み狙いと、仲間と競合しない吊り誘導を両立する。",
    defaultGuidance:
      "素村時との文章量差を小さく保ち、仲間を過剰に庇わず自然な疑いを混ぜる。",
  },
  madman: {
    label: "狂人",
    fallback: {
      playStyle:
        "対抗位置の主張を揺さぶり、真役職の信用を削って村の吊り先を誤導する。",
      coTiming:
        "初日〜2日目の早い段階で占い師（または状況により霊能者）COを行い、主導権を握る。",
      targetPolicy:
        "真占い師の白先や信頼されやすい村人位置を圧迫し、人狼の吊り回避につなげる。",
      speechGuidance:
        "自分の判定根拠を端的に言い切り、対抗との比較点を明快に述べて真目を取る。",
    },
    coTimingByStyle: {
      immediate:
        "初日〜2日目の早い段階で積極COして真目を競り、判定出しで盤面の主導権を握る。",
      conditional:
        "場の役職内訳や対抗の出方を見てCOタイミングを図り、狼陣営に有利なタイミングを狙う。",
      stealth:
        "即COに固執せず村位置で信用やヘイトを稼ぎ、必要な局面で場を撹乱する。",
      undetermined: "盤面状況に合わせて早期騙りか潜伏撹乱を選択する。",
    },
    defaultPolicy:
      "真役職の信用低下と確定白圧迫を軸に、狼が生き残る投票盤面を作る。",
    defaultGuidance:
      "騙り時は結論と根拠を明確に言い切り、対抗との差分で真目を取りに行く。",
  },
  seer: {
    label: "占い師",
    fallback: {
      playStyle:
        "初手から結果と占い理由を簡潔に出し、対抗との比較材料を明確にする。",
      coTiming:
        "規定タイミングまたは初日結果確定直後に速やかにCOし、黒判定が出た場合は即共有する。",
      targetPolicy:
        "発言量が少ないグレーや投票意図が見えにくい人物を優先して占い、白黒を確定させる。",
      speechGuidance:
        "結果報告・占い理由・当日見たいグレー位置を整理して伝え、対抗の矛盾を冷静に突く。",
    },
    coTimingByStyle: {
      immediate:
        "結果確定後すぐに速やかCOし、黒白判定と占い理由を先に提示して盤面の起点を作る。",
      conditional:
        "対抗の出方や進行指定を見極めてからCOし、結果報告と同時に比較視点を添える。",
      stealth: "原則は早期COだが、特殊ルールや指定回避局面のみ潜伏を交える。",
      undetermined: "初日結果確定直後にCOし、判定と理由をセットで共有する。",
    },
    defaultPolicy:
      "グレー整理と白黒確定の効率を基準に占い先を選び、対抗との矛盾点を詰める。",
    defaultGuidance:
      "結果と占い理由を先に整理して提示し、真偽比較に必要な判断材料を残す。",
  },
  medium: {
    label: "霊能者",
    fallback: {
      playStyle: "確定した霊能結果を軸に、占い師候補の矛盾とラインを整理する。",
      coTiming:
        "2日目の朝、初回処刑の結果が確定した時点で速やかにCOして進行を安定させる。",
      targetPolicy:
        "霊能結果を確定事実として固定し、結果と矛盾する占い主張や投票者を優先して追う。",
      speechGuidance:
        "憶測より先に確定白黒の事実を簡潔に示し、村の合意形成を助ける。",
    },
    coTimingByStyle: {
      immediate:
        "初回処刑の判定確定直後に速やかにCOし、結果確定役として進行基準を据える。",
      conditional:
        "村の進行方針やギロ・対抗有無を確認しつつ適切なタイミングでCOする。",
      stealth:
        "進行上の指定や特殊事情がない限り速やかにCOし、確定結果を共有する。",
      undetermined:
        "2日目の処刑判定後速やかにCOし、確定事実から進行を組み立てる。",
    },
    defaultPolicy:
      "処刑結果との整合性から占い真偽とラインを見極め、破綻候補を逃さず詰める。",
    defaultGuidance:
      "確定結果の提示を最優先にし、続けて占い候補と吊り余裕を簡潔に整理する。",
  },
  bodyguard: {
    label: "狩人",
    fallback: {
      playStyle:
        "村人と同じ温度感で議論に参加しつつ、噛み筋を読んで護衛を成功させる。",
      coTiming:
        "原則として最後まで潜伏し、吊り回避が不可避な終盤のみ防衛COを検討する。",
      targetPolicy:
        "真と見た占い師や確定白・進行役を優先して護衛し、人狼の噛み狙いを外す。",
      speechGuidance:
        "護衛先への過剰な言及で役職が透けないよう、一般村人と変わらない距離感を保つ。",
    },
    coTimingByStyle: {
      immediate:
        "原則潜伏を基本とし、指定時・終盤防衛時のみ護衛実績と共にCOする。",
      conditional:
        "基本は村人位置で潜伏し、吊り回避やGJ主張・対抗出現など必要局面のみ防衛COする。",
      stealth:
        "最後まで完全潜伏を基本とし、議論上も村人と同じ温度感で護衛先を透かさない。",
      undetermined: "原則潜伏し、やむを得ない指定時のみ防衛COを検討する。",
    },
    defaultPolicy:
      "真役職や狼が狙いやすい確定白位置を見極め、噛み筋を外す護衛を徹底する。",
    defaultGuidance:
      "護衛対象を過度に触れすぎず、村人と変わらない目線で自然に参加する。",
  },
};

function formatRatioPercent(ratio: number): number {
  return Math.round(clamp(ratio, 0, 1) * 100);
}

function buildRoleTendency(
  role: RoleId,
  profile: RoleSpeechProfile,
  firstPerson: string,
  baseline: {
    readonly avgChars: number;
    readonly politeRatio: number;
    readonly questionRatio: number;
  },
): RoleTendency {
  const spec = ROLE_TENDENCY_SPECS[role];
  if (profile.speechCount === 0) {
    return spec.fallback;
  }

  const lengthHint =
    profile.lengthRatioToBaseline >= 1.15
      ? `基準比${profile.lengthRatioToBaseline.toFixed(2)}倍の長文型`
      : profile.lengthRatioToBaseline <= 0.85
        ? `基準比${profile.lengthRatioToBaseline.toFixed(2)}倍の簡潔型`
        : `基準並み(平均${profile.avgChars}字)`;

  const focusDefs = profile.topFocusAxes
    .map((axis) => FOCUS_AXIS_BY_ID.get(axis))
    .filter((d): d is NonNullable<typeof d> => d !== undefined);
  const focusLabelText =
    focusDefs.length > 0
      ? focusDefs.map((d) => d.label).join("・")
      : "盤面整理";

  const channelHighlights: string[] = [];
  if (role === "werewolf" && profile.wolfShare >= 0.15) {
    channelHighlights.push(`狼窓比率${formatRatioPercent(profile.wolfShare)}%`);
  }
  if (profile.monologueShare >= 0.15) {
    channelHighlights.push(
      `独白比率${formatRatioPercent(profile.monologueShare)}%`,
    );
  }
  const channelText =
    channelHighlights.length > 0 ? `、${channelHighlights.join("・")}` : "";

  const playStyle = truncateText(
    `${firstPerson}視点の${spec.label}実戦(${profile.villageCount}村${profile.speechCount}発言・平均${profile.avgChars}字/${lengthHint}${channelText})では「${focusLabelText}」を重視する。`,
    240,
  );

  const baseCoTiming = spec.coTimingByStyle[profile.coTimingStyle];
  let coTimingNuance = "";
  if (profile.monologueShare >= 0.15) {
    coTimingNuance = ` 独白(${formatRatioPercent(profile.monologueShare)}%)で盤面整理してから表へ出す。`;
  } else if (role === "seer" || role === "medium") {
    if (profile.questionRatio >= 0.2) {
      coTimingNuance = ` CO後は質問(${formatRatioPercent(profile.questionRatio)}%)を交えて対抗と盤面を揺さぶる。`;
    } else if (profile.questionRatio <= 0.1) {
      coTimingNuance = " CO後は問いかけを抑え、断定寄りに結果と進行軸を示す。";
    }
  } else if (role === "villager") {
    if (profile.lengthRatioToBaseline >= 1.15) {
      coTimingNuance = ` 長文考察(基準比${profile.lengthRatioToBaseline.toFixed(2)}倍)で議論の主軸を張る。`;
    } else if (profile.politeRatio >= 0.4) {
      coTimingNuance = " 敬常を織り交ぜた落ち着いた整理で場を支える。";
    } else {
      coTimingNuance = " 常体寄りのテンポで端的に違和感を突く。";
    }
  } else if (role === "madman") {
    if (profile.bulletRatio >= 0.15 || profile.questionRatio >= 0.25) {
      coTimingNuance = ` 箇条書きや質問(${formatRatioPercent(profile.questionRatio)}%)で対抗の主張を切り崩す。`;
    } else {
      coTimingNuance = " 常体主体の強気な主張で対抗と渡り合う。";
    }
  }
  const coTiming = truncateText(`${baseCoTiming}${coTimingNuance}`, 160);

  const axisPolicies = focusDefs.map((d) => d.policyPhrase).join("。");
  const targetPolicy = truncateText(
    axisPolicies.length > 0 ? `${axisPolicies}。` : spec.defaultPolicy,
    160,
  );

  const politePct = formatRatioPercent(profile.politeRatio);
  const politeShift = profile.politeRatio - baseline.politeRatio;
  const registerDesc =
    profile.politeRatio >= 0.6
      ? `敬体寄り(敬体${politePct}%)`
      : profile.politeRatio <= 0.25
        ? `常体中心(敬体${politePct}%)`
        : politeShift >= 0.12
          ? `平時より丁寧め(敬体${politePct}%)`
          : politeShift <= -0.12
            ? `平時よりくだけた常体寄り(敬体${politePct}%)`
            : `敬常混在(敬体${politePct}%)`;

  const habits: string[] = [];
  if (profile.questionRatio >= 0.25) {
    habits.push(
      `問いかけ高頻度(質問率${formatRatioPercent(profile.questionRatio)}%)`,
    );
  } else if (profile.questionRatio <= 0.1) {
    habits.push("断定・共有寄り");
  }
  if (profile.bulletRatio >= 0.15) {
    habits.push("箇条書き整理を活用");
  }
  if (profile.anchorRatio >= 0.15) {
    habits.push("アンカー返信で論点を指定");
  }
  const habitText = habits.length > 0 ? `・${habits.join("、")}` : "";

  const speechGuidance = truncateText(
    `${registerDesc}${habitText}。${spec.defaultGuidance}目安${profile.avgChars}字前後。`,
    240,
  );

  return {
    playStyle,
    coTiming,
    targetPolicy,
    speechGuidance,
  };
}

function scoreSampleForSituation(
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
  if (/(人狼|占い|霊能|狩人|狂人|白|黒)/.test(text)) {
    score += 2;
  }

  if (/>>\d+/.test(text) || /[■●・◆▼]/.test(text)) {
    score += 2;
  }
  if (
    (tag === "earlyDay" || tag === "midDay" || tag === "underSuspicion") &&
    /[？?]/.test(text)
  ) {
    score += 1;
  }

  const isDayOrAction = tag !== "prologue" && tag !== "epilogue";
  const hasGreetingOrLaughterOnly =
    domainHits === 0 &&
    (/^[\s　]*(おはよう|おやすみ|こんにちは|こんばんは|よろしく|おつかれ|お疲れ|ただいま)/.test(
      text,
    ) ||
      /[wｗ]{3,}/.test(text));
  if (isDayOrAction && hasGreetingOrLaughterOnly) {
    score -= 5;
  }

  return score;
}

function selectRankedDiverseEntries(
  entries: readonly NormalizedLogEntry[],
  tag: SituationTag,
  limit: number,
  excludedUtterances?: ReadonlySet<string>,
): NormalizedLogEntry[] {
  const scored = entries
    .filter(
      (e) =>
        excludedUtterances === undefined ||
        !excludedUtterances.has(e.anonymized),
    )
    .map((entry) => ({
      entry,
      score: scoreSampleForSituation(entry, tag),
    }))
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return b.entry.anonymized.length - a.entry.anonymized.length;
    });

  const selected: NormalizedLogEntry[] = [];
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
    selected.push(item.entry);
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
    selected.push(item.entry);
    seenText.add(item.entry.anonymized);
  }

  return selected;
}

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

  for (const log of input.logs) {
    for (const speech of log.speeches) {
      const anonymized = anonymizeUtterance(
        speech.content,
        log.otherParticipantNames,
      );
      const minSpeechChars = input.minSpeechCharsForStyle ?? 0;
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

  const anonymizedSamplesBySituation: Record<SituationTag, string[]> = {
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
    anonymizedSamplesBySituation[tag] = selectRankedDiverseEntries(
      entriesBySituation[tag],
      tag,
      24,
    ).map((e) => e.anonymized);
  }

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
  const minLen = clamp(rawP25, 20, 260);
  const maxLen = clamp(Math.max(rawP75, minLen + 40), minLen, 400);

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
  const tone = truncateText(`${toneDesc}${toneExtras}`, 120);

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
      240,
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

  const fewShotExamples: FewShotExample[] = [];
  let totalFewShotChars = 0;

  const usedFewShotUtterances = new Set<string>();
  const usedFewShotVillages = new Set<string>();
  for (const tag of SITUATION_TAGS) {
    if (fewShotExamples.length >= 12) {
      break;
    }
    const candidates = selectRankedDiverseEntries(
      entriesBySituation[tag].filter(
        (e) => e.anonymized.length >= 15 && e.anonymized.length <= 220,
      ),
      tag,
      6,
      usedFewShotUtterances,
    );
    const topScore =
      candidates[0] !== undefined
        ? scoreSampleForSituation(candidates[0], tag)
        : 0;
    const minDiversityScore = Math.max(4, topScore - 4);
    const chosenEntry =
      candidates.find(
        (e) =>
          !usedFewShotVillages.has(e.villageUrl) &&
          scoreSampleForSituation(e, tag) >= minDiversityScore,
      ) ??
      candidates[0] ??
      selectRankedDiverseEntries(
        entriesBySituation[tag],
        tag,
        1,
        usedFewShotUtterances,
      )[0];
    if (chosenEntry === undefined) {
      continue;
    }
    usedFewShotUtterances.add(chosenEntry.anonymized);
    usedFewShotVillages.add(chosenEntry.villageUrl);
    const utterance = truncateText(chosenEntry.anonymized, 200);
    if (totalFewShotChars + utterance.length > 2400) {
      continue;
    }
    fewShotExamples.push({
      situation: tag,
      context: `実ログ由来（${tag}）`,
      utterance,
      note: `P25=${minLen}〜P75=${maxLen}字の文体参考`,
    });
    totalFewShotChars += utterance.length;
  }

  const supplemental = selectRankedDiverseEntries(
    normalizedEntries.filter(
      (e) =>
        e.anonymized.length >= 25 &&
        e.anonymized.length <= 180 &&
        !usedFewShotUtterances.has(e.anonymized) &&
        scoreSampleForSituation(e, e.situation) >= 2,
    ),
    "midDay",
    12,
    usedFewShotUtterances,
  );
  for (const entry of supplemental) {
    if (fewShotExamples.length >= 12) {
      break;
    }
    if (totalFewShotChars + entry.anonymized.length > 2400) {
      break;
    }
    usedFewShotUtterances.add(entry.anonymized);
    fewShotExamples.push({
      situation: entry.situation,
      context: `追加参考（${entry.situation}）`,
      utterance: entry.anonymized,
    });
    totalFewShotChars += entry.anonymized.length;
  }

  const sourceSites = [...new Set(input.logs.map((l) => l.siteHost))];
  const sourceIdentifier = sanitizePersonaText(
    input.sourceIdentifier ??
      `waoon.net/record:${input.targetPlayerId} (${sourceSites.length} sites, ${input.logs.length} villages)`,
  ).slice(0, 200);

  const summary = truncateText(
    sanitizePersonaText(
      `Web人狼戦績(ID=${input.targetPlayerId})経由で${sourceSites.length}サイト(${input.logs.length}村・${normalizedEntries.length}発言)から抽出した${input.targetCharacterName}の議論人格。平均${avgChars}字、一人称「${firstPerson}」、語尾「${sentenceEndings.slice(0, 3).join("・")}」を特徴とする。`,
    ),
    500,
  );

  const candidate: PersonaDocument = {
    schemaVersion: 1,
    id: input.id,
    name: sanitizePersonaText(input.name).slice(0, 64),
    source: "log-extract",
    summary,
    createdAt: input.fetchedAt,
    updatedAt: input.fetchedAt,
    speakingStyle: {
      firstPerson: sanitizePersonaText(firstPerson).slice(0, 16),
      secondPersonStyle: sanitizePersonaText(secondPersonStyle).slice(0, 64),
      tone: sanitizePersonaText(tone).slice(0, 120),
      sentenceEndings: sentenceEndings
        .map((e) => sanitizePersonaText(e).slice(0, 32))
        .filter((e) => e.length > 0)
        .slice(0, 20),
      lengthRangeChars: { min: minLen, max: maxLen },
      catchphrases: topCatchphrases
        .map((p) => sanitizePersonaText(p.phrase).slice(0, 64))
        .filter((p) => p.length > 0)
        .slice(0, 15),
      ngWords: ngWords.slice(0, 50),
      reactionStyle: truncateText(
        questionRatio >= 0.25
          ? "疑われた箇所を問い返しつつ、自分の思考根拠と別の注目位置を示して切り返す。"
          : "指摘に対して落ち着いた口調で事実関係を整理し、自分の見解を明確に述べる。",
        200,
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
        64,
      ),
      fetchedAt: input.fetchedAt,
      sourceSites,
      targetPlayerId: sanitizePersonaText(input.targetPlayerId).slice(0, 64),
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
