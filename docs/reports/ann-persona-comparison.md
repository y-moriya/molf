# フェーズ 6 人格抽出・実対戦比較レポート（ann）

## 1. 出どころ（Provenance）

- 人格 ID: `log-ann-01`
- 人格名: ann（実ログ抽出）
- 対象プレイヤー ID: `ann`
- 代表キャラクター名: ann
- 対象サイト: star-hunter.sakura.ne.jp, real.gunjobiyori.com, melon-cirrus.sakura.ne.jp, marchocias.xsrv.jp, asbntby.sakura.ne.jp/junalog, giji-assets.s3-website-ap-northeast-1.amazonaws.com, asbntby.sakura.ne.jp/sow, ninjinix.x0.com
- 取得日時（UTC）: `2026-12-25T04:28:29.158Z`
- ソース識別子: `https://www.waoon.net/record/result.php?id_0=ann&perPage=500`
- 匿名化済み（`anonymized`）: `true`
- 抽出対象村数 / 総発言数: 46 村 / 9852 発言

## 2. 対象サイトの利用規約・robots.txt 確認結果（全 14 サイト系統）

戦績サイト（`https://www.waoon.net/record/result.php?id_0=ann&perPage=500`）から辿れる全 14 サイト系統（166 村）の調査結果です。

| サイト / ホスト | 戦績村数 | 判定 | `robots.txt` 確認結果 | 利用規約・取得可否理由 |
|---|---|---|---|---|
| `melon-cirrus.sakura.ne.jp` (人狼物語（瓜科国）) | 55 | `supported` | robots.txt HTTP 200（特定の検索/SEOボット個別Disallowのみ、一般UA・研究取得制限なし） | 村内プレイ規則のみで機械取得禁止条項なし |
| `real.gunjobiyori.com` (人狼物語（リア充国）) | 27 | `supported` | robots.txt HTTP 200（Content-Signal: ai-train=no を含むが、サイト管理者本人の指示により取得許可） | 管理者本人の明示指示（2026-12-10）により AI 取得禁止より優先して取得対象に含める |
| `asbntby.sakura.ne.jp/junalog` (人狼審問（過去ログ）) | 23 | `supported` | robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可） | アーカイブ公開ページに機械取得禁止条項なし |
| `marchocias.xsrv.jp` (月狼国（side:H / M / E）) | 22 | `supported` | robots.txt HTTP 404（HTML meta noindex,nofollow のみ） | 村内進行ルールのみで取得禁止条項なし |
| `star-hunter.sakura.ne.jp` (星狩りの国) | 13 | `supported` | robots.txt HTTP 404（HTML meta noindex,nofollow のみ） | 村内進行ルールのみで取得禁止条項なし |
| `giji-assets.s3-website-ap-northeast-1.amazonaws.com` (人狼議事（静的S3アーカイブ）) | 9 | `supported` | robots.txt HTTP 403（S3静的公開アーカイブ、禁止設定なし） | キャラチップの外部流用禁止のみ（テキストログ取得禁止なし） |
| `euros.sakura.ne.jp` (ゆーろ天国（旧）) | 5 | `supported` | 旧ホストは DNS ENOTFOUND。wolften 系は wolften.gunjobiyori.com / wolften2.gunjobiyori.com へ、/sow/ 系は euros.gunjobiyori.com へ移行済みで村番号が対応する（サイト管理者本人から取得許可済み） | 管理者指示により取得許可。旧 URL は村番号を保ったまま新ホストへリライトして取得する |
| `euro.nacht.jp` (nacht 長期人狼（人狼欧州）) | 3 | `supported` | 旧ホストは HTTP 404。実体は euros.gunjobiyori.com/villages/{N} へ移行済みで村番号が対応する（サイト管理者本人から取得許可済み） | 管理者指示により取得許可。旧 URL は村番号を保ったまま新ホストへリライトして取得する |
| `dawn-star.sakura.ne.jp` (dawn-star.sakura.ne.jp) | 2 | `spa_or_unsupported` | 要個別確認 | 未調査ホストのため要確認 |
| `lup.lunare.org` (薔薇の下) | 2 | `unreachable` | 接続タイムアウト | 到達不可のため取得不可 |
| `o8o8.o0o0.jp` (o8o8.o0o0.jp) | 2 | `spa_or_unsupported` | 要個別確認 | 未調査ホストのため要確認 |
| `www.moonpupa.jp` (人狼物語 三日月国) | 1 | `disallowed_by_robots` | robots.txt HTTP 200（User-agent: * / Disallow: /） | 全面 Disallow に従い取得対象外 |
| `asbntby.sakura.ne.jp/sow` (人狼物語（asbntby SOW）) | 1 | `supported` | robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可） | 村内進行ルールのみで取得禁止条項なし |
| `ninjinix.x0.com` (人狼BBS（G / F / D / Z / 0 / 旧）) | 1 | `supported` | robots.txt HTTP 404（HTML meta robots=index,follow で公開許可） | ゲーム内プレイ禁止事項のみでログ取得禁止条項なし |

