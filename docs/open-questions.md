# molf 決定事項と残課題一覧

本書は、フェーズ 0 において確定した仕様の決定一覧（Q-01 から Q-16、Q-18、R-01、R-02）、および後続フェーズ（フェーズ 3 とフェーズ 6）で実機検証または実験を経て確定する項目を管理するリファレンスである。フェーズ 1 着手前の未決定事項はすべて解消済みである。

## 1. 確定済みの決定事項（フェーズ 0 完了）

| ID | 論点 | 確定内容 | 反映先 |
|---|---|---|---|
| Q-01 | 投票フェーズの分離 | `day` フェーズと `vote` フェーズを分離する。 | [rules.md](rules.md), [api-model.md](api-model.md) |
| Q-02 | 初日ダミーと初期フェーズ | CARD 形式のみとし、開始直後の Day 1 `night` で NPC ダミー（`villager`）を強制襲撃する。 | [rules.md](rules.md), [api-model.md](api-model.md) |
| Q-03 | 複数人狼の襲撃決定 | 多数決とする（同数時は最多得票候補から均等ランダム）。 | [rules.md](rules.md) |
| Q-04 | 狩人の連続護衛と初日護衛 | 連続護衛を許可し、初日ダミー襲撃ありの初日夜は護衛不可とする。 | [rules.md](rules.md) |
| Q-05 | 霊能者の対象と死亡後閲覧 | 処刑と突然死のみを対象とし、噛み死体は対象外とする。霊能者の死亡後に発生した結果は閲覧不可とする。 | [rules.md](rules.md), [visibility.md](visibility.md) |
| Q-06 | 夜フェーズの早期終了 | 夜フェーズの早期終了を廃止し、常に固定時間とする（狂人ダミースイッチ不採用）。 | [rules.md](rules.md), [architecture.md](architecture.md) |
| Q-07 | 同票時の再投票 | 再投票なしとし、同票時は最多得票者から即座に均等ランダム処刑とする。 | [rules.md](rules.md), [api-model.md](api-model.md) |
| Q-08 | リアルタイム昼の突然死 | 発言 0 件による突然死は行わず、未投票時のみランダム投票フォールバックとする。 | [rules.md](rules.md), [api-model.md](api-model.md) |
| Q-09 | 引き分け条件 | 引き分け条件および最大日数制限による強制引き分けを設けない。 | [rules.md](rules.md), [api-model.md](api-model.md) |
| Q-10 | 昼発言の制限既定値 | クールダウン 5 秒、1 発言 300 文字、1 日 30 回を既定案とし、フェーズ 1 から 2 の実測で調整する。 | [rules.md](rules.md), [api-model.md](api-model.md) |
| Q-11 | MCP 待機・取得・バッチ既定値 | `timeoutSeconds` 上限 20 秒、バッチ窓 `debounceMs = 800 ms` / `maxWaitSec = 2` / `minBatchEvents = 4`、`get_events` 上限 50 件とする。 | [rules.md](rules.md), [api-model.md](api-model.md), [architecture.md](architecture.md) |
| Q-12 | `speech_wolf_howl` 遠吠え通知 | セキュリティと不要な起床抑制を優先し、既定では非配信とする。 | [rules.md](rules.md), [visibility.md](visibility.md), [api-model.md](api-model.md) |
| Q-13 | 死亡プレイヤーへの開示範囲 | 死亡後は霊界チャット (`speech_grave`) のみ参加可能とし、生存者の役職と人狼囁きは `epilogue` まで秘匿する。 | [visibility.md](visibility.md), [api-model.md](api-model.md) |
| Q-14 | 進行中の `userId`・`PersonaId`・`participantKind` | `playing` 中は全閲覧者に対して秘匿し、`epilogue` で全開示する。 | [visibility.md](visibility.md), [api-model.md](api-model.md) |
| Q-15 | `epilogue` 後のログ公開範囲 | `epilogue` 到達後は本人の独り言 (`speech_monologue`)、`speech_wolf`、`speech_grave` を含めてすべて公開する。 | [visibility.md](visibility.md), [api-model.md](api-model.md) |
| Q-16 | 人格補完責任・保存上限・公開範囲 | `save_persona` は完全な `PersonaDocument` のみ受理し、未指定項目の補完は `build_persona` 側エージェントの責務とする。保存上限 1 ユーザー 20 件、当面非公開とする。 | [persona-format.md](persona-format.md), [api-model.md](api-model.md), [architecture.md](architecture.md) |
| Q-18 | 公開とアクセス制御 | 初期から誰でも閲覧および参加可能とする（許可リストや招待コードによる制限なし）。 | [visibility.md](visibility.md), [api-model.md](api-model.md), [architecture.md](architecture.md) |
| R-01 | 公開投票 (`open_vote`) と投票変更 | 既定は `open_vote = true`（村作成時オプションで `false` 選択可）、`vote` フェーズ締切前の投票変更は許可とする。 | [rules.md](rules.md), [visibility.md](visibility.md), [api-model.md](api-model.md) |
| R-02 | `ClientActionId` キャッシュ保持期間 | 村内操作は村のアーカイブ (`deleteAll()`) まで保持し、アカウント操作は 24 時間保持とする。 | [api-model.md](api-model.md) |

