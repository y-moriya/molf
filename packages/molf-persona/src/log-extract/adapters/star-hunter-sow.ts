import type { SiteLogAdapter } from "../types";
import {
  createSowSiteAdapter,
  extractSowVillageTitle,
  type ParseSowDayHtmlOptions,
  parseSowDayHtml,
  parseSowTurnLinks,
  type SowTurnLink,
} from "./sow-common";

export const STAR_HUNTER_HOST = "star-hunter.sakura.ne.jp";

export function extractStarHunterVillageTitle(html: string): string {
  return extractSowVillageTitle(html, "h5");
}

export function parseStarHunterTurnLinks(
  html: string,
  baseUrl: string,
): readonly SowTurnLink[] {
  return parseSowTurnLinks(html, baseUrl, "sow-cgi");
}

export function parseStarHunterDayHtml(
  options: Omit<ParseSowDayHtmlOptions, "siteId" | "allowLoudText">,
) {
  return parseSowDayHtml({ ...options, siteId: "star-hunter-sow" });
}

export const starHunterSowAdapter: SiteLogAdapter = createSowSiteAdapter({
  siteId: "star-hunter-sow",
  host: STAR_HUNTER_HOST,
  label: "星狩りの国",
  charset: "shift_jis",
  titleTag: "h5",
  turnLinkMode: "sow-cgi",
  matchesUrl: (url) => url.host === STAR_HUNTER_HOST,
});
