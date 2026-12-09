# フェーズ 6 人格抽出・実対戦比較レポート（gemini）

## 1. 出どころ（Provenance）

- 人格 ID: `log-gemini-01`
- 人格名: gemini（実ログ抽出）
- 対象プレイヤー ID: `gemini`
- 代表キャラクター名: gemini
- 対象サイト: melon-cirrus.sakura.ne.jp, ninjinix.x0.com, giji-assets.s3-website-ap-northeast-1.amazonaws.com, real.gunjobiyori.com, euros.gunjobiyori.com, star-hunter.sakura.ne.jp, asbntby.sakura.ne.jp/junalog, asbntby.sakura.ne.jp/sow, sg-new.gunjobiyori.com, wolften.gunjobiyori.com
- 取得日時（UTC）: `2026-12-09T23:54:09.247Z`
- ソース識別子: `https://www.waoon.net/record/result.php?player=gemini&perPage=500, https://sg-new.gunjobiyori.com/users/gemini`
- 匿名化済み（`anonymized`）: `true`
- 抽出対象村数 / 総発言数: 26 村 / 2767 発言

## 2. 対象サイトの利用規約・robots.txt 確認結果（全 11 サイト系統）

戦績サイト（`https://www.waoon.net/record/result.php?player=gemini&perPage=500, https://sg-new.gunjobiyori.com/users/gemini`）から辿れる全 11 サイト系統（1003 村）の調査結果です。

| サイト / ホスト | 戦績村数 | 判定 | `robots.txt` 確認結果 | 利用規約・取得可否理由 |
|---|---|---|---|---|
| `sg-new.gunjobiyori.com` (牛村（sg-new）) | 965 | `supported` | サイト管理者本人から取得許可済み（2026-12-10 指示） | 管理者指示により取得対象に含める |
| `euros.sakura.ne.jp` (ゆーろ天国（旧）) | 9 | `supported` | 旧ホストは DNS ENOTFOUND。wolften 系は wolften.gunjobiyori.com / wolften2.gunjobiyori.com へ、/sow/ 系は euros.gunjobiyori.com へ移行済みで村番号が対応する（サイト管理者本人から取得許可済み） | 管理者指示により取得許可。旧 URL は村番号を保ったまま新ホストへリライトして取得する |
| `ninjinix.x0.com` (人狼BBS（G / F / D / Z / 0 / 旧）) | 8 | `supported` | robots.txt HTTP 404（HTML meta robots=index,follow で公開許可） | ゲーム内プレイ禁止事項のみでログ取得禁止条項なし |
| `melon-cirrus.sakura.ne.jp` (人狼物語（瓜科国）) | 5 | `supported` | robots.txt HTTP 200（特定の検索/SEOボット個別Disallowのみ、一般UA・研究取得制限なし） | 村内プレイ規則のみで機械取得禁止条項なし |
| `euro.nacht.jp` (nacht 長期人狼（人狼欧州）) | 5 | `supported` | 旧ホストは HTTP 404。実体は euros.gunjobiyori.com/villages/{N} へ移行済みで村番号が対応する（サイト管理者本人から取得許可済み） | 管理者指示により取得許可。旧 URL は村番号を保ったまま新ホストへリライトして取得する |
| `real.gunjobiyori.com` (人狼物語（リア充国）) | 3 | `supported` | robots.txt HTTP 200（Content-Signal: ai-train=no を含むが、サイト管理者本人の指示により取得許可） | 管理者本人の明示指示（2026-12-10）により AI 取得禁止より優先して取得対象に含める |
| `asbntby.sakura.ne.jp/junalog` (人狼審問（過去ログ）) | 3 | `supported` | robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可） | アーカイブ公開ページに機械取得禁止条項なし |
| `sui.sib.jp` (sui.sib.jp) | 2 | `spa_or_unsupported` | 要個別確認 | 未調査ホストのため要確認 |
| `star-hunter.sakura.ne.jp` (星狩りの国) | 1 | `supported` | robots.txt HTTP 404（HTML meta noindex,nofollow のみ） | 村内進行ルールのみで取得禁止条項なし |
| `giji-assets.s3-website-ap-northeast-1.amazonaws.com` (人狼議事（静的S3アーカイブ）) | 1 | `supported` | robots.txt HTTP 403（S3静的公開アーカイブ、禁止設定なし） | キャラチップの外部流用禁止のみ（テキストログ取得禁止なし） |
| `asbntby.sakura.ne.jp/sow` (人狼物語（asbntby SOW）) | 1 | `supported` | robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可） | 村内進行ルールのみで取得禁止条項なし |

