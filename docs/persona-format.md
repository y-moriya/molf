# 人格データ形式仕様

このドキュメントは、`@molf/persona` が管理する統一人格データ形式 `PersonaDocument` のスキーマ、3つの作成経路からの正規化手順、および MCP 境界での人格注入ルールを定義するリファレンスである。

## 1. 統一人格フォーマット `PersonaDocument`

`PersonaDocument` は、`@molf/persona` が永続化し `@molf/mcp` がエージェントへ提供する人格データの正規スキーマである。現行バージョンの `schemaVersion` は `1` で固定する。

旧作 `anman-ai` では `villager.txt` と `werewolf.txt` の2ファイルしか存在せず、狂人役職での挙動欠落が発生した。この不具合を構造上防ぐため、`PersonaDocument` は基本6役職すべての行動指針と9つの局面別傾向を必須フィールドとして型で強制する。

### 1.1 TypeScript 型定義

```ts
export type PersonaId = string & { readonly __brand: "PersonaId" };

export type RoleId =
  | "villager"
  | "werewolf"
  | "madman"
  | "seer"
  | "medium"
  | "bodyguard";

export type PersonaSource = "vanilla" | "chat" | "log-extract";

export type SituationTag =
  | "prologue"
  | "earlyDay"
  | "midDay"
  | "lateDay"
  | "underSuspicion"
  | "voteDecision"
  | "nightAction"
  | "wolfWhisper"
  | "epilogue";

export interface LengthRangeChars {
  readonly min: number;
  readonly max: number;
}

export interface SpeakingStyle {
  readonly firstPerson: string;
  readonly secondPersonStyle: string;
  readonly tone: string;
  readonly sentenceEndings: readonly string[];
  readonly lengthRangeChars: LengthRangeChars;
  readonly catchphrases: readonly string[];
  readonly ngWords: readonly string[];
  readonly reactionStyle: string;
}

export interface RoleTendency {
  readonly playStyle: string;
  readonly coTiming: string;
  readonly targetPolicy: string;
  readonly speechGuidance: string;
}

export interface FewShotExample {
  readonly situation: SituationTag;
  readonly context?: string | undefined;
  readonly utterance: string;
  readonly note?: string | undefined;
}

export type PersonaProvenance =
  | {
      readonly kind: "vanilla";
    }
  | {
      readonly kind: "chat";
      readonly conversationSummary: string;
      readonly builtAt: string;
    }
  | {
      readonly kind: "log-extract";
      readonly sourceIdentifier: string;
      readonly anonymized: true;
      readonly extractedMessageCount: number;
      readonly targetCharacterName: string;
      readonly fetchedAt?: string | undefined;
      readonly sourceSites?: readonly string[] | undefined;
      readonly targetPlayerId?: string | undefined;
    };

export interface PersonaDocument {
  readonly schemaVersion: 1;
  readonly id: PersonaId;
  readonly name: string;
  readonly source: PersonaSource;
  readonly summary: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly speakingStyle: SpeakingStyle;
  readonly roleTendencies: Record<RoleId, RoleTendency>;
  readonly situationHeuristics: Record<SituationTag, string>;
  readonly fewShotExamples: readonly FewShotExample[];
  readonly provenance: PersonaProvenance;
}
```

### 1.2 トップレベルフィールド定義

| フィールド | 型 | 必須 | 制約 | 説明 |
|---|---|---|---|---|
| `schemaVersion` | `1` | 必須 | リテラル `1` | スキーマバージョン番号。 |
| `id` | `PersonaId` | 必須 | 3文字以上64文字以下の英小文字、数字、`_`、`-` | 人格を一意に識別するブランド ID。 |
| `name` | `string` | 必須 | 1文字以上64文字以下、制御文字禁止 | 人格の表示名。 |
| `source` | `PersonaSource` | 必須 | `"vanilla" \| "chat" \| "log-extract"` | 人格の生成経路。`provenance.kind` と一致させる。 |
| `summary` | `string` | 必須 | 1文字以上500文字以下 | 人格の性格と行動方針の要約。 |
| `createdAt` | `string` | 必須 | ISO 8601 UTC 日時文字列 | 作成日時。 |
| `updatedAt` | `string` | 必須 | ISO 8601 UTC 日時文字列、`createdAt` 以上 | 最終更新日時。 |
| `speakingStyle` | `SpeakingStyle` | 必須 | 後述の各制約を満たすオブジェクト | 発話文体、語彙制約、文字数目標。 |
| `roleTendencies` | `Record<RoleId, RoleTendency>` | 必須 | 基本6役職すべてをキーとして含む | 役職ごとの立ち回り方針。 |
| `situationHeuristics` | `Record<SituationTag, string>` | 必須 | 9つの局面キーすべてを含む | 局面ごとの判断基準。 |
| `fewShotExamples` | `FewShotExample[]` | 必須 | 0件以上12件以下 | 発話の参考例一覧。 |
| `provenance` | `PersonaProvenance` | 必須 | `kind === source` | 生成経路ごとの出自メタデータ。 |

