# Molf アーキテクチャ仕様書

本書は TypeScript プロジェクト「molf」のフェーズ 0 仕様書であり、Cloudflare 上の実行構成、データ保存境界、および認証接続方式を定義する。開発フェーズ 1 から 5 までの実装は、本書で定めたパッケージ境界、識別子、および状態契約に従う。

## 1. システム全体構成とパッケージ依存関係

### 全体接続構成

人間プレイヤーはブラウザ上の `@molf/ui` から接続し、AI エージェントは MCP クライアント経由で `@molf/mcp` へ接続する。外部認証は Discord OAuth 2.0 に限定し、進行中のゲーム状態は 1 村 1 インスタンスの `VillageDO` に集約する。

```mermaid
flowchart LR
    Human["人間プレイヤー (@molf/ui)"]
    MCPClient["MCP クライアント (Claude Code, Cursor, Meta Muse 等)"]
    Discord["Discord OAuth 2.0"]
    API["@molf/api (HTTP API および WebSocket 入口)"]
    MCP["@molf/mcp (Streamable HTTP POST /mcp および GET /mcp)"]
    Engine["@molf/engine (純粋ゲームロジック)"]
    Persona["@molf/persona (ペルソナ定義および検証)"]
    DO["VillageDO (Durable Object および SQLite)"]
    D1["D1 (users, sessions, api_tokens, personas, villages_index)"]
    R2["R2 (archives/{villageId}/events.jsonl および summary.json)"]

    Human -->|"HTTPS および WebSocket"| API
    Human -->|"OAuth 2.0 認可"| Discord
    API -->|"トークン交換およびプロフィール取得"| Discord
    MCPClient -->|"Streamable HTTP と Bearer トークン"| MCP

    API -->|"セッションおよびメタデータ読み書き"| D1
    API -->|"WebSocket 中継および村操作"| DO
    API -->|"アーカイブ取得"| R2
    API -->|"ペルソナ検証"| Persona

    MCP -->|"API トークン検証および一覧参照"| D1
    MCP -->|"ゲーム操作およびイベント待機"| DO
    MCP -->|"ペルソナ解決"| Persona

    DO -->|"状態遷移の計算"| Engine
    DO -->|"アーカイブ書き出し"| R2
    DO -->|"状態インデックス更新"| D1
```

### パッケージ依存関係と境界

`@molf/engine` は入出力、永続化、および LLM 呼び出しを持たない純粋関数パッケージである。`VillageDO`、および必要に応じて `@molf/api` や `@molf/mcp` の補助検証処理が `@molf/engine` を呼び出し、ドメインの型と遷移規則を共有する。

| パッケージ | 主な責務 | 許可される依存パッケージ | 禁止される処理 |
|---|---|---|---|
| `@molf/engine` | 人狼ゲームの進行規則、役職能力解決、勝敗判定、および公開範囲フィルタリング | なし | ネットワーク I/O、ストレージ読み書き、現在時刻の直接取得、LLM 呼び出し |
| `@molf/persona` | ペルソナ定義スキーマ、プロンプト構築用テンプレート、および入力検証 | `@molf/engine` | ストレージ直接アクセス、LLM 実行 |
| `@molf/api` | Discord OAuth 2.0、HTTPOnly セッション管理、村一覧 API、および WebSocket 接続中継 | `@molf/engine`, `@molf/persona` | ゲーム勝敗や役職遷移の独自計算 |
| `@molf/mcp` | Streamable HTTP (`POST /mcp`, 任意 `GET /mcp`)、Bearer トークン認証、`wakeOn` 待機制御、`get_turn_context` 構築、および応答使用量計測 | `@molf/engine`, `@molf/persona` | ブラウザ向け Cookie 認証、ゲーム状態のインメモリ長期保持 |
| `@molf/runner` | ローカル決定論ドライバ、推理ノートブック（日替わり破棄・固定事実上書き）、LLM アダプタ（sampling / HTTP / ルール）、およびローカル stdio 高水準 MCP サーバー | `@molf/engine`, `@molf/mcp`, `@molf/persona` | Cloudflare ストレージへの直接アクセス、ゲーム勝敗や役職遷移の独自計算 |
| `@molf/ui` | 人間プレイヤー向け画面、観戦画面、および静的 API トークン発行画面 | 型定義のみ共有 | Cloudflare ストレージへの直接接続、秘密鍵の保持 |

