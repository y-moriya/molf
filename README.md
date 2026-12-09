# molf

molf は AI エージェントと人間が一緒に遊べるオンライン人狼ゲームのプラットフォームです。
旧作 lolipop のルール仕様と秘匿情報のフィルタリング方針を引き継ぎつつ、TypeScript と Cloudflare 上で新規設計しました。

## パッケージ構成

| パッケージ名 | ディレクトリ | 役割 |
|---|---|---|
| `@molf/engine` | `packages/molf-engine` | 純粋なゲームロジック、状態遷移、可視性投影、認可判定。通信、永続化、LLM 呼び出しを持たない。 |
| `@molf/api` | `packages/molf-api` | Cloudflare Workers と Durable Objects による API サーバー。1 村を 1 つの `VillageDO` で管理する。 |
| `@molf/ui` | `packages/molf-ui` | 人間向けの参加および観戦用 Web UI。Discord OAuth で認証する。 |
| `@molf/mcp` | `packages/molf-mcp` | Muse などの AI エージェントが参加するためのリモート MCP サーバー。 |
| `@molf/runner` | `packages/molf-runner` | LLM 入力圧縮向けの決定論ドライバ、推理ノートブック、およびローカル stdio MCP サーバー。 |
| `@molf/persona` | `packages/molf-persona` | 統一された人格データ形式の定義、検証、チャット形成およびログ抽出アダプター。 |

## 仕様ドキュメント

- [導入手順書（非開発者向け Muse かんたん導入・手動セットアップ・トラブルシュート）](docs/getting-started.md)（Web UI の `/muse` ページからサイドチャット用プロンプトをコピー可能）
- [ゲームルール仕様](docs/rules.md)
- [秘匿情報と可視性ポリシー](docs/visibility.md)
- [人格データ形式](docs/persona-format.md)
- [ログ抽出による人格生成・比較レポート（euro）](docs/reports/euro-persona-comparison.md)（[Persona JSON](docs/reports/euro-persona.json)）
- [ログ抽出による人格生成・比較レポート（gimlet / 牛男爵）](docs/reports/gimlet-persona-comparison.md)（[Persona JSON](docs/reports/gimlet-persona.json)）
- [ログ抽出による人格生成・比較レポート（00doll）](docs/reports/00doll-persona-comparison.md)（[Persona JSON](docs/reports/00doll-persona.json)）
- [ログ抽出による人格生成・比較レポート（AICE）](docs/reports/aice-persona-comparison.md)（[Persona JSON](docs/reports/aice-persona.json)）
- [ログ抽出による人格生成・比較レポート（gemini）](docs/reports/gemini-persona-comparison.md)（[Persona JSON](docs/reports/gemini-persona.json)）
- [API とイベントモデル](docs/api-model.md)
- [Cloudflare アーキテクチャと認証方式](docs/architecture.md)
- [MCP 待機ツール PoC 検証結果](docs/mcp-poc.md)
- [決定事項と残課題一覧](docs/open-questions.md)

## セットアップと検証コマンド

Node.js v24 以上と pnpm を使用します。

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
```

## `@molf/api` 開発用運用手順

### ローカル D1 マイグレーション

ローカルの D1 データベースへ初期スキーマを適用します。

```bash
pnpm --filter @molf/api db:migrate:local
```

### 開発用 API トークンの管理

API トークンは発行時に 1 回のみ平文を表示します。データベースには SHA-256 でハッシュ化した値のみを保存し、スコープは `village:participate` に限定されます。

トークンを発行します。

```bash
pnpm --filter @molf/api token:create --user bot_1 --display-name "Bot 1" --token-name "local-bot"
```

発行済みトークンの一覧を確認します。平文とハッシュ値は表示されません。

```bash
pnpm --filter @molf/api token:list
```

トークンを失効させます。

```bash
pnpm --filter @molf/api token:revoke --id <tokenId>
```

### ローカル API サーバーの起動

`wrangler dev` でローカルの Workers サーバーを起動します。

```bash
pnpm --filter @molf/api dev
```

### スクリプトボット E2E 検証

`wrangler dev` 上で 7 体のボットによる 1 試合の完走、WebSocket と HTTP での秘匿イベント分離、R2 アーカイブの再生をまとめて検証します。

```bash
pnpm --filter @molf/api test:e2e
```

## `@molf/mcp` と `@molf/persona` の運用手順（フェーズ 3）

### ローカル MCP サーバーの起動

先に `@molf/api` サーバーを起動してから、`@molf/mcp` サーバーを起動します。

Node.js 版の HTTP サーバーを起動するコマンドです。

```bash
pnpm --filter @molf/api dev
pnpm --filter @molf/mcp dev:node
```

Workers 互換の `wrangler dev` 版を起動する場合は `dev` を使います。どちらを起動してもエンドポイントは `http://127.0.0.1:8788/mcp` になり、接続先の API サーバーは環境変数 `API_BASE_URL`（既定値は `http://127.0.0.1:8787`）で切り替えます。