## 3. 専用アダプター別の抽出実績（8 サイト）

| 専用アダプター (`siteId`) | サイト | 村名 | キャラクター名 | 役職 | 抽出発言数 | 取得日時 |
|---|---|---|---|---|---|---|
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了388 金盞香の村 | 司書 エルナト | `werewolf` | 236 | `2026-12-25T04:28:29.158Z` |
| `real-sow` | real.gunjobiyori.com | 487 【誰歓】年越しID公開村 | 町娘 レーネ | `villager` | 70 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 2011 【飛び入り】恒例の忘年会／新年会【歓迎】 | 外来 真子 | `villager` | 106 | `2026-12-25T04:28:29.158Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 528 【感謝】まったり最後の月狼年越村【とお礼】 | 戦乙女 ゆかりちゃん | `madman` | 290 | `2026-12-25T04:28:29.158Z` |
| `asbntby-junalog` | asbntby.sakura.ne.jp/junalog | 人狼審問 : (1882)さらば、人狼審問村 | 酒場の看板娘 ローズマリー | `bodyguard` | 443 | `2026-12-25T04:28:29.158Z` |
| `giji-assets` | giji-assets.s3-website-ap-northeast-1.amazonaws.com | 時間のない方々のためのC編成村 | ひつじ リンダ | `werewolf` | 383 | `2026-12-25T04:28:29.158Z` |
| `asbntby-sow` | asbntby.sakura.ne.jp/sow | 55 妖魔溶解計画村 | 酒場の看板娘 ローズマリー | `bodyguard` | 509 | `2026-12-25T04:28:29.158Z` |
| `ninjinix-bbs` | ninjinix.x0.com | 人狼BBS:F F338 呪われた村 | 少女 リーザ | `villager` | 27 | `2026-12-25T04:28:29.158Z` |
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了380 【誰歓G14】月食の村【墓下赤閲覧】 | 【商】 行商人 テッド | `medium` | 177 | `2026-12-25T04:28:29.158Z` |
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了360 【誰歓三陣営】ポルターガイストの村 | 【侍】 侍衛 エーリカ | `villager` | 113 | `2026-12-25T04:28:29.158Z` |
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了271 十惑の村 | 【狭】 狭間 透子 | `villager` | 180 | `2026-12-25T04:28:29.158Z` |
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了259 【誰歓G14】木漏れ日の村【150pt】 | 【餡】 あんみつ カズハ | `villager` | 79 | `2026-12-25T04:28:29.158Z` |
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了206 8月納涼人狼祭 | 花売り ミント | `werewolf` | 433 | `2026-12-25T04:28:29.158Z` |
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了97 【誰歓】春雷に惑う村【狂信者入り】 | 【語】 語部 シェヘラザード | `villager` | 124 | `2026-12-25T04:28:29.158Z` |
| `star-hunter-sow` | star-hunter.sakura.ne.jp | 終了38 【誰歓野良】墓下が狼の味方をする村6【特殊ガチ】 | 【柑】 ミカン | `bodyguard` | 177 | `2026-12-25T04:28:29.158Z` |
| `real-sow` | real.gunjobiyori.com | 481 明日につながる村 | 紫花天 タリアｰ04 | `villager` | 79 | `2026-12-25T04:28:29.158Z` |
| `real-sow` | real.gunjobiyori.com | 472 年末年始だよ！人狼しよーぜ！ | 雪国の少女 リディヤ | `villager` | 82 | `2026-12-25T04:28:29.158Z` |
| `real-sow` | real.gunjobiyori.com | 376 七草村 | 旅行者 ゲイリー | `villager` | 83 | `2026-12-25T04:28:29.158Z` |
| `real-sow` | real.gunjobiyori.com | 316 【初心者歓迎】月夜の村 | 村長 ディーター | `werewolf` | 236 | `2026-12-25T04:28:29.158Z` |
| `real-sow` | real.gunjobiyori.com | 151 天上の村 | 孤児 ルナ | `villager` | 95 | `2026-12-25T04:28:29.158Z` |
| `real-sow` | real.gunjobiyori.com | 87 とけい かけ きれ いない村 | 貴族の娘 ジャネット | `medium` | 89 | `2026-12-25T04:28:29.158Z` |
| `real-sow` | real.gunjobiyori.com | 39 雷光の村 | 家事手伝い ヘレン | `villager` | 94 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 1999 【とにかく】年末恒例30日24時開始【給料を】誰歓村【上げろ！】 | おしゃま 優奈 | `werewolf` | 277 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 1938 【みんなで】久しぶりの人狼【恋入り】忘年会【リハビリ】 | 陰陽師 スミレ | `werewolf` | 316 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 1728 小悪魔潜む宵闇の街 | 露天商 ココ | `madman` | 109 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 1349 【参加者募集】風紋の村 | 羊飼い カタリナ | `bodyguard` | 143 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 1013 【喉大切に】 ささやきのステップ 【48h800pt】 | のんだくれ ケネス | `medium` | 148 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 613 人間力で殴り愛ながら茶飲み話する村 | マネージャー ネネ | `unknown` | 427 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 491 【飛び入り歓迎】標準村でまったり遊ぼう【初心者歓迎】 | 花売り シンシア | `villager` | 241 | `2026-12-25T04:28:29.158Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 523 【ID公開/16C聖】月狼国を愛する者の為の忘年会村 | 【雪】 お雪さん | `madman` | 261 | `2026-12-25T04:28:29.158Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 479 G2085村再戦企画 | 【薬】 薬師見習い シュエリ | `werewolf` | 198 | `2026-12-25T04:28:29.158Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 369 【誰歓】忘年会【３０日開始】新年会【カオス編成】 | 猫目石 キャシー | `unknown` | 141 | `2026-12-25T04:28:29.158Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 242 探偵の村【G編成/誰歓/用語言いかえ/立ち合い不要】 | 杏坂46 ネシャート | `werewolf` | 124 | `2026-12-25T04:28:29.158Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 140 【誰歓小喉】まったりもふもふ村【G編成】 | 案内人 ユウキ | `werewolf` | 226 | `2026-12-25T04:28:29.158Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 67 【誰歓】かわいいな【特殊編成小喉】 | 大食い キャンディ | `unknown` | 46 | `2026-12-25T04:28:29.158Z` |
| `asbntby-junalog` | asbntby.sakura.ne.jp/junalog | 人狼審問 : (1759)薄明の村 | 酒場の看板娘 ローズマリー | `werewolf` | 539 | `2026-12-25T04:28:29.158Z` |
| `asbntby-junalog` | asbntby.sakura.ne.jp/junalog | 人狼審問 : (1262)血塗られた村 | ちんぴら ノーマン | `werewolf` | 515 | `2026-12-25T04:28:29.158Z` |
| `asbntby-junalog` | asbntby.sakura.ne.jp/junalog | 人狼審問 : (1093)人狼神社でお正月村 | 牧童 トビー | `villager` | 298 | `2026-12-25T04:28:29.158Z` |
| `asbntby-junalog` | asbntby.sakura.ne.jp/junalog | 人狼審問 : (899)オールスターの村・妖魔激闘編？ | 学生 メイ | `villager` | 543 | `2026-12-25T04:28:29.158Z` |
| `giji-assets` | giji-assets.s3-website-ap-northeast-1.amazonaws.com | 天然の夏　日本の夏　－夏の殺伐村 | 新米記者 ソフィー | `villager` | 215 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 1967 考えなしの狩猟豹 | 荒波の海賊 ガスパー | `madman` | 169 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 1969 【年末村前哨戦】紅葉と山と夕陽【半身内誰歓】 | 漫画家 観菜 | `seer` | 93 | `2026-12-25T04:28:29.158Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 227 【誰歓C亜】季節外れのイルミネーション【800pt】 | 料理長 ギヨーム | `seer` | 277 | `2026-12-25T04:28:29.158Z` |
| `real-sow` | real.gunjobiyori.com | 235 仰げば雷雨の村 | さまよう少女 レッドフード | `seer` | 45 | `2026-12-25T04:28:29.158Z` |
| `melon-cirrus` | melon-cirrus.sakura.ne.jp | 1142 【ＩＤ公開】かっこいい村建てとここで握手！ | あん | `seer` | 185 | `2026-12-25T04:28:29.158Z` |
| `marchocias-sow` | marchocias.xsrv.jp | 483 【4/29開始】GWはおうちで楽しくデュエル村【誰歓】 | 【天】 天王寺 ミオ | `medium` | 211 | `2026-12-25T04:28:29.158Z` |