## 2. フェーズ 1 着手前の未決定事項

なし。フェーズ 0 で挙げたルール、可視性、API、および人格フォーマットの仕様はすべて確定しており、そのままフェーズ 1 の実装へ進める。

## 3. フェーズ 3 で実機検証・確定する項目（MCP と Muse 実機）

`docs/mcp-poc.md` のローカル PoC は完了しており、以下の実機項目はフェーズ 3 で Muse 実環境と接続して検証・確定する。

### Q-19: Muse 実機のツール呼び出しタイムアウト秒数と進捗延長挙動

- **検証方法。** スクラッチ PoC またはフェーズ 3 試作版を公開トンネル経由で Muse に接続し、`wait_for_events` の `max_wait_sec`（`timeoutSeconds`）を 10 秒、20 秒、30 秒と変え、進捗通知 (`notifications/progress`) あり・なしの双方でタイムアウト閾値を実測する。

### Q-20: Muse 実機の 1 ターン連続ツール呼び出し上限

- **検証方法。** Muse に対してモック試合を連続実行させ、人間介入なしで連続ツール呼び出しが何回目または何分で停止するかを観測する。

### Q-21: Muse カスタムコネクタの静的 Bearer 登録 UX と 401 応答

- **検証方法。** Muse のカスタムコネクタ設定画面で Secure Credentials Store 経由の `Authorization: Bearer <token>` 設定が想定どおり動作するか、また `WWW-Authenticate` ヘッダなしの `401` 応答時にエラー表示や再接続に支障がないかを実機で確認する。

### Q-22: 薄い外部ランナーの具体仕様確定

- **検証結果（2026-12-06 更新）。** Cloudflare Workers への実デプロイ（`molf-api` + `molf-mcp`）と実機 Muse による 8 人村完走を確認した結果、静的 Bearer 認証・`401`（`WWW-Authenticate` なし）・Streamable HTTP の接続性は動作した一方、ホスト側で `wait_for_events` を回す構成では 1 試合あたり **入力 2,237,191 トークン / 出力 5,293 トークン** を消費した `[実測]`。これを受け、軽量プロトコル（`wakeOn`, `get_turn_context`, `text_only`, `day_digest`, 人格断片）およびローカル決定論ドライバ兼 stdio MCP サーバー `@molf/runner`（`molf_join_and_play`, `molf_session_status`, `molf_stop_session`）を正式採用とした。

## 4. フェーズ 6 で検証・確定する項目（ログ抽出）

### Q-17: ログ抽出の決定論的抽出と LLM 要約の検証

- **検証方法。** フェーズ 6 着手時に `@molf/persona` CLI またはクライアント側生成を用いて、Web 人狼ログからの決定論的統計抽出、固有名詞匿名化、および LLM 要約の組み合わせを実データで検証して確定する。
