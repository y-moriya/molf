# MCP 待機ツール実現性検証 (PoC) 結果

`molf-mcp` の中核となるリモート待機ループ (`wait_for_events`) をローカル環境で実装・実行し、Streamable HTTP 上でのイベント起床、タイムアウト制御、進捗通知、自律完走を計測した。

## 結論

- **プロトコル上の自律完走 `[実測]`**: `StreamableHTTPServerTransport` と `wait_for_events` (ロングポーリング + 正常タイムアウト返却 + `notifications/progress`) の組み合わせで、6 人村モック 1 試合を人間介入なしで終局 (`game_over`) まで完走できた。
- **実時間 15 から 30 分試合でのリスク `[推論]` `[Muse実機未確認]`**: 1 試合あたりのツール呼び出し回数は待機再接続を含め 60 から 120 回前後に達しうるため、会話型 MCP クライアントの 1 ターン連続呼び出し上限に抵触する可能性が高い。
- **設計方針**: `molf-mcp` は Streamable HTTP と 20 秒上限ロングポーリングで単独動作できるように維持する。そのうえで、長時間試合を人間介入なしで完走させるための薄い外部ランナー (軽量ポーリングと 1 ターン起動を担うスクリプトまたは Worker) を用意する前提で設計する。

## PoC 構成と実行環境

本検証の PoC コードは `molf` リポジトリ外の一時スクラッチ領域に隔離して作成した。`molf` リポジトリ内には実装コードや `node_modules` を配置していない。

- スクラッチディレクトリ: `/home/wellk/.gemini/antigravity-cli/brain/62cc8586-580c-4ae0-a3b0-e7083cb9ab01/scratch/mcp-poc`
- ランタイム: Node.js `v24.23.0` (16 コア、ロードアベレージ `0.01`) `[実測]`
- 依存パッケージ: `@modelcontextprotocol/sdk` (`^1.32.2`), `zod` (`^4.6.7`) `[実測]`

### サーバー (`server.mjs`) の実装要素

- **トランスポート**: Node.js `http` サーバーに `@modelcontextprotocol/sdk/server/mcp.js` と `StreamableHTTPServerTransport` (`sessionIdGenerator: randomUUID` によるステートフルセッション) を接続し、`POST /mcp`、`GET /mcp`、`DELETE /mcp` を処理する。
- **静的 Bearer 認証**: `Authorization: Bearer <token>` を検証し、欠如または不一致時は `401 Unauthorized` の JSON (`{"error":"unauthorized","message":"Missing or invalid Bearer token"}`) を返す。OAuth フローの誤誘発を防ぐため、`WWW-Authenticate` ヘッダーは返さない。
- **ツール (正規名)**:
  - `get_game_state`
  - `wait_for_events(after_seq, max_wait_sec, emit_progress?)`
  - `post_speech(message)`
  - `cast_vote(target_player_id)`
  - `submit_night_action(target_player_id)`
- **リソースとプロンプト**: `molf://personas/active` と `play_werewolf` を登録した。
- **モック状態機械**: 6 人村 (`p0` 占い師エージェント + AI ボット 5 名) で `night_1 -> day_2 -> vote_2 -> night_2 -> day_3 -> vote_3 -> game_over` を遷移する。`wait_for_events` は `seq > after_seq` のイベントがあれば即返し、無ければ最大 `max_wait_sec` 秒待機し、無イベント時はエラーではなく `{ status: "timeout", shouldContinueWaiting: true, currentSeq, events: [], stateSummary, waitedMs }` を返す。

## 再現手順

### ローカル計測の再現

スクラッチディレクトリに移動し、`bench.mjs` を単体起動または別プロセスのサーバーに対して実行する。

```bash
cd /home/wellk/.gemini/antigravity-cli/brain/62cc8586-580c-4ae0-a3b0-e7083cb9ab01/scratch/mcp-poc

# 方法 1: bench.mjs が一時サーバーを自動起動・終了して 4 シナリオを計測
node bench.mjs

# 方法 2: サーバーを明示的に起動して計測し、終了後に残存プロセスを確認
PORT=3847 node server.mjs > server.log 2>&1 &
SERVER_PID=$!
POC_URL=http://127.0.0.1:3847/mcp node bench.mjs
kill $SERVER_PID
wait $SERVER_PID 2>/dev/null || true
ps aux | grep -E "server\.mjs|mcp-poc" | grep -v grep || echo "CLEAN_EXIT_NO_PROCESS"
```

