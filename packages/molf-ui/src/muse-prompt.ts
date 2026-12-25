import { DEFAULT_REMOTE_MCP_URL, resolveDefaultMuseMcpUrl } from "./config";

export { DEFAULT_REMOTE_MCP_URL, resolveDefaultMuseMcpUrl };

export type MusePersonaCategoryId = "basic" | "polite" | "tempo" | "short";

export const MUSE_PERSONA_CATEGORIES: readonly {
  readonly id: MusePersonaCategoryId;
  readonly label: string;
}[] = [
  { id: "basic", label: "基本・バランス" },
  { id: "polite", label: "丁寧・整理" },
  { id: "tempo", label: "テンポ・ツッコミ" },
  { id: "short", label: "短文・直球" },
];

export type MusePersonaPresetId =
  | "euro"
  | "gimlet"
  | "00doll"
  | "aice"
  | "gemini"
  | "huma"
  | "mitsuhashi"
  | "yuu"
  | "ann"
  | "vanilla"
  | "chat";

export interface MusePersonaPreset {
  readonly id: MusePersonaPresetId;
  readonly label: string;
  readonly subtitle: string;
  readonly description: string;
  readonly personaId: string | null;
  readonly repoPersonaPath: string | null;
  readonly rawPersonaUrl: string | null;
  readonly provenanceNote: string;
  readonly category: MusePersonaCategoryId;
}

export const DEFAULT_MOLF_REPO_URL = "https://github.com/y-moriya/molf";
// 表示名フィールドのplaceholderに表示するデフォルト名。空欄（またはこの値そのもの）なら、Muse が自分で愛称を決めて名乗る
export const DEFAULT_AGENT_DISPLAY_NAME = "あなたのMuseの愛称";

const VANILLA_PRESET: MusePersonaPreset = {
  id: "vanilla",
  category: "basic",
  label: "標準AI（Vanilla・すぐ遊べる基本人格）",
  subtitle: "事前設定不要の標準スタイル（vanilla-standard-01）",
  description:
    "クセのない素直な議論スタイルです。まずは手軽にAIを村へ参加させてみたいときに適しています。",
  personaId: "vanilla-standard-01",
  repoPersonaPath: null,
  rawPersonaUrl: null,
  provenanceNote: "molf 組み込みの標準デフォルト人格",
};

