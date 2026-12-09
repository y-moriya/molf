import {
  decodeHtmlEntities,
  htmlFragmentToText,
  normalizeJapaneseRole,
} from "./html-utils";
import type {
  SiteComplianceInfo,
  SupportedSiteId,
  WaoonVillageRecord,
} from "./types";

export const SITE_COMPLIANCE_TABLE: readonly SiteComplianceInfo[] = [
  {
    host: "melon-cirrus.sakura.ne.jp",
    siteId: "melon-cirrus",
    label: "人狼物語（瓜科国）",
    villageCountInRecord: 28,
    status: "supported",
    robotsSummary:
      "robots.txt HTTP 200（特定の検索/SEOボット個別Disallowのみ、一般UA・研究取得制限なし）",
    termsSummary: "村内プレイ規則のみで機械取得禁止条項なし",
  },
  {
    host: "asbntby.sakura.ne.jp/junalog",
    siteId: "asbntby-junalog",
    label: "人狼審問（過去ログ）",
    villageCountInRecord: 20,
    status: "supported",
    robotsSummary:
      "robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可）",
    termsSummary: "アーカイブ公開ページに機械取得禁止条項なし",
  },
  {
    host: "ninjinix.x0.com",
    siteId: "ninjinix-bbs",
    label: "人狼BBS（G / F / D / Z / 0 / 旧）",
    villageCountInRecord: 19,
    status: "supported",
    robotsSummary:
      "robots.txt HTTP 404（HTML meta robots=index,follow で公開許可）",
    termsSummary: "ゲーム内プレイ禁止事項のみでログ取得禁止条項なし",
  },
  {
    host: "giji-assets.s3-website-ap-northeast-1.amazonaws.com",
    siteId: "giji-assets",
    label: "人狼議事（静的S3アーカイブ）",
    villageCountInRecord: 5,
    status: "supported",
    robotsSummary: "robots.txt HTTP 403（S3静的公開アーカイブ、禁止設定なし）",
    termsSummary: "キャラチップの外部流用禁止のみ（テキストログ取得禁止なし）",
  },
  {
    host: "marchocias.xsrv.jp",
    siteId: "marchocias-sow",
    label: "月狼国（side:H / M / E）",
    villageCountInRecord: 4,
    status: "supported",
    robotsSummary: "robots.txt HTTP 404（HTML meta noindex,nofollow のみ）",
    termsSummary: "村内進行ルールのみで取得禁止条項なし",
  },
  {
    host: "star-hunter.sakura.ne.jp",
    siteId: "star-hunter-sow",
    label: "星狩りの国",
    villageCountInRecord: 1,
    status: "supported",
    robotsSummary: "robots.txt HTTP 404（HTML meta noindex,nofollow のみ）",
    termsSummary: "村内進行ルールのみで取得禁止条項なし",
  },
  {
    host: "asbntby.sakura.ne.jp/sow",
    siteId: "asbntby-sow",
    label: "人狼物語（asbntby SOW）",
    villageCountInRecord: 1,
    status: "supported",
    robotsSummary:
      "robots.txt HTTP 200（User-agent: * / Disallow: 空で全許可）",
    termsSummary: "村内進行ルールのみで取得禁止条項なし",
  },
  {
    host: "real.gunjobiyori.com",
    siteId: "real-sow",
    label: "人狼物語（リア充国）",
    villageCountInRecord: 4,
    status: "supported",
    robotsSummary:
      "robots.txt HTTP 200（Content-Signal: ai-train=no を含むが、サイト管理者本人の指示により取得許可）",
    termsSummary:
      "管理者本人の明示指示（2026-12-10）により AI 取得禁止より優先して取得対象に含める",
  },
  {
    host: "www.moonpupa.jp",
    siteId: null,
    label: "人狼物語 三日月国",
    villageCountInRecord: 1,
    status: "disallowed_by_robots",
    robotsSummary: "robots.txt HTTP 200（User-agent: * / Disallow: /）",
    termsSummary: "全面 Disallow に従い取得対象外",
  },
  {
    host: "wolfort.net",
    siteId: null,
    label: "WOLF MANSION（人狼館）",
    villageCountInRecord: 1,
    status: "disallowed_by_robots",
    robotsSummary:
      "robots.txt HTTP 200（Content-Signal 規約で AI 利用条件明示）",
    termsSummary: "Content-Signal 規約かつ SPA 構成のため取得対象外",
  },
  {
    host: "firewolf.netlify.app",
    siteId: null,
    label: "FIREWOLF",
    villageCountInRecord: 1,
    status: "spa_or_unsupported",
    robotsSummary: "robots.txt HTTP 200（Allow: /）",
    termsSummary:
      "Nuxt SPA（SSRログ非出力）かつ稼動確認テスト村1件のみのため対象外",
  },
  {
    host: "euros.sakura.ne.jp",
    siteId: "wolften-gunjobiyori",
    label: "ゆーろ天国（旧）",
    villageCountInRecord: 9,
    status: "supported",
    robotsSummary:
      "旧ホストは DNS ENOTFOUND。wolften 系は wolften.gunjobiyori.com / wolften2.gunjobiyori.com へ、/sow/ 系は euros.gunjobiyori.com へ移行済みで村番号が対応する（サイト管理者本人から取得許可済み）",
    termsSummary:
      "管理者指示により取得許可。旧 URL は村番号を保ったまま新ホストへリライトして取得する",
  },
  {
    host: "euros.gunjobiyori.com",
    siteId: "euros-gunjobiyori",
    label: "人狼欧州（euros）",
    villageCountInRecord: 0,
    status: "supported",
    robotsSummary: "サイト管理者本人から取得許可済み（2026-12-10 指示）",
    termsSummary: "管理者指示により取得対象に含める",
  },
  {
    host: "euros.sakura.ne.jp/sow",
    siteId: "euros-gunjobiyori",
    label: "人狼欧州（sow.cgi 旧）",
    villageCountInRecord: 0,
    status: "supported",
    robotsSummary:
      "旧ホストは DNS ENOTFOUND。実体は euros.gunjobiyori.com へ移行済みで村番号が対応する（サイト管理者本人から取得許可済み）。移行されていない村は 404 のためスキップされる",
    termsSummary:
      "管理者指示により取得許可。旧 URL は村番号を保ったまま新ホストへリライトして取得する",
  },
  {
    host: "wolften.gunjobiyori.com",
    siteId: "wolften-gunjobiyori",
    label: "人狼天国（wolften）",
    villageCountInRecord: 0,
    status: "supported",
    robotsSummary: "サイト管理者本人から取得許可済み（2026-12-10 指示）",
    termsSummary: "管理者指示により取得対象に含める",
  },
  {
    host: "wolften2.gunjobiyori.com",
    siteId: "wolften-gunjobiyori",
    label: "人狼天国（wolften2）",
    villageCountInRecord: 0,
    status: "supported",
    robotsSummary: "サイト管理者本人から取得許可済み（2026-12-10 指示）",
    termsSummary: "管理者指示により取得対象に含める",
  },
  {
    host: "sg-new.gunjobiyori.com",
    siteId: "sgnew-gunjobiyori",
    label: "牛村（sg-new）",
    villageCountInRecord: 0,
    status: "supported",
    robotsSummary: "サイト管理者本人から取得許可済み（2026-12-10 指示）",
    termsSummary: "管理者指示により取得対象に含める",
  },
  {
    host: "www3.marimo.or.jp",
    siteId: null,
    label: "ぐったり人狼",
    villageCountInRecord: 6,
    status: "unreachable",
    robotsSummary: "TLS証明書不一致・Cloudflare Error 1001",
    termsSummary: "到達不可のため取得不可",
  },
  {
    host: "euro.nacht.jp",
    siteId: "euros-gunjobiyori",
    label: "nacht 長期人狼（人狼欧州）",
    villageCountInRecord: 5,
    status: "supported",
    robotsSummary:
      "旧ホストは HTTP 404。実体は euros.gunjobiyori.com/villages/{N} へ移行済みで村番号が対応する（サイト管理者本人から取得許可済み）",
    termsSummary:
      "管理者指示により取得許可。旧 URL は村番号を保ったまま新ホストへリライトして取得する",
  },
  {
    host: "wolften.sakura.ne.jp",
    siteId: null,
    label: "wolften",
    villageCountInRecord: 2,
    status: "unreachable",
    robotsSummary: "DNS ENOTFOUND",
    termsSummary: "閉鎖済みのため取得不可",
  },
  {
    host: "lup.lunare.org",
    siteId: null,
    label: "薔薇の下",
    villageCountInRecord: 1,
    status: "unreachable",
    robotsSummary: "接続タイムアウト",
    termsSummary: "到達不可のため取得不可",
  },
  {
    host: "mirage.sakuratan.com",
    siteId: null,
    label: "蜃気楼の国",
    villageCountInRecord: 1,
    status: "unreachable",
    robotsSummary: "DNS ENOTFOUND",
    termsSummary: "閉鎖済みのため取得不可",
  },
];