## 4. 抽出スタイル統計と実対戦 AI の対応

| 指標 | 元プレイヤー実ログ | 生成した `PersonaDocument` | 実対戦 AI（molf 参加） |
|---|---|---|---|
| 平均文字数 / 目標レンジ | 102 字（P25=42, P75=138） | 45〜165 字 | 69 字（3 発言） |
| 一人称 | 私(1879), 自分(699), 俺(414) | `私` | 3 / 3 発言で使用 |
| 主な文末表現 | かな(1245), よね(1154), ます(905), です(733), ですね(446) | かな, ですね, よね, だよね, ますね | 3 / 3 発言で一致 |
| 特徴的な口癖・接続詞 | でも(1523), なので(587), いや(425), というか(243), とりあえず(166) | まぁ, というか, さて, ふむ, ちなみに, 実際, さしあたり, 逆にいえば | 局面に応じて適用 |
| 敬体比率 / 疑問文比率 | 38.9% / 21.2% | 敬体と柔らかい常体を自在に織り交ぜる軽妙な口調。長音やカッコ内ツッコミで場を和ませつつ、考察時は陣営心理と構造で鋭く斬る。 | NGワード違反 0 件 |

### 役職別の実ログ集計とカバー状況

- `villager`: 実ログ 2429 発言 / 生成方針: 村全体の進行設計と勝率構造を重視する司令塔気質の村人(実戦16村2429発言・平均108字)。単発の言葉尻より『その行動が村利か人狼利か』『狂人や狼の立場なら選ぶか』の陣営心理から真偽と組み合わせをパターン分けして詰める。
- `werewolf`: 実ログ 3483 発言 / 生成方針: 公開では村人と同じ明るい温度感と進行整理で溶け込みつつ、狼窓(比率43%)では短く陽気に相方の士気を上げるムードメーカー兼参謀(実戦11村3483発言)。自分の白アピに固執せず、仲間が動きやすい分断と白補強を重視する。
- `madman`: 実ログ 829 発言 / 生成方針: ご主人様（人狼）が勝ちやすい盤面を第一に設計する献身的な策士(実戦4村829発言・平均113字)。布陣（2-2総力戦か3-1か）を読み、真役職の信用を削りながら村の視点を分断して面白おかしく場をかき回す。
- `seer`: 実ログ 600 発言 / 生成方針: 初手から結果と占い意図を明確に出し、対抗の行動心理（ロケットCOの動機や発言リソース配分）まで客観目線で斬る分析派の占い師(実戦4村600発言・平均95字)。自分が襲撃された後に村へ残る情報価値まで見据える。
- `medium`: 実ログ 625 発言 / 生成方針: 確定した霊能結果を土台に、複数占い師の真偽バランスと吊り手順のスマートさを裁く頼れる進行役(実戦4村625発言・平均116字)。苦渋の吊り決断も自ら引き受け、翌日以降の推理材料を最大化する。
- `bodyguard`: 実ログ 1272 発言 / 生成方針: 最も丁寧で質問量が多い進行協力型の潜伏狩人(実戦4村1272発言・平均105字)。議論では村人と同じリアルタイムのツッコミと整理をこなしつつ、裏では人狼が真抜きか信用勝負のどちらを選ぶかを読み切って護衛先を決める。