## 3. 専用アダプター別の抽出実績（10 サイト）

| 専用アダプター (`siteId`) | サイト | 村名 | キャラクター名 | 役職 | 抽出発言数 | 取得日時 |
|---|---|---|---|---|---|---|
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 572 タクティクス フマサン ～運命のアレ～ | 背信者 サファヴィー | `villager` | 306 | `2026-12-09T23:54:09.247Z` |
| `ninjinix-bbs` | ninjinix.x0.com | 人狼BBS:F F885 新緑の村 | 行商人 アルビン | `villager` | 171 | `2026-12-09T23:54:09.247Z` |
| `giji-assets` | giji-assets.s3-website-ap-northeast-1.amazonaws.com | ティアの村 | 掃除夫 ラルフ | `werewolf` | 112 | `2026-12-09T23:54:09.247Z` |
| `real-sow` | real.gunjobiyori.com | 65 みんなでぱりーんする村 | 高利貸し ワット | `bodyguard` | 234 | `2026-12-09T23:54:09.247Z` |
| `euros-gunjobiyori` | euros.gunjobiyori.com | 人狼@欧州 270村 ID opened werewolves 5 | Masquerade | `seer` | 211 | `2026-12-09T23:54:09.247Z` |
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了286 狼しかいない村 | 鎖是 信 | `villager` | 565 | `2026-12-09T23:54:09.247Z` |
| `asbntby-junalog` | asbntby.sakura.ne.jp/junalog | 人狼審問 : (1422)ノーアクションコメデ村 | 語り部 デボラ | `werewolf` | 73 | `2026-12-09T23:54:09.247Z` |
| `asbntby-sow` | asbntby.sakura.ne.jp/sow | 20 長期的に酷い村 | 酒場の主人 ロベール | `unknown` | 32 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 酒場村 | gemini | `villager` | 30 | `2026-12-09T23:54:09.247Z` |
| `ninjinix-bbs` | ninjinix.x0.com | 人狼BBS:C C774 日の差さぬ村 | 木こり トーマス | `villager` | 219 | `2026-12-09T23:54:09.247Z` |
| `ninjinix-bbs` | ninjinix.x0.com | 人狼BBS:D D489 恐ろしい村 | 村長 ヴァルター | `villager` | 49 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 消極的な人間が集う村 | gemini | `villager` | 28 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | たまねす、愛してる！村 | gemini | `villager` | 35 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 連敗を情熱で止める村 | gemini | `medium` | 57 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | ネタがない村 | gemini | `werewolf` | 58 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | ハネムーン村 | gemini | `medium` | 44 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 忘年会前日村 | gemini | `medium` | 46 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | マインドブラスト村 | gemini | `werewolf` | 23 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 迷子の村 | gemini | `villager` | 1 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | 400勝＆200勝村 | gemini | `werewolf` | 208 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | ファビオ村 | gemini | `seer` | 126 | `2026-12-09T23:54:09.247Z` |
| `sgnew-gunjobiyori` | sg-new.gunjobiyori.com | THE・適当村 | gemini | `werewolf` | 19 | `2026-12-09T23:54:09.247Z` |
| `real-sow` | real.gunjobiyori.com | 46 人喰い狼と13匹の羊村 | ユーリー | `madman` | 120 | `2026-12-09T23:54:09.247Z` |
| `wolften-gunjobiyori` | wolften.gunjobiyori.com | 196村 【18日24時開始】メトロポリタン・ミュージアム | iPhone | `madman` | 341 | `2026-12-09T23:54:09.247Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 91 人狼麻雀部長期ガチ村 | ちんぴら ノーマン | `madman` | 232 | `2026-12-09T23:54:09.247Z` |
| `ninjinix-bbs` | ninjinix.x0.com | 人狼BBS:F F340 荒地の村 | 老人 モーリッツ | `bodyguard` | 158 | `2026-12-09T23:54:09.247Z` |

## 4. 抽出スタイル統計と実対戦 AI の対応

| 指標 | 元プレイヤー実ログ | 生成した `PersonaDocument` | 実対戦 AI（molf 参加） |
|---|---|---|---|
| 平均文字数 / 目標レンジ | 82 字（P25=30, P75=121） | 30〜121 字 | 67 字（3 発言） |
| 一人称 | 俺(533), 僕(234), 自分(99) | `俺` | 3 / 3 発言で使用 |
| 主な文末表現 | かな(157), だな(116), けど(98), よね(65), だよ(45) | かな, だな, けど, よね, だよ | 3 / 3 発言で一致 |
| 特徴的な口癖・接続詞 | でも(362), まあ(302), いや(178), ちょっと(147), とりあえず(93) | でも, まあ, いや, ちょっと, とりあえず, なので, しかし, というか | 局面に応じて適用 |
| 敬体比率 / 疑問文比率 | 10.7% / 8.0% | フランクな常体ベースでテンポよくツッコミや整理を入れる口調。 | NGワード違反 0 件 |

### 役職別の実ログ集計とカバー状況

- `villager`: 実ログ 1178 発言 / 生成方針: 俺視点の村人実戦(8村1178発言・平均93字/基準並み(平均93字))では「投票根拠・吊り先選定・護衛・噛み筋予測・疑い位置への反論・弁明」を重視する。
- `werewolf`: 実ログ 348 発言 / 生成方針: 俺視点の人狼実戦(6村348発言・平均48字/基準比0.59倍の簡潔型)では「投票根拠・吊り先選定・人狼陣営の連動・調整・護衛・噛み筋予測」を重視する。
- `madman`: 実ログ 533 発言 / 生成方針: 俺視点の狂人実戦(3村533発言・平均87字/基準並み(平均87字))では「投票根拠・吊り先選定・護衛・噛み筋予測・役職真偽・対抗比較」を重視する。
- `seer`: 実ログ 261 発言 / 生成方針: 俺視点の占い師実戦(2村261発言・平均65字/基準比0.79倍の簡潔型)では「投票根拠・吊り先選定・寡黙・非発言位置の精査・護衛・噛み筋予測」を重視する。
- `medium`: 実ログ 86 発言 / 生成方針: 俺視点の霊能者実戦(3村86発言・平均36字/基準比0.44倍の簡潔型)では「投票根拠・吊り先選定・役職真偽・対抗比較・進行・吊り余裕管理」を重視する。
- `bodyguard`: 実ログ 330 発言 / 生成方針: 俺視点の狩人実戦(2村330発言・平均87字/基準並み(平均87字))では「投票根拠・吊り先選定・護衛・噛み筋予測・役職真偽・対抗比較」を重視する。

## 5. 実対戦参加サマリー

- 村 ID: `v_d38b063f-3920-45e8-884c-a1bb2ce8c2e2`
- プレイヤー ID: `p_01`
- 適用人格 ID: `log-gemini-01`
- 割り当て役職: `villager`
- 勝敗結果: `werewolf`
- 総ターン数 / 実行発言数: 23 / 3

## 6. 局面別「らしさ」比較（元発言 vs 生成人格 AI の実戦発言）

| 局面 (`SituationTag`) | 元プレイヤーの実発言（匿名化済み・抜粋） | 生成人格 AI の実戦発言（molf） | 対応ポイント |
|---|---|---|---|
| `prologue` | 「人 狼」のあなたは、夜の間に村人を一人殺害できる。全ての村人を殺すのだ。 ■ 誇り高き人狼の血を引く仲間は ★ である。 ■ 誇り高き人狼の血を引く仲間は 〇〇 である。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(49件): 軽く場の空気を掴む雑談や挨拶から入り、参加者の距離感を測る。 例「「人 狼」のあなたは、夜の間に |
| `earlyDay` | まだひとりも死者が出ていない環境下において、共有者が四人同時に、それぞれ残りの相方の名前をすべて漏らさず宣言しながら、大声で、【 】できっちりと囲まれた見やすいCOを行い、かつすべての村人が、その共有者COに対して非対抗である旨を宣言しない限り、〇〇の共有者COは信用に値しない。 | [public] しかし、俺から見ると、今はまだ材料を並べる段階ですよ。Bot-3は今の盤面を見てどこが一番気になっているか、考えを聞いてみたいところです。 | 一人称「俺」・文字数69字 |
| `midDay` | 自分が襲われたセンまで考慮している点も含めて、「狼なら襲撃先を知らない」ということの裏を取ろうとした発言に少し見えたかな。 でも、もう俺の感覚･印象以外のなにものでもないので細かくは述べないが、ほかの発言をさらっていくとちょくちょくと白かなぁとも思えるとこもあって迷うとこだ。 〇 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(318件): CO状況と投票・発言の噛み合わせを整理し、違和感の残る位置を比較する。 例「あれえ、5COにな |
| `lateDay` | 俺の中で真っ白な灰が喰われていく……。がくり。 しかし、〇〇の死に様に大笑いしてしまった。なんかこう、無意味に妙に信じたくなるから不思議だ。あぁ笑った。墓下に期待しとこう。 〇〇、相方はまだ生きてるか？ とりあえずそれだけ確認しときたい。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(737件): 残存人狼数と吊り余裕を数え、誰を吊るべきか端的な根拠を示す。 例「俺の中で真っ白な灰が喰われて |
| `underSuspicion` | で、〇〇は〇〇や〇〇とのラインはない気がする。〇〇－〇〇は露骨だがあり得る。 逆で考えると、〇〇－〇〇もなさそう。 〇〇が狂人印象なので〇〇狼となるワケなんだが、〇〇とも〇〇ともあまり仲間であるようには見えないんだよな。私は〇〇・〇〇は単体で白と見ているから、じゃあ〇〇狼？ それ | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(122件): 感情的に反発しすぎず、指摘箇所への自分の見解と他候補をセットで返す。 例「>>+28 〇〇が黒 |
| `voteDecision` | ケースＢ ■〇〇が死ぬ場合 〇〇が確定白になったら、ぬいぐるみとサファヴィーを処刑欄に並べておしまい。 〇〇に黒が出たら、ちょっと面倒だが、ぬいぐるみ→サファヴィー→〇〇 と処刑することで、〇〇が狂人である場合のPPを回避しつつ勝てる。 あれ、やっぱり〇〇守ったら詰んでるような。 | [monologue] しかし、俺は今日のやり取りで一番引っかかりが残ったBot-3を投票先にするつもりかな。発言と投票の繋がりを見ての判断です。 | 一人称「俺」・文字数61字 |
| `nightAction` | ■4,〇〇が襲撃されてしまった場合だな。この場合、能力者に判定をすべて言わせてから相方は名乗り出てほしい。 それ以外は、まぁ状況次第だな。地雷発動したときなんかもあるし、残り少ない灰を潰す段階になった場合もあるだろう。今は特にどうこうということもないな。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(166件): 翌日の盤面が最も整理しやすくなる位置を冷静に選んで能力を行使する。 例「■4,〇〇が襲撃されて |
| `wolfWhisper` | くそ、たまねすめ。 可哀想なことを言っていたから、襲撃から外してやっていたのに、占い師COしやがった。 まあ、あり得るとは思ってたが。 | （当該試合では未発生の局面） | 方針定義済み: 実ログ傾向(36件): 仲間のラインと翌日の騙り・噛み狙いを短く確認し、認識を揃える。 例「くそ、たまねすめ。 可哀想な |
| `epilogue` | 共有者・霊能者・狂人、潜伏してた間の襲撃先と、白判定も一切無駄にしてなかったから、詰みへも結構加速的だったしなー。 俺が占い師というところ自体崩さないと苦しそうではあった。 | [public] しかし、みなさんお疲れさまでした。俺としても盤面の変化が読めて興味深い展開かも。今回の動きを振り返ると、初動のやり取りが鍵だった気もします。 | 一人称「俺」・文字数70字 |
