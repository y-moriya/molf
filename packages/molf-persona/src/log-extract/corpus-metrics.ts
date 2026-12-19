import type { RoleId, SituationTag } from "../types";
import type { ExtractedSpeech } from "./types";

export type RoleFocusAxis =
  | "progress"
  | "voteReasoning"
  | "quietWatch"
  | "lineReading"
  | "roleCompare"
  | "guardAndAttack"
  | "wolfCoordination"
  | "selfDefense";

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

export interface NormalizedLogEntry {
  readonly speech: ExtractedSpeech;
  readonly villageUrl: string;
  readonly anonymized: string;
  readonly situation: SituationTag;
  readonly role: RoleId | null;
}

export interface TextCorpusMetrics {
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

export const ANCHOR_PATTERN = />>(?:N|\d+)/;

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

export const FOCUS_AXIS_DEFS: readonly {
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

export const FOCUS_AXIS_BY_ID = new Map(
  FOCUS_AXIS_DEFS.map((d) => [d.axis, d]),
);

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`;
}

export function formatRatioPercent(ratio: number): number {
  return Math.round(clamp(ratio, 0, 1) * 100);
}

export function computePercentile(
  sorted: readonly number[],
  ratio: number,
): number {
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

export function summarizeTextCorpus(
  texts: readonly string[],
): TextCorpusMetrics {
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
    if (ANCHOR_PATTERN.test(text)) {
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
