import type { SiteLogAdapter } from "../types";
import {
  createSowSiteAdapter,
  extractSowVillageTitle,
  type ParseSowDayHtmlOptions,
  parseSowDayHtml,
  parseSowTurnLinks,
  type SowTurnLink,
} from "./sow-common";

export const ASBNTBY_SOW_HOST = "asbntby.sakura.ne.jp";

export function extractAsbntbySowVillageTitle(html: string): string {
  return extractSowVillageTitle(html, "h2");
}

export function parseAsbntbySowTurnLinks(
  html: string,
  baseUrl: string,
): readonly SowTurnLink[] {
  return parseSowTurnLinks(html, baseUrl, "query-turn");
}

export function parseAsbntbySowDayHtml(
  options: Omit<ParseSowDayHtmlOptions, "siteId" | "allowLoudText">,
) {
  return parseSowDayHtml({ ...options, siteId: "asbntby-sow" });
}

export const asbntbySowAdapter: SiteLogAdapter = createSowSiteAdapter({
  siteId: "asbntby-sow",
  host: `${ASBNTBY_SOW_HOST}/sow`,
  label: "人狼物語（asbntby SOW）",
  charset: "shift_jis",
  titleTag: "h2",
  turnLinkMode: "query-turn",
  matchesUrl: (url) =>
    url.host === ASBNTBY_SOW_HOST && url.pathname.includes("/sow/"),
});