## 5. 実対戦参加サマリー

- 村 ID: `v_9b052ac6-2764-4f65-90c8-b23980561fcd`
- プレイヤー ID: `p_01`
- 適用人格 ID: `log-ann-01`
- 割り当て役職: `villager`
- 勝敗結果: `werewolf`
- 総ターン数 / 実行発言数: 23 / 3

## 6. 局面別「らしさ」比較（元発言 vs 生成人格 AI の実戦発言）

| 局面 (`SituationTag`) | 元プレイヤーの実発言（匿名化済み・抜粋） | 生成人格 AI の実戦発言（molf） | 対応ポイント |
|---|---|---|---|
| `prologue` | >>N はい、姫様の仰せのままに。 姫様が守れと言われれば、村の要人なぞまるっと無視して鉄板護衛し、 姫様が占えと言われれば、決定を無視してこっそり占い先を変更し、 姫様が吊れといわれれば、たとえ共鳴者であろうと吊りにいく…。 姫様がいばらの道を歩まれようなら笑顔でお供をし、私エ | （当該試合では未発生の局面） | 方針定義済み: 陽気な挨拶と軽いボケ・自虐ネタで場の空気を和らげつつ、『勝つ姿勢と楽しむ姿勢の両立』という温度感を自然に共有する。例「ご |
| `earlyDay` | 占い師3人は誰も真ある感じ。 〇〇は真狂かなー。 >>Nの突っ走り加え、一連の考察が得意げに自己完結している点からガチさを感じるので。真ならそのまんま、狂なら白囲いを視野に入れてる印象。 〇〇の>>Nは納得できるかな。 対抗>>Nに対し、疑い前提で●〇〇を重ねてる点も悪くない。 | [public] さしあたり、私から見ると、今はまだ材料を並べる段階ですね。Bot-3は今の盤面を見てどこが一番気になっているか、考えを聞いてみたいところです。 | 一人称「私」・文字数71字 |
| `midDay` | 俺も▼〇〇でコミットしとくぜ。 単体では〇〇は発言から、〇〇も状況と本人の姿勢が人狼として噛み合ってなくて疑いにくいんだよな。 | （当該試合では未発生の局面） | 方針定義済み: 役職真偽を番号パターン(1. 2. 3.)に分解し、確定情報のないライン推理の危うさや『言うは易し』な主張の矛盾をアンカ |
| `lateDay` | そうかなー？ 2日目にも述べたけど・・・ ・一斉CO後の即参加（意図的寡黙ならもっと時間をずらす） ・私の追従ともとられかねない「占い対象」を即解答 狼ならまずしないでしょ？ あとロッテちゃんの場合は、「まとめ役対抗→その後寡黙」 少なくとも2人が狼なら、仲間に迷惑をかけるだけだ | （当該試合では未発生の局面） | 方針定義済み: 『手順だから粛々と灰吊り』という思考停止（人狼利）を警戒し、残存狼の勝ち筋（真抜きか信用勝負か）から逆算して決め打ちや詰 |
| `underSuspicion` | >>N まぁ、ある程度は当たってるけれど、誤解していると思う。 エルの狼観：>>N:37 エルが狼の場合、白くなれないのを自覚してるから、 べたべたラインとかばれたら仲間に申し訳なくてやらないよ。 多分〇〇も似た価値観。だから相性が良かった。 参考までに | （当該試合では未発生の局面） | 方針定義済み: 感情的に反発せず『まぁ当たってる部分もあるけど誤解だよ』と軽く受け止め、自分の行動原理（狼観）と別候補の違和感を構造的に |
| `voteDecision` | >>N んー、〇〇さんはどちらかといえば吊りたくないんですけどね。 シャロちゃんの考察を確認しましたけど、それでも〇〇さん最白の評価ですよね。 私、相方を最白で持ち上げるのってね、仲間をずばっと切るより度胸がいるかなって思ってますので・・・やっぱ違うんじゃあないかなって（ぼそ | [monologue] さしあたり、私は今日のやり取りで一番引っかかりが残ったBot-3を投票先にするつもりよね。発言と投票の繋がりを見ての判断です。 | 一人称「私」・文字数63字 |
| `nightAction` | >>N あーなるほど。 むしろ占い先指定で、その方針で進めるのが無難なのかな。 村的には2日目、 確定白が確保できる（占い師は潜伏続行できる） もしくは、占い師は1黒発見の仕事ができる 以上の点で有利状況をつくる事ができそうだしね。 | （当該試合では未発生の局面） | 方針定義済み: 占い・護衛・襲撃のいずれも、多数決で読まれる単純手を避け、相手の陣営戦術（信用勝負か真抜きか）の裏をかく選択を意識する。 |
| `wolfWhisper` | >>N それは 必ず吊回避（対抗がでなければ、自吊りを確実に回避）できる点 GJがでればでるほど情報が増える点 を考慮すれば、答えは「狩人だから」で完結する。 | （当該試合では未発生の局面） | 方針定義済み: 公開の半分の長さ(50〜70字)でテンポよく相方の士気を上げ、各々の得意スタイル優先・潜伏白補強か騙りかの分担・村の分断 |
| `epilogue` | >>N アタッカーはその名の通り、村人を吊りにいく狼、黒誘導、黒疑惑拡散、偽ライン構築等の工作をする狼。 ようするに、「動いて状況を狼利にもってゆく」タイプですね。 | [public] さしあたり、みなさんお疲れさまでした。私としても盤面の変化が読めて興味深い展開よね。今回の動きを振り返ると、初動のやり取りが鍵だった気もします。 | 一人称「私」・文字数72字 |
