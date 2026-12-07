import type { RoleId } from "@molf/engine";
import {
  type PersonaDocument,
  ROLE_IDS,
  SITUATION_TAGS,
  type SituationTag,
} from "../types";
import type { ExtractedStyleStats } from "./persona-builder";
import type { ExtractedVillageLog, SiteComplianceInfo } from "./types";

export interface PersonaSpeechContext {
  readonly phase: "day" | "night" | "vote" | "epilogue" | "recruiting";
  readonly dayNumber: number;
  readonly role: RoleId;
  readonly targetName?: string | undefined;
  readonly targetRole?: RoleId | undefined;
  readonly fortuneResult?: "human" | "werewolf" | undefined;
  readonly underSuspicion?: boolean | undefined;
  readonly maxSpeechLength?: number | undefined;
}

export interface PlayedMatchSpeechRecord {
  readonly dayNumber: number;
  readonly phase: string;
  readonly channel: string;
  readonly situation: SituationTag;
  readonly content: string;
}

export interface ComparisonReportInput {
  readonly persona: PersonaDocument;
  readonly stats: ExtractedStyleStats;
  readonly logs: readonly ExtractedVillageLog[];
  readonly complianceTable: readonly SiteComplianceInfo[];
  readonly anonymizedSamplesBySituation: Readonly<
    Record<SituationTag, readonly string[]>
  >;
  readonly matchSummary: {
    readonly villageId: string;
    readonly playerId: string | null;
    readonly assignedRole: RoleId | null;
    readonly winner: string | null;
    readonly totalTurns: number;
    readonly playedSpeeches: readonly PlayedMatchSpeechRecord[];
  };
}

function selectSituationForContext(ctx: PersonaSpeechContext): SituationTag {
  if (ctx.phase === "recruiting") {
    return "prologue";
  }
  if (ctx.phase === "epilogue") {
    return "epilogue";
  }
  if (ctx.phase === "night") {
    return ctx.role === "werewolf" ? "wolfWhisper" : "nightAction";
  }
  if (ctx.phase === "vote") {
    return "voteDecision";
  }
  if (ctx.underSuspicion) {
    return "underSuspicion";
  }
  if (ctx.dayNumber <= 2) {
    return "earlyDay";
  }
  if (ctx.dayNumber >= 5) {
    return "lateDay";
  }
  return "midDay";
}

const NOUN_COMPATIBLE_ENDINGS = new Set([
  "です",
  "ですね",
  "ですよ",
  "ですねえ",
  "かな",
  "かなぁ",
  "よね",
  "だ",
  "だな",
  "だね",
  "だよ",
  "かも",
  "ぞ",
]);

function pickEnding(persona: PersonaDocument, seed: number): string {
  const compatible = persona.speakingStyle.sentenceEndings.filter((ending) =>
    NOUN_COMPATIBLE_ENDINGS.has(ending),
  );
  const pool = compatible.length > 0 ? compatible : ["ですね", "かな", "よね"];
  return pool[Math.abs(seed) % pool.length] ?? "ですね";
}

function pickCatchphrase(persona: PersonaDocument, seed: number): string {
  const phrases = persona.speakingStyle.catchphrases;
  if (phrases.length === 0) {
    return "";
  }
  return phrases[Math.abs(seed) % phrases.length] ?? "";
}