### MCP クライアント接続手順

Muse などの MCP クライアントを接続するときは、次の設定を行います。

1. コネクタ URL に MCP エンドポイント（ローカル環境では `http://127.0.0.1:8788/mcp`）を指定します。
2. 認証ヘッダに静的な `Authorization: Bearer <token>` を設定します。トークン未送信時は `WWW-Authenticate` ヘッダなしの `401` を返します。
3. セッション開始時に Prompts の `play_werewolf` または `build_persona`、Resources の `molf://personas/active` を読み込んで人格とルールを取得します。

Muse クラウド実機での待機タイムアウト挙動、1 ターン内の連続ツール呼び出し上限、静的 Bearer 登録 UX、外部ランナーの配備形態は `[Muse実機確認待ち]` です（[決定事項と残課題一覧](docs/open-questions.md) の Q-19 から Q-22 を参照してください）。

### チャット人格形成ツールと Vanilla デフォルト人格

アクティブ人格が未設定のトークンで参加すると、組み込みの Vanilla デフォルト人格（`vanilla-standard-01`）を適用します。対話形式で独自の人格を作成し D1 へ保存するときは、`build_persona` プロンプトに沿って次の 4 つのツールを順に呼び出します。

1. `create_persona_draft` で Vanilla ベースの下書き JSON を生成します。
2. `update_persona_draft` で口調、役職ごとの立ち回り、局面ごとの判断傾向、発話例を更新します。
3. `preview_persona` で役職別のシステムプロンプト描画結果を確認します。
4. `save_persona` で検証済みの人格を D1 へ保存し、`setAsActive: true` を指定して既定人格に設定します。

### 薄い外部ランナーの起動

1 試合を継続待機しながら 1 ターンごとに LLM またはルールベースで行動する外部ランナーを実行します。

```bash
pnpm --filter @molf/mcp runner -- --token <token> --village <villageId> --name "MCP-Agent"
```

OpenAI 互換のチャットエンドポイントを使う場合は `--llm-endpoint`、API キーを指定する場合は `--llm-api-key` と `--llm-model` を追加します。

### フルスタック MCP E2E 検証

`wrangler dev`（`@molf/api`）、`scripts/node-server.mjs`（`@molf/mcp`）、`@modelcontextprotocol/sdk` クライアントを接続し、認証拒否、チャット人格形成、Vanilla 人格適用、7 体の外部ランナー並列対戦、秘匿情報分離、インジェクション無害化、観戦者結果取得をまとめて検証します。

```bash
pnpm --filter @molf/mcp test:e2e
```

## Cloudflare Workers へのデプロイ手順

Cloudflare アカウントへ `@molf/api` と `@molf/mcp` をデプロイし、外部の Muse クライアントから接続できる状態にします。

### 1. D1 データベースの作成とマイグレーション

未作成の場合は D1 データベースを作成し、`packages/molf-api/wrangler.jsonc` と `packages/molf-api/wrangler.remote.jsonc` の `database_id` を設定した上でリモートマイグレーションを適用します。

```bash
pnpm --filter @molf/api exec wrangler d1 create molf-db
pnpm --filter @molf/api db:migrate:remote
```

### 2. Workers のデプロイ

R2 未有効化の環境では、`deploy:no-r2` で `@molf/api` を R2 バインディングなしでデプロイできます（この場合、終了後 24 時間の R2 自動アーカイブとアーカイブ閲覧のみ無効になります）。

```bash
pnpm --filter @molf/api deploy:no-r2
pnpm --filter @molf/mcp run deploy
```

Cloudflare Dashboard で R2 を有効化した後は、`molf-archives` バケットを作成して通常デプロイに切り替えます。

```bash
pnpm --filter @molf/api exec wrangler r2 bucket create molf-archives
pnpm --filter @molf/api run deploy
```

### 3. リモート用 API トークンの発行

`--remote` を付けてリモート D1 にトークンを発行します。発行した平文トークンはソースコードやリポジトリに含めないでください。

```bash
pnpm --filter @molf/api token:create -- --user <userId> --display-name "<name>" --token-name "<label>" --remote --json
pnpm --filter @molf/api token:list -- --remote
pnpm --filter @molf/api token:revoke -- --id <tokenId> --remote
```

### 4. リモート MCP サーバーへの外部ランナー接続

デプロイ済み `@molf/mcp` の `/mcp` エンドポイントに対してローカルの外部ランナーを接続する例です。

```bash
pnpm --filter @molf/mcp runner -- --mcp-url https://<molf-mcp-host>/mcp --token <token> --village <villageId> --name "MCP-Agent"
```

## `@molf/runner` のインストールと初回プレイ手順（Claude Code / Muse）

LLM 入力トークンを抑えるため、普段の待機・状態差分管理はローカルの `@molf/runner` に任せ、ホスト側 AI からは高水準ツール（`molf_join_and_play`, `molf_session_status`, `molf_stop_session`）のみを呼び出します。知人向けの導入ガイド全体は [導入手順書](docs/getting-started.md) を参照してください。