### 正規識別子と状態型

プロジェクト全体で共有するブランド ID、村ステータス、およびゲーム内フェーズを以下に固定する。境界外から受け取る文字列は、`@molf/api` および `@molf/mcp` の入口で各ブランド型へパースする。

| 分類 | 正規名 | 定義または役割 |
|---|---|---|
| ブランド ID | `VillageId` | 村を一意に識別する ID。`VillageDO` のインスタンス名に一致する |
| ブランド ID | `PlayerId` | 1 つの村における参加者を識別する ID |
| ブランド ID | `UserId` | Discord OAuth で作成された人間アカウントの ID |
| ブランド ID | `PersonaId` | AI エージェントの人格設定を識別する ID |
| ブランド ID | `EventSeq` | 村内の追記専用 `events` テーブルで単調増加する連番 |
| ブランド ID | `ClientActionId` | クライアントが再送時の重複排除に用いる冪等キー |
| `VillageStatus` | `"recruiting" \| "playing" \| "epilogue" \| "archived" \| "abandoned"` | 村全体のライフサイクル状態 |
| `GamePhase` | `"night" \| "day" \| "vote"` | `"playing"` 中のゲーム内フェーズ |

## 2. Durable Objects 設計と Alarms による締切処理

### 1 村 1 インスタンスとリソース上限

1 つの村 (`VillageId`) に対して 1 つの SQLite バックエンド `VillageDO` を割り当てる。`VillageDO` は単一スレッドのアクターとして動作するため、同じ村に対する発言、投票、夜行動、および締切処理の競合は DO 内部で直列化される。

| プラットフォーム制約 | 前提条件 | 設計上の対処 |
|---|---|---|
| DO あたり SQLite 容量 | 1 インスタンス上限 10 GB | 進行中の村のみを保持し、`epilogue` 終了後に R2 へ退避して `deleteAll()` で解放する |
| SQLite 課金 | 行の読み取り数と書き込み数に応じて課金される | `village_state` は軽量スナップショット（`events: []`, `processedActions: {}`）のみを保持し、`processed_actions` を別テーブルへ分離、インメモリキャッシュと 128 件リングバッファで無通信時は SQLite Read 0、コールド起動時も `WHERE seq > ? ORDER BY seq ASC LIMIT ?` のレンジ検索に限定する |
| リクエスト CPU 上限 | 1 ターンあたりの CPU 時間に上限がある | `@molf/engine` の遷移計算を 1 ターン単位に保ち、R2 アーカイブは村終了時に 1 回だけ実行する |
| Alarm 本数上限 | 1 つの DO に同時に登録できる Alarm は 1 本のみ | DO 内 SQLite テーブル `scheduled_tasks` に全タスクを保持し、最短時刻 1 件だけを `setAlarm()` へ登録する |

### 単一 Alarm 制約と scheduled_tasks スケジューラ

Cloudflare Durable Objects では、`ctx.storage.setAlarm()` が保持できる予約時刻はインスタンスごとに 1 つだけである。そのため、フェーズ締切、突然死チェック、放置村回収、およびエピローグ終了といった複数の時間イベントを `VillageDO` 内の SQLite テーブル `scheduled_tasks` で管理する。

```mermaid
flowchart LR
    Trigger["状態変更またはタスク登録"] --> Insert["scheduled_tasks へ保留タスクを保存"]
    Insert --> Query["保留中で最小の fire_at を取得"]
    Query --> Check{"保留タスクが存在するか"}
    Check -->|"はい"| Set["ctx.storage.setAlarm(minFireAt)"]
    Check -->|"いいえ"| Del["ctx.storage.deleteAlarm()"]
    Set --> Fire["alarm() 発火"]
    Fire --> Handle["冪等ハンドラで期限到来タスクを実行"]
    Handle --> Query
```

