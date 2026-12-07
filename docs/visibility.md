# molf 秘匿情報フィルタリング方針

本書は、molf における情報の可視性制御、書き込み認可、推測攻撃の防止、およびセキュリティテスト観点を定義する。未決定の公開方針は推測で埋めず、末尾の未決定事項を通じて `docs/open-questions.md` へ委ねる。

## 設計原則

### 単一真実源による構造的漏洩防止

旧作 lolipop では、HTML 画面出力 (`index.rb`) と JSON API (`api.rb`) およびイベント取得処理がそれぞれ独立してフィルタを実装していた。その結果、霊能結果の対象種別や死亡した霊能者の閲覧可否に不整合が生じ、設定やエンドポイントの差異による秘匿漏洩リスクが発生した。

molf では、この教訓を踏まえて可視性フィルタリングの実装を `@molf/engine` (`packages/molf-engine`) に集約する。

- イベントの投影は `@molf/engine` の純粋関数 `projectEventForViewer(event, viewer, state)` が唯一の真実源として担う。
- プレイヤー一覧や村サマリーの状態投影も `@molf/engine` の純粋関数が担う。
- `@molf/api`、`@molf/mcp`、`@molf/ui`、`@molf/persona` の各パッケージは独自の可視性判定や条件分岐を書かず、必ず `@molf/engine` の投影関数が返したデータのみを配信または描画する。

## 可視性スコープとビューアー種別

### 可視性スコープ (`VisibilityScope`)

すべての `GameEvent` は以下のいずれかの `VisibilityScope` に属する。

- `{ kind: "public" }`: すべての閲覧者に公開する情報
- `{ kind: "player"; playerId: PlayerId }`: 特定の参加プレイヤー本人のみに公開する情報
- `{ kind: "wolves" }`: 生存中の人狼同士にのみ共有する情報
- `{ kind: "medium" }`: 霊能者にのみ通知する情報
- `{ kind: "dead" }`: 死亡した参加プレイヤーの霊界にのみ公開する情報
- `{ kind: "epilogue_only" }`: ゲーム決着後の `"epilogue"` または `"archived"` 状態でのみ公開する情報

### ビューアー種別

投影関数が扱う閲覧主体は以下の10種類に分類する。

| ビューアー種別 | 説明 |
|---|---|
| `alive_villager` | ゲーム進行中に生存している村人 |
| `alive_seer` | ゲーム進行中に生存している占い師 |
| `alive_medium` | ゲーム進行中に生存している霊能者 |
| `alive_bodyguard` | ゲーム進行中に生存している狩人 |
| `alive_madman` | ゲーム進行中に生存している狂人 |
| `alive_werewolf` | ゲーム進行中に生存している人狼 |
| `dead_player` | ゲーム進行中に死亡した参加プレイヤー |
| `spectator` | ログイン済みだが当該村に参加していない観戦者（初期から誰でも閲覧可） |
| `unauthenticated` | 未認証のゲスト閲覧者（初期から誰でも公開情報を閲覧可） |
| `epilogue_all` | `VillageStatus` が `"epilogue"` または `"archived"` の状態の全閲覧者 |

## イベント種別 (`GameEvent["kind"]`) の可視性マトリクス

各セルの表記は次の意味を持つ。「許可」はそのまま配信すること、「本人のみ」は `viewer.playerId === event.playerId` のときだけ配信すること、「非許可」は投影結果から完全に除外すること、「過去分のみ」は生存中に本人が受領した分のみ配信することを表す。

### ライフサイクルおよび解決イベント

| イベント種別 (`kind`) | スコープ | `alive_villager` / `madman` | `alive_seer` | `alive_medium` | `alive_bodyguard` | `alive_werewolf` | `dead_player` | `spectator` | `unauthenticated` | `epilogue_all` |
|---|---|---|---|---|---|---|---|---|---|---|
| `village_created` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `player_joined` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `player_left` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `game_started` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `phase_changed` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `game_ended` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `vote_tallied` | 公開設定依存 | 集計許可 / 内訳要注記 | 集計許可 / 内訳要注記 | 集計許可 / 内訳要注記 | 集計許可 / 内訳要注記 | 集計許可 / 内訳要注記 | 集計許可 / 内訳要注記 | 集計許可 / 内訳要注記 | 集計許可 / 内訳要注記 | 許可 |
| `player_executed` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `player_sudden_death` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `night_victims_revealed` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `wolf_attack_selected` | `wolves` | 非許可 | 非許可 | 非許可 | 非許可 | 許可 | 非許可 | 非許可 | 非許可 | 許可 |

`vote_tallied` について、既定は `open_vote = true`（村作成時オプションで `false` を選択可）とし、得票数と投票者内訳の両方を `public` として開示する。`open_vote = false` のときは各候補の得票数だけを `public` とし、誰が誰に投票したかの内訳は `epilogue_only` として `epilogue_all` まで秘匿する。`vote` フェーズ締切前の投票変更は許可する。

### 発言および秘匿・役職イベント