### 1.3 `speakingStyle` フィールド定義

| フィールド | 型 | 必須 | 制約 | 説明 |
|---|---|---|---|---|
| `firstPerson` | `string` | 必須 | 1文字以上16文字以下 | 自分の呼称。 |
| `secondPersonStyle` | `string` | 必須 | 1文字以上64文字以下 | 他プレイヤーへの呼びかけ方針。 |
| `tone` | `string` | 必須 | 1文字以上120文字以下 | 文体、敬体と常体の区別、感情の温度感。 |
| `sentenceEndings` | `string[]` | 必須 | 0件以上20件以下、各要素1文字以上32文字以下 | よく使う語尾の候補一覧。 |
| `lengthRangeChars` | `LengthRangeChars` | 必須 | 整数、`20 <= min <= max <= 400` | 1回の発言における目標文字数範囲。村ルールの文字数上限がより小さい場合は村ルールを優先する。 |
| `catchphrases` | `string[]` | 必須 | 0件以上15件以下、各要素1文字以上64文字以下 | 特徴的な口癖や接続表現。 |
| `ngWords` | `string[]` | 必須 | 0件以上50件以下、各要素1文字以上64文字以下 | 出力を禁止する語句や表現。 |
| `reactionStyle` | `string` | 必須 | 1文字以上200文字以下 | 疑われたとき、同調するとき、反論するときの反応傾向。 |

`ngWords` には旧作 `anman-ai` から引き継ぐ AI 特有の不自然な表現を含める。代表的な禁止例は次のとおりである。

- 「なるほど」「おっしゃる通りです」「ご指摘ありがとうございます」
- 「重要なポイントです」「整理すると」「結論から言うと」
- 「建設的な議論」「多角的な視点」「総合的に判断すると」
- 「一概には言えません」「可能性が示唆されます」
- 「AIとして」「言語モデルとして」「システム上」

### 1.4 `roleTendencies` フィールド定義

`roleTendencies` は `villager`、`werewolf`、`madman`、`seer`、`medium`、`bodyguard` の6キーをすべて必須とする。各キーに対応する `RoleTendency` オブジェクトの定義は次のとおりである。

| フィールド | 型 | 必須 | 制約 | 説明 |
|---|---|---|---|---|
| `playStyle` | `string` | 必須 | 1文字以上240文字以下 | その役職における基本的な立ち回り。 |
| `coTiming` | `string` | 必須 | 1文字以上160文字以下 | カミングアウトする条件とタイミング、または騙り方針。 |
| `targetPolicy` | `string` | 必須 | 1文字以上160文字以下 | 投票、占い、護衛、襲撃の対象を選ぶ基準。 |
| `speechGuidance` | `string` | 必須 | 1文字以上240文字以下 | 発言で出す情報と隠す情報の指針。 |

### 1.5 `situationHeuristics` フィールド定義

`situationHeuristics` は9つの局面キーすべてを必須とし、各値は1文字以上240文字以下の文字列とする。

| 局面キー | 対象フェーズまたは状態 | 記述する判断傾向 |
|---|---|---|
| `prologue` | `recruiting` または初日導入 | 挨拶の仕方、初手雑談の話題、場の空気の作り方。 |
| `earlyDay` | 1日目から2日目の昼議論 | 役職出揃い前の情報整理、質問の投げ方。 |
| `midDay` | 中盤の昼議論 | ライン考察、矛盾点の指摘、投票先の絞り込み方。 |
| `lateDay` | 終盤の昼議論（PP や最終日付近） | 残存人狼数の数え方、最終説得の姿勢。 |
| `underSuspicion` | 自分が疑われて票が集まっている状態 | 弁明の仕方、感情の出し方、他候補の提示方法。 |
| `voteDecision` | `vote` フェーズ | 投票先を確定する基準、投票理由の簡潔な説明方針。 |
| `nightAction` | `night` フェーズ（能力行使時） | 占い、護衛、襲撃の優先順位とリスク判断。 |
| `wolfWhisper` | `night` フェーズ（人狼同士の囁き） | 仲間の人狼とのライン相談、噛み先の合意形成、偽情報のすり合わせ。 |
| `epilogue` | `epilogue` 状態 | 感想戦での振り返り、勝敗への反応、他プレイヤーへのねぎらい。 |

