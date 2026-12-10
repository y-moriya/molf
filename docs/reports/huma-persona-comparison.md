# フェーズ 6 人格抽出・実対戦比較レポート（huma）

## 1. 出どころ（Provenance）

- 人格 ID: `log-huma-01`
- 人格名: huma（実ログ抽出）
- 対象プレイヤー ID: `huma`
- 代表キャラクター名: huma
- 対象サイト: melon-cirrus.sakura.ne.jp, asbntby.sakura.ne.jp/junalog, ninjinix.x0.com, wolften.gunjobiyori.com, sg-new.gunjobiyori.com
- 取得日時（UTC）: `2026-12-09T23:58:53.744Z`
- ソース識別子: `https://www.waoon.net/record/result.php?id_0=huma&perPage=500, https://record.gunjobiyori.com/data/html/huma, https://sg-new.gunjobiyori.com/users/huma`
- 匿名化済み（`anonymized`）: `true`
- 抽出対象村数 / 総発言数: 32 村 / 1639 発言

## 2. 対象サイトの利用規約・robots.txt 確認結果（全 9 サイト系統）

戦績サイト（`https://www.waoon.net/record/result.php?id_0=huma&perPage=500, https://record.gunjobiyori.com/data/html/huma, https://sg-new.gunjobiyori.com/users/huma`）から辿れる全 9 サイト系統（846 村）の調査結果です。

| サイト / ホスト | 戦績村数 | 判定 | `robots.txt` 確認結果 | 利用規約・取得可否理由 |
|---|---|---|---|---|
| `sg-new.gunjobiyori.com` (牛村（sg-new）) | 759 | `supported` | サイト管理者本人から取得許可済み（2026-12-10 指示） | 管理者指示により取得対象に含める |
| `wolften.gunjobiyori.com` (人狼天国（wolften）) | 63 | `supported` | サイト管理者本人から取得許可済み（2026-12-10 指示） | 管理者指示により取得対象に含める |
| `giji-assets.s3-website-ap-northeast-1.amazonaws.com` (人狼議事（静的S3アーカイブ）) | 15 | `supported` | robots.txt HTTP 403（S3静的公開アーカイブ、禁止設定なし） | キャラチップの外部流用禁止のみ（テキストログ取得禁止なし） |
| `perjury.rulez.jp` (perjury.rulez.jp) | 2 | `spa_or_unsupported` | 要個別確認 | 未調査ホストのため要確認 |
| `asbntby.sakura.ne.jp/junalog` (人狼審問（過去ログ）) | 2 | `supported` | robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可） | アーカイブ公開ページに機械取得禁止条項なし |
| `ninjinix.x0.com` (人狼BBS（G / F / D / Z / 0 / 旧）) | 2 | `supported` | robots.txt HTTP 404（HTML meta robots=index,follow で公開許可） | ゲーム内プレイ禁止事項のみでログ取得禁止条項なし |
| `melon-cirrus.sakura.ne.jp` (人狼物語（瓜科国）) | 1 | `supported` | robots.txt HTTP 200（特定の検索/SEOボット個別Disallowのみ、一般UA・研究取得制限なし） | 村内プレイ規則のみで機械取得禁止条項なし |
| `asbntby.sakura.ne.jp/sow` (人狼物語（asbntby SOW）) | 1 | `supported` | robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可） | 村内進行ルールのみで取得禁止条項なし |
| `euro.nacht.jp` (nacht 長期人狼（人狼欧州）) | 1 | `supported` | 旧ホストは HTTP 404。実体は euros.gunjobiyori.com/villages/{N} へ移行済みで村番号が対応する（サイト管理者本人から取得許可済み） | 管理者指示により取得許可。旧 URL は村番号を保ったまま新ホストへリライトして取得する |

## 3. 専用アダプター別の抽出実績（5 サイト）