export function classifySupportedSiteId(
  rawUrl: string,
): SupportedSiteId | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  switch (parsed.host) {
    case "melon-cirrus.sakura.ne.jp":
      return "melon-cirrus";
    case "asbntby.sakura.ne.jp":
      if (parsed.pathname.includes("/junalog/")) {
        return "asbntby-junalog";
      }
      if (parsed.pathname.includes("/sow/")) {
        return "asbntby-sow";
      }
      return null;
    case "ninjinix.x0.com":
      return "ninjinix-bbs";
    case "giji-assets.s3-website-ap-northeast-1.amazonaws.com":
      return "giji-assets";
    case "marchocias.xsrv.jp":
      return "marchocias-sow";
    case "star-hunter.sakura.ne.jp":
      return "star-hunter-sow";
    case "real.gunjobiyori.com":
      return "real-sow";
    case "wolften.gunjobiyori.com":
    case "wolften2.gunjobiyori.com":
      return "wolften-gunjobiyori";
    case "sg-new.gunjobiyori.com":
      return "sgnew-gunjobiyori";
    case "euros.gunjobiyori.com":
    case "euro.nacht.jp":
      return "euros-gunjobiyori";
    case "euros.sakura.ne.jp":
      if (parsed.pathname.includes("/wolften")) {
        return "wolften-gunjobiyori";
      }
      return parsed.pathname.includes("/sow/") ? "euros-gunjobiyori" : null;
    default:
      return null;
  }
}