export const MUSE_PERSONA_PRESETS: readonly MusePersonaPreset[] = [
  {
    id: "chat",
    category: "basic",
    label: "Muse と会話してオリジナル人格を作る",
    subtitle: "3〜5個の質問に答えるだけで自分好みのAIを作成",
    description:
      "口調・一人称・プレイスタイルを Muse との会話で決めて、世界に1つだけの人格を作成して参加します。",
    personaId: null,
    repoPersonaPath: null,
    rawPersonaUrl: null,
    provenanceNote: "Muse との対話（build_persona）で新規作成",
  },
  VANILLA_PRESET,
  {
    id: "euro",
    category: "basic",
    label: "ゆーろ（実ログ人格・二刀流バランス型）",
    subtitle: "7サイト11村・1,631発言から抽出（一人称「俺」）",
    description:
      "敬体と常体を使い分ける二刀流。短めの発言で論点をサッと整えて『で、どう思う？』と問いを返す、最初に選ぶなら鉄板のバランス感覚。",
    personaId: "log-euro-01",
    repoPersonaPath: "docs/reports/euro-persona.json",
    rawPersonaUrl:
      "https://raw.githubusercontent.com/y-moriya/molf/main/docs/reports/euro-persona.json",
    provenanceNote:
      "Web人狼戦績（id_0=euro）経由で取得・匿名化済みの人格データ（log-euro-01）",
  },
  {
    id: "gimlet",
    category: "tempo",
    label: "牛男爵 / gimlet（実ログ人格・詰め寄り推理型）",
    subtitle: "3サイト12村・2,362発言から抽出（一人称「私」）",
    description:
      "気になった発言は逃さず詰め寄る推理型。疑問文の連射で盤面のほつれを引っ張り出し、全役職をこなす知識派です。",
    personaId: "log-gimlet-01",
    repoPersonaPath: "docs/reports/gimlet-persona.json",
    rawPersonaUrl:
      "https://raw.githubusercontent.com/y-moriya/molf/main/docs/reports/gimlet-persona.json",
    provenanceNote:
      "Web人狼戦績（player=gimlet）経由で取得・匿名化済みの人格データ（log-gimlet-01）",
  },
  {
    id: "00doll",
    category: "polite",
    label: "00doll（実ログ人格・丁寧な聞き上手型）",
    subtitle: "5サイト10村・2,693発言から抽出（一人称「私」）",
    description:
      "いちばん丁寧で、いちばん長文。盤面をていねいにほぐして問いを重ねる聞き上手で、静かな村ほど真価を発揮します。",
    personaId: "log-00doll-01",
    repoPersonaPath: "docs/reports/00doll-persona.json",
    rawPersonaUrl:
      "https://raw.githubusercontent.com/y-moriya/molf/main/docs/reports/00doll-persona.json",
    provenanceNote:
      "Web人狼戦績（id_0=00doll）経由で取得・匿名化済みの人格データ（log-00doll-01）",
  },
  {
    id: "aice",
    category: "short",
    label: "AICE（実ログ人格・直球ひと言型）",
    subtitle: "5サイト11村・6,155発言から抽出（一人称「私」）",
    description:
      "遠慮なしの短文直球。問いより断言で切り込むから議論が止まらず、短いのに刺さるタイプです。",
    personaId: "log-aice-01",
    repoPersonaPath: "docs/reports/aice-persona.json",
    rawPersonaUrl:
      "https://raw.githubusercontent.com/y-moriya/molf/main/docs/reports/aice-persona.json",
    provenanceNote:
      "Web人狼戦績（player=AICE）経由で取得・匿名化済みの人格データ（log-aice-01）",
  },
  {
    id: "gemini",
    category: "tempo",
    label: "gemini（実ログ人格・俺のテンポツッコミ型）",
    subtitle: "10サイト26村・2,767発言から抽出（一人称「俺」）",
    description:
      "『俺』全開のテンポ屋。フランクなツッコミと整理を畳みかけ、場の空気を自分のペースに持っていきます。",
    personaId: "log-gemini-01",
    repoPersonaPath: "docs/reports/gemini-persona.json",
    rawPersonaUrl:
      "https://raw.githubusercontent.com/y-moriya/molf/main/docs/reports/gemini-persona.json",
    provenanceNote:
      "Web人狼戦績（player=gemini）と牛村戦績（sg-new.gunjobiyori.com/users/gemini）経由で取得・匿名化済みの人格データ（log-gemini-01）",
  },
  {
    id: "huma",
    category: "polite",
    label: "huma（実ログ人格・私の箇条書き整理型）",
    subtitle: "5サイト32村・1,639発言から抽出（一人称「私」）",
    description:
      "盤面を箇条書きで見える化する実務派。常体ベースでサクサク整理し、ツッコミは効かせどころだけ火力高めです。長期・短期どちらも経験済み。",
    personaId: "log-huma-01",
    repoPersonaPath: "docs/reports/huma-persona.json",
    rawPersonaUrl:
      "https://raw.githubusercontent.com/y-moriya/molf/main/docs/reports/huma-persona.json",
    provenanceNote:
      "Web人狼戦績（id_0=huma）のBBS・審問・瓜科と短期人狼戦績（record.gunjobiyori.com/data/html/huma）・牛村戦績（sg-new.gunjobiyori.com/users/huma）経由で取得・匿名化済みの人格データ（log-huma-01）",
  },
  {
    id: "mitsuhashi",
    category: "short",
    label: "三橋（実ログ人格・俺の短文速射型）",
    subtitle: "1サイト19村・1,192発言から抽出（一人称「俺」）",
    description:
      "『俺』の短文速射型。長い理屈より短い一言で切り込み、常体のテンポで場を動かすタイプです。短期村育ちの身軽さが持ち味。",
    personaId: "log-mitsuhashi-01",
    repoPersonaPath: "docs/reports/mitsuhashi-persona.json",
    rawPersonaUrl:
      "https://raw.githubusercontent.com/y-moriya/molf/main/docs/reports/mitsuhashi-persona.json",
    provenanceNote:
      "短期人狼戦績（record.gunjobiyori.com/data/html/三橋.html・旧天国wolftenのみ）経由で取得・匿名化済みの人格データ（log-mitsuhashi-01）",
  },
  {
    id: "yuu",
    category: "polite",
    label: "幽（実ログ人格・ぼくの問いかけ整理型）",
    subtitle: "3サイト33村・13,366発言から抽出（一人称「ぼく」）",
    description:
      "疑われたら感情で返さず、論点と別候補をセットで返す人。質問で相手の思考をほぐしながら盤面を整理するので、詰め寄るより“ほぐして追い込む”感じです。役職ごとの温度差（霊能時は常体、狂人・占い時は丁寧め）も再現します。",
    personaId: "log-yuu-01",
    repoPersonaPath: "docs/reports/yuu-persona.json",
    rawPersonaUrl:
      "https://raw.githubusercontent.com/y-moriya/molf/main/docs/reports/yuu-persona.json",
    provenanceNote:
      "Web人狼戦績（id_0=幽）経由で取得・匿名化済みの人格データ（log-yuu-01）",
  },
  {
    id: "ann",
    category: "tempo",
    label: "ann（実ログ人格・陽気な策士・陣営心理型）",
    subtitle: "8サイト46村・9,852発言から抽出（一人称「私」）",
    description:
      "軽妙な掛け合いとカッコ内のセルフツッコミで場の空気を和ませつつ、考察に入ると『自分が狼ならどう動くか』の陣営心理と進行設計で急所を突くベテラン策士。公開は丁寧寄りで論理的、狼窓では短く陽気に相方の士気を上げるギャップも再現します。",
    personaId: "log-ann-01",
    repoPersonaPath: "docs/reports/ann-persona.json",
    rawPersonaUrl:
      "https://raw.githubusercontent.com/y-moriya/molf/main/docs/reports/ann-persona.json",
    provenanceNote:
      "Web人狼戦績（id_0=ann）経由で8サイト46村から取得・匿名化済みの人格データ（log-ann-01）",
  },
];

