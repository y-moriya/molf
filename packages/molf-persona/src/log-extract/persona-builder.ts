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
}

export interface BuildPersonaFromLogsResult {
  readonly persona: PersonaDocument;
  readonly stats: ExtractedStyleStats;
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

function buildRoleTendency(
  role: RoleId,
  speeches: readonly {
    readonly text: string;
    readonly speech: ExtractedSpeech;
  }[],
  firstPerson: string,
  toneSummary: string,
): RoleTendency {
  const count = speeches.length;
  const avgLen =
    count > 0
      ? Math.round(speeches.reduce((acc, s) => acc + s.text.length, 0) / count)
      : 0;
  const mentionsCo = speeches.some((s) =>
    /(CO|カミングアウト|占い|霊能|狩人)/.test(s.text),
  );
  const usesBullets = speeches.some((s) => /[■●・◆▼]/.test(s.text));

  switch (role) {
    case "villager":
      return {
        playStyle: truncateText(
          count > 0
            ? `${firstPerson}視点での実戦ログ(${count}発言・平均${avgLen}字)に基づき、${usesBullets ? "箇条書き整理と" : ""}違和感の言語化で議論を前に進める。`
            : "他者の発言と投票の一貫性を追い、違和感の言語化で議論を前に進める。",
          240,
        ),
        coTiming:
          "役職は騙らず、純粋な村人位置として盤面整理と投票先の比較に集中する。",
        targetPolicy:
          "発言理由が曖昧な位置や、投票行動と議論主張が噛み合わない相手を優先して追う。",
        speechGuidance: truncateText(
          `${toneSummary} 長文になりすぎない範囲で論点を1〜2点に絞って提示する。`,
          240,
        ),
      };
    case "werewolf":
      return {
        playStyle: truncateText(
          count > 0
            ? `人狼ログ(${count}発言・平均${avgLen}字)の傾向を踏まえ、${mentionsCo ? "状況に応じたCO戦術も含め" : "村人らしい疑問提示で"}自然なラインを築く。`
            : "村人と同じ温度感で質問と整理を混ぜ、ヘイトを分散させながら生存を図る。",
          240,
        ),
        coTiming:
          "基本は潜伏で村人位置を取り、盤面不利や仲間の作戦に合わせて騙りを検討する。",
        targetPolicy:
          "鋭い考察をする確定白候補や真役職を優先して襲撃し、仲間の投票ラインと衝突しない位置を残す。",
        speechGuidance:
          "仲間への過度な庇いを避け、適度に疑いの目線を混ぜつつ自然な議論参加を保つ。",
      };
    case "madman":
      return {
        playStyle: truncateText(
          count > 0
            ? `狂人ログ(${count}発言・平均${avgLen}字)に基づき、真偽を濁す積極的な働きかけで人狼陣営の勝率を高める。`
            : "対抗位置の主張を揺さぶり、真役職の信用を削って村の吊り先を誤導する。",
          240,
        ),
        coTiming:
          "初日〜2日目の早い段階で占い師（または状況により霊能者）COを行い、主導権を握る。",
        targetPolicy:
          "真占い師の白先や信頼されやすい村人位置を圧迫し、人狼の吊り回避につなげる。",
        speechGuidance:
          "自分の判定根拠を端的に言い切り、対抗との比較点を明快に述べて真目を取る。",
      };
    case "seer":
      return {
        playStyle: truncateText(
          count > 0
            ? `占い師ログ(${count}発言・平均${avgLen}字)に基づき、結果を明快に共有して村の推理軸を作る。`
            : "初手から結果と占い理由を簡潔に出し、対抗との比較材料を明確にする。",
          240,
        ),
        coTiming:
          "規定タイミングまたは初日結果確定直後に速やかにCOし、黒判定が出た場合は即共有する。",
        targetPolicy:
          "発言量が少ないグレーや投票意図が見えにくい人物を優先して占い、白黒を確定させる。",
        speechGuidance:
          "結果報告・占い理由・当日見たいグレー位置を整理して伝え、対抗の矛盾を冷静に突く。",
      };
    case "medium":
      return {
        playStyle: truncateText(
          count > 0
            ? `霊能者ログ(${count}発言・平均${avgLen}字)に基づき、処刑結果の共有と占い真偽の精査を担う。`
            : "確定した霊能結果を軸に、占い師候補の矛盾とラインを整理する。",
          240,
        ),
        coTiming:
          "2日目の朝、初回処刑の結果が確定した時点で速やかにCOして進行を安定させる。",
        targetPolicy:
          "霊能結果を確定事実として固定し、結果と矛盾する占い主張や投票者を優先して追う。",
        speechGuidance:
          "憶測より先に確定白黒の事実を簡潔に示し、村の合意形成を助ける。",
      };
    case "bodyguard":
      return {
        playStyle: truncateText(
          count > 0
            ? `狩人ログ(${count}発言・平均${avgLen}字)に基づき、潜伏を保って重要人物を守り抜く。`
            : "村人と同じ温度感で議論に参加しつつ、噛み筋を読んで護衛を成功させる。",
          240,
        ),
        coTiming:
          "原則として最後まで潜伏し、吊り回避が不可避な終盤のみ防衛COを検討する。",
        targetPolicy:
          "真と見た占い師や確定白・進行役を優先して護衛し、人狼の噛み狙いを外す。",
        speechGuidance:
          "護衛先への過剰な言及で役職が透けないよう、一般村人と変わらない距離感を保つ。",
      };
  }
}

export function buildPersonaFromExtractedLogs(
  input: BuildPersonaFromLogsInput,
): BuildPersonaFromLogsResult {
  const normalizedEntries: {
    readonly speech: ExtractedSpeech;
    readonly anonymized: string;
    readonly situation: SituationTag;
    readonly role: RoleId | null;
  }[] = [];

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

  for (const log of input.logs) {
    for (const speech of log.speeches) {
      const anonymized = anonymizeUtterance(
        speech.content,
        log.otherParticipantNames,
      );
      if (anonymized.length === 0) {
        continue;
      }
      const situation = classifySpeechSituation(speech);
      const role = speech.roleHint ?? log.role;
      normalizedEntries.push({
        speech,
        anonymized,
        situation,
        role,
      });
      speechesBySituation[situation] += 1;
      if (role !== null) {
        speechesByRole[role] += 1;
      }
      const samples = anonymizedSamplesBySituation[situation];
      if (!samples.includes(anonymized)) {
        if (anonymized.length >= 18) {
          const shortIdx = samples.findIndex((s) => s.length < 18);
          if (shortIdx >= 0) {
            samples.splice(shortIdx, 0, anonymized);
            if (samples.length > 24) {
              samples.length = 24;
            }
          } else if (samples.length < 24) {
            samples.push(anonymized);
          }
        } else if (samples.length < 24) {
          samples.push(anonymized);
        }
      }
    }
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

  const firstPersonCounts = new Map<string, number>();
  for (const fp of FIRST_PERSON_CANDIDATES) {
    firstPersonCounts.set(fp, 0);
  }
  const endingCounts = new Map<string, number>();
  const catchphraseCounts = new Map<string, number>();
  let politeCount = 0;
  let casualCount = 0;
  let questionCount = 0;
  let exclamationCount = 0;
  let bulletCount = 0;
  let sanCount = 0;

  for (const entry of normalizedEntries) {
    const text = entry.anonymized;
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

  const totalStyleSentences = politeCount + casualCount;
  const politeRatio =
    totalStyleSentences > 0 ? politeCount / totalStyleSentences : 0.5;
  const questionRatio = questionCount / normalizedEntries.length;
  const exclamationRatio = exclamationCount / normalizedEntries.length;
  const bulletListRatio = bulletCount / normalizedEntries.length;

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

  const roleTendencyFor = (role: RoleId): RoleTendency =>
    buildRoleTendency(
      role,
      normalizedEntries
        .filter((e) => e.role === role)
        .map((e) => ({ text: e.anonymized, speech: e.speech })),
      firstPerson,
      tone,
    );

  const roleTendencies: Record<RoleId, RoleTendency> = {
    villager: roleTendencyFor("villager"),
    seer: roleTendencyFor("seer"),
    medium: roleTendencyFor("medium"),
    bodyguard: roleTendencyFor("bodyguard"),
    werewolf: roleTendencyFor("werewolf"),
    madman: roleTendencyFor("madman"),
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
  for (const tag of SITUATION_TAGS) {
    if (fewShotExamples.length >= 12) {
      break;
    }
    const candidates = anonymizedSamplesBySituation[tag].filter(
      (s) => s.length >= 15 && s.length <= 220 && !usedFewShotUtterances.has(s),
    );
    const chosen =
      candidates[0] ??
      anonymizedSamplesBySituation[tag].find(
        (s) => !usedFewShotUtterances.has(s),
      ) ??
      anonymizedSamplesBySituation[tag][0];
    if (chosen === undefined) {
      continue;
    }
    usedFewShotUtterances.add(chosen);
    const utterance = truncateText(chosen, 200);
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

  for (const entry of normalizedEntries) {
    if (fewShotExamples.length >= 12) {
      break;
    }
    if (entry.anonymized.length < 25 || entry.anonymized.length > 180) {
      continue;
    }
    if (fewShotExamples.some((ex) => ex.utterance === entry.anonymized)) {
      continue;
    }
    if (totalFewShotChars + entry.anonymized.length > 2400) {
      break;
    }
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
    anonymizedSamplesBySituation,
  };
}