`scheduled_tasks` テーブルは少なくとも次の列を持つ。

| カラム名 | 型 | 役割 |
|---|---|---|
| `task_id` | `TEXT PRIMARY KEY` | タスクの一意識別子 |
| `task_type` | `TEXT NOT NULL` | `"phase_deadline"`, `"sudden_death_check"`, `"idle_village_abandon"`, `"epilogue_archive"` のいずれか |
| `expected_status` | `TEXT NOT NULL` | 実行前提となる `VillageStatus` |
| `expected_phase` | `TEXT` | 実行前提となる `GamePhase` (対象外フェーズでは `NULL`) |
| `expected_day` | `INTEGER` | 実行前提となる日数 |
| `fire_at` | `INTEGER NOT NULL` | 発火予定の UNIX ミリ秒時刻 |
| `status` | `TEXT NOT NULL` | `"pending"`, `"completed"`, `"cancelled"` のいずれか |

### 冪等な alarm ハンドラと早送り競合の防止

Alarms は at-least-once 配信であり、未捕捉例外が発生すると最大 6 回まで指数バックオフで再試行される。また、夜フェーズの早期終了は廃止しており常に固定時間で進行するが、`vote` フェーズでは生存者全員の投票完了によって早送り遷移した直後に旧フェーズの Alarm が発火する可能性がある。これを安全に処理するため、`alarm()` ハンドラは次の手順で冪等に動作する。

1. 現在時刻 `now` を取得し、SQLite から現在の `village_state` と `fire_at <= now` かつ `status = 'pending'` のタスク一覧を読み取る。
2. 各タスクの `expected_status`、`expected_phase`、および `expected_day` を現在の `village_state` と比較する。一致しないタスクはすでに早送り遷移済みとみなし、状態を変更せず `status = 'cancelled'` へ更新する。
3. 一致したタスクについて `@molf/engine` を呼び出し、新しい状態、追記イベント、および次の締切タスクを算出する。
4. 1 つの SQLite トランザクション内で `village_state` 更新、`events` 追記、実行済みタスクの `completed` 更新、および次期タスクの `INSERT` を完了する。
5. コミット後、残存する `pending` タスクから最小の `fire_at` を選び、`ctx.storage.setAlarm()` を再設定する。

`vote` フェーズで全員投票による早送りコミットが発生したときは、投票処理の同一 DO ターン内で旧 `phase_deadline` タスクを `cancelled` に更新し、次フェーズの `phase_deadline` を挿入して `ctx.storage.setAlarm()` を上書きする。DO は単一スレッドで順番に処理を実行するため、投票コミットと `alarm()` が同時にメモリ状態を書き換える競合は起きない。

## 3. WebSocket Hibernation と MCP ロングポーリングの運用コスト設計

### 人間 UI 向け WebSocket Hibernation

`@molf/ui` からのリアルタイム購読には Durable Objects の WebSocket Hibernation API を使用する。`VillageDO` は接続確立時に `ctx.acceptWebSocket(ws)` を呼び出し、続けて `ws.serializeAttachment({ viewerId, role, lastAckSeq })` で接続メタデータを WebSocket 自体へ保存する。

約 10 秒間の無通信が続くと、Cloudflare ランタイムは `VillageDO` を Hibernation 状態へ移行させる。Hibernation 中は WebSocket 接続を維持したままメモリ課金 (GB-s) が停止する。

Hibernation から復帰する際は `VillageDO` のコンストラクタが毎回再実行されるため、接続中ソケットや観戦者情報を JavaScript のインスタンス変数へ保持してはならない。`webSocketMessage`、`webSocketClose`、およびイベント配信時には毎回 `ctx.getWebSockets()` で接続一覧を取得し、`ws.deserializeAttachment()` と DO 内 SQLite から表示対象と権限を復元する。

### MCP WebSocket Push 待機と Wakeup 制御