function stripNgWords(text: string, ngWords: readonly string[]): string {
  let out = text;
  for (const ng of ngWords) {
    if (ng.length > 0 && out.includes(ng)) {
      out = out.replaceAll(ng, "");
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

export function generatePersonaStyleSpeech(
  persona: PersonaDocument,
  ctx: PersonaSpeechContext,
): string {
  const situation = selectSituationForContext(ctx);
  const fp = persona.speakingStyle.firstPerson;
  const ending = pickEnding(persona, ctx.dayNumber + ctx.phase.length);
  const catchphrase = pickCatchphrase(persona, ctx.dayNumber * 3);
  const opener = catchphrase.length > 0 ? `${catchphrase}、` : "";
  const target = ctx.targetName ?? "他の方";
  const maxAllowed = Math.min(
    ctx.maxSpeechLength ?? 300,
    persona.speakingStyle.lengthRangeChars.max,
  );

  let draft: string;
  if (ctx.phase === "epilogue") {
    draft = `${opener}みなさんお疲れさまでした。${fp}としても盤面の変化が読めて興味深い展開${ending}。今回の動きを振り返ると、初動のやり取りが鍵だった気もします。`;
  } else if (situation === "wolfWhisper") {
    draft = `${opener}${target}あたりのラインは残しつつ、今夜の襲撃先を合わせたいところ${ending}。明日の昼に矛盾が出ないよう話を揃えておこう。`;
  } else if (ctx.phase === "vote") {
    draft = `${opener}${fp}は今日のやり取りで一番引っかかりが残った${target}を投票先にするつもり${ending}。発言と投票の繋がりを見ての判断です。`;
  } else if (ctx.role === "seer" && ctx.fortuneResult !== undefined) {
    const verdict =
      ctx.fortuneResult === "werewolf" ? "人狼（黒）" : "人間（白）";
    draft = `${opener}${fp}が占い師COで、${target}を占った結果は${verdict}${ending}。理由としては発言の反応を見たかったからで、他位置の反応も比べていきたい。`;
  } else if (situation === "earlyDay") {
    draft = `${opener}${fp}から見ると、今はまだ材料を並べる段階${ending}。${target}は今の盤面を見てどこが一番気になっているか、考えを聞いてみたいところです。`;
  } else if (situation === "lateDay") {
    draft = `${opener}残りの人数を考えると、ここでの吊り位置は外せないところ${ending}。${fp}は${target}の発言の噛み合い方に一番違和感を覚えている。`;
  } else {
    draft = `${opener}${fp}なりにここまでの流れを整理すると、${target}の視点と他者の受け答えに少し温度差がある印象${ending}。その点の根拠を確認したい。`;
  }

  let cleaned = stripNgWords(draft, persona.speakingStyle.ngWords);
  if (cleaned.length < persona.speakingStyle.lengthRangeChars.min) {
    cleaned = `${cleaned} 今の反応を踏まえて判断したい${ending}。`;
    cleaned = stripNgWords(cleaned, persona.speakingStyle.ngWords);
  }
  if (cleaned.length > maxAllowed) {
    cleaned = `${cleaned.slice(0, Math.max(10, maxAllowed - 1))}。`;
  }
  return cleaned;
}

function escapeMarkdownCell(raw: string): string {
  return raw.replaceAll("|", "\\|").replace(/\r?\n/g, " ").trim();
}

export function buildComparisonReportMarkdown(
  input: ComparisonReportInput,
): string {
  const { persona, stats, logs, complianceTable, matchSummary } = input;
  const prov = persona.provenance;
  const provenanceSiteLabel =
    prov.kind === "log-extract"
      ? (prov.sourceSites?.join(", ") ?? prov.sourceIdentifier)
      : prov.kind;
  const provenanceFetchedAt =
    prov.kind === "log-extract"
      ? (prov.fetchedAt ?? persona.createdAt)
      : persona.createdAt;
  const provenancePlayerId =
    prov.kind === "log-extract"
      ? (prov.targetPlayerId ?? "unknown")
      : "unknown";
  const provenanceCharName =
    prov.kind === "log-extract" ? prov.targetCharacterName : persona.name;

  const playedLengths = matchSummary.playedSpeeches.map(
    (s) => s.content.length,
  );
  const playedAvgChars =
    playedLengths.length > 0
      ? Math.round(
          playedLengths.reduce((a, b) => a + b, 0) / playedLengths.length,
        )
      : 0;
  const fpHitCount = matchSummary.playedSpeeches.filter((s) =>
    s.content.includes(persona.speakingStyle.firstPerson),
  ).length;
  const endingHitCount = matchSummary.playedSpeeches.filter((s) =>
    persona.speakingStyle.sentenceEndings.some((e) => s.content.includes(e)),
  ).length;
  const ngViolationCount = matchSummary.playedSpeeches.filter((s) =>
    persona.speakingStyle.ngWords.some((ng) => s.content.includes(ng)),
  ).length;

  const sourceIdForBanner =
    prov.kind === "log-extract" ? prov.sourceIdentifier : "N/A";
  const totalComplianceSites = complianceTable.length;
  const totalRecordVillages = complianceTable.reduce(
    (acc, info) => acc + info.villageCountInRecord,
    0,
  );
  const distinctSiteCount = new Set(logs.map((l) => l.siteId)).size;

  const lines: string[] = [
    `# フェーズ 6 人格抽出・実対戦比較レポート（${provenancePlayerId}）`,
    "",
    "## 1. 出どころ（Provenance）",
    "",
    `- 人格 ID: \`${persona.id}\``,
    `- 人格名: ${persona.name}`,
    `- 対象プレイヤー ID: \`${provenancePlayerId}\``,
    `- 代表キャラクター名: ${provenanceCharName}`,
    `- 対象サイト: ${provenanceSiteLabel}`,
    `- 取得日時（UTC）: \`${provenanceFetchedAt}\``,
    `- ソース識別子: \`${sourceIdForBanner}\``,
    `- 匿名化済み（\`anonymized\`）: \`${String(prov.kind === "log-extract" ? prov.anonymized : false)}\``,
    `- 抽出対象村数 / 総発言数: ${stats.totalVillages} 村 / ${stats.totalSpeeches} 発言`,
    "",
    `## 2. 対象サイトの利用規約・robots.txt 確認結果（全 ${totalComplianceSites} サイト系統）`,
    "",
    `戦績サイト（\`${sourceIdForBanner}\`）から辿れる全 ${totalComplianceSites} サイト系統（${totalRecordVillages} 村）の調査結果です。`,
    "",
    "| サイト / ホスト | 戦績村数 | 判定 | `robots.txt` 確認結果 | 利用規約・取得可否理由 |",
    "|---|---|---|---|---|",
  ];

  for (const info of complianceTable) {
    lines.push(
      `| \`${info.host}\` (${escapeMarkdownCell(info.label)}) | ${info.villageCountInRecord} | \`${info.status}\` | ${escapeMarkdownCell(info.robotsSummary)} | ${escapeMarkdownCell(info.termsSummary)} |`,
    );
  }

  lines.push(
    "",
    `## 3. 専用アダプター別の抽出実績（${distinctSiteCount} サイト）`,
    "",
    "| 専用アダプター (`siteId`) | サイト | 村名 | キャラクター名 | 役職 | 抽出発言数 | 取得日時 |",
    "|---|---|---|---|---|---|---|",
  );

  for (const log of logs) {
    lines.push(
      `| \`${log.siteId}\` | ${escapeMarkdownCell(log.siteHost)} | ${escapeMarkdownCell(log.villageTitle)} | ${escapeMarkdownCell(log.targetCharacterName)} | \`${log.role ?? "unknown"}\` | ${log.speeches.length} | \`${log.fetchedAt}\` |`,
    );
  }

  lines.push(
    "",
    "## 4. 抽出スタイル統計と実対戦 AI の対応",
    "",
    "| 指標 | 元プレイヤー実ログ | 生成した `PersonaDocument` | 実対戦 AI（molf 参加） |",
    "|---|---|---|---|",
    `| 平均文字数 / 目標レンジ | ${stats.avgChars} 字（P25=${stats.p25Chars}, P75=${stats.p75Chars}） | ${persona.speakingStyle.lengthRangeChars.min}〜${persona.speakingStyle.lengthRangeChars.max} 字 | ${playedAvgChars} 字（${matchSummary.playedSpeeches.length} 発言） |`,
    `| 一人称 | ${
      stats.topFirstPersons
        .slice(0, 3)
        .map((x) => `${x.token}(${x.count})`)
        .join(", ") || persona.speakingStyle.firstPerson
    } | \`${persona.speakingStyle.firstPerson}\` | ${fpHitCount} / ${matchSummary.playedSpeeches.length} 発言で使用 |`,
    `| 主な文末表現 | ${stats.topSentenceEndings
      .slice(0, 5)
      .map((x) => `${x.ending}(${x.count})`)
      .join(
        ", ",
      )} | ${persona.speakingStyle.sentenceEndings.slice(0, 5).join(", ")} | ${endingHitCount} / ${matchSummary.playedSpeeches.length} 発言で一致 |`,
    `| 特徴的な口癖・接続詞 | ${
      stats.topCatchphrases
        .slice(0, 5)
        .map((x) => `${x.phrase}(${x.count})`)
        .join(", ") || "なし"
    } | ${persona.speakingStyle.catchphrases.join(", ") || "なし"} | 局面に応じて適用 |`,
    `| 敬体比率 / 疑問文比率 | ${(stats.politeRatio * 100).toFixed(1)}% / ${(stats.questionRatio * 100).toFixed(1)}% | ${escapeMarkdownCell(persona.speakingStyle.tone)} | NGワード違反 ${ngViolationCount} 件 |`,
    "",
    "### 役職別の実ログ集計とカバー状況",
    "",
  );

  for (const role of ROLE_IDS) {
    lines.push(
      `- \`${role}\`: 実ログ ${stats.speechesByRole[role]} 発言 / 生成方針: ${escapeMarkdownCell(persona.roleTendencies[role].playStyle)}`,
    );
  }

  lines.push(
    "",
    "## 5. 実対戦参加サマリー",
    "",
    `- 村 ID: \`${matchSummary.villageId}\``,
    `- プレイヤー ID: \`${matchSummary.playerId ?? "unknown"}\``,
    `- 適用人格 ID: \`${persona.id}\``,
    `- 割り当て役職: \`${matchSummary.assignedRole ?? "unknown"}\``,
    `- 勝敗結果: \`${matchSummary.winner ?? "unknown"}\``,
    `- 総ターン数 / 実行発言数: ${matchSummary.totalTurns} / ${matchSummary.playedSpeeches.length}`,
    "",
    "## 6. 局面別「らしさ」比較（元発言 vs 生成人格 AI の実戦発言）",
    "",
    "| 局面 (`SituationTag`) | 元プレイヤーの実発言（匿名化済み・抜粋） | 生成人格 AI の実戦発言（molf） | 対応ポイント |",
    "|---|---|---|---|",
  );

  const usedOriginals = new Set<string>();
  for (const tag of SITUATION_TAGS) {
    const candidates = input.anonymizedSamplesBySituation[tag];
    const orig =
      candidates.find(
        (s) => s.length >= 18 && s.length <= 220 && !usedOriginals.has(s),
      ) ??
      candidates.find((s) => s.length >= 18 && !usedOriginals.has(s)) ??
      candidates.find((s) => !usedOriginals.has(s)) ??
      candidates[0];
    if (orig !== undefined) {
      usedOriginals.add(orig);
    }
    const aiSpeech = matchSummary.playedSpeeches.find(
      (s) => s.situation === tag,
    );
    if (orig === undefined && aiSpeech === undefined) {
      continue;
    }
    const origText =
      orig !== undefined
        ? escapeMarkdownCell(orig.slice(0, 140))
        : "（この局面の抽出サンプルなし）";
    const aiText =
      aiSpeech !== undefined
        ? `[${aiSpeech.channel}] ${escapeMarkdownCell(aiSpeech.content)}`
        : "（当該試合では未発生の局面）";
    const note =
      aiSpeech !== undefined
        ? `一人称「${persona.speakingStyle.firstPerson}」・文字数${aiSpeech.content.length}字`
        : `方針定義済み: ${escapeMarkdownCell(persona.situationHeuristics[tag].slice(0, 60))}`;
    lines.push(`| \`${tag}\` | ${origText} | ${aiText} | ${note} |`);
  }

  lines.push("");
  return lines.join("\n");
}