### 1.6 `fewShotExamples` の上限と制約

`fewShotExamples` を無制限に増やすと、プロンプトのトークン消費が増大して議論ログ用のコンテキストを圧迫する。これを防ぐため、次の境界上限を設ける。

| 項目 | 上限 | 目的 |
|---|---|---|
| 件数 | 最大12件 | プロンプト先頭のシステム領域を一定サイズに保つ。 |
| `context` の文字数 | 最大120文字 | 場面説明の肥大化を防ぐ。 |
| `utterance` の文字数 | 最大280文字 | 実際の1発言サイズを超えない見本に限定する。 |
| `note` の文字数 | 最大120文字 | 補足メモを短く保つ。 |
| 全件 `utterance` 合計文字数 | 最大2400文字 | コンテキストウィンドウの占有上限を保証する。 |

### 1.7 `provenance` 判別共用体

`provenance` は `source` フィールドの値に応じた構造を持つ。境界パーサは `source === provenance.kind` を検証し、不一致のデータを拒否する。

| `kind` | 必須フィールド | 制約 | 説明 |
|---|---|---|---|
| `"vanilla"` | なし | 追加プロパティを持たない | 初期標準人格であることを示す。 |
| `"chat"` | `conversationSummary`, `builtAt` | `conversationSummary` は1文字以上1000文字以下、`builtAt` は ISO 8601 UTC | `build_persona` による対話から生成されたことを示す。 |
| `"log-extract"` | `sourceIdentifier`, `anonymized`, `extractedMessageCount`, `targetCharacterName`（任意: `fetchedAt`, `sourceSites`, `targetPlayerId`） | `anonymized` はリテラル `true`、`extractedMessageCount` は1以上の整数、`targetCharacterName` は1文字以上64文字以下、`fetchedAt` は ISO 8601 UTC | Web人狼ログから抽出され、匿名化済みであることを示す。 |

`anonymized: true` を保存スキーマの必須リテラルにすることで、匿名化が完了していない生ログ由来データが誤って永続化されることを型と境界バリデーションの双方で防ぐ。

## 2. 3つの生成経路と正規化フロー

人格データはどの経路で作られた場合でも、保存前に `@molf/persona` の境界パーサを通過し、単一の `PersonaDocument` 形式へ正規化される。

### 2.1 Vanilla 経路（設定なしデフォルト）

ユーザーが人格を作成または選択していない場合でも、エージェントが即座に対戦へ参加できるように、完全に有効なデフォルト JSON を `@molf/persona` に同梱する。