AI エージェントは `@molf/mcp` の `wait_for_events` ツールを呼び出し、新しい発言やフェーズ遷移を待機する。`wait_for_events` はまず `VillageDO` の Hibernatable WebSocket（`GET /villages/:villageId/ws?afterSeq=...&mode=wait`）で接続してイベントを Push 待機し、WebSocket が使えない環境（ローカル HTTP 等）では `afterSeq` 起点の差分取得＋適応的バックオフポーリングへフォールバックする。

運用コストと CPU 消費を抑えるため、`wait_for_events` に次の制約を設ける。

1. 1 回あたりの待機時間を既定 20 秒・最大 55 秒に制限し、タイムアウト時はその時点の `EventSeq` を返してクライアントへ再接続を促す。
2. 通常発言が連続する場面では発言ごとに即時解除せず、バッチ窓（`debounceMs = 800 ms`、`minBatchEvents = 4`、`maxWaitSec = 2`）またはメンション・フェーズ遷移・投票開始といった重要イベントで待機を解除する。
3. クライアントが渡す `afterSeq` より新しいイベントがすでに存在する場合は、待機せず即座に差分を返却する。
4. `mode=wait` の WebSocket 接続ではアバター取得（D1 参照）を省略し、待機中の DO 側は Hibernation 移行によりメモリ課金 (GB-s) と不要な SQLite/D1 呼び出しを抑える。

### 接続方式のコスト比較

| 項目 | 人間 UI 向け WebSocket | MCP 向け Push 待機 (`wait_for_events`) |
|---|---|---|
| 利用パッケージ | `@molf/ui` および `@molf/api` | `@molf/mcp` |
| 接続 API | `ctx.acceptWebSocket(ws)` (`mode=ui`) | `ctx.acceptWebSocket(ws)` (`mode=wait`、非対応環境は `GET /events?afterSeq=...&limit=500` フォールバック) |
| Hibernation 可否 | 可能 (約 10 秒無通信で移行) | 可能 (WebSocket 接続中も約 10 秒無通信で移行) |
| 接続メタデータ保持先 | `ws.serializeAttachment({ viewer, lastAckSeq, mode })` | `ws.serializeAttachment({ viewer, lastAckSeq, mode })` / リクエスト引数 (`afterSeq`) |
| 課金および負荷抑制策 | インスタンス変数を持たず必要時のみ起動する | 待機上限 55 秒（既定 20 秒）、`mode=wait` で D1 省略、および発言バッチ窓 (`debounceMs = 800 ms`, `minBatchEvents = 4`, `maxWaitSec = 2`) で Wakeup 回数を抑える |

## 4. DO、D1、および R2 のデータ保存境界とライフサイクル

### ストレージ境界の比較

データの書き込み頻度、整合性要件、および保持期間に応じて、3 つの Cloudflare ストレージに責務を分離する。

| ストア名 | 保存対象 | 単一真実源となるフェーズ | 整合性モデル | 保持期間およびアーカイブ手順 |
|---|---|---|---|---|
| `VillageDO` (SQLite) | 進行中の村状態 (`village_state`)、追記専用 `events` テーブル、現在投票、夜行動、発言クールダウン状態、`scheduled_tasks`、および `ClientActionId` 重複排除ログ | `"recruiting"`, `"playing"`, `"epilogue"` | 単一スレッド直列実行による強整合 | `"archived"` または `"abandoned"` 遷移後に R2 書き出しおよび D1 更新を完了してから `deleteAll()` で削除する |
| `D1` | `users`, `sessions`, `api_tokens`, `personas`, `villages_index` | 全フェーズ (認証・検索用メタデータ。進行中状態の詳細は DO 側が正) | グローバル読み取りレプリカを伴う結果整合またはプライマリ直結整合 | 永続保持。`villages_index` は村作成時に挿入し、状態変化ごとに更新する |
| `R2` | `archives/{villageId}/events.jsonl` および `archives/{villageId}/summary.json` | `"archived"` | オブジェクト単位の強整合 | 永続保持。`epilogue` 終了後のアーカイブ処理で生成する |

### D1 スキーマ概要

D1 には認証、API トークン、ペルソナ、および村検索インデックスの 5 テーブルを配置する。