| 専用アダプター (`siteId`) | サイト | 村名 | キャラクター名 | 役職 | 抽出発言数 | 取得日時 |
|---|---|---|---|---|---|---|
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 330 めろん天国症候群 | 教師 イザベラ | `villager` | 137 | `2026-12-09T23:58:53.744Z` |
| `asbntby-junalog` | asbntby.sakura.ne.jp/junalog | 人狼審問 : (1422)ノーアクションコメデ村 | 墓守 ユージーン | `werewolf` | 137 | `2026-12-09T23:58:53.744Z` |
| `ninjinix-bbs` | ninjinix.x0.com | 人狼BBS:F F261 希望の村 | 行商人 アルビン | `villager` | 53 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1296村 さよなら品格またきてしかく村 | 死霊使い テンテン | `werewolf` | 79 | `2026-12-09T23:58:53.744Z` |
| `ninjinix-bbs` | ninjinix.x0.com | 人狼BBS:F F381 新緑の村 | 村娘 パメラ | `unknown` | 115 | `2026-12-09T23:58:53.744Z` |
| `asbntby-junalog` | asbntby.sakura.ne.jp/junalog | 人狼審問 : (1055)牛村 | 学生 メイ | `unknown` | 475 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1302村 第十六回 品格のあるワイドカスタム編成 | 巫女 レイ | `unknown` | 15 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1268村 キューピッド編成なんてあったねそういえば | お嬢様 シャルロッテ | `villager` | 64 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1255村 牛村V | 郵便屋 テリー | `villager` | 55 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1225村 選べるフマー村 | 執事 セバスサン | `villager` | 76 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1211村 真面目村 | 捜査官 ユルゲン | `villager` | 44 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1198村 落ち着いてください。 | 村娘 フィネ | `seer` | 46 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1167村 【土牛】Dr.土牛の回診【営業中】 | 姫犬 ルーファス | `villager` | 128 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 953村 バッターアウト | 赤鉢巻 カール | `villager` | 67 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 889村 ローリングサンダーフロムザブルースカイ | 男爵 ゲオルク | `villager` | 12 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 積極的に誤爆する村 | huma | `villager` | 7 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 眠い村 | huma | `werewolf` | 35 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 遊んであげる村 | huma | `bodyguard` | 14 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | きららの妹初参加村 | huma | `villager` | 32 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | ブランド村 | huma | `villager` | 90 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | もうすぐ大晦日村 | huma | `werewolf` | 95 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | お前ら、チョコ食いたいだろ？村 | huma | `werewolf` | 36 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 29日23時開始予定の村 | huma | `villager` | 157 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 【長期】霊界から罵る村 | huma | `werewolf` | 61 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 毒性村 | huma | `werewolf` | 43 | `2026-12-09T23:58:53.744Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 占い師もたまには活躍してほしい村 | huma | `werewolf` | 130 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1224村 マジメーVSフマー村 | シスター テレジア | `madman` | 37 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1220村 だらだらと考えるページ | 宝石商 イザベラ | `madman` | 35 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1275村 第一回 品格のあるワイドカスタム編成 | 捜査官 ユルゲン | `seer` | 39 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1290村 第十五回 品格のあるワイドカスタム編成 | 死霊使い テンテン | `medium` | 41 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1154村 建ててみた。22時45分点呼開始。 | 詩人 アリシテア | `medium` | 35 | `2026-12-09T23:58:53.744Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 1235村 nexxxxxxxt村 | お嬢様 シャルロッテ | `bodyguard` | 66 | `2026-12-09T23:58:53.744Z` |

## 4. 抽出スタイル統計と実対戦 AI の対応

| 指標 | 元プレイヤー実ログ | 生成した `PersonaDocument` | 実対戦 AI（molf 参加） |
|---|---|---|---|
| 平均文字数 / 目標レンジ | 78 字（P25=26, P75=86） | 26〜86 字 | 68 字（3 発言） |
| 一人称 | 私(274), 俺(55), 自分(31) | `私` | 3 / 3 発言で使用 |
| 主な文末表現 | かな(71), ます(67), けど(64), と思う(51), です(46) | かな, ます, けど, と思う, です | 3 / 3 発言で一致 |
| 特徴的な口癖・接続詞 | でも(172), いや(55), なので(44), ちょっと(42), しかし(42) | でも, いや, なので, ちょっと, しかし, さて, ちなみに, とりあえず | 局面に応じて適用 |
| 敬体比率 / 疑問文比率 | 27.4% / 12.8% | フランクな常体ベースでテンポよくツッコミや整理を入れる口調。論点整理では箇条書き記号を交える。 | NGワード違反 0 件 |

### 役職別の実ログ集計とカバー状況

- `villager`: 実ログ 539 発言 / 生成方針: 私視点の村人実戦(13村539発言・平均79字/基準並み(平均79字))では「投票根拠・吊り先選定・護衛・噛み筋予測・進行・吊り余裕管理」を重視する。
- `werewolf`: 実ログ 385 発言 / 生成方針: 私視点の人狼実戦(8村385発言・平均52字/基準比0.67倍の簡潔型)では「投票根拠・吊り先選定・護衛・噛み筋予測・寡黙・非発言位置の精査」を重視する。
- `madman`: 実ログ 43 発言 / 生成方針: 私視点の狂人実戦(2村43発言・平均40字/基準比0.51倍の簡潔型)では「投票根拠・吊り先選定・人狼陣営の連動・調整・ライン・身内切り考察」を重視する。
- `seer`: 実ログ 53 発言 / 生成方針: 私視点の占い師実戦(2村53発言・平均50字/基準比0.64倍の簡潔型)では「投票根拠・吊り先選定・寡黙・非発言位置の精査・護衛・噛み筋予測」を重視する。
- `medium`: 実ログ 43 発言 / 生成方針: 私視点の霊能者実戦(2村43発言・平均43字/基準比0.55倍の簡潔型)では「投票根拠・吊り先選定・ライン・身内切り考察・護衛・噛み筋予測」を重視する。
- `bodyguard`: 実ログ 52 発言 / 生成方針: 私視点の狩人実戦(2村52発言・平均32字/基準比0.41倍の簡潔型、独白比率23%)では「護衛・噛み筋予測・投票根拠・吊り先選定・役職真偽・対抗比較」を重視する。