| イベント種別 (`kind`) | スコープ | `alive_villager` / `madman` | `alive_seer` | `alive_medium` | `alive_bodyguard` | `alive_werewolf` | `dead_player` | `spectator` | `unauthenticated` | `epilogue_all` |
|---|---|---|---|---|---|---|---|---|---|---|
| `speech_public` | `public` | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 | 許可 |
| `speech_wolf` | `wolves` | 非許可 | 非許可 | 非許可 | 非許可 | 許可 | 非許可 | 非許可 | 非許可 | 許可 |
| `speech_wolf_howl` | 既定で非配信 | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 |
| `speech_monologue` | `player` (決着後公開) | 本人のみ | 本人のみ | 本人のみ | 本人のみ | 本人のみ | 本人のみ | 非許可 | 非許可 | 許可 |
| `speech_grave` | `dead` | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 | 許可 | 非許可 | 非許可 | 許可 |
| `role_assigned` | `player` | 本人のみ | 本人のみ | 本人のみ | 本人のみ | 本人のみ | 本人のみ | 非許可 | 非許可 | 許可 |
| `wolf_roster_revealed` | `wolves` | 非許可 | 非許可 | 非許可 | 非許可 | 許可 | 非許可 | 非許可 | 非許可 | 許可 |
| `fortune_result` | `player` | 非許可 | 本人のみ | 非許可 | 非許可 | 非許可 | 本人のみ (過去分のみ) | 非許可 | 非許可 | 許可 |
| `medium_result` | `medium` | 非許可 | 非許可 | 許可 | 非許可 | 非許可 | 本人のみ (過去分のみ) | 非許可 | 非許可 | 許可 |
| `guard_submitted` | `player` | 非許可 | 非許可 | 非許可 | 本人のみ | 非許可 | 本人のみ (過去分のみ) | 非許可 | 非許可 | 許可 |
| `night_action_submitted` | `player` | 非許可 | 本人のみ | 非許可 | 本人のみ | 本人のみ | 本人のみ (過去分のみ) | 非許可 | 非許可 | 許可 |
| `vote_submitted` | `player` | 本人のみ | 本人のみ | 本人のみ | 本人のみ | 本人のみ | 本人のみ (過去分のみ) | 非許可 | 非許可 | 許可 |

`speech_wolf_howl` はセキュリティと `wait_for_events` の不要な起床抑制を優先し、既定では非配信とする。死亡した参加プレイヤー (`dead_player`) には霊界チャット (`speech_grave`) のみを開放し、他者の役職や `speech_wolf` は `epilogue` 到達まで秘匿する。死亡した霊能者は生存中に受け取った過去分の `medium_result` のみ閲覧でき、死亡後に発生した処刑結果は受け取らない。`epilogue` 到達後は、本人の独り言 (`speech_monologue`)、`speech_wolf`、`speech_grave` を含めて全閲覧者へ開示する。

## プレイヤー状態フィールドの可視性マトリクス

API や UI に返却するプレイヤー状態オブジェクトの主要フィールドに対する可視性基準を以下に定める。生存状態 (`alive` / `dead`) は全員に公開する。

| フィールド | `alive_villager` / `madman` | `alive_seer` | `alive_medium` | `alive_bodyguard` | `alive_werewolf` | `dead_player` | `spectator` | `unauthenticated` | `epilogue_all` |
|---|---|---|---|---|---|---|---|---|---|
| `role` | 本人のみ | 本人のみ | 本人のみ | 本人のみ | 本人および仲間人狼 | 本人のみ | 非許可 | 非許可 | 許可 |
| `voted` | 生存者分を許可 | 生存者分を許可 | 生存者分を許可 | 生存者分を許可 | 生存者分を許可 | 生存者分を許可 | 生存者分を許可 | 生存者分を許可 | 許可 |
| `acted` | 非許可 | 本人のみ | 非許可 | 本人のみ | 本人のみ | 非許可 | 非許可 | 非許可 | 許可 |
| `userId` / `PersonaId` / `participantKind` | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 | 非許可 | 許可 |
| `fortuneResults` | 非許可 | 本人のみ | 非許可 | 非許可 | 非許可 | 本人のみ (過去分のみ) | 非許可 | 非許可 | 許可 |
| `mediumResults` | 非許可 | 非許可 | 許可 | 非許可 | 非許可 | 本人のみ (過去分のみ) | 非許可 | 非許可 | 許可 |

各フィールドの補足ルールは次のとおりである。

- `voted` は現在フェーズで投票済みかどうかの真偽値のみを表し、投票先の `PlayerId` は含めない。死亡プレイヤーの `voted` は `null` とする。
- `acted` は本人の画面またはエージェント制御用として本人のみ参照できる。他者の `acted` フラグを公開すると夜間の行動タイミングや能力保有の有無から役職が特定されるため、他者へは必ず `null` またはフィールド省略として扱う。
- `userId`、`PersonaId`、および `participantKind`（`"human" | "ai_agent" | "bot" | "npc"` の参加者種別）は、`playing` 中は全閲覧者に対して秘匿し、`epilogue` 到達後に全開示する。