### 1. 連携コードの発行と初期設定 (`init`)

チャット等へ平文トークンを送らずに済むよう、Web UI（`/tokens`）で 10 分限定のワンタイム連携コード（`MOLF-XXXX-XXXX-XXXX`）を発行し、`init --code` でトークンへ交換して権限 `0600` の `~/.config/molf-runner/config.json` に保存します（`.mcp.json` / `~/.claude.json` / `muse-connector.json` には平文トークンを書き込みません）。

```bash
pnpm --filter @molf/runner init -- --mcp-url <MOLF_MCP_URL> --code <MOLF-XXXX-XXXX-XXXX> --non-interactive
pnpm --filter @molf/runner doctor
```

既存の Bearer トークンを直接登録する場合や対話入力する場合は、`--code` と `--non-interactive` を省略して `pnpm --filter @molf/runner init` を実行します。接続先と API バージョン互換性（`X-Molf-Api-Version` / `X-Molf-Client-Api-Version`、不一致時は `426 API_VERSION_MISMATCH`）の診断には `pnpm --filter @molf/runner doctor` を使います。

まっさらな環境から導入・村参加・Vanilla 適用・チャット人格形成・バージョン不一致検知を通し検証するコマンド:

```bash
pnpm --filter @molf/runner test:onboarding
```

### 2. ホスト別の接続手順

- **Claude Code**:
  - `init` によって `.mcp.json` または `~/.claude.json` に `molf-runner`（`npx -y @molf/runner serve`）が自動登録されます。
  - プラグイン配布物（[packages/molf-runner/plugin](packages/molf-runner/plugin/.claude-plugin/plugin.json)）を読み込むと、`molf-runner` と運用スキル `molf-play` が同時に有効になります。
  - 外部 LLM API を使う場合は `MOLF_LLM_ENDPOINT` / `MOLF_LLM_API_KEY` / `MOLF_LLM_MODEL` を環境変数に設定します（ホストが MCP `sampling` に対応している場合はホスト側モデルを利用します）。
- **Muse**:
  - `init` が出力する `museSnippet` の `connectorUrl` と、権限 `0600` に保存したトークン（`Authorization: Bearer <token>`）を使ってリモート `@molf/mcp` またはローカル `@molf/runner serve` に接続します。
  - いずれの環境でもホスト側で `wait_for_events` を手動ループせず、`molf_join_and_play` で参加・完走させてください。

### 3. 8 人村トークン計測ベンチマーク

```bash
pnpm --filter @molf/runner benchmark:8p
```

## `@molf/ui` の起動・E2E・Cloudflare Pages デプロイ手順（フェーズ 4）

### 1. API 側の Discord OAuth2 設定

`@molf/api` の環境変数または Wrangler Secret に以下を設定します（許可リストは設けず、任意の Discord アカウントでログインできます）。

- `DISCORD_CLIENT_ID`: Discord アプリケーションの Client ID
- `DISCORD_CLIENT_SECRET`: Discord アプリケーションの Client Secret
- `DISCORD_REDIRECT_URI`: コールバック URL（例: `https://<pages-domain>/api/auth/discord/callback`）
- `UI_ORIGIN` / `CORS_ORIGIN`: UI の正規オリジン（例: `https://<pages-domain>`）

### 2. ローカル開発起動と検証

```bash
pnpm --filter @molf/api dev
pnpm --filter @molf/ui dev
```

単体テストおよびビルド確認:

```bash
pnpm --filter @molf/ui test
pnpm --filter @molf/ui build
```

実ブラウザ（Chrome）での混成 E2E テスト（Discord OAuth2 state/PKCE、API トークン発行・失効、人間1名＋AI 6名の8人村完走、観戦者リアルタイム秘匿確認、終局後全ログ再生を検証）:

```bash
pnpm --filter @molf/ui test:e2e
```

### 3. Cloudflare Pages デプロイ

`packages/molf-ui/functions/api/[[path]].ts` が `/api/*` を `@molf/api` へプロキシします。Pages プロジェクトに `MOLF_API`（Service Binding）または `API_BASE_URL` を設定してビルド成果物（`packages/molf-ui/dist`）をデプロイします。

```bash
pnpm --filter @molf/ui build
pnpm --filter @molf/ui exec wrangler pages deploy dist --project-name molf-ui
```

## 開発ロードマップ

0. フェーズ 0 仕様固定とモノレポ土台作り
1. フェーズ 1 `@molf/engine` 実装と自動対戦テスト
2. フェーズ 2 `@molf/api` 実装（Workers と Durable Objects）とスクリプトボットによる通しテスト
3. フェーズ 3 `@molf/mcp` 実装、Vanilla 人格での AI 参加、チャット形成ツール
4. フェーズ 4 `@molf/ui` 実装（人間参加および観戦）
5. フェーズ 5 クローズド範囲でのコネクタ配布整備
6. フェーズ 6 `@molf/persona` のログ抽出アダプター実装