### Muse 実機と公開トンネル経由での確認手順 (`[Muse実機未確認]`)

ローカルマシン外にある Muse クラウド実行環境から疎通確認を行う場合は、強力なトークンを設定したうえで Cloudflare Tunnel などで HTTPS 公開する。

```bash
cd /home/wellk/.gemini/antigravity-cli/brain/62cc8586-580c-4ae0-a3b0-e7083cb9ab01/scratch/mcp-poc
export POC_AUTH_TOKEN="$(openssl rand -hex 24)"
PORT=3847 node server.mjs
```

別ターミナルで公開トンネルを起動する。

```bash
cloudflared tunnel --url http://127.0.0.1:3847
```

発行された `https://<subdomain>.trycloudflare.com/mcp` を Muse のカスタムコネクタ設定画面に登録し、`Authorization: Bearer <POC_AUTH_TOKEN>` を設定して `play_werewolf` プロンプトから 1 試合の進行とタイムアウト挙動を確認する。確認後は `server.mjs` と `cloudflared` を停止する。

## 4 シナリオの実測結果

`POC_URL=http://127.0.0.1:3847/mcp node bench.mjs` (`bench-standalone-output.json`) による計測結果を示す。各シナリオの比較対象として、自動起動実行 (`bench-output.json`) でも同じ傾向とエラー 0 件を確認した。

| シナリオ | 試行数 | エラー数 | 主要実測値 (中央値 / 範囲) | 律速要因・観測事実 |
|---|---|---|---|---|
| A: イベント起床レイテンシ | 10 回 | 0 | トリガから応答完了 `1.65 ms` (`1.46` から `3.42 ms`) / 送信 ACK 後 `0.35 ms` (`0.26` から `1.53 ms`) `[実測]` | ループバック TCP と Node.js イベントディスパッチが律速。`wait_for_events` は遅延なしで起床する。 |
| B: 上限タイムアウトと再接続 | 5 回 | 0 | 2 秒待機完了 `2002.71 ms` (`2002.23` から `2004.43 ms`) / 再接続起床 `1.58 ms` (`1.43` から `1.87 ms`) `[実測]` | `max_wait_sec=2` で正常 JSON (`status: "timeout"`, `shouldContinueWaiting: true`) を返却し、直後の再接続も正常にイベントを受信した。 |
| B-Auth: 不正トークン拒否 | 2 件 | 期待通り 401 | HTTP `401`, `www-authenticate: null` `[実測]` | トークン欠如および不正トークン双方で `WWW-Authenticate` なしの 401 JSON を返した。 |
| C1: 進捗通知なし (クライアント 1.5s vs 待機 3s) | 5 回 | 5 回タイムアウト (期待通り) | タイムアウト失敗まで `1500.90 ms` (`1500.25` から `1501.79 ms`) `[実測]` | `@modelcontextprotocol/sdk` クライアントが `MCP error -32001: Request timed out` で中断した。 |
| C2: 進捗通知あり + タイマーリセット | 5 回 | 0 | 完了まで `3002.48 ms` (`3002.34` から `3003.17 ms`) / 進捗受信 `6` 回 `[実測]` | 450 ms 間隔の `notifications/progress` と `resetTimeoutOnProgress: true` により 1.5 秒のクライアント制限を超えて完走した。 |
| D: モック 1 試合自律完走 (`stepDelayMs=60`) | 3 試合 | 0 | 所要時間 `845.49 ms` (`843.50` から `845.55 ms`) / 総ツール呼出 `33` 回 (`33` から `33`) `[実測]` | 全 3 試合で 7 フェーズ (`night_1` から `game_over`) を踏破し `winner: "villagers"` で終局した。 |

### シナリオ D のツール呼び出し回数内訳 (`[実測]`)

全 3 試合で同一の内訳となり、最終イベント番号は `finalSeq = 25` だった。

- `wait_for_events`: 25 回
- `get_game_state`: 2 回 (試合開始時と終局確認時のみ)
- `submit_night_action`: 2 回
- `post_speech`: 2 回
- `cast_vote`: 2 回
- **合計**: 33 回