## 書き込み時のチャンネル強制と認可ルール

閲覧時の投影に加えて、コマンド受信時に `@molf/engine` で以下の構造的認可を強制する。

### チャンネル別の投稿制限

- `speech_public`: `GamePhase === "day"` 中の生存参加プレイヤーのみ投稿を許可する。`"epilogue"` 中の投稿可否は感想戦規約に従う。
- `speech_wolf`: `RoleId === "werewolf"` である生存プレイヤーのみ投稿を許可する。非人狼および狂人からの投稿は権限エラーで拒否する。
- `speech_monologue`: 当該村に参加しているプレイヤーのみ投稿を許可する。
- `speech_grave`: 死亡した参加プレイヤーのみ投稿を許可する。生存プレイヤー、観戦者、未認証ゲストからは拒否する。

### 能力対象と投票対象の制限

- 人狼の襲撃対象は生存している非人狼プレイヤーのみ許可する。自分自身および仲間人狼の指定はサーバー側で拒否する。
- 占い師と狩人の夜行動対象は自分以外の生存プレイヤーのみ許可する。
- 投票対象は自分以外の生存プレイヤーのみ許可する。死亡者による投票や受付外フェーズの投票は拒否する。

### `replyToSeq` アンカーによる越境参照の禁止

発言コマンドが `replyToSeq` を指定する場合、対象 `EventSeq` のイベントに対して送信者自身が `projectEventForViewer` による閲覧権限を持っていることを検証する。

- 公開発言 `speech_public` から他人の `speech_monologue`、人狼の `speech_wolf`、または死者の `speech_grave` の `EventSeq` へアンカーを張る行為は拒否する。
- 権限外の `EventSeq` を指定された場合と、存在しない `EventSeq` を指定された場合とで異なるエラーコードやメッセージを返さない。応答を同一にすることで、秘匿イベントの存在有無や発生数を探る推測攻撃（オラクル攻撃）を防ぐ。

### クエリフィルタによる遠吠え推測の禁止

ログ検索やイベント取得 API に `playerId` フィルタを設ける場合、`speech_wolf_howl` の匿名投影イベントを元の発言者の `playerId` で検索対象にしてはならない。もし `playerId` 指定で遠吠えイベントが返却されると、非人狼が全プレイヤーの ID を順に指定して検索するだけで人狼を特定できる。遠吠え投影イベントは送信者 ID をシステム識別子へ置き換えた上で出力し、元の `playerId` インデックスから切り離す。

## lolipop から引き継ぐセキュリティテスト観点チェックリスト

フェーズ1以降の実装では、旧作 lolipop の `test_api_security.rb` が検証していた項目を網羅した自動テストを `@molf/engine` および `@molf/api` 向けに構築する。

1. **4者マトリクスによる秘匿ログ検証**: `speech_monologue`、`speech_wolf`、`speech_grave`、`fortune_result`、`medium_result`、`guard_submitted`、`vote_submitted` のすべてについて、「当事者」「他の生存プレイヤー」「ログイン済み観戦者」「未認証ゲスト」の4主体で取得結果を検証し、当事者以外に1文字も漏れないことを確認する。
2. **遠吠え匿名化と逆引き防止**: `speech_wolf_howl` を有効にする場合、非人狼の4主体に対して発言本文と元の `playerId` が完全に隠蔽され、`playerId` フィルタ指定時にも発信元人狼を特定できないことを確認する。
3. **投票状態と投票先の整合性検証**: 投票および投票変更・取り消しを行った直後に、`voted` フラグが正しく反映されつつ他者へ投票イベントや投票先が漏洩しないこと、および `open_vote = false` 時に `vote_tallied` から投票者内訳が除外されることを確認する。
4. **夜行動フラグ (`acted`) の秘匿検証**: 占い師・狩人・人狼が夜行動を送信した直後に、他者の取得するプレイヤー一覧へ `acted` の変化が露出しないことを確認する。
5. **履歴 API とリアルタイム配信の単一投影検証**: 過去ログ取得 API と SSE・WebSocket・ロングポーリング等のリアルタイム配信が同一の `projectEventForViewer` を使用し、待機中に発生した秘匿イベントが非許可クライアントへ配信されないことを確認する。
6. **境界カーソルと越境 `replyToSeq` の検証**: `afterSeq` や時刻指定フィルタの境界値で過去の秘匿イベントが混入しないこと、および権限外の `EventSeq` を `replyToSeq` に指定した際に拒否され存在推測できないことを確認する。
7. **エピローグ全開示遷移の検証**: `game_ended` によって `VillageStatus` が `"epilogue"` へ遷移した後に、`epilogue_only` を含む全役職、全発言、全占い・霊能結果、全投票内訳が欠落なく開示されることを確認する。

## 未決定事項 (`docs/open-questions.md` 参照)

フェーズ 0 時点で可視性仕様の未決定事項はない。確定した決定事項の一覧は `docs/open-questions.md` を参照する。