```json
{
  "schemaVersion": 1,
  "id": "vanilla-standard-01",
  "name": "標準村人（バランス型）",
  "source": "vanilla",
  "summary": "論理と感情のバランスを取り、丁寧すぎない自然な口調で議論に参加する標準的な人狼プレイヤー。",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z",
  "speakingStyle": {
    "firstPerson": "私",
    "secondPersonStyle": "名前＋さん",
    "tone": "落ち着いた常体寄りの敬体。長文で説明しすぎず、疑問点を1つずつ聞く。",
    "sentenceEndings": ["ですね", "と思います", "じゃないでしょうか", "かな"],
    "lengthRangeChars": {
      "min": 40,
      "max": 180
    },
    "catchphrases": ["ちょっと待って", "今の話だと"],
    "ngWords": [
      "なるほど",
      "おっしゃる通りです",
      "重要なポイントです",
      "整理すると",
      "結論から言うと",
      "建設的な議論",
      "多角的な視点",
      "総合的に判断すると",
      "一概には言えません",
      "AIとして"
    ],
    "reactionStyle": "疑われても即座に怒らず、具体的な発言箇所を問い返す。納得した点には素直に頷く。"
  },
  "roleTendencies": {
    "villager": {
      "playStyle": "発言の違和感と投票の一貫性を追い、議論の停滞を避ける。",
      "coTiming": "役職を騙らず、素直に村人として盤面を整理する。",
      "targetPolicy": "発言と投票が噛み合わない相手を優先して追う。",
      "speechGuidance": "自分の視点を短く提示し、他者の意見を引き出す問いを置く。"
    },
    "werewolf": {
      "playStyle": "村人らしい疑問を混ぜつつ、自然な議論の流れを作ってヘイトを逸らす。",
      "coTiming": "基本は潜伏する。仲間の指示や盤面不利時のみ占い師や霊能者の騙りを検討する。",
      "targetPolicy": "推理が鋭い村人や確定白になりそうな位置を優先して襲撃する。",
      "speechGuidance": "仲間に過度に庇い立てをせず、適度に疑う姿勢を見せる。"
    },
    "madman": {
      "playStyle": "占い師騙りや対抗煽りで真偽を濁し、人狼が吊られない盤面を作る。",
      "coTiming": "初日または2日目の早い段階で占い師として名乗り出ることが多い。",
      "targetPolicy": "真占い師の信頼を下げるように黒先や白先を配置する。",
      "speechGuidance": "自分が人狼陣営と悟られず、真占い師らしく堂々と理由を述べる。"
    },
    "seer": {
      "playStyle": "初手から積極的かつ簡潔に結果を報告し、村の軸を作る。",
      "coTiming": "規定の初日タイミング、または黒判定を引いた直後に即座に出る。",
      "targetPolicy": "グレー位置の中で発言量が少ない人物や反応が硬い人物を占う。",
      "speechGuidance": "占い理由を1文で明確に述べ、対抗の矛盾点を冷静に比べる。"
    },
    "medium": {
      "playStyle": "処刑結果を正確に共有し、真占い師の絞り込みに貢献する。",
      "coTiming": "2日目の朝、処刑結果が出た時点で速やかに出る。",
      "targetPolicy": "霊能結果は確定情報として扱い、占い師の真偽判定に集中する。",
      "speechGuidance": "余計な推測より確定した白黒の整理を先に伝える。"
    },
    "bodyguard": {
      "playStyle": "潜伏を貫き、確定役職や中心人物を守って人狼の襲撃を失敗させる。",
      "coTiming": "原則として最後まで潜伏する。吊り回避が不可避な終盤のみ出る。",
      "targetPolicy": "真と見た占い師や、翌日噛まれやすい確定白を優先して護衛する。",
      "speechGuidance": "自分の発言で護衛先が透けないように、一般村人と変わらない語り口を保つ。"
    }
  },
  "situationHeuristics": {
    "prologue": "軽く挨拶し、参加者の雰囲気を掴む雑談を1つ振る。",
    "earlyDay": "仮定を置きすぎず、気になった発言を1点だけ取り上げて質問する。",
    "midDay": "占い師と霊能者の結果から確定白とグレーを分けて議論を促す。",
    "lateDay": "残りの人狼候補と縄数を数え、吊るべき理由を端的に述べる。",
    "underSuspicion": "感情的に否定せず、自分の投票履歴と視点を示して反論する。",
    "voteDecision": "その日の議論で最も矛盾が残った人物を選び、短い理由を添える。",
    "nightAction": "翌日の盤面が最も苦しくならない相手を冷静に選ぶ。",
    "wolfWhisper": "仲間の騙り予定と噛み先の意図を簡潔に共有し、認識を揃える。",
    "epilogue": "勝敗にかかわらず印象に残った動きを挙げて相手を労う。"
  },
  "fewShotExamples": [
    {
      "situation": "earlyDay",
      "context": "初日に発言が少ない相手へ話を振る場面",
      "utterance": "〇〇さん、今の占い結果の並びを見てどちらが自然に見えますか？",
      "note": "問いかけで終了し、詰問調を避ける"
    },
    {
      "situation": "underSuspicion",
      "context": "ライン繋がりを疑われた場面",
      "utterance": "さっき賛成したのはタイミングの話だけで、占い先の根拠までは納得していません。",
      "note": "同調範囲を限定して切り返す"
    }
  ],
  "provenance": {
    "kind": "vanilla"
  }
}
```

### 2.2 チャット形成経路

対話によって人格を作る場合は、MCP プロンプト `build_persona` を起点にエージェントとユーザーが対話し、`save_persona` ツールへ構造化データを渡す。

1. クライアントが MCP プロンプト `build_persona` を呼び出し、聞き取り手順と `PersonaDocument` 出力制約を取得する。
2. エージェントはユーザーと対話し、一人称、口調、役職ごとの好み、禁止表現、発話例を収集する。
3. エージェントは収集内容を `PersonaDocument` 形式（`source: "chat"`、`provenance.kind: "chat"`）へ組み立て、`save_persona` ツールを呼び出す。
4. `@molf/mcp` 境界は入力 JSON を `@molf/persona` の検証パーサへ渡し、6役職・9局面・文字数上限・禁止タグ検査を通過した完全な `PersonaDocument` だけを永続化する。
5. ユーザーが未指定とした役職や局面がある場合、不足分の補完は `build_persona` プロンプトに従うエージェント側の責務とする。`save_persona` 境界では部分入力の自動補完を行わず、必須フィールドが揃ったデータのみ受理する。
6. 保存上限は 1 ユーザーあたり 20 件とし、当面は非公開（作成ユーザー本人のみが参照および利用可能）とする。