## 5. 実対戦参加サマリー

- 村 ID: `v_32f8c8a1-2ff3-4b18-b0fa-026d33ef925e`
- プレイヤー ID: `p_01`
- 適用人格 ID: `log-huma-01`
- 割り当て役職: `seer`
- 勝敗結果: `werewolf`
- 総ターン数 / 実行発言数: 23 / 3

## 6. 局面別「らしさ」比較（元発言 vs 生成人格 AI の実戦発言）

| 局面 (`SituationTag`) | 元プレイヤーの実発言（匿名化済み・抜粋） | 生成人格 AI の実戦発言（molf） | 対応ポイント |
|---|---|---|---|
| `prologue` | 私は戦略は騙りＣＯなんぞ好きにやっていいと思いますわ。 明日黒出されたらどうしましょ、 適当に色々あがくか、沈黙されて死ぬか。 私はあがくと思いますがあなたの行動はお任せしますわ。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(99件): 軽く場の空気を掴む雑談や挨拶から入り、参加者の距離感を測る。 例「私は戦略は騙りＣＯなんぞ好きに |
| `earlyDay` | 〇〇君に質問があります。 宜しいですか？ふふふ・・・。 共有者を無意味に2COする事に私は反対なのですがね。 確定白が多く、と言っても確定白は一人居ればまとめるには事欠きませんし、 潜伏している狩人や霊能者、場合によっては占い師の隠れ蓑さえも減らしてしまう事になりますよね？ | [public] ちなみに、私が占い師COで、Bot-1を占った結果は人間（白）かな。理由としては発言の反応を見たかったからで、他位置の反応も比べていきたい。 | 一人称「私」・文字数70字 |
| `midDay` | ◆〇〇 2005/12/30 23:51:12 まあ、総ツッコミ受けている〇〇は白めかのぉ 〇〇以外からは総突っ込み→年越し相方 と考えるとしっくり来るな。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(210件): CO状況と投票・発言の噛み合わせを整理し、違和感の残る位置を比較する。 例「◆〇〇 2005/ |
| `lateDay` | >>〇〇 ■４ありがと、それと狩人COについてだけれど、反対はしないわ。ただ、グレーが4人いるから、狼には偽装GJも可能な人数である事が気にかかるかな。まぁ、この人数で偽装GJなんかして対抗がいた場合は詰むからしないだろうけれど。とりあえず反対はしないけど、狩人COしたからといっ | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(168件): 残存人狼数と吊り余裕を数え、誰を吊るべきか端的な根拠を示す。 例「私が望むのは完全なるグレーを |
| `underSuspicion` | ■1.▼〇〇●〇〇かな。昨日の発言、ライン等を色々と考えて見て私が気になった二人がその二人以外にいなかったの。勿論今日の発言内容で変わる事はあるわ。 ■２.まだ発言1回きりの二人は昨日と全く変わらない、〇〇は自分の意見を述べるのもいいけど、せめて私達の質問に答えてくれる発言数を残 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(60件): 感情的に反発しすぎず、指摘箇所への自分の見解と他候補をセットで返す。 例「>>N 大人しく吊られ |
| `voteDecision` | 逆に言えば、〇〇人狼・アレノルド真or狂人で他にもう一匹人狼が潜伏していると考えた場合、〇〇が今日出てきた理由が分からないでも無い。 アレノルド吊りで畳み掛けようと言うのも納得。 質問を変えよう 〇〇は今日ＧＪ狙いの為に潜伏していようと言う気持ちは起こらなかったのか？ | [monologue] ちなみに、私は今日のやり取りで一番引っかかりが残ったBot-3を投票先にするつもりです。発言と投票の繋がりを見ての判断です。 | 一人称「私」・文字数62字 |
| `nightAction` | 〇〇 そんな事するぐらいならグレー一本釣りして、そのグレーが狩人ならCO、護衛先がグレーか私か霊能者だったら発表、その後対抗を募りグレー吊り続行 これでいいだろう。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(129件): 翌日の盤面が最も整理しやすくなる位置を冷静に選んで能力を行使する。 例「〇〇 そんな事するぐら |
| `wolfWhisper` | んじゃあ明日占い師COするので襲撃先を適当にどうぞ。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(13件): 仲間のラインと翌日の騙り・噛み狙いを短く確認し、認識を揃える。 例「んじゃあ明日占い師COするの |
| `epilogue` | いやー、でも初日に吊られた私が言える事じゃないな。 狂人も相方もよく頑張ってくれました。 特に狂人。 | [public] ちなみに、みなさんお疲れさまでした。私としても盤面の変化が読めて興味深い展開かな。今回の動きを振り返ると、初動のやり取りが鍵だった気もします。 | 一人称「私」・文字数71字 |
