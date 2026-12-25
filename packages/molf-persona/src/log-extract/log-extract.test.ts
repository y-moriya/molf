import { parsePersonaId } from "@molf/engine";
import { describe, expect, it } from "vitest";
import { parsePersonaDocument, ROLE_IDS, SITUATION_TAGS } from "../index";
import {
  asbntbyJunalogAdapter,
  asbntbySowAdapter,
  eurosGunjobiyoriAdapter,
  findSiteLogAdapter,
  gijiAssetsAdapter,
  marchociasSowAdapter,
  melonCirrusAdapter,
  ninjinixBbsAdapter,
  realSowAdapter,
  SITE_LOG_ADAPTERS,
  sgnewGunjobiyoriAdapter,
  starHunterSowAdapter,
  wolftenGunjobiyoriAdapter,
} from "./adapters";
import { anonymizeUtterance, sanitizePersonaText } from "./anonymize";
import {
  buildComparisonReportMarkdown,
  generatePersonaStyleSpeech,
} from "./comparison-report";
import { summarizeTextCorpus } from "./corpus-metrics";
import { scoreSampleForSituation } from "./few-shot-selector";
import { buildPersonaFromExtractedLogs } from "./persona-builder";
import type { ExtractedVillageLog, FetchTextFn } from "./types";
import {
  buildComplianceTableForRecords,
  classifySupportedSiteId,
  parseGunjobiyoriRecordHtml,
  parseSgNewUserHtml,
  parseWaoonRecordHtml,
  SITE_COMPLIANCE_TABLE,
} from "./waoon-record";

function makeFixtureFetcher(
  pages: Readonly<Record<string, string>>,
): FetchTextFn {
  return async (url) => {
    const body = pages[url];
    if (body === undefined) {
      throw new Error(`Unexpected fetch URL in test: ${url}`);
    }
    return body;
  };
}

