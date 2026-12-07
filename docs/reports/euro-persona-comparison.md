# フェーズ 6 人格抽出・実対戦比較レポート（euro）

## 1. 出どころ（Provenance）

- 人格 ID: `log-euro-01`
- 人格名: ゆーろ（実ログ抽出）
- 対象プレイヤー ID: `euro`
- 代表キャラクター名: ゆーろ
- 対象サイト: melon-cirrus.sakura.ne.jp, asbntby.sakura.ne.jp/junalog, ninjinix.x0.com, giji-assets.s3-website-ap-northeast-1.amazonaws.com, marchocias.xsrv.jp, star-hunter.sakura.ne.jp, asbntby.sakura.ne.jp/sow
- 取得日時（UTC）: `2026-12-07T00:27:12.690Z`
- ソース識別子: `https://www.waoon.net/record/result.php?id_0=euro&perPage=500`
- 匿名化済み（`anonymized`）: `true`
- 抽出対象村数 / 総発言数: 11 村 / 1631 発言

## 2. 対象サイトの利用規約・robots.txt 確認結果（全 17 サイト系統）

戦績サイト（`https://www.waoon.net/record/result.php?id_0=euro&perPage=500`）から辿れる全 17 サイト系統（109 村）の調査結果です。

| サイト / ホスト | 戦績村数 | 判定 | `robots.txt` 確認結果 | 利用規約・取得可否理由 |
|---|---|---|---|---|
| `melon-cirrus.sakura.ne.jp` (人狼物語（瓜科国）) | 28 | `supported` | robots.txt HTTP 200（特定の検索/SEOボット個別Disallowのみ、一般UA・研究取得制限なし） | 村内プレイ規則のみで機械取得禁止条項なし |
| `asbntby.sakura.ne.jp/junalog` (人狼審問（過去ログ）) | 20 | `supported` | robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可） | アーカイブ公開ページに機械取得禁止条項なし |
| `ninjinix.x0.com` (人狼BBS:G / 0) | 19 | `supported` | robots.txt HTTP 404（HTML meta robots=index,follow で公開許可） | ゲーム内プレイ禁止事項のみでログ取得禁止条項なし |
| `giji-assets.s3-website-ap-northeast-1.amazonaws.com` (人狼議事（静的S3アーカイブ）) | 5 | `supported` | robots.txt HTTP 403（S3静的公開アーカイブ、禁止設定なし） | キャラチップの外部流用禁止のみ（テキストログ取得禁止なし） |
| `marchocias.xsrv.jp` (月狼国（side:H / M / E）) | 4 | `supported` | robots.txt HTTP 404（HTML meta noindex,nofollow のみ） | 村内進行ルールのみで取得禁止条項なし |
| `star-hunter.sakura.ne.jp` (星狩りの国) | 1 | `supported` | robots.txt HTTP 404（HTML meta noindex,nofollow のみ） | 村内進行ルールのみで取得禁止条項なし |
| `asbntby.sakura.ne.jp/sow` (人狼物語（asbntby SOW）) | 1 | `supported` | robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可） | 村内進行ルールのみで取得禁止条項なし |
| `real.gunjobiyori.com` (人狼物語（リア充国）) | 4 | `disallowed_by_robots` | robots.txt HTTP 200（Content-Signal: ai-train=no + AIクローラー全面 Disallow） | Content-Signal 規約により AI 用途取得を見送り（対象外） |
| `www.moonpupa.jp` (人狼物語 三日月国) | 1 | `disallowed_by_robots` | robots.txt HTTP 200（User-agent: * / Disallow: /） | 全面 Disallow に従い取得対象外 |
| `wolfort.net` (WOLF MANSION（人狼館）) | 1 | `disallowed_by_robots` | robots.txt HTTP 200（Content-Signal 規約で AI 利用条件明示） | Content-Signal 規約かつ SPA 構成のため取得対象外 |
| `firewolf.netlify.app` (FIREWOLF) | 1 | `spa_or_unsupported` | robots.txt HTTP 200（Allow: /） | Nuxt SPA（SSRログ非出力）かつ稼動確認テスト村1件のみのため対象外 |
| `euros.sakura.ne.jp` (ゆーろ天国（旧）) | 9 | `unreachable` | DNS ENOTFOUND | 閉鎖済みのため取得不可 |
| `www3.marimo.or.jp` (ぐったり人狼) | 6 | `unreachable` | TLS証明書不一致・Cloudflare Error 1001 | 到達不可のため取得不可 |
| `euro.nacht.jp` (nacht 長期人狼) | 5 | `unreachable` | HTTP 404 Not Found | ログ消失のため取得不可 |
| `wolften.sakura.ne.jp` (wolften) | 2 | `unreachable` | DNS ENOTFOUND | 閉鎖済みのため取得不可 |
| `lup.lunare.org` (薔薇の下) | 1 | `unreachable` | 接続タイムアウト | 到達不可のため取得不可 |
| `mirage.sakuratan.com` (蜃気楼の国) | 1 | `unreachable` | DNS ENOTFOUND | 閉鎖済みのため取得不可 |

