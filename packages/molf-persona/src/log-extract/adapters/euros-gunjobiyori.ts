import type { SiteLogAdapter } from "../types";
import { extractGunjobiyoriVillage } from "./gunjobiyori-common";
import {
  extractWolftenVillageTitle,
  parseWolftenDayHtml,
  parseWolftenDayNumbers,
} from "./wolften-gunjobiyori";

export const EUROS_HOST = "euros.gunjobiyori.com";
const EUROS_SAKURA_HOST = "euros.sakura.ne.jp";
const EURO_NACHT_HOST = "euro.nacht.jp";

interface EurosVillageRef {
  readonly villageId: string;
}

// 人狼欧州の長期ログは euro.nacht.jp/long/log_{N}_*.html から
// euros.gunjobiyori.com/villages/{N} へ移行している（村番号が対応する）。
// 旧 euros.sakura.ne.jp/sow/sow.cgi?vid={N} も同番号として試行するが、
// 移行されていない村は 404 になるため抽出側でスキップされる。
export function resolveEurosVillageRef(rawUrl: string): EurosVillageRef | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.host === EUROS_HOST) {
    const dayPathMatch = parsed.pathname.match(/\/villages\/(\d+)/i);
    return dayPathMatch !== null && dayPathMatch[1] !== undefined
      ? { villageId: dayPathMatch[1] }
      : null;
  }

  if (parsed.host === EURO_NACHT_HOST) {
    const logMatch = parsed.pathname.match(/\/long\/log_(\d+)_/i);
    return logMatch !== null && logMatch[1] !== undefined
      ? { villageId: logMatch[1] }
      : null;
  }

  if (parsed.host === EUROS_SAKURA_HOST && parsed.pathname.includes("/sow/")) {
    const vid = parsed.searchParams.get("vid");
    return vid !== null && /^\d+$/.test(vid) ? { villageId: vid } : null;
  }

  return null;
}

export const eurosGunjobiyoriAdapter: SiteLogAdapter = {
  siteId: "euros-gunjobiyori",
  host: EUROS_HOST,
  label: "人狼欧州（euros）",
  matchesUrl(rawUrl) {
    return resolveEurosVillageRef(rawUrl) !== null;
  },
  async extractVillage(input) {
    const ref = resolveEurosVillageRef(input.villageUrl);
    if (ref === null) {
      throw new Error(`Unsupported euros village URL: ${input.villageUrl}`);
    }
    return extractGunjobiyoriVillage({
      input,
      siteId: "euros-gunjobiyori",
      siteHost: EUROS_HOST,
      origin: `https://${EUROS_HOST}`,
      villageId: ref.villageId,
      extractTitle: extractWolftenVillageTitle,
      parseDayNumbers: parseWolftenDayNumbers,
      parseDayHtml: (dayInput) =>
        parseWolftenDayHtml({ ...dayInput, siteId: "euros-gunjobiyori" }),
    });
  },
};
