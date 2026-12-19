import {
  decodeHtmlEntities,
  htmlFragmentToText,
  normalizeJapaneseRole,
} from "./html-utils";
import { SITE_COMPLIANCE_TABLE } from "./site-compliance";
import type {
  SiteComplianceInfo,
  SupportedSiteId,
  WaoonVillageRecord,
} from "./types";

export { SITE_COMPLIANCE_TABLE };

const GUNJOBIYORI_CELL_PATTERNS = {
  vname: /<td\s+name="vname"[^>]*>([\s\S]*?)<\/td>/i,
  set: /<td\s+name="set"[^>]*>([\s\S]*?)<\/td>/i,
  cname: /<td\s+name="cname"[^>]*>([\s\S]*?)<\/td>/i,
  skill: /<td\s+name="skill"[^>]*>([\s\S]*?)<\/td>/i,
  survive: /<td\s+name="survive"[^>]*>([\s\S]*?)<\/td>/i,
  win: /<td\s+name="win"[^>]*>([\s\S]*?)<\/td>/i,
} as const;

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
      return parsed.pathname.includes("sow.cgi") ? "real-sow" : null;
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
    const cell = (name: keyof typeof GUNJOBIYORI_CELL_PATTERNS): string =>
      trBody.match(GUNJOBIYORI_CELL_PATTERNS[name])?.[1] ?? "";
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