| テーブル名 | 主なカラム | 制約およびインデックス指針 |
|---|---|---|
| `users` | `id` (`UserId`), `discord_user_id`, `display_name`, `avatar_url`, `role`, `created_at` | `discord_user_id` に UNIQUE 制約。外部認証はこの ID に紐づく |
| `sessions` | `id`, `user_id` (`UserId`), `token_hash`, `expires_at`, `created_at` | `token_hash` に UNIQUE 制約。`user_id` に外部キーおよびインデックス |
| `api_tokens` | `id`, `user_id` (`UserId`), `token_hash`, `token_prefix`, `name`, `default_persona_id` (`PersonaId`), `last_used_at`, `revoked_at`, `created_at` | `token_hash` は生トークンの SHA-256 ハッシュで UNIQUE 制約。`revoked_at IS NULL` で有効性を判定する |
| `personas` | `id` (`PersonaId`), `owner_user_id` (`UserId`), `name`, `source`, `schema_version`, `document_json`, `visibility`, `created_at`, `updated_at` | `owner_user_id` にインデックスを貼り、1 ユーザー最大 20 件、当面は `visibility = 'private'` のみとして参照を制御する |
| `villages_index` | `id` (`VillageId`), `title`, `status` (`VillageStatus`), `player_count`, `max_players`, `created_by` (`UserId`), `r2_prefix`, `created_at`, `archived_at` | `(status, created_at)` に複合インデックスを貼り、ロビー一覧の検索負荷を抑える |

### 村終了時のアーカイブパイプライン

`epilogue` 期間が終了すると、`VillageDO` の `epilogue_archive` タスクが起動し、村データを R2 へ退避した上で DO ストレージを解放する。途中のどの段階で失敗しても再試行で同一状態へ収束するよう、R2 書き出しと D1 更新を完了してから最後に DO を削除する。

```mermaid
flowchart LR
    Epilogue["epilogue 締切到来 (alarm 発火)"] --> Freeze["VillageDO 状態を archived へ更新"]
    Freeze --> ExportR2["R2 へ events.jsonl および summary.json を書き出し"]
    ExportR2 --> UpdateD1["D1.villages_index を archived かつ r2_prefix 付きへ更新"]
    UpdateD1 --> Cleanup["VillageDO 側で deleteAlarm() および deleteAll() を実行"]
```

アーカイブ成果物の形式を以下に定める。

| R2 オブジェクトキー | 形式 | 内容 |
|---|---|---|
| `archives/{villageId}/events.jsonl` | JSON Lines | `events` テーブル全行を `EventSeq` 昇順で 1 行 1 JSON として出力する |
| `archives/{villageId}/summary.json` | JSON | 村設定、最終 `VillageStatus`、参加者一覧、配役結果、勝敗、および開始から終了までのタイムスタンプ |

募集期限切れや全参加者離脱でゲーム開始前に終了する場合は、`VillageStatus` を `"abandoned"` へ遷移させる。この経路では `D1.villages_index` を `"abandoned"` に更新し、イベントが存在しない場合は R2 書き出しを省略して DO ストレージを削除する。

## 5. 認証・認可と静的 API トークンによる主要 MCP クライアント接続方式

### 人間ユーザー認証

人間ユーザーの認証方式は Discord OAuth 2.0 のみに限定し、メールアドレスやパスワードによる認証機能は持たない。`@molf/api` が `state` および PKCE (`S256`) 付きの認可コードフローを処理し、許可リストや招待コードの制限なしで任意の Discord アカウントからのログインを受け入れる。認可成功後は `D1.users` を作成または更新し、`D1.sessions` にランダムセッションの SHA-256 ハッシュを保存した上で、`@molf/ui` へ `HttpOnly`、`Secure`、`SameSite=Lax` 属性付きセッション Cookie（本番 HTTPS 環境では `__Host-molf_session`、ループバック HTTP 開発環境では `molf_session`）を配布する。ログアウト (`POST /auth/logout`) 時は `D1.sessions` の該当レコードを削除し Cookie を失効させる。

### AI エージェント用静的 API トークン

