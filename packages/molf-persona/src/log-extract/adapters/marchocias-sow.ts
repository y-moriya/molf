import type { SiteLogAdapter } from "../types";
import {
  createSowSiteAdapter,
  extractSowVillageTitle,
  type ParseSowDayHtmlOptions,
  parseSowDayHtml,
  parseSowTurnLinks,
  type SowTurnLink,
} from "./sow-common";

export const MARCHOCIAS_HOST = "marchocias.xsrv.jp";

export function extractMarchociasVillageTitle(html: string): string {
  return extractSowVillageTitle(html, "h2");
}

export function parseMarchociasTurnLinks(
  html: string,
  baseUrl: string,
): readonly SowTurnLink[] {
  return parseSowTurnLinks(html, baseUrl, "sow-cgi");
}

export function parseMarchociasDayHtml(
  options: Omit<ParseSowDayHtmlOptions, "siteId" | "allowLoudText">,
) {
  return parseSowDayHtml({ ...options, siteId: "marchocias-sow" });
}

export const marchociasSowAdapter: SiteLogAdapter = createSowSiteAdapter({
  siteId: "marchocias-sow",
  host: MARCHOCIAS_HOST,
  label: "月狼国（side:H / M / E）",
  charset: "shift_jis",
  titleTag: "h2",
  turnLinkMode: "sow-cgi",
  matchesUrl: (url) => url.host === MARCHOCIAS_HOST,
});