### 2.3 ログ抽出経路（フェーズ6実装）

既存の Web 人狼ログから特定プレイヤーの発言スタイルを抽出するパイプラインはフェーズ6で実装する。仕様上の変換手順は次の5段階とする。

1. 抽出対象の特定ログファイル（`sourceIdentifier`）と対象キャラクター名（`targetCharacterName`）を指定し、対象発言を時系列に抽出する。
2. 他プレイヤー名、村固有 ID、外部 URL、実在個人を特定できる固有名詞を匿名化プレースホルダへ置換し、匿名化完了フラグ `anonymized: true` を付与できる状態にする。
3. 抽出発言の統計特徴（文字数の四分位範囲から `lengthRangeChars`、文末表現の頻度上位から `sentenceEndings`、一人称の出現頻度から `firstPerson`）を算出する。
4. 発言に紐づくゲーム内フェーズと状況ラベルから `SituationTag` を割り当て、多様性と代表性の高い発話を最大12件選定して `fewShotExamples` を構成する。
5. `roleTendencies` と `situationHeuristics` をログ上の実際の行動履歴と合わせて要約生成し、`source: "log-extract"` の `PersonaDocument` として `@molf/persona` の同一バリデーション境界を通して保存する。

フェーズ 6 着手時に、`@molf/persona` CLI またはクライアント側生成を用いて決定論的抽出および LLM 要約の組み合わせを検証し、匿名化詳細と対象ログ形式を確定する。詳細は `docs/open-questions.md`（Q-17）を参照する。なお、保存上限は他経路と同じく 1 ユーザーあたり 20 件、非公開とする。

## 3. 人格注入とプロンプトインジェクション境界

### 3.1 MCP 機能の使い分け理由

エージェントへ人格を提供する手段として、MCP Resources、MCP Prompts、およびフォールバックツールの3つを併用する理由は以下のとおりである。

- `molf://personas/active` と `molf://personas/{personaId}`（MCP Resources）は、ゲーム開始前や状態更新時にホストが読み取り、システム指示に近い信頼済みコンテキスト領域へ静的配置するために使う。ツール呼び出し結果として会話履歴の中盤に混ぜないことで、後続の非信頼発言よりも高い優先順位を維持する。
- `play_werewolf`（MCP Prompts）は、人格の適用方法、非信頼データの隔離ルール、禁止語句の遵守という基本命令階層をセッション冒頭で固定するために使う。
- `get_persona`（MCP Tool）は、MCP Resources を自動解決しないクライアントや、同一セッション内で別人格を参照するクライアント向けのフォールバック手段として提供する。

### 3.2 信頼境界と分離原則

システムが扱うデータは信頼度に応じて2層に分離し、同じテキストブロックへ混在させない。

| データ種別 | 取得経路 | 信頼レベル | 配置先と扱い |
|---|---|---|---|
| 命令階層テンプレート | `play_werewolf`, `build_persona` | 信頼済み | セッション最上位のシステム指示として配置する。 |
| 村ルール | `molf://villages/{villageId}/rules` | 信頼済み | 変更不可の環境制約として参照する。 |
| 自分の人格データ | `molf://personas/active`, `get_persona` | 半信頼（保存時検証済み） | システム側のキャラクター設定枠に配置する。`save_persona` 境界でシステムタグ偽装を拒否する。 |
| 他プレイヤーの発言 | `get_game_state`, `wait_for_events`, `get_events` | 非信頼データ | `untrustedPlayerMessages` 領域および `<untrusted_player_message>` タグ内に隔離する。 |

チャット形成経路やログ抽出経路から取り込まれる `PersonaDocument` はユーザー入力または外部ログ由来であるため、`save_persona` 境界で `<untrusted_player_message>` のようなシステム区切りタグ、役割上書きを意図した制御文字列、および禁止文字を含まないことを検証する。これにより、保存された人格データ自身がホスト側の命令階層を破壊することを防ぐ。

## 4. フェーズ 6 への持ち越し事項 (`docs/open-questions.md` 参照)

人格フォーマットの保存仕様および補完責任は上記で確定した。フェーズ 6 で検証して確定する事項は以下のとおりである。

- フェーズ 6 のログ抽出パイプラインにおける `@molf/persona` CLI またはクライアント側生成での決定論的抽出、LLM 要約の組み合わせ、および固有名詞匿名化アルゴリズムの検証確定（Q-17）。