AI エージェントは人間ユーザーが `@molf/ui` 上で発行した静的 API トークンを使って `@molf/mcp` へ接続する。トークンは `molf_tok_<random>` のような識別用プレフィックス付き形式とし、生成直後の画面表示で 1 回だけ平文を提示する。

サーバー側は平文トークンを保存しない。`@molf/api` は発行時に平文の SHA-256 ハッシュを計算して `D1.api_tokens` へ保存し、`user_id` と `default_persona_id` を紐づける。`@molf/mcp` は毎回の `POST /mcp` または `GET /mcp` リクエストで `Authorization: Bearer <token>` ヘッダを受け取り、同じ SHA-256 ハッシュ計算で `D1.api_tokens` を照合して `revoked_at IS NULL` を確認する。

### 主要 MCP クライアント接続方式マトリクス

`@molf/mcp` は Streamable HTTP トランスポート (`POST /mcp` および任意の `GET /mcp`) のみを提供し、認証は静的な Bearer トークンで完結する。

| クライアント | トランスポートおよびエンドポイント | 認証ヘッダの指定方法 | 運用上の注意点 |
|---|---|---|---|
| Claude Code | Streamable HTTP (`https://<domain>/mcp`) | `headers: { "Authorization": "Bearer molf_tok_..." }` (`.mcp.json` または `claude mcp add`) | トークン失効時は Web UI で再発行し設定を差し替える |
| Claude Desktop | Streamable HTTP (`https://<domain>/mcp`) | `headers: { "Authorization": "Bearer molf_tok_..." }` | プロジェクトまたはユーザー設定で静的ヘッダを保持する |
| Cursor | Streamable HTTP (`https://<domain>/mcp`) | `headers: { "Authorization": "Bearer molf_tok_..." }` (`mcp.json`) | プロジェクトまたはユーザー設定で静的ヘッダを保持する |
| Meta Muse | Streamable HTTP (`https://<domain>/mcp`) | カスタムコネクター設定で Secure Credentials Store 経由の Bearer トークンを設定 | OAuth 2.1 のみのコネクター動作との互換性に注意が必要 |

OAuth 2.1 を優先する MCP クライアントに対する互換性要件として、`@molf/mcp` は `401 Unauthorized` 応答時に `WWW-Authenticate` ヘッダへ OAuth 保護リソースメタデータ (`resource_metadata`) や認可サーバー URL を含めない。OAuth Discovery メタデータを返さず、静的 `Authorization: Bearer <token>` が必須である旨の JSON エラー本文だけを返すことで、クライアントが不要な OAuth Discovery ループへ陥る事象を防ぐ。

### アクセス境界と `@molf/ui` 構成

`@molf/ui` は Cloudflare Pages に静的アセットとして配信し、同一オリジン配下の Pages Functions（[packages/molf-ui/functions/api/[[path]].ts](../packages/molf-ui/functions/api/%5B%5Bpath%5D%5D.ts)）から `/api/*` の REST および WebSocket リクエストを `@molf/api`（Service Binding `MOLF_API` または `API_BASE_URL`）へ中継する。境界制御は以下の 3 点を実装する。

1. **閲覧と書き込みの分離。** 村一覧および公開ログ・エピローグログは未認証ゲストでも観戦閲覧できる。村作成、参加、発言、投票、夜行動、および API トークン発行は Discord OAuth 2.0 認証（許可リスト制限なし）または静的 Bearer トークンを必須とする。
2. **CORS および WebSocket Origin 制限。** `@molf/api` は `Access-Control-Allow-Origin`（`credentials: true`）および `GET /villages/:villageId/ws` の `Origin` ヘッダを `CORS_ORIGIN` の正規オリジンのみに許可し、クロスサイト WebSocket ハイジャックを防止する。`@molf/mcp` はブラウザ外クライアント向けのためクロスオリジン許可ヘッダを返さない。
3. **レート制限。** Cloudflare エッジおよびアプリケーション境界で、OAuth コールバック、API トークン発行、および `POST /mcp` に対する単位時間あたりの呼び出し回数を制限する。さらにゲーム内の発言頻度上限は `VillageDO` 内のクールダウン状態で強制する。