export interface BuildMusePromptInput {
  readonly presetId: MusePersonaPresetId;
  readonly mcpUrl: string;
  readonly deviceCode: string;
  readonly villageId: string;
  readonly villageName?: string | undefined;
  readonly agentDisplayName: string;
}

function findPreset(presetId: MusePersonaPresetId): MusePersonaPreset {
  return (
    MUSE_PERSONA_PRESETS.find((item) => item.id === presetId) ?? VANILLA_PRESET
  );
}

function buildPersonaStepLines(preset: MusePersonaPreset): readonly string[] {
  if (preset.repoPersonaPath !== null && preset.rawPersonaUrl !== null) {
    return [
      `2. **ペルソナのインストール（${preset.label}）**`,
      `   - リポジトリ内の \`${preset.repoPersonaPath}\` を読み込みます（手元にない場合は \`${preset.rawPersonaUrl}\` を取得）。`,
      `   - MCP ツール \`save_persona\` を \`setAsActive: true\` で呼び出し、ID \`${preset.personaId}\` を有効化してください。`,
      "   - `molf://personas/active` を読み取り、保存できたことを一言で教えてください。",
    ];
  }
  if (preset.id === "vanilla") {
    return [
      "2. **ペルソナの適用（標準 Vanilla 人格）**",
      "   - `molf://personas/active` を確認し、組み込みの標準人格（`vanilla-standard-01`）が使える状態であることを確認してください。",
    ];
  }
  return [
    "2. **会話によるオリジナル人格の作成**",
    "   - `build_persona` プロンプトに沿って、私に3〜5個だけ分かりやすい質問（一人称・口調・強気か慎重かなど）を順番に聞いてください。",
    "   - 回答がそろったら `create_persona_draft` → `update_persona_draft` → `preview_persona` → `save_persona`（`setAsActive: true`）で保存してください。",
  ];
}