export function parseWaoonRecordHtml(
  html: string,
): readonly WaoonVillageRecord[] {
  const records: WaoonVillageRecord[] = [];

  for (const trMatch of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const trBody = trMatch[1];
    if (trBody === undefined) {
      continue;
    }
    const tds = [...trBody.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(
      (m) => m[1] ?? "",
    );
    if (tds.length < 8) {
      continue;
    }

    const titleCell = tds[2] ?? "";
    const hrefMatch = titleCell.match(/href=["'](https?:\/\/[^"']+)["']/i);
    if (hrefMatch === null || hrefMatch[1] === undefined) {
      continue;
    }

    const url = decodeHtmlEntities(hrefMatch[1]);
    let host: string;
    try {
      host = new URL(url).host;
    } catch {
      continue;
    }

    const clean = (cell: string): string =>
      htmlFragmentToText(cell).replace(/\s+/g, " ").trim();
    const rawRole = clean(tds[5] ?? "");

    records.push({
      date: clean(tds[0] ?? ""),
      country: clean(tds[1] ?? ""),
      title: clean(titleCell),
      url,
      host,
      siteId: classifySupportedSiteId(url),
      characterName: clean(tds[4] ?? ""),
      rawRole,
      normalizedRole: normalizeJapaneseRole(rawRole),
      outcome: clean(tds[6] ?? ""),
      result: clean(tds[7] ?? ""),
    });
  }

  return records;
}

// record.gunjobiyori.com/data/html/{player} の戦績表（短期人狼）。
// 村リンクは実ログのホスト（wolften 等）を指すため siteId は分類器に委ねる。
export function parseGunjobiyoriRecordHtml(
  html: string,
): readonly WaoonVillageRecord[] {
  const records: WaoonVillageRecord[] = [];
  const clean = (cell: string): string =>
    htmlFragmentToText(cell).replace(/\s+/g, " ").trim();

  for (const trMatch of html.matchAll(
    /<tr\s+name="vil"[^>]*>([\s\S]*?)<\/tr>/gi,
  )) {
    const trBody = trMatch[1] ?? "";
    const cell = (name: string): string => {
      const m = trBody.match(
        new RegExp(`<td\\s+name="${name}"[^>]*>([\\s\\S]*?)<\\/td>`, "i"),
      );
      return m?.[1] ?? "";
    };
    const vnameCell = cell("vname");
    const hrefMatch = vnameCell.match(/href=["'](https?:\/\/[^"']+)["']/i);
    if (hrefMatch === null || hrefMatch[1] === undefined) {
      continue;
    }
    const url = decodeHtmlEntities(hrefMatch[1]);
    let host: string;
    try {
      host = new URL(url).host;
    } catch {
      continue;
    }
    const rawRole = clean(cell("skill"));
    records.push({
      date: "",
      country: clean(cell("set")),
      title: clean(vnameCell),
      url,
      host,
      siteId: classifySupportedSiteId(url),
      characterName: clean(cell("cname")),
      rawRole,
      normalizedRole: normalizeJapaneseRole(rawRole),
      outcome: clean(cell("survive")),
      result: clean(cell("win")),
    });
  }

  return records;
}

// sg-new.gunjobiyori.com/users/{userId} の参加村一覧（牛村・短期）。
// 表示名がログ実物と一致しないことがあるため characterName にはユーザーIDを入れる。
export function parseSgNewUserHtml(
  html: string,
): readonly WaoonVillageRecord[] {
  const records: WaoonVillageRecord[] = [];
  const clean = (cell: string): string =>
    htmlFragmentToText(cell).replace(/\s+/g, " ").trim();
  const userIdMatch = html.match(/ユーザＩＤ<\/td>\s*<td[^>]*>([^<\s]+)/i);
  const userId = userIdMatch?.[1] ?? "";

  for (const trMatch of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const trBody = trMatch[1] ?? "";
    const linkMatch = trBody.match(/href=["']\/villages\/(\d+)\/day1["']/i);
    if (linkMatch === null || linkMatch[1] === undefined) {
      continue;
    }
    const tds = [...trBody.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(
      (m) => m[1] ?? "",
    );
    if (tds.length < 3) {
      continue;
    }
    const linkText = clean(tds[0] ?? "");
    const titleMatch = linkText.match(/「([^」]+)」/);
    const rawRole = clean(tds[2] ?? "").replace(/[\s\u3000]+/g, "");
    const url = `https://sg-new.gunjobiyori.com/villages/${linkMatch[1]}/day1`;
    records.push({
      date: "",
      country: "",
      title: titleMatch?.[1] ?? linkText,
      url,
      host: "sg-new.gunjobiyori.com",
      siteId: classifySupportedSiteId(url),
      characterName: userId.length > 0 ? userId : clean(tds[1] ?? ""),
      rawRole,
      normalizedRole: normalizeJapaneseRole(rawRole),
      outcome: clean(tds[4] ?? ""),
      result: clean(tds[3] ?? ""),
    });
  }

  return records;
}

function resolveComplianceHostKey(record: WaoonVillageRecord): string {
  try {
    const parsed = new URL(record.url);
    if (
      parsed.host === "euros.sakura.ne.jp" &&
      parsed.pathname.includes("/sow/")
    ) {
      return "euros.sakura.ne.jp/sow";
    }
    if (parsed.host === "asbntby.sakura.ne.jp") {
      if (parsed.pathname.includes("/junalog/")) {
        return "asbntby.sakura.ne.jp/junalog";
      }
      if (parsed.pathname.includes("/sow/")) {
        return "asbntby.sakura.ne.jp/sow";
      }
    }
    return parsed.host;
  } catch {
    return record.host;
  }
}

export function buildComplianceTableForRecords(
  records: readonly WaoonVillageRecord[],
): readonly SiteComplianceInfo[] {
  const counts = new Map<
    string,
    { count: number; siteId: SupportedSiteId | null }
  >();
  for (const record of records) {
    const key = resolveComplianceHostKey(record);
    const cur = counts.get(key);
    counts.set(key, {
      count: (cur?.count ?? 0) + 1,
      siteId: cur?.siteId ?? record.siteId,
    });
  }

  const baseByHost = new Map(
    SITE_COMPLIANCE_TABLE.map((entry) => [entry.host, entry]),
  );

  return [...counts.entries()]
    .map(([host, info]): SiteComplianceInfo => {
      const existing = baseByHost.get(host);
      if (existing !== undefined) {
        return {
          ...existing,
          villageCountInRecord: info.count,
        };
      }
      return {
        host,
        siteId: info.siteId,
        label: host,
        villageCountInRecord: info.count,
        status: info.siteId !== null ? "supported" : "spa_or_unsupported",
        robotsSummary: "要個別確認",
        termsSummary: "未調査ホストのため要確認",
      };
    })
    .sort((a, b) => b.villageCountInRecord - a.villageCountInRecord);
}