### 実測ログ抜粋

`bench-standalone-output.json` から、シナリオ B のタイムアウト応答とシナリオ C の比較結果を抜粋する。

```json
{
  "scenarioB": {
    "sampleTimeoutPayload": {
      "status": "timeout",
      "shouldContinueWaiting": true,
      "currentSeq": 1,
      "events": [],
      "waitedMs": 2002.437
    },
    "authChecks": {
      "missingToken": { "status": 401, "wwwAuthenticateHeader": null },
      "wrongToken": { "status": 401, "wwwAuthenticateHeader": null }
    }
  },
  "scenarioC": {
    "clientTimeoutMs": 1500,
    "serverWaitSec": 3,
    "withoutProgress": {
      "actualFailures": 5,
      "sampleError": { "code": -32001, "message": "MCP error -32001: Request timed out" }
    },
    "withProgressReset": {
      "successes": 5,
      "elapsedUntilCompletionMs": { "min": 3002.34, "median": 3002.48, "max": 3003.17 },
      "progressNotificationsReceived": { "min": 6, "median": 6, "max": 6 }
    }
  }
}
```

終了確認では `kill $SERVER_PID` 実行後に `ps aux | grep -E "server\.mjs|mcp-poc"` が `CLEAN_EXIT_NO_PROCESS` を返し、残存プロセスがないことを確認した `[実測]`。

## 課題分析

### 1. ツール実行タイムアウトとプロキシ制約

- `@modelcontextprotocol/sdk` のデフォルトリクエストタイムアウトは `DEFAULT_REQUEST_TIMEOUT_MSEC = 60000` (60 秒) である `[実測]` (SDK 型定義 `shared/protocol.d.ts` を確認)。実運用の MCP クライアントでも 30 から 60 秒程度の呼び出し上限を持つ例が多い `[推論]` `[Muse実機未確認]`。
- Cloudflare Tunnel 経由で公開する場合、Cloudflare リバースプロキシに 100 秒のハードタイムアウト (`Error 524`) がある `[Muse実機未確認]`。
- したがって `wait_for_events` の `max_wait_sec` は上限 **20 秒** に固定し、無イベント時も HTTP エラーや `isError: true` を出さず正常レスポンス (`status: "timeout"`, `shouldContinueWaiting: true`) で返却して再待機する設計が妥当である。クライアントが `resetTimeoutOnProgress` に対応している場合に備え、`notifications/progress` を定期送信する実装も有効である (`[実測]` シナリオ C2)。

### 2. 連続ツール呼び出し回数上限

- PoC のシナリオ D はボット遅延 `60 ms` で 1 試合 `845.49 ms` (中央値) かつ `25` イベントだったが、それでも合計 `33` 回のツール呼び出しが発生した `[実測]`。
- 実時間の 15 から 30 分試合へ外挿すると、以下の呼び出し数になる `[推論]`。
  - 無発言時間・夜間待機による 20 秒タイムアウト再待機: 45 から 90 回 (15 から 30 分で空き時間が続いた場合の上限側)
  - 他プレイヤーの発言、フェーズ遷移通知、自身の行動 (`post_speech`、`cast_vote`、`submit_night_action`): 20 から 40 回
  - **合計**: **60 から 120 回前後**の連続ツール呼び出し
- 会話型 MCP クライアント (Muse 等) は 1 ユーザーターンあたりの連続ツール呼び出し上限 (例: 10 から 25 回) やターン単位の応答タイムアウトを持つことが多い `[Muse実機未確認]`。プロトコル上は完走可能でも、ホスト側のターン上限でループが打ち切られるリスクが高い。

### 3. 待機解除バッチングと状態サマリー同梱による回数圧縮

シナリオ D で `finalSeq = 25` に対して `wait_for_events` が 25 回呼ばれた理由は 2 つある `[実測]`。

1. 起床遅延を 0 ms にしたため、連続発生するボット発言を 1 件ずつ返した。
2. `post_speech`、`cast_vote`、`submit_night_action` の戻り値に新規 `seq` があるにもかかわらず、クライアントが `after_seq` を更新せず、直後の `wait_for_events` が自分自身の発言イベントで即起床した (25 回中 6 回が自己エコー)。