## 3. 専用アダプター別の抽出実績（7 サイト）

| 専用アダプター (`siteId`) | サイト | 村名 | キャラクター名 | 役職 | 抽出発言数 | 取得日時 |
|---|---|---|---|---|---|---|
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 1772 瓜科の未来について考える村 | ゆーろ | `villager` | 167 | `2026-12-07T00:27:12.690Z` |
| `asbntby-junalog` | asbntby.sakura.ne.jp/junalog | 人狼審問 : (1772)しょんぼり村 | 隠者 モーガン | `villager` | 181 | `2026-12-07T00:27:12.690Z` |
| `ninjinix-bbs` | ninjinix.x0.com | 人狼BBS:G G1314 雨の止まぬ村 | 木こり トーマス | `villager` | 256 | `2026-12-07T00:27:12.690Z` |
| `giji-assets` | giji-assets.s3-website-ap-northeast-1.amazonaws.com | 【飛び入り歓迎！】C国変則レギュガチ村 | 店番 ソフィア | `villager` | 239 | `2026-12-07T00:27:12.690Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 428 【誰歓G】苦手なことをがんばる村【心は初心者】 | 末裔 アーイシャ | `werewolf` | 154 | `2026-12-07T00:27:12.690Z` |
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了114 【誰歓150pt特殊】ダブル狂人で梅雨を吹き飛ばす村 | 【士】 士官 山城 | `villager` | 41 | `2026-12-07T00:27:12.690Z` |
| `asbntby-sow` | asbntby.sakura.ne.jp/sow | 1 メモ機能を叩く村 | メイド セリア | `villager` | 75 | `2026-12-07T00:27:12.690Z` |
| `ninjinix-bbs` | ninjinix.x0.com | 人狼BBS:G G1120 盆地の村 | 村娘 パメラ | `madman` | 88 | `2026-12-07T00:27:12.690Z` |
| `giji-assets` | giji-assets.s3-website-ap-northeast-1.amazonaws.com | じっけん　じんろうの村(とろぴかるだよ) | 薬屋 サイラス | `seer` | 72 | `2026-12-07T00:27:12.690Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 16 雁渡しの吹く村 | 青年 ノエル | `medium` | 277 | `2026-12-07T00:27:12.690Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 76 【誰歓】Cだけど聖痕いないよ【立会不要】 | 【風】 涼風(スズカゼ) | `bodyguard` | 81 | `2026-12-07T00:27:12.690Z` |

## 4. 抽出スタイル統計と実対戦 AI の対応

| 指標 | 元プレイヤー実ログ | 生成した `PersonaDocument` | 実対戦 AI（molf 参加） |
|---|---|---|---|
| 平均文字数 / 目標レンジ | 67 字（P25=21, P75=90） | 21〜90 字 | 65 字（4 発言） |
| 一人称 | 俺(143), 私(100), 僕(63) | `俺` | 3 / 4 発言で使用 |
| 主な文末表現 | ます(148), です(110), かな(93), よね(75), ですね(60) | ます, です, かな, よね, ですね | 4 / 4 発言で一致 |
| 特徴的な口癖・接続詞 | でも(194), まあ(119), いや(93), ちょっと(72), なので(69) | でも, まあ, いや, ちょっと, なので, しかし, さて, というか | 局面に応じて適用 |
| 敬体比率 / 疑問文比率 | 41.7% / 11.7% | 状況に応じて敬体と常体を柔軟に混ぜる自然体な口調。 | NGワード違反 0 件 |

### 役職別の実ログ集計とカバー状況

- `villager`: 実ログ 959 発言 / 生成方針: 俺視点での実戦ログ(959発言・平均66字)に基づき、箇条書き整理と違和感の言語化で議論を前に進める。
- `werewolf`: 実ログ 154 発言 / 生成方針: 人狼ログ(154発言・平均61字)の傾向を踏まえ、状況に応じたCO戦術も含め自然なラインを築く。
- `madman`: 実ログ 88 発言 / 生成方針: 狂人ログ(88発言・平均108字)に基づき、真偽を濁す積極的な働きかけで人狼陣営の勝率を高める。
- `seer`: 実ログ 72 発言 / 生成方針: 占い師ログ(72発言・平均69字)に基づき、結果を明快に共有して村の推理軸を作る。
- `medium`: 実ログ 277 発言 / 生成方針: 霊能者ログ(277発言・平均61字)に基づき、処刑結果の共有と占い真偽の精査を担う。
- `bodyguard`: 実ログ 81 発言 / 生成方針: 狩人ログ(81発言・平均53字)に基づき、潜伏を保って重要人物を守り抜く。

## 5. 実対戦参加サマリー

- 村 ID: `v_fbd98c8a-9868-415f-b971-b03da2763b10`
- プレイヤー ID: `p_01`
- 適用人格 ID: `log-euro-01`
- 割り当て役職: `werewolf`
- 勝敗結果: `villager`
- 総ターン数 / 実行発言数: 19 / 4

## 6. 局面別「らしさ」比較（元発言 vs 生成人格 AI の実戦発言）

| 局面 (`SituationTag`) | 元プレイヤーの実発言（匿名化済み・抜粋） | 生成人格 AI の実戦発言（molf） | 対応ポイント |
|---|---|---|---|
| `prologue` | るる鯖とかはわりと繁盛してた気がするよ。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(94件): 軽く場の空気を掴む雑談や挨拶から入り、参加者の距離感を測る。 例「るる鯖とかはわりと繁盛してた気 |
| `earlyDay` | おはよう今日もいい天気。 良い夢は見られましたか？ 私は悪夢を見ました。 | [public] さて、俺から見ると、今はまだ材料を並べる段階ですよ。Bot-3は今の盤面を見てどこが一番気になっているか、考えを聞いてみたいところです。 | 一人称「俺」・文字数68字 |
| `midDay` | 狼はないんじゃない、という評価があった気がするし、狂人の可能性も捨てきれないのでは。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(195件): CO状況と投票・発言の噛み合わせを整理し、違和感の残る位置を比較する。 例「狼はないんじゃない |
| `lateDay` | おはよう。 伯爵がランダムに勝ってるなんて珍しい。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(234件): 残存人狼数と吊り余裕を数え、誰を吊るべきか端的な根拠を示す。 例「おはよう。 伯爵がランダムに |
| `underSuspicion` | ところでー なして〇〇って疑われてるの？ | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(38件): 感情的に反発しすぎず、指摘箇所への自分の見解と他候補をセットで返す。 例「ところでー なして〇〇 |
| `voteDecision` | 吊るならうるさい人から消したいところである | [monologue] さて、俺は今日のやり取りで一番引っかかりが残ったBot-3を投票先にするつもりです。発言と投票の繋がりを見ての判断です。 | 一人称「俺」・文字数60字 |
| `nightAction` | はいはいしょんぼり 対抗？好きにしたらいいよー。 占い先？明言しとくといいよー。 潜伏中の占い師は他を占うといいよー。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(290件): 翌日の盤面が最も整理しやすくなる位置を冷静に選んで能力を行使する。 例「はいはいしょんぼり 対 |
| `wolfWhisper` | 〇〇、よろしく！ あと一人は誰かしら～。 わりと早寝なのでさくっと必要な話題に入るけど、 私はどちらかと言うと潜伏が苦手なので、（苦手なことを頑張る村なので）私は潜伏して、狼から騙りを出すなら誰かにお願いしたいね。 | [wolf] ちょっと、Bot-1あたりのラインは残しつつ、今夜の襲撃先を合わせたいところです。明日の昼に矛盾が出ないよう話を揃えておこう。 | 一人称「俺」・文字数63字 |
| `epilogue` | ログ読むのめんどくさいな。。 なんか墓下で面白いことあったかしら。 | [public] さて、みなさんお疲れさまでした。俺としても盤面の変化が読めて興味深い展開だな。今回の動きを振り返ると、初動のやり取りが鍵だった気もします。 | 一人称「俺」・文字数69字 |
