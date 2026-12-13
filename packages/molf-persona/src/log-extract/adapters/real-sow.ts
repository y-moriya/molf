import type { SiteLogAdapter } from "../types";
import {
  createSowSiteAdapter,
  extractSowVillageTitle,
  type ParseSowDayHtmlOptions,
  parseSowDayHtml,
  parseSowTurnLinks,
  type SowTurnLink,
} from "./sow-common";

export const REAL_SOW_HOST = "real.gunjobiyori.com";

export function extractRealSowVillageTitle(html: string): string {
  return extractSowVillageTitle(html, "h2");
}

export function parseRealSowTurnLinks(
  html: string,
  baseUrl: string,
): readonly SowTurnLink[] {
  return parseSowTurnLinks(html, baseUrl, "villages-day");
}

export function parseRealSowDayHtml(
  options: Omit<ParseSowDayHtmlOptions, "siteId" | "allowLoudText">,
) {
  return parseSowDayHtml({
    ...options,
    siteId: "real-sow",
    allowLoudText: true,
  });
}

export const realSowAdapter: SiteLogAdapter = createSowSiteAdapter({
  siteId: "real-sow",
  host: REAL_SOW_HOST,
  label: "人狼物語（リア充国）",
  charset: "utf-8",
  titleTag: "h2",
  turnLinkMode: "villages-day",
  allowLoudText: true,
  matchesUrl: (url) =>
    url.host === REAL_SOW_HOST && url.pathname.includes("sow.cgi"),
});