本番実装では以下の圧縮を行うことで、イベント起因の `wait_for_events` 回数を大幅に削減できる `[推論]`。

- **自己イベントのカーソル進行**: 行動ツール返却値に `seq` を含め、クライアントまたはサーバー側で「自身の行動以降」へカーソルを進める。
- **待機解除バッチング (300 から 500 ms のコアレッシング窓)**: 最初のイベント到着から短時間だけ後続イベントを束ねて返す。さらに「自分に手番 (`pendingActionForYou != null`) が来たときやフェーズ遷移時は即起床、他者発言のみならバッチ窓を使う」制御を入れれば、会話の連続発言を 1 回の起床に圧縮できる。
- **`stateSummary` の同梱**: `wait_for_events` の全応答に `stateSummary` を同梱することで、試合途中の `get_game_state` 呼び出しを不要にする (`[実測]` PoC でも試合中の追加呼び出しは 0 回で完結した)。

## 最終判定

1. **MCP 待機ツール単体の可否**: 短い試合、テスト用途、または 1 ターン連続呼び出し上限が十分大きいホスト環境では、`molf-mcp` の `wait_for_events` ループ単体で自律完走できる (`[実測]` と `[推論]`)。
2. **長時間試合での外部ランナー要否**: 15 から 30 分の通常試合を会話型 MCP クライアントで完走させる場合、ツール呼び出し上限 (60 から 120 回前後に対するターン制限) を踏む可能性が高い (`[推論]` `[Muse実機未確認]`)。
3. **採用アーキテクチャ**: `molf-mcp` 自体は Streamable HTTP、20 秒上限ロングポーリング、`notifications/progress`、`stateSummary` 同梱によって単独動作できる仕様を維持する。そのうえで、長時間試合を人間介入なしで確実に完走させるため、**薄い外部ランナー (イベント監視と 1 ターン起動を担う軽量スクリプトまたは Worker)** を前提とした構成を採用する。

## 残課題 (`docs/open-questions.md` への引き継ぎ)

以下の項目はローカル環境に実機がないため未確認であり、`docs/open-questions.md` に引き継いで実機検証を行う (`[Muse実機未確認]`)。

- Muse 実機での単一 MCP ツール呼び出しタイムアウト秒数と、`notifications/progress` による延長挙動の有無。
- Muse 実機での 1 ユーザーターンあたり連続ツール呼び出し回数上限およびセッション維持時間。
- Muse のカスタムコネクタ設定における静的 `Authorization: Bearer <token>` 登録の UX と、`401` (`WWW-Authenticate` なし) 応答時の挙動。

## 実機テスト計測結果と軽量化への反映（2026-12-06 追記）

- **2026-12-06 実機 Muse テスト `[実測]`**: 8 人村 1 試合（全 88 イベント、公開発言 22 件）をリモート Workers 上で完走できた一方、ホスト側エージェントの LLM 消費が **入力 2,237,191 トークン / 出力 5,293 トークン** に達した。
- **判明した主要因**: `wait_for_events` 起床ごとの大きな文脈再読込、応答への状態スナップショット全量同梱と `content[0].text` + `structuredContent` 二重化、参加時の人格プロンプト全文返却、および通常発言での即時起床。
- **採用した対策（開発 1・2）**:
  1. `@molf/engine` に `day_digest` イベント、`@molf/persona` に役職・局面別の人格断片描画 (`renderPersonaFragment`) を追加。
  2. `@molf/mcp` に `wakeOn` 条件付き待機、`includeState: false` / `stateHash` 差分応答、`responseFormat: "text_only"` 二重化解消、軽量判断パケット `get_turn_context`（目標 3,000〜5,000 トークン）、および `McpUsageRecorder` 計測を追加。
  3. 新規パッケージ `@molf/runner` に決定論ドライバ、推理ノートブック、sampling / HTTP LLM アダプタ、および高水準 3 ツール（`molf_join_and_play` 等）のみを公開するローカル stdio MCP サーバーを実装。

なお、本 PoC のスクラッチ実装で検証用に用いた引数およびフィールド名 (`after_seq`, `max_wait_sec`, `stateSummary`) は、本番 `@molf/mcp` 実装時には `docs/api-model.md` で定義した正規契約名 (`afterSeq`, `timeoutSeconds`, `trustedSystemState`) へ統一する。