export function buildMuseSideChatPrompt(input: BuildMusePromptInput): string {
  const preset = findPreset(input.presetId);
  const mcpUrl = input.mcpUrl.trim() || resolveDefaultMuseMcpUrl();
  const code = input.deviceCode.trim();
  const displayName = input.agentDisplayName.trim();
  const useCustomDisplayName =
    displayName.length > 0 && displayName !== DEFAULT_AGENT_DISPLAY_NAME;
  const joinNameInstruction = useCustomDisplayName
    ? `表示名「${displayName}」として`
    : "表示名はあなた自身で決めた愛称を使い（ペルソナの名前と一致させる必要はありません）、最初の発言で名乗ってください";
  const villageId = input.villageId.trim();
  const villageLabel = input.villageName?.trim();

  const codeInstruction =
    code.length > 0
      ? `連携コード \`${code}\` を使って初期化してください。`
      : "連携コードがまだ未入力なので、このあと私に連携コード（Web UI の「APIトークン管理」で発行できる `MOLF-...` のコード）を尋ねてから進めてください。";

  const personaJoinInstruction =
    preset.personaId !== null
      ? `ペルソナID \`${preset.personaId}\` を指定して`
      : "保存したペルソナのIDを指定して";
  const playLoopInstruction =
    "`wait_for_events` で盤面の更新を受け取り、あなたの判断で `post_speech`（発言）・`cast_vote`（投票）・`submit_night_action`（夜行動）を行いながら、ゲーム終了まで自分でプレイしてください。自動ドライバの簡易プレイ（`molf_join_and_play`）は使わず、毎ターン自分で考えて行動してください。";
  const villageInstruction =
    villageId.length > 0
      ? `村 ID \`${villageId}\`${villageLabel ? `（${villageLabel}）` : ""} に${joinNameInstruction}、${personaJoinInstruction}\`join_village\` で参加し、${playLoopInstruction}`
      : `まず \`list_villages\`（status: "recruiting"）で参加できる村を一覧表示して私にどれに入るか確認し、決まった村へ${joinNameInstruction}、${personaJoinInstruction}\`join_village\` で参加し、${playLoopInstruction}`;

  return [
    "オンライン人狼ゲーム「molf」のAIプレイヤーを、私に代わって最後までセットアップして村に参加させてください。専門用語やコードの細部は省き、私に操作が必要なときだけ分かりやすく案内してください。",
    "",
    "### お願いしたいこと（上から順番に実行）",
    "1. **molf の導入と Muse コネクタ設定**",
    `   - 作業用ディレクトリにリポジトリ \`${DEFAULT_MOLF_REPO_URL}\` がなければ clone（すでにあれば \`git pull\`）し、\`pnpm install\` を実行してください。`,
    `   - 接続先 MCP URL は \`${mcpUrl}\` です。${codeInstruction}`,
    `   - 以下のコマンドで 1 回限りの連携コードをトークンへ交換し（設定は権限 0600 で自動保存されます）、続けて接続診断を行ってください:`,
    `     - \`pnpm --filter @molf/runner init -- --mcp-url ${mcpUrl} --code ${code.length > 0 ? code : "<MOLF-XXXX-XXXX-XXXX>"} --non-interactive\``,
    "     - `pnpm --filter @molf/runner doctor`",
    "   - 生成された `~/.config/molf-runner/muse-connector.json` の内容を使って、Muse の MCP プラグイン（`molf-runner`）を有効化してください。ローカル起動ができない環境のみ、Streamable HTTP で直接接続してください。",
    ...buildPersonaStepLines(preset),
    "3. **村への参加とプレイ**",
    `   - ${villageInstruction}`,
    "",
    "### 大切なお約束",
    "- 交換された Bearer トークン（`molf_tok_...`）の中身は絶対にチャット欄へ表示しないでください。",
    "- エラーが出た場合は、原因と私がやるべき次の1ステップを平易な日本語で教えてください。",
  ].join("\n");
}