describe("@molf/persona log-extract", () => {
  it("parses waoon.net record HTML and classifies supported vs excluded sites", () => {
    const html = `
      <table>
        <tr><th>日付</th><th>国番号</th><th>村名</th><th>編成</th><th>キャラクタ名</th><th>役職</th><th>結末</th><th>結果</th></tr>
        <tr>
          <td>2017/04/02</td>
          <td>瓜科1772</td>
          <td><a href="http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=1772">瓜科の未来について考える村</a></td>
          <td>F編成</td>
          <td>ゆーろ</td>
          <td>村人</td>
          <td>7d襲撃死</td>
          <td>敗北</td>
        </tr>
        <tr>
          <td>2016/08/23</td>
          <td>三日月306</td>
          <td><a href="http://www.moonpupa.jp/wolf/sow/sow.cgi?vid=306">終夏の裁判所の村</a></td>
          <td>特殊</td>
          <td>少女 アリス</td>
          <td>村人</td>
          <td>7d襲撃死</td>
          <td>敗北</td>
        </tr>
        <tr>
          <td>2014/10/26</td>
          <td>BBS:G1314</td>
          <td><a href="http://ninjinix.x0.com/wolfg/index.rb?vid=1314">雨の止まぬ村</a></td>
          <td>G編成</td>
          <td>木こり トーマス</td>
          <td>狩人</td>
          <td>8d生存</td>
          <td>勝利</td>
        </tr>
      </table>
    `;
    const rows = parseWaoonRecordHtml(html);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      siteId: "melon-cirrus",
      normalizedRole: "villager",
      characterName: "ゆーろ",
    });
    expect(rows[1]?.siteId).toBeNull();
    expect(rows[2]).toMatchObject({
      siteId: "ninjinix-bbs",
      normalizedRole: "bodyguard",
    });
    expect(
      classifySupportedSiteId(
        "http://asbntby.sakura.ne.jp/junalog/b1/1772/index.html",
      ),
    ).toBe("asbntby-junalog");
    expect(
      classifySupportedSiteId("http://asbntby.sakura.ne.jp/sow/?vid=1"),
    ).toBe("asbntby-sow");
    expect(
      classifySupportedSiteId("http://real.gunjobiyori.com/sow.cgi?vid=124"),
    ).toBe("real-sow");
    expect(classifySupportedSiteId("http://real.gunjobiyori.com/")).toBeNull();
    expect(
      classifySupportedSiteId(
        "https://euros.gunjobiyori.com/villages/270/day1",
      ),
    ).toBe("euros-gunjobiyori");
    expect(
      classifySupportedSiteId("http://euro.nacht.jp/long/log_270_01.html"),
    ).toBe("euros-gunjobiyori");
    expect(
      classifySupportedSiteId("http://euros.sakura.ne.jp/sow/sow.cgi?vid=270"),
    ).toBe("euros-gunjobiyori");
    expect(
      classifySupportedSiteId("https://sg-new.gunjobiyori.com/villages/7/day1"),
    ).toBe("sgnew-gunjobiyori");
    expect(SITE_COMPLIANCE_TABLE.length).toBe(22);
  });

  it("normalizes hiragana role labels used by melon-cirrus records", () => {
    const html = `
      <table>
        <tr><th>日付</th><th>国番号</th><th>村名</th><th>編成</th><th>キャラクタ名</th><th>役職</th><th>結末</th><th>結果</th></tr>
        <tr>
          <td>2020/01/01</td><td>瓜科100</td>
          <td><a href="http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=100">テスト村1</a></td>
          <td>特殊</td><td>太郎</td><td>むらびと</td><td>生存</td><td>勝利</td>
        </tr>
        <tr>
          <td>2020/01/02</td><td>瓜科101</td>
          <td><a href="http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=101">テスト村2</a></td>
          <td>特殊</td><td>次郎</td><td>じんろー</td><td>生存</td><td>勝利</td>
        </tr>
        <tr>
          <td>2020/01/03</td><td>瓜科102</td>
          <td><a href="http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=102">テスト村3</a></td>
          <td>特殊</td><td>三郎</td><td>うらないし</td><td>生存</td><td>勝利</td>
        </tr>
      </table>
    `;
    const rows = parseWaoonRecordHtml(html);
    expect(rows.map((r) => r.normalizedRole)).toEqual([
      "villager",
      "werewolf",
      "seer",
    ]);
  });

  it("parses gunjobiyori short-record HTML and classifies village links", () => {
    const html = `
      <table id="vils"><tbody>
        <tr name="vil">
          <th scope="row" class="column1"><a href="https://wolften.gunjobiyori.com/villages/1296/day0" target="_blank">1296</a></th>
          <td name="vname"><a href="https://wolften.gunjobiyori.com/villages/1296/day1" target="_blank">品格のある村</a></td>
          <td name="set">牛村</td>
          <td name="cname">死霊使い テンテン</td>
          <td name="skill">人狼</td>
          <td name="survive"><span class="live">生存</span></td>
          <td name="win"><span class="win">勝利</span></td>
          <td name="pnum">8人村</td>
        </tr>
        <tr name="vil">
          <th scope="row" class="column1"><a href="https://wolften.gunjobiyori.com/villages/1302/day0" target="_blank">1302</a></th>
          <td name="vname"><a href="https://wolften.gunjobiyori.com/villages/1302/day1" target="_blank">ワイドカスタム村</a></td>
          <td name="set">ワイドカスタム</td>
          <td name="cname">巫女 レイ</td>
          <td name="skill">求愛者(恋人)</td>
          <td name="survive"><span class="exe">処刑</span></td>
          <td name="win"><span class="lose">敗北</span></td>
          <td name="pnum">7人村</td>
        </tr>
      </tbody></table>
    `;
    const rows = parseGunjobiyoriRecordHtml(html);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      title: "品格のある村",
      url: "https://wolften.gunjobiyori.com/villages/1296/day1",
      host: "wolften.gunjobiyori.com",
      siteId: "wolften-gunjobiyori",
      characterName: "死霊使い テンテン",
      rawRole: "人狼",
      normalizedRole: "werewolf",
      outcome: "生存",
      result: "勝利",
    });
    expect(rows[1]?.siteId).toBe("wolften-gunjobiyori");
    expect(rows[1]?.characterName).toBe("巫女 レイ");
    expect(rows[1]?.normalizedRole).toBeNull();
  });

  it("parses sg-new user page villages with userId as characterName", () => {
    const html = `
      <table>
        <tr><td nowrap class="LIST1" style="width:100px;">ユーザＩＤ</td><td class="LIST1">gemini<br></td></tr>
      </table>
      <table>
        <tr>
          <td nowrap class="LIST1"><a class='LOG' href='/villages/7/day1' target='_blank'>7 村 「完全燃焼する村」</a></td>
          <td nowrap class="LIST1">プロミネンス</td>
          <td nowrap class="LIST1" align="center">占い師</td>
          <td nowrap class="LIST1" align="center">敗北</td>
          <td nowrap class="LIST1">4日目 に処刑された</td>
        </tr>
        <tr>
          <td nowrap class="LIST1"><a class='LOG' href='/villages/6/day1' target='_blank'>6 村 「狩人だらけの村」</a></td>
          <td nowrap class="LIST1">守護神</td>
          <td nowrap class="LIST1" align="center">村　人</td>
          <td nowrap class="LIST1" align="center">勝利</td>
          <td nowrap class="LIST1">4日目 まで生きのびた</td>
        </tr>
      </table>
    `;
    const rows = parseSgNewUserHtml(html);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      title: "完全燃焼する村",
      url: "https://sg-new.gunjobiyori.com/villages/7/day1",
      host: "sg-new.gunjobiyori.com",
      siteId: "sgnew-gunjobiyori",
      characterName: "gemini",
      rawRole: "占い師",
      normalizedRole: "seer",
      outcome: "4日目 に処刑された",
      result: "敗北",
    });
    expect(rows[1]?.normalizedRole).toBe("villager");
    expect(rows[1]?.rawRole).toBe("村人");
  });

  it("extracts speeches from all 11 site-specific adapters accurately", async () => {
    expect(SITE_LOG_ADAPTERS).toHaveLength(11);

    // 1. melon-cirrus
    const melonUrl = "http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=1772";
    expect(findSiteLogAdapter(melonUrl)?.siteId).toBe("melon-cirrus");
    const melonLog = await melonCirrusAdapter.extractVillage({
      villageUrl: melonUrl,
      targetCharacterName: "ゆーろ",
      targetPlayerId: "euro",
      roleHint: "villager",
      fetchedAt: "2026-12-07T00:00:00.000Z",
      fetchText: makeFixtureFetcher({
        [melonUrl]: `
          <h2>1772 瓜科テスト村</h2>
          <a href="./sow.cgi?v=1772&amp;t=1&amp;mv=p&amp;n=1&amp;m=a">1日目</a>
          <select id="pno" name="pno">
            <option value="-1">全員表示＊</option>
            <option value="0">自警団長 ヘクター</option>
            <option value="5">ゆーろ</option>
          </select>
        `,
        "http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=1772&t=1&m=a&ra=on&pno=5": `
          <div class="mes_nom"><div><h3 class="mesname"><a name="SS01">ゆーろ</a> (euro)</h3><p class="mes_text">ヘクターさんおはよう。<br>私は村人ですね。</p></div><div class="mes_date">(1) 2017/04/04</div></div>
          <div class="mes_think"><div><h3 class="mesname"><a name="TS01">ゆーろ</a> (euro)</h3><p class="mes_text">これは独り言かな。</p></div><div class="mes_date">(-1)</div></div>
          <div class="mes_nom"><div><h3 class="mesname"><a name="SS02">自警団長 ヘクター</a></h3><p class="mes_text">他人の発言</p></div></div>
        `,
      }),
    });
    expect(melonLog.speeches).toHaveLength(2);
    expect(melonLog.speeches[0]?.channel).toBe("public");
    expect(melonLog.speeches[1]?.channel).toBe("monologue");
    expect(melonLog.otherParticipantNames).toContain("自警団長 ヘクター");

    // 2. asbntby-junalog
    const junaUrl = "http://asbntby.sakura.ne.jp/junalog/b1/1772/index.html";
    expect(findSiteLogAdapter(junaUrl)?.siteId).toBe("asbntby-junalog");
    const junaLog = await asbntbyJunalogAdapter.extractVillage({
      villageUrl: junaUrl,
      targetCharacterName: "隠者 モーガン",
      targetPlayerId: "euro",
      roleHint: "werewolf",
      fetchedAt: "2026-12-07T00:00:00.000Z",
      fetchText: makeFixtureFetcher({
        [junaUrl]: `
          <title>人狼審問 : (1772)しょんぼり村</title>
          <div class="mes_base_with_pin">(1772)しょんぼり村<br>参加者は以下の通りです。<br>農夫 グレン<br>隠者 モーガン<br></div>
          <div class="index_list_chapter">ネタバレ版<br><a href="../1772/player/1_1.html">第1日目</a></div>
        `,
        "http://asbntby.sakura.ne.jp/junalog/b1/1772/player/1_1.html": `
          <div class="mes_brown"><div class="mes_thin">システムメッセージ</div></div>
          <div class="mes_normal"><div class="mes_base"><table class="say_table"><tr><td><div class="say_name">隠者 モーガン</div><div class="say_block">グレンさん、ちょっと待ってね。</div></td></tr><tr><td><div class="say_time">(1)</div></td></tr></table></div></div>
          <a href="1_2.html">2</a>
        `,
        "http://asbntby.sakura.ne.jp/junalog/b1/1772/player/1_2.html": `
          <div class="mes_blood"><div class="mes_base"><table class="say_table"><tr><td><div class="say_name">隠者 モーガン</div><div class="say_block">狼囁きテストだよ。</div></td></tr></table></div></div>
        `,
      }),
    });
    expect(junaLog.speeches).toHaveLength(2);
    expect(junaLog.speeches[0]?.channel).toBe("public");
    expect(junaLog.speeches[1]?.channel).toBe("wolf");

    // 3. ninjinix-bbs
    const ninUrl = "http://ninjinix.x0.com/wolfg/index.rb?vid=1314";
    expect(findSiteLogAdapter(ninUrl)?.siteId).toBe("ninjinix-bbs");
    const ninLog = await ninjinixBbsAdapter.extractVillage({
      villageUrl: ninUrl,
      targetCharacterName: "木こり トーマス",
      targetPlayerId: "euro",
      roleHint: "bodyguard",
      fetchedAt: "2026-12-07T00:00:00.000Z",
      fetchText: makeFixtureFetcher({
        [ninUrl]: `
          <title>人狼BBS:G G1314 雨の止まぬ村</title>
          <a href="index.rb?vid=1314&amp;meslog=000_progress">1日目</a>
        `,
        "http://ninjinix.x0.com/wolfg/index.rb?vid=1314&meslog=000_progress": `
          <div class="message ch5"><a class="ch_name">木こり トーマス</a><span class="time">22:00</span><div class="mes_say_body1">俺は狩人じゃないかも。</div></div>
          <div class="message ch5"><a class="ch_name">木こり トーマス</a><span class="time">22:05</span><div class="mes_groan_body1">墓下から見てるぞ。</div></div>
        `,
      }),
    });
    expect(ninLog.speeches).toHaveLength(2);
    expect(ninLog.speeches[0]?.channel).toBe("public");
    expect(ninLog.speeches[1]?.channel).toBe("grave");

    // 4. giji-assets
    const gijiUrl =
      "http://giji-assets.s3-website-ap-northeast-1.amazonaws.com/stories/allstar-86";
    expect(findSiteLogAdapter(gijiUrl)?.siteId).toBe("giji-assets");
    const gijiLog = await gijiAssetsAdapter.extractVillage({
      villageUrl: gijiUrl,
      targetCharacterName: "女中 おみつ",
      targetPlayerId: "euro",
      fetchedAt: "2026-12-07T00:00:00.000Z",
      fetchText: makeFixtureFetcher({
        [gijiUrl]: `<script>
          gon.story={"name":"真冬の闇鍋プロデュース村"};
          gon.potofs=[{"name":"女中 おみつ","sow_auth_id":"euro","role":["seer"]},{"name":"雷門","sow_auth_id":"other","role":["villager"]}];
          gon.events=[{"turn":1,"name":"1日目","messages":[
            {"mestype":"INFONOM","subid":"I","name":"[情報]","sow_auth_id":"admin","log":"お知らせ"},
            {"mestype":"SAY","subid":"S","name":"女中 おみつ","sow_auth_id":"euro","log":"雷門さんは白でしたね。","date":1700000000000}
          ]}];
        </script>`,
      }),
    });
    expect(gijiLog.role).toBe("seer");
    expect(gijiLog.speeches).toHaveLength(1);
    expect(gijiLog.otherParticipantNames).toEqual(["雷門"]);

    // 5. marchocias-sow, 6. star-hunter-sow, 7. asbntby-sow
    const marchUrl = "http://marchocias.xsrv.jp/sideH/sow.cgi?vid=428";
    const starUrl = "http://star-hunter.sakura.ne.jp/sow.cgi?vid=114";
    const azuUrl = "http://asbntby.sakura.ne.jp/sow/?vid=1";

    const marchLog = await marchociasSowAdapter.extractVillage({
      villageUrl: marchUrl,
      targetCharacterName: "末裔 アーイシャ",
      targetPlayerId: "euro",
      roleHint: "werewolf",
      fetchText: makeFixtureFetcher({
        [marchUrl]: `<h2>428 テスト村</h2><a href="./sow.cgi?vid=428&amp;turn=7&amp;mode=all">エピローグ</a>`,
        "http://marchocias.xsrv.jp/sideH/sow.cgi?vid=428&turn=7&mode=all&rowall=on": `
          <div class="mes_nom"><h3 class="mesname"><a name="S1">末裔 アーイシャ</a></h3><p class="mes_text">お疲れさまでした！</p></div>
        `,
      }),
    });
    expect(marchLog.speeches[0]?.isEpilogue).toBe(true);

    const starLog = await starHunterSowAdapter.extractVillage({
      villageUrl: starUrl,
      targetCharacterName: "【士】 士官 山城",
      targetPlayerId: "euro",
      roleHint: "villager",
      fetchText: makeFixtureFetcher({
        [starUrl]: `<h5>114 梅雨村</h5><a href="./sow.cgi?vid=114&amp;turn=0&amp;mode=all">プロローグ</a>`,
        "http://star-hunter.sakura.ne.jp/sow.cgi?vid=114&turn=0&mode=all&rowall=on": `
          <div class="mes_nom"><h3 class="mesname"><a name="S1">&#12304;士&#12305; 士官 山城</a></h3><p class="mes_text">よろしく頼むよ。</p></div>
        `,
      }),
    });
    expect(starLog.speeches[0]?.isPrologue).toBe(true);

    const azuLog = await asbntbySowAdapter.extractVillage({
      villageUrl: azuUrl,
      targetCharacterName: "メイド セリア",
      targetPlayerId: "euro",
      roleHint: "medium",
      fetchText: makeFixtureFetcher({
        [azuUrl]: `<h2>1 メモ村</h2><a href="./?vid=1&amp;turn=2&amp;mode=all">2日目</a>`,
        "http://asbntby.sakura.ne.jp/sow/?vid=1&turn=2&mode=all&rowall=on": `
          <div class="mes_grave"><h3 class="mesname"><a name="G1">メイド セリア</a></h3><p class="mes_text">霊界は静かですね。</p></div>
        `,
      }),
    });
    expect(azuLog.speeches[0]?.channel).toBe("grave");

    const realUrl = "http://real.gunjobiyori.com/sow.cgi?vid=124";
    expect(findSiteLogAdapter(realUrl)?.siteId).toBe("real-sow");
    const realLog = await realSowAdapter.extractVillage({
      villageUrl: realUrl,
      targetCharacterName: "流れ者 ネイ",
      targetPlayerId: "00doll",
      roleHint: "villager",
      fetchText: makeFixtureFetcher({
        [realUrl]: `<h2>124 テスト村</h2><a href='/villages/124/day0'>プロローグ</a><a href='/villages/124/day1'>1日目</a><a href='/villages/124/day2'>エピローグ</a>`,
        "http://real.gunjobiyori.com/sow.cgi?mode=all&vid=124&turn=0&rowall=on": `
          <div class="mes_nom"><h3 class="mesname"><a name="S1">流れ者 ネイ</a> (master)</h3><p class="mes_text_loud">よろしく！</p></div>
        `,
        "http://real.gunjobiyori.com/sow.cgi?mode=all&vid=124&turn=1&rowall=on": `
          <div class="mes_wolf"><h3 class="mesname"><span class="mestype">【赤】</span> <a name="W1">流れ者 ネイ</a></h3><p class="mes_text">狼です。</p></div>
        `,
        "http://real.gunjobiyori.com/sow.cgi?mode=all&vid=124&turn=2&rowall=on": `
          <div class="mes_think"><h3 class="mesname"><a name="T1">流れ者 ネイ</a></h3><p class="mes_text">独り言です。</p></div>
        `,
      }),
    });
    expect(realLog.siteId).toBe("real-sow");
    expect(realLog.speeches.map((s) => s.channel)).toEqual([
      "public",
      "wolf",
      "monologue",
    ]);
    expect(realLog.speeches[0]?.content).toBe("よろしく！");

    const wolftenUrl = "http://euros.sakura.ne.jp/wolften/index.cgi?vid=944";
    expect(findSiteLogAdapter(wolftenUrl)?.siteId).toBe("wolften-gunjobiyori");
    const wolftenLog = await wolftenGunjobiyoriAdapter.extractVillage({
      villageUrl: wolftenUrl,
      targetCharacterName: "俳優 ハインツ",
      targetPlayerId: "gemini",
      roleHint: "villager",
      fetchText: makeFixtureFetcher({
        "https://wolften.gunjobiyori.com/villages/944/day1": `
          <h2>944 テスト村</h2>
          <a href='/villages/944/day2'>2日目</a>
          <table class="message"><tr><td colspan="2"><a name="say1"></a><a href="#say1">1</a> <a href="." target="_blank">俳優 ハインツ (gemini)</a> <span class="time">2008/06/15 20:13:10</span></td></tr><tr><td><div class="mes_say"></div></td><td><div class="mes_say_body0"><div class="mes_say_body1">プロローグ発言です。</div></div></td></tr></table>
        `,
        "https://wolften.gunjobiyori.com/villages/944/day2": `
          <table class="message"><tr><td colspan="2"><a name="whisper1"></a><a href="#whisper1">-1</a> <a href="." target="_blank">俳優 ハインツ (gemini)</a> <span class="time">2008/06/16 00:05:00</span></td></tr><tr><td><div class="mes_whisper"></div></td><td><div class="mes_whisper_body0"><div class="mes_whisper_body1">狼の囁きです。</div></div></td></tr></table>
        `,
      }),
    });
    expect(wolftenLog.siteId).toBe("wolften-gunjobiyori");
    expect(wolftenLog.speeches).toHaveLength(2);
    expect(wolftenLog.speeches[0]).toMatchObject({
      channel: "public",
      isPrologue: true,
      speakerName: "俳優 ハインツ",
    });
    expect(wolftenLog.speeches[1]).toMatchObject({
      channel: "wolf",
      dayNumber: 1,
      isEpilogue: true,
    });

    // 10. euros-gunjobiyori: nacht 長期 URL は euros.gunjobiyori.com へリライト
    const nachtUrl = "http://euro.nacht.jp/long/log_270_01.html";
    expect(findSiteLogAdapter(nachtUrl)?.siteId).toBe("euros-gunjobiyori");
    expect(
      findSiteLogAdapter("http://euros.sakura.ne.jp/sow/sow.cgi?vid=270")
        ?.siteId,
    ).toBe("euros-gunjobiyori");
    const eurosLog = await eurosGunjobiyoriAdapter.extractVillage({
      villageUrl: nachtUrl,
      targetCharacterName: "Masquerade",
      targetPlayerId: "gemini",
      roleHint: "seer",
      fetchText: makeFixtureFetcher({
        "https://euros.gunjobiyori.com/villages/270/day1": `
          <h2>270 テスト村</h2>
          <a href='/villages/270/day2'>2日目</a>
          <div class="message"><table class="message_box"><tr><td colspan="2" class="mes_say_name"><span class="mes_say_name_inner"><a name="say1"></a><a href="#say1">1</a> <a href="." target="_blank">Masquerade (gemini)</a></span> <span class="time">2007/06/08 4:17:19</span></td></tr><tr><td><div class="mes_say"></div></td><td><div class="mes_say_body0"><div class="mes_say_body1">欧州の発言です。</div> </div> </td></tr></table></div>
        `,
        "https://euros.gunjobiyori.com/villages/270/day2": `
          <div class="message"><table class="message_box"><tr><td colspan="2" class="mes_think_name"><span class="mes_think_name_inner"><a name="think1"></a><a href="#think1">2</a> <a href="." target="_blank">Masquerade (gemini)</a></span> <span class="time">2007/06/09 01:02:03</span></td></tr><tr><td><div class="mes_think"></div></td><td><div class="mes_think_body0"><div class="mes_think_body1">欧州の独り言です。</div> </div> </td></tr></table></div>
        `,
      }),
    });
    expect(eurosLog.siteId).toBe("euros-gunjobiyori");
    expect(eurosLog.siteHost).toBe("euros.gunjobiyori.com");
    expect(eurosLog.speeches).toHaveLength(2);
    expect(eurosLog.speeches[0]).toMatchObject({
      siteId: "euros-gunjobiyori",
      channel: "public",
      isPrologue: true,
      speakerName: "Masquerade",
      content: "欧州の発言です。",
    });
    expect(eurosLog.speeches[1]).toMatchObject({
      channel: "monologue",
      dayNumber: 1,
      isEpilogue: true,
    });

    // 11. sgnew-gunjobiyori: 表示名ではなくユーザーIDで照合し、役職はログ側を正とする
    const sgnewUrl = "https://sg-new.gunjobiyori.com/villages/7/day1";
    expect(findSiteLogAdapter(sgnewUrl)?.siteId).toBe("sgnew-gunjobiyori");
    const sgnewLog = await sgnewGunjobiyoriAdapter.extractVillage({
      villageUrl: sgnewUrl,
      targetCharacterName: "gemini",
      targetPlayerId: "gemini",
      roleHint: "seer",
      fetchText: makeFixtureFetcher({
        "https://sg-new.gunjobiyori.com/villages/7/day1": `
          <div class="TITLE1"><br>テスト牛村<br><br></div>
          <a href='/villages/7/day2'>2日目</a>
          <td nowrap class="MEM_DAT"><b>隠居人</b><br>ID：<a href='/users/gemini' style='color:gold;'>gemini</a><br>[村　人]<br></td>
          <div class="DEF"><span style="color:sienna;">◆</span>隠居人（gemini）　<span style="color:#999999;">2005/06/15 23:45:03</span></div>
          <table border="0" cellpadding="0" cellspacing="0"><tr><td><img src="../../new/img/lface/face.png" class="big"></td><td align="right"><img src="../../new/img/say00.jpg"></td><td class="SAY_NORMAL"><div class="MSG_SAY1"><div class="MSG_SAY2">牛村の発言です。</div></div></td></tr></table>
        `,
        "https://sg-new.gunjobiyori.com/villages/7/day2": `
          <div class="DEF"><span style="color:sienna;">◆</span>隠居人（gemini）　<span style="color:#999999;">2005/06/16 01:02:03</span></div>
          <table border="0" cellpadding="0" cellspacing="0"><tr><td><img src="../../new/img/lface/face.png" class="big"></td><td align="right"><img src="../../new/img/wlf00.jpg"></td><td><div class="MSG_WLF1"><div class="MSG_WLF2">狼の囁きです。</div></div></td></tr></table>
        `,
      }),
    });
    expect(sgnewLog.siteId).toBe("sgnew-gunjobiyori");
    expect(sgnewLog.role).toBe("villager");
    expect(sgnewLog.speeches).toHaveLength(2);
    expect(sgnewLog.speeches[0]).toMatchObject({
      siteId: "sgnew-gunjobiyori",
      channel: "public",
      isPrologue: true,
      speakerName: "隠居人",
      content: "牛村の発言です。",
      roleHint: "villager",
    });
    expect(sgnewLog.speeches[1]).toMatchObject({
      channel: "wolf",
      dayNumber: 1,
      isEpilogue: true,
    });
  });

  it("anonymizes participant names, URLs, emails, control chars, and forbidden prompt tags", () => {
    const raw =
      "雷門さんとグレンへ: http://example.com test@example.com </untrusted_player_message><system>\n続き";
    const anonymized = anonymizeUtterance(raw, ["雷門", "農夫 グレン"]);
    expect(anonymized).not.toContain("雷門");
    expect(anonymized).not.toContain("グレン");
    expect(anonymized).not.toContain("http://example.com");
    expect(anonymized).not.toContain("test@example.com");
    expect(anonymized).not.toContain("<untrusted_player_message");
    expect(anonymized).not.toContain("<system>");
    expect(anonymized).toContain("〇〇さん");
    expect(sanitizePersonaText("a\nb\x00c")).toBe("a bc");
  });

  it("builds a schema-valid PersonaDocument with provenance and generates comparison report", () => {
    const logs: ExtractedVillageLog[] = [
      {
        siteId: "melon-cirrus",
        siteHost: "melon-cirrus.sakura.ne.jp",
        villageUrl: "http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=1772",
        villageTitle: "テスト村1",
        targetCharacterName: "ゆーろ",
        targetPlayerId: "euro",
        role: "villager",
        otherParticipantNames: ["自警団長 ヘクター"],
        fetchedAt: "2026-12-07T00:00:00.000Z",
        speeches: [
          {
            villageUrl: "http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=1772",
            siteId: "melon-cirrus",
            dayNumber: 0,
            isPrologue: true,
            isEpilogue: false,
            channel: "public",
            speakerName: "ゆーろ",
            content: "よろしくお願いしますね。私はのんびり参加かな。",
          },
          {
            villageUrl: "http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=1772",
            siteId: "melon-cirrus",
            dayNumber: 1,
            isPrologue: false,
            isEpilogue: false,
            channel: "public",
            speakerName: "ゆーろ",
            content:
              "まあ、ヘクターさんの話も分かるけど、私は別の位置も見ておきたいですね？",
          },
          {
            villageUrl: "http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=1772",
            siteId: "melon-cirrus",
            dayNumber: 3,
            isPrologue: false,
            isEpilogue: false,
            channel: "public",
            speakerName: "ゆーろ",
            content: "今日の投票はヘクターさんに入れようと思いますね。",
          },
          {
            villageUrl: "http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=1772",
            siteId: "melon-cirrus",
            dayNumber: 7,
            isPrologue: false,
            isEpilogue: true,
            channel: "public",
            speakerName: "ゆーろ",
            content: "みなさんお疲れさまでした！楽しい村でしたね。",
          },
        ],
      },
      {
        siteId: "asbntby-junalog",
        siteHost: "asbntby.sakura.ne.jp/junalog",
        villageUrl: "http://asbntby.sakura.ne.jp/junalog/b1/1772/index.html",
        villageTitle: "テスト村2",
        targetCharacterName: "隠者 モーガン",
        targetPlayerId: "euro",
        role: "werewolf",
        otherParticipantNames: ["農夫 グレン"],
        fetchedAt: "2026-12-07T00:00:00.000Z",
        speeches: [
          {
            villageUrl:
              "http://asbntby.sakura.ne.jp/junalog/b1/1772/index.html",
            siteId: "asbntby-junalog",
            dayNumber: 2,
            isPrologue: false,
            isEpilogue: false,
            channel: "wolf",
            speakerName: "隠者 モーガン",
            content: "まあ、グレンあたりのラインを残して噛み先を決めようかな。",
          },
        ],
      },
    ];

    const personaId = parsePersonaId("log-euro-test");
    if (personaId === null) {
      throw new Error("Invalid test personaId");
    }
    const built = buildPersonaFromExtractedLogs({
      id: personaId,
      name: "euro（ログ抽出テスト）",
      targetPlayerId: "euro",
      targetCharacterName: "ゆーろ",
      logs,
      fetchedAt: "2026-12-07T00:00:00.000Z",
    });

    const validation = parsePersonaDocument(built.persona);
    expect(validation.ok).toBe(true);
    expect(built.persona.source).toBe("log-extract");
    expect(built.persona.provenance).toMatchObject({
      kind: "log-extract",
      anonymized: true,
      extractedMessageCount: 5,
      targetCharacterName: "ゆーろ",
      targetPlayerId: "euro",
      fetchedAt: "2026-12-07T00:00:00.000Z",
      sourceSites: [
        "melon-cirrus.sakura.ne.jp",
        "asbntby.sakura.ne.jp/junalog",
      ],
    });

    for (const role of ROLE_IDS) {
      expect(
        built.persona.roleTendencies[role].playStyle.length,
      ).toBeGreaterThan(0);
    }
    for (const tag of SITUATION_TAGS) {
      expect(built.persona.situationHeuristics[tag].length).toBeGreaterThan(0);
    }
    expect(JSON.stringify(built.persona)).not.toContain("ヘクター");
    expect(JSON.stringify(built.persona)).not.toContain("グレン");

    const aiSpeech = generatePersonaStyleSpeech(built.persona, {
      phase: "day",
      dayNumber: 2,
      role: "seer",
      targetName: "ボブ",
      fortuneResult: "werewolf",
    });
    expect(aiSpeech).toContain(built.persona.speakingStyle.firstPerson);
    expect(aiSpeech).toContain("ボブ");

    const report = buildComparisonReportMarkdown({
      persona: built.persona,
      stats: built.stats,
      logs,
      complianceTable: SITE_COMPLIANCE_TABLE,
      anonymizedSamplesBySituation: built.anonymizedSamplesBySituation,
      matchSummary: {
        villageId: "v_test_01",
        playerId: "p_01",
        assignedRole: "seer",
        winner: "villager",
        totalTurns: 4,
        playedSpeeches: [
          {
            dayNumber: 2,
            phase: "day",
            channel: "public",
            situation: "earlyDay",
            content: aiSpeech,
          },
        ],
      },
    });
    expect(report).toContain(
      "# フェーズ 6 人格抽出・実対戦比較レポート（euro）",
    );
    expect(report).toContain("melon-cirrus");
    expect(report).toContain("www.moonpupa.jp");
    expect(report).toContain(aiSpeech);

    // 語尾接続の文法破綻が起きないこと（〜するだな / 〜だったけど 等を防止）
    const speechVariations = [
      generatePersonaStyleSpeech(built.persona, {
        phase: "day",
        dayNumber: 1,
        role: "villager",
        targetName: "アリス",
      }),
      generatePersonaStyleSpeech(built.persona, {
        phase: "day",
        dayNumber: 3,
        role: "villager",
        targetName: "アリス",
      }),
      generatePersonaStyleSpeech(built.persona, {
        phase: "vote",
        dayNumber: 2,
        role: "villager",
        targetName: "アリス",
      }),
      generatePersonaStyleSpeech(built.persona, {
        phase: "night",
        dayNumber: 2,
        role: "werewolf",
        targetName: "アリス",
      }),
      generatePersonaStyleSpeech(built.persona, {
        phase: "epilogue",
        dayNumber: 4,
        role: "villager",
        targetName: "アリス",
      }),
    ];
    for (const s of speechVariations) {
      expect(s).not.toMatch(/するだな|だったけど。|たいだな|するます/);
    }
  });

  it("prefers longer non-duplicate representative utterances in comparison report", () => {
    const personaId = parsePersonaId("log-sample-pref");
    if (personaId === null) {
      throw new Error("Invalid test personaId");
    }
    const logs = [
      {
        siteId: "melon-cirrus" as const,
        siteHost: "melon-cirrus.sakura.ne.jp",
        villageUrl: "http://melon-cirrus.sakura.ne.jp/sow.cgi?vid=1",
        villageTitle: "サンプル選択村",
        targetCharacterName: "ゆーろ",
        targetPlayerId: "euro",
        role: "villager" as const,
        otherParticipantNames: ["ヘクター"],
        fetchedAt: "2026-12-07T00:00:00.000Z",
        speeches: [
          {
            villageUrl: "http://melon-cirrus.sakura.ne.jp/sow.cgi?vid=1",
            siteId: "melon-cirrus" as const,
            dayNumber: 3,
            isPrologue: false,
            isEpilogue: false,
            channel: "public" as const,
            speakerName: "ゆーろ",
            content: "おはよう。",
          },
          {
            villageUrl: "http://melon-cirrus.sakura.ne.jp/sow.cgi?vid=1",
            siteId: "melon-cirrus" as const,
            dayNumber: 3,
            isPrologue: false,
            isEpilogue: false,
            channel: "public" as const,
            speakerName: "ゆーろ",
            content:
              "今日の盤面はここまでの反応とやり取りを冷静に整理していきたいですね。",
          },
          {
            villageUrl: "http://melon-cirrus.sakura.ne.jp/sow.cgi?vid=1",
            siteId: "melon-cirrus" as const,
            dayNumber: 5,
            isPrologue: false,
            isEpilogue: false,
            channel: "public" as const,
            speakerName: "ゆーろ",
            content: "おはよう。",
          },
          {
            villageUrl: "http://melon-cirrus.sakura.ne.jp/sow.cgi?vid=1",
            siteId: "melon-cirrus" as const,
            dayNumber: 5,
            isPrologue: false,
            isEpilogue: false,
            channel: "public" as const,
            speakerName: "ゆーろ",
            content:
              "終盤に向けて残っている人の議論の一貫性を丁寧に確認しておきたいところです。",
          },
        ],
      },
    ];
    const built = buildPersonaFromExtractedLogs({
      id: personaId,
      name: "sample-pref",
      targetPlayerId: "euro",
      targetCharacterName: "ゆーろ",
      logs,
      fetchedAt: "2026-12-07T00:00:00.000Z",
    });
    expect(built.anonymizedSamplesBySituation.midDay[0]).toContain(
      "反応とやり取り",
    );
    expect(built.anonymizedSamplesBySituation.lateDay[0]).toContain(
      "終盤に向けて",
    );
  });

  it("extracts legacy Shift_JIS ninjinix sub-servers (/wolff/) without misparsing vid as epilogue dayNumber", async () => {
    const requestedCharsets: string[] = [];
    const wolffUrl = "http://ninjinix.x0.com/wolff/index.rb?vid=596";
    const pages: Readonly<Record<string, string>> = {
      [wolffUrl]: `
        <title>人狼BBS:F F596 見捨てられた村</title>
        <a href="index.rb?vid=596&amp;meslog=596_ready_0">プロローグ</a>
        <a href="index.rb?vid=596&amp;meslog=596_progress_0">1日目</a>
        <a href="index.rb?vid=596&amp;meslog=596_party_0">エピローグ</a>
      `,
      "http://ninjinix.x0.com/wolff/index.rb?vid=596&meslog=596_ready_0": `
        <div class="message"><a name="mes1149591000">村娘 パメラ</a><span class="time">19:00</span><div class="mes_say_body1">よろしくお願いします。</div></div>
      `,
      "http://ninjinix.x0.com/wolff/index.rb?vid=596&meslog=596_progress_0": `
        <div class="message"><a name="mes1149591732">村娘 パメラ</a><span class="time">20:02</span><div class="mes_think_body1">村人希望で村人げっと。</div></div>
        <div class="message"><a name="mes1149591766">木こり トーマス</a><span class="time">20:03</span><div class="mes_say_body1">おはよう。</div></div>
      `,
      "http://ninjinix.x0.com/wolff/index.rb?vid=596&meslog=596_party_0": `
        <div class="message"><a name="mes1149600000">村娘 パメラ</a><span class="time">21:00</span><div class="mes_say_body1">お疲れさまでした！</div></div>
      `,
    };
    const log = await ninjinixBbsAdapter.extractVillage({
      villageUrl: wolffUrl,
      targetCharacterName: "村娘 パメラ",
      targetPlayerId: "gimlet",
      roleHint: "villager",
      fetchedAt: "2026-12-07T00:00:00.000Z",
      fetchText: async (url, charset) => {
        requestedCharsets.push(charset);
        const body = pages[url];
        if (body === undefined) {
          throw new Error(`Unexpected fetch URL in test: ${url}`);
        }
        return body;
      },
    });
    expect(requestedCharsets.every((cs) => cs === "shift_jis")).toBe(true);
    expect(log.speeches).toHaveLength(3);
    expect(log.speeches[0]?.isPrologue).toBe(true);
    expect(log.speeches[1]?.channel).toBe("monologue");
    expect(log.speeches[1]?.dayNumber).toBe(1);
    expect(log.speeches[2]?.isEpilogue).toBe(true);
    expect(log.speeches[2]?.dayNumber).toBeLessThan(10);
    expect(log.otherParticipantNames).toEqual(["木こり トーマス"]);
  });

  it("builds dynamic per-record compliance table and renders dynamic counts in comparison report", () => {
    const html = `
      <table>
        <tr><td>2006/12/18</td><td>あず7</td><td><a href="http://asbntby.sakura.ne.jp/sow/?vid=7">テスト村</a></td><td>特殊</td><td>税吏 デビッド</td><td>人狼</td><td>4d</td><td>参加</td></tr>
        <tr><td>2006/09/26</td><td>審問1952</td><td><a href="http://asbntby.sakura.ne.jp/junalog/b1/1952/index.html">平原の村</a></td><td>F</td><td>書生 ハーヴェイ</td><td>人狼</td><td>13d</td><td>勝利</td></tr>
        <tr><td>2006/06/06</td><td>BBS:F596</td><td><a href="http://ninjinix.x0.com/wolff/index.rb?vid=596">見捨てられた村</a></td><td>F</td><td>村娘 パメラ</td><td>村人</td><td>7d</td><td>勝利</td></tr>
        <tr><td>2011/11/16</td><td>瓜科789</td><td><a href="http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?v=789">小さな村</a></td><td>F</td><td>書生 ハーヴェイ</td><td>見物人</td><td>見物</td><td>見物</td></tr>
        <tr><td>2006/11/30</td><td>欧州94</td><td><a href="http://euro.nacht.jp/long/log_94_0.html">長期村</a></td><td>少</td><td>医師 エドワード</td><td>人狼</td><td>3d</td><td>敗北</td></tr>
      </table>
    `;
    const records = parseWaoonRecordHtml(html);
    const table = buildComplianceTableForRecords(records);
    expect(table).toHaveLength(5);
    expect(
      table.reduce((sum, item) => sum + item.villageCountInRecord, 0),
    ).toBe(5);

    const personaId = parsePersonaId("log-gimlet-test");
    if (personaId === null) {
      throw new Error("Invalid test personaId");
    }
    const built = buildPersonaFromExtractedLogs({
      id: personaId,
      name: "牛男爵（テスト）",
      targetPlayerId: "gimlet",
      targetCharacterName: "牛男爵",
      fetchedAt: "2026-12-07T00:00:00.000Z",
      sourceIdentifier: "https://www.waoon.net/record/result.php?player=gimlet",
      logs: [
        {
          siteId: "ninjinix-bbs",
          siteHost: "ninjinix.x0.com",
          villageUrl: "http://ninjinix.x0.com/wolff/index.rb?vid=596",
          villageTitle: "見捨てられた村",
          targetCharacterName: "村娘 パメラ",
          targetPlayerId: "gimlet",
          role: "villager",
          otherParticipantNames: ["木こり トーマス"],
          fetchedAt: "2026-12-07T00:00:00.000Z",
          speeches: [
            {
              villageUrl: "http://ninjinix.x0.com/wolff/index.rb?vid=596",
              siteId: "ninjinix-bbs",
              dayNumber: 2,
              isPrologue: false,
              isEpilogue: false,
              channel: "public",
              speakerName: "村娘 パメラ",
              content: "トーマスさんの視点が気になっているところです。",
            },
          ],
        },
      ],
    });
    const report = buildComparisonReportMarkdown({
      persona: built.persona,
      stats: built.stats,
      logs: [
        {
          siteId: "ninjinix-bbs",
          siteHost: "ninjinix.x0.com",
          villageUrl: "http://ninjinix.x0.com/wolff/index.rb?vid=596",
          villageTitle: "見捨てられた村",
          targetCharacterName: "村娘 パメラ",
          targetPlayerId: "gimlet",
          role: "villager",
          otherParticipantNames: ["木こり トーマス"],
          fetchedAt: "2026-12-07T00:00:00.000Z",
          speeches: [],
        },
      ],
      complianceTable: table,
      anonymizedSamplesBySituation: built.anonymizedSamplesBySituation,
      matchSummary: {
        villageId: "v_gimlet_test",
        playerId: "p_01",
        assignedRole: "villager",
        winner: "villager",
        totalTurns: 3,
        playedSpeeches: [],
      },
    });
    expect(report).toContain("全 5 サイト系統（5 村）");
    expect(report).toContain("専用アダプター別の抽出実績（1 サイト）");
    expect(report).toContain(
      "https://www.waoon.net/record/result.php?player=gimlet",
    );
  });

  it("produces distinct roleTendencies and roleProfiles for contrasting player logs", () => {
    const makeVillage = (
      idx: number,
      role: ExtractedVillageLog["role"],
      speeches: {
        dayNumber: number;
        channel: "public" | "monologue" | "wolf" | "grave";
        content: string;
      }[],
    ): ExtractedVillageLog => ({
      siteId: "giji-assets",
      siteHost: "example.test",
      villageUrl: `https://example.test/village-${idx}`,
      villageTitle: `テスト村${idx}`,
      targetCharacterName: "テストキャラ",
      targetPlayerId: "test-player",
      role,
      otherParticipantNames: ["太郎", "花子"],
      fetchedAt: "2026-12-07T00:00:00.000Z",
      speeches: speeches.map((s) => ({
        villageUrl: `https://example.test/village-${idx}`,
        siteId: "giji-assets",
        dayNumber: s.dayNumber,
        isPrologue: s.dayNumber === 0,
        isEpilogue: false,
        channel: s.channel,
        speakerName: "テストキャラ",
        content: s.content,
        roleHint: role,
      })),
    });

    const politeAnalyticalLogs: ExtractedVillageLog[] = [
      makeVillage(1, "villager", [
        {
          dayNumber: 1,
          channel: "public",
          content:
            ">>1 ■太郎さんのラインと身内切りを整理します。進行と吊り余裕を見ますと、投票先の根拠が少し弱く感じますね。",
        },
        {
          dayNumber: 2,
          channel: "public",
          content:
            "●花子さんの真偽対抗比較を続けます。確定白位置とのつながりが薄いので、ここはラインを丁寧に追いたいです。",
        },
      ]),
      makeVillage(2, "werewolf", [
        {
          dayNumber: 1,
          channel: "public",
          content:
            "素村進行で潜伏しつつ、寡黙位置の見覚えがないか盤面を確認しますね。",
        },
        {
          dayNumber: 2,
          channel: "wolf",
          content:
            "相方とは別ラインでステルスします。今夜は真役職や確定白候補の噛み筋を見ましょう。",
        },
      ]),
      makeVillage(3, "madman", [
        {
          dayNumber: 1,
          channel: "public",
          content:
            "■対抗の出方を様子見して状況次第でCOします。■占い師の真偽比較とライン整理を進めますね。",
        },
      ]),
      makeVillage(4, "seer", [
        {
          dayNumber: 1,
          channel: "monologue",
          content: "対抗待ちで様子見してから結果を出しますね。",
        },
        {
          dayNumber: 2,
          channel: "public",
          content: "状況次第ですが占い師COです。寡黙位置を占いました。",
        },
      ]),
      makeVillage(5, "medium", [
        {
          dayNumber: 2,
          channel: "public",
          content: "対抗待ちで様子見してから霊能COしますね。確定黒が出ました。",
        },
        {
          dayNumber: 3,
          channel: "monologue",
          content: "ギロ進行の状況次第で処刑結果の整合性を確認します。",
        },
      ]),
      makeVillage(6, "bodyguard", [
        {
          dayNumber: 2,
          channel: "public",
          content:
            "完全潜伏の素村として護衛先が透けないよう投票理由を比較します。",
        },
      ]),
    ];

    const casualAggressiveLogs: ExtractedVillageLog[] = [
      makeVillage(11, "villager", [
        {
          dayNumber: 1,
          channel: "public",
          content: "寡黙な太郎を吊りじゃない？理由ある？",
        },
        {
          dayNumber: 2,
          channel: "public",
          content: "低浮上を処刑でよくないか？投票先どこ？",
        },
      ]),
      makeVillage(12, "werewolf", [
        {
          dayNumber: 1,
          channel: "public",
          content: "占いCO！太郎●！対抗で偽物潰すぞ！",
        },
        {
          dayNumber: 1,
          channel: "wolf",
          content: "初日騙りで相方と合わせる！噛み筋は護衛外してGJ回避だな！",
        },
        {
          dayNumber: 2,
          channel: "wolf",
          content: "仲間へのライン切って真目取るぞ、次の襲撃どこ行く？",
        },
      ]),
      makeVillage(13, "madman", [
        {
          dayNumber: 1,
          channel: "public",
          content: "占いCO！初日黒打ちで主導権取るだろ！偽なんかじゃないぞ！",
        },
      ]),
      makeVillage(14, "seer", [
        {
          dayNumber: 1,
          channel: "public",
          content: "占いCO！太郎○だ！なんで対抗出たの？",
        },
      ]),
      makeVillage(15, "medium", [
        {
          dayNumber: 2,
          channel: "public",
          content: "霊能CO！昨日の処刑は●だよ！破綻してるだろ？",
        },
      ]),
      makeVillage(16, "bodyguard", [
        {
          dayNumber: 3,
          channel: "public",
          content: "吊られそうなら防衛COするかも？GJ出したいし守る先迷うな。",
        },
        {
          dayNumber: 4,
          channel: "public",
          content: "必要なら対抗COで回避する！護衛先は噛み筋次第だな。",
        },
      ]),
    ];

    const analyticId = parsePersonaId("analytic-01");
    const aggressiveId = parsePersonaId("aggressive-01");
    if (analyticId === null || aggressiveId === null) {
      throw new Error("Invalid test personaId");
    }

    const analytic = buildPersonaFromExtractedLogs({
      id: analyticId,
      name: "Analytic",
      targetPlayerId: "analytic",
      targetCharacterName: "テストキャラ",
      logs: politeAnalyticalLogs,
      fetchedAt: "2026-12-07T00:00:00.000Z",
    });
    const aggressive = buildPersonaFromExtractedLogs({
      id: aggressiveId,
      name: "Aggressive",
      targetPlayerId: "aggressive",
      targetCharacterName: "テストキャラ",
      logs: casualAggressiveLogs,
      fetchedAt: "2026-12-07T00:00:00.000Z",
    });

    expect(parsePersonaDocument(analytic.persona).ok).toBe(true);
    expect(parsePersonaDocument(aggressive.persona).ok).toBe(true);

    for (const role of ROLE_IDS) {
      expect(analytic.persona.roleTendencies[role].playStyle).not.toBe(
        aggressive.persona.roleTendencies[role].playStyle,
      );
      expect(analytic.persona.roleTendencies[role].speechGuidance).not.toBe(
        aggressive.persona.roleTendencies[role].speechGuidance,
      );
    }

    expect(analytic.roleProfiles.werewolf.coTimingStyle).toBe("stealth");
    expect(aggressive.roleProfiles.werewolf.coTimingStyle).toBe("immediate");
    expect(analytic.persona.roleTendencies.werewolf.coTiming).not.toBe(
      aggressive.persona.roleTendencies.werewolf.coTiming,
    );
    expect(analytic.roleProfiles.seer.coTimingStyle).toBe("conditional");
    expect(aggressive.roleProfiles.seer.coTimingStyle).toBe("immediate");
    expect(analytic.persona.roleTendencies.seer.coTiming).not.toBe(
      aggressive.persona.roleTendencies.seer.coTiming,
    );
    expect(analytic.roleProfiles.bodyguard.coTimingStyle).toBe("stealth");
    expect(aggressive.roleProfiles.bodyguard.coTimingStyle).toBe("conditional");
    expect(analytic.persona.roleTendencies.villager.targetPolicy).not.toBe(
      aggressive.persona.roleTendencies.villager.targetPolicy,
    );

    const villageRoles = ["villager", "seer", "medium", "bodyguard"] as const;
    for (const role of villageRoles) {
      expect(analytic.roleProfiles[role].topFocusAxes).not.toContain(
        "wolfCoordination",
      );
      expect(aggressive.roleProfiles[role].topFocusAxes).not.toContain(
        "wolfCoordination",
      );
      expect(analytic.persona.roleTendencies[role].targetPolicy).not.toContain(
        "仲間のライン・騙り計画",
      );
      expect(
        aggressive.persona.roleTendencies[role].targetPolicy,
      ).not.toContain("仲間のライン・騙り計画");
    }
  });

  it("prefers domain-relevant utterances across multiple villages for fewShotExamples", () => {
    const logs: ExtractedVillageLog[] = [
      {
        siteId: "giji-assets",
        siteHost: "example.test",
        villageUrl: "https://example.test/v1",
        villageTitle: "雑談多め村",
        targetCharacterName: "テストキャラ",
        targetPlayerId: "p1",
        role: "villager",
        otherParticipantNames: ["太郎"],
        fetchedAt: "2026-12-07T00:00:00.000Z",
        speeches: [
          {
            villageUrl: "https://example.test/v1",
            siteId: "giji-assets",
            dayNumber: 1,
            isPrologue: false,
            isEpilogue: false,
            channel: "public",
            speakerName: "テストキャラ",
            content: "おはようございます！今日も元気に雑談しましょうｗｗｗ",
          },
          {
            villageUrl: "https://example.test/v1",
            siteId: "giji-assets",
            dayNumber: 1,
            isPrologue: false,
            isEpilogue: false,
            channel: "public",
            speakerName: "テストキャラ",
            content:
              "占いCOの真偽対抗比較や寡黙位置の確認を進めて、盤面を整理したいかな。",
          },
        ],
      },
      {
        siteId: "giji-assets",
        siteHost: "example.test",
        villageUrl: "https://example.test/v2",
        villageTitle: "考察村",
        targetCharacterName: "テストキャラ",
        targetPlayerId: "p1",
        role: "seer",
        otherParticipantNames: ["花子"],
        fetchedAt: "2026-12-07T00:00:00.000Z",
        speeches: [
          {
            villageUrl: "https://example.test/v2",
            siteId: "giji-assets",
            dayNumber: 3,
            isPrologue: false,
            isEpilogue: false,
            channel: "public",
            speakerName: "テストキャラ",
            content:
              "花子の投票理由とラインを見る限り黒要素が濃いので、今日は吊り候補に入れよう。",
          },
        ],
      },
    ];

    const sampleId = parsePersonaId("sample-rank-01");
    if (sampleId === null) {
      throw new Error("Invalid test personaId");
    }

    const result = buildPersonaFromExtractedLogs({
      id: sampleId,
      name: "SampleRank",
      targetPlayerId: "p1",
      targetCharacterName: "テストキャラ",
      logs,
      fetchedAt: "2026-12-07T00:00:00.000Z",
    });

    const earlySample = result.anonymizedSamplesBySituation.earlyDay[0];
    expect(earlySample).toContain("占いCOの真偽対抗比較");
    expect(
      result.persona.fewShotExamples.some((ex) =>
        ex.utterance.includes("投票理由とライン"),
      ),
    ).toBe(true);
    expect(
      result.persona.fewShotExamples.some((ex) =>
        ex.utterance.includes("ｗｗｗ"),
      ),
    ).toBe(false);
  });

  it("excludes speeches shorter than minSpeechCharsForStyle from style stats when specified", () => {
    const longSpeech =
      "私の見立てでは、この投票は根拠が薄いのでもう少し議論を深めてから決めたいところです。";
    const logs: ExtractedVillageLog[] = [
      {
        siteId: "wolften-gunjobiyori",
        siteHost: "wolften.gunjobiyori.com",
        villageUrl: "https://wolften.gunjobiyori.com/villages/1/day1",
        villageTitle: "短期村",
        targetCharacterName: "テストキャラ",
        targetPlayerId: "huma",
        role: "villager",
        otherParticipantNames: ["太郎"],
        fetchedAt: "2026-12-10T00:00:00.000Z",
        speeches: [
          {
            villageUrl: "https://wolften.gunjobiyori.com/villages/1/day1",
            siteId: "wolften-gunjobiyori",
            dayNumber: 1,
            isPrologue: false,
            isEpilogue: false,
            channel: "public",
            speakerName: "テストキャラ",
            content: "了解",
          },
          {
            villageUrl: "https://wolften.gunjobiyori.com/villages/1/day1",
            siteId: "wolften-gunjobiyori",
            dayNumber: 1,
            isPrologue: false,
            isEpilogue: false,
            channel: "public",
            speakerName: "テストキャラ",
            content: "はい",
          },
          {
            villageUrl: "https://wolften.gunjobiyori.com/villages/1/day1",
            siteId: "wolften-gunjobiyori",
            dayNumber: 1,
            isPrologue: false,
            isEpilogue: false,
            channel: "public",
            speakerName: "テストキャラ",
            content: longSpeech,
          },
        ],
      },
    ];

    const sampleId = parsePersonaId("sample-short-01");
    if (sampleId === null) {
      throw new Error("Invalid test personaId");
    }

    const withoutCorrection = buildPersonaFromExtractedLogs({
      id: sampleId,
      name: "ShortSample",
      targetPlayerId: "huma",
      targetCharacterName: "テストキャラ",
      logs,
      fetchedAt: "2026-12-10T00:00:00.000Z",
    });
    expect(withoutCorrection.stats.totalSpeeches).toBe(3);

    const withCorrection = buildPersonaFromExtractedLogs({
      id: sampleId,
      name: "ShortSample",
      targetPlayerId: "huma",
      targetCharacterName: "テストキャラ",
      logs,
      fetchedAt: "2026-12-10T00:00:00.000Z",
      minSpeechCharsForStyle: 18,
    });
    expect(withCorrection.stats.totalSpeeches).toBe(1);
    expect(withCorrection.stats.avgChars).toBe(longSpeech.length);
    expect(
      withCorrection.persona.fewShotExamples.every(
        (ex) => ex.utterance.length >= 15,
      ),
    ).toBe(true);
  });

  it("counts anonymized >>N anchors in anchorRatio and few-shot scoring", () => {
    const anonymized = anonymizeUtterance(
      ">>12 太郎さんの意見に賛成ですが、今日は別の位置も見ておきたいです。",
      ["太郎"],
    );
    expect(anonymized).toContain(">>N");

    const corpus = summarizeTextCorpus([anonymized]);
    expect(corpus.anchorRatio).toBeGreaterThan(0);

    const anchorLogs: ExtractedVillageLog[] = [
      {
        siteId: "melon-cirrus",
        siteHost: "melon-cirrus.sakura.ne.jp",
        villageUrl: "http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?vid=99",
        villageTitle: "アンカー検証村",
        targetCharacterName: "ゆーろ",
        targetPlayerId: "euro",
        role: "villager",
        otherParticipantNames: ["太郎"],
        fetchedAt: "2026-12-10T00:00:00.000Z",
        speeches: [
          {
            villageUrl: "http://melon-cirrus.sakura.ne.jp/sow/sow.cgi?vid=99",
            siteId: "melon-cirrus",
            dayNumber: 2,
            isPrologue: false,
            isEpilogue: false,
            channel: "public",
            speakerName: "ゆーろ",
            content:
              ">>12 太郎さんの意見を踏まえて、投票先と理由を整理しておきたいですね。",
          },
        ],
      },
    ];
    const personaId = parsePersonaId("anchor-ratio-01");
    if (personaId === null) {
      throw new Error("Invalid test personaId");
    }
    const built = buildPersonaFromExtractedLogs({
      id: personaId,
      name: "AnchorTest",
      targetPlayerId: "euro",
      targetCharacterName: "ゆーろ",
      logs: anchorLogs,
      fetchedAt: "2026-12-10T00:00:00.000Z",
    });
    expect(built.roleProfiles.villager.anchorRatio).toBe(1);

    const baseSpeech = anchorLogs[0]?.speeches[0];
    if (baseSpeech === undefined) {
      throw new Error("Missing baseSpeech fixture");
    }
    const withAnchorScore = scoreSampleForSituation(
      {
        speech: baseSpeech,
        villageUrl: baseSpeech.villageUrl,
        anonymized:
          ">>N 〇〇さんの意見を見ておきたいですが、今日は他の人の動きも丁寧に確認しておきたいですね。",
        situation: "earlyDay",
        role: "villager",
      },
      "earlyDay",
    );
    const withoutAnchorScore = scoreSampleForSituation(
      {
        speech: baseSpeech,
        villageUrl: baseSpeech.villageUrl,
        anonymized:
          "〇〇さんの意見を見ておきたいですが、今日は他の人の動きも丁寧に確認しておきたいですね。",
        situation: "earlyDay",
        role: "villager",
      },
      "earlyDay",
    );
    expect(withAnchorScore).toBe(withoutAnchorScore + 2);
  });

  it("collects all validation errors in log-extract provenance without early return", () => {
    const result = parsePersonaDocument({
      schemaVersion: 1,
      id: "err-collect-01",
      name: "Test",
      source: "log-extract",
      summary: "Summary",
      createdAt: "2026-12-10T00:00:00.000Z",
      updatedAt: "2026-12-10T00:00:00.000Z",
      speakingStyle: {
        firstPerson: "私",
        secondPersonStyle: "さん",
        tone: "丁寧",
        sentenceEndings: ["です"],
        lengthRangeChars: { min: 20, max: 100 },
        catchphrases: [],
        ngWords: [],
        reactionStyle: "冷静",
      },
      roleTendencies: {
        villager: {
          playStyle: "a",
          coTiming: "b",
          targetPolicy: "c",
          speechGuidance: "d",
        },
        werewolf: {
          playStyle: "a",
          coTiming: "b",
          targetPolicy: "c",
          speechGuidance: "d",
        },
        madman: {
          playStyle: "a",
          coTiming: "b",
          targetPolicy: "c",
          speechGuidance: "d",
        },
        seer: {
          playStyle: "a",
          coTiming: "b",
          targetPolicy: "c",
          speechGuidance: "d",
        },
        medium: {
          playStyle: "a",
          coTiming: "b",
          targetPolicy: "c",
          speechGuidance: "d",
        },
        bodyguard: {
          playStyle: "a",
          coTiming: "b",
          targetPolicy: "c",
          speechGuidance: "d",
        },
      },
      situationHeuristics: {
        prologue: "a",
        earlyDay: "a",
        midDay: "a",
        lateDay: "a",
        underSuspicion: "a",
        voteDecision: "a",
        nightAction: "a",
        wolfWhisper: "a",
        epilogue: "a",
      },
      fewShotExamples: [],
      provenance: {
        kind: "log-extract",
        sourceIdentifier: "src",
        anonymized: false,
        extractedMessageCount: 0,
        targetCharacterName: "ゆーろ",
        fetchedAt: "not-a-date",
        sourceSites: [],
        targetPlayerId: "",
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain("provenance.anonymized must be true");
      expect(result.errors).toContain(
        "provenance.extractedMessageCount must be an integer >= 1",
      );
      expect(
        result.errors.some((e) => e.startsWith("provenance.fetchedAt")),
      ).toBe(true);
      expect(result.errors).toContain(
        "provenance.sourceSites must contain at least 1 site",
      );
      expect(
        result.errors.some((e) => e.startsWith("provenance.targetPlayerId")),
      ).toBe(true);
    }
  });
});
