import {
  createCharacterMatcher,
  decodeHtmlEntities,
  htmlFragmentToText,
  normalizeSpeakerLabel,
  resolveRelativeUrl,
} from "../html-utils";
import type {
  ExtractedChannel,
  ExtractedSpeech,
  ExtractedVillageLog,
  SiteLogAdapter,
  SupportedSiteId,
} from "../types";

export interface SowTurnLink {
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly url: string;
}

export type SowTitleTag = "h2" | "h5";

export type SowTurnLinkMode = "sow-cgi" | "query-turn" | "villages-day";

export interface ParseSowDayHtmlOptions {
  readonly html: string;
  readonly siteId: SupportedSiteId;
  readonly villageUrl: string;
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly targetCharacterName: string;
  readonly roleHint?: ExtractedVillageLog["role"] | undefined;
  readonly allowLoudText?: boolean | undefined;
}

export interface SowAdapterConfig {
  readonly siteId: SupportedSiteId;
  readonly host: string;
  readonly label: string;
  readonly charset: "utf-8" | "shift_jis" | "euc-jp";
  readonly titleTag?: SowTitleTag | undefined;
  readonly turnLinkMode?: SowTurnLinkMode | undefined;
  readonly allowLoudText?: boolean | undefined;
  readonly matchesUrl: (url: URL) => boolean;
}

const TURN_LINK_HREF_PATTERNS: Readonly<Record<SowTurnLinkMode, RegExp>> = {
  "sow-cgi":
    /<a\s+[^>]*href=["']([^"']*sow\.cgi\?[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
  "query-turn":
    /<a\s+[^>]*href=["']([^"']*\?[^"']*turn=\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
  "villages-day":
    /<a\s+[^>]*href=["']([^"']*\/villages\/\d+\/day\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
};

const TITLE_HEADING_PATTERNS: Readonly<Record<SowTitleTag, RegExp>> = {
  h2: /<h2[^>]*>([\s\S]*?)<\/h2>/i,
  h5: /<h5[^>]*>([\s\S]*?)<\/h5>/i,
};

export function extractSowVillageTitle(
  html: string,
  titleTag: SowTitleTag = "h2",
): string {
  const heading = html.match(TITLE_HEADING_PATTERNS[titleTag]);
  if (heading !== null && heading[1] !== undefined) {
    return htmlFragmentToText(heading[1]).replace(/\s+/g, " ").trim();
  }
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return title !== null && title[1] !== undefined
    ? htmlFragmentToText(title[1]).replace(/\s+/g, " ").trim()
    : "";
}

function resolveTurnLinkUrl(
  decodedHref: string,
  baseUrl: string,
  mode: SowTurnLinkMode,
): { readonly dayNumber: number; readonly url: string } | null {
  if (mode === "villages-day") {
    const dayMatch = decodedHref.match(/\/villages\/(\d+)\/day(\d+)/i);
    if (
      dayMatch === null ||
      dayMatch[1] === undefined ||
      dayMatch[2] === undefined
    ) {
      return null;
    }
    const dayNumber = Number.parseInt(dayMatch[2], 10);
    if (!Number.isSafeInteger(dayNumber)) {
      return null;
    }
    const url = new URL(baseUrl);
    url.pathname = "/sow.cgi";
    url.search = "";
    url.searchParams.set("mode", "all");
    url.searchParams.set("vid", dayMatch[1]);
    url.searchParams.set("turn", String(dayNumber));
    url.searchParams.set("rowall", "on");
    return { dayNumber, url: url.toString() };
  }

  const turnMatch = decodedHref.match(/[?&]turn=(\d+)/i);
  if (turnMatch === null || turnMatch[1] === undefined) {
    return null;
  }
  const dayNumber = Number.parseInt(turnMatch[1], 10);
  if (!Number.isSafeInteger(dayNumber)) {
    return null;
  }
  const fullUrl = new URL(resolveRelativeUrl(baseUrl, decodedHref));
  fullUrl.searchParams.set("mode", "all");
  fullUrl.searchParams.set("rowall", "on");
  return { dayNumber, url: fullUrl.toString() };
}

export function parseSowTurnLinks(
  html: string,
  baseUrl: string,
  mode: SowTurnLinkMode = "sow-cgi",
): readonly SowTurnLink[] {
  const seen = new Map<number, SowTurnLink>();
  for (const match of html.matchAll(TURN_LINK_HREF_PATTERNS[mode])) {
    const rawHref = match[1];
    const label = htmlFragmentToText(match[2] ?? "").trim();
    if (rawHref === undefined) {
      continue;
    }
    if (
      label !== "プロローグ" &&
      label !== "エピローグ" &&
      !/^\d+日目$/.test(label)
    ) {
      continue;
    }
    const decodedHref = decodeHtmlEntities(rawHref);
    const resolved = resolveTurnLinkUrl(decodedHref, baseUrl, mode);
    if (resolved === null || seen.has(resolved.dayNumber)) {
      continue;
    }
    seen.set(resolved.dayNumber, {
      dayNumber: resolved.dayNumber,
      isPrologue: label === "プロローグ",
      isEpilogue: label === "エピローグ",
      url: resolved.url,
    });
  }
  return [...seen.values()].sort((a, b) => a.dayNumber - b.dayNumber);
}

function mapSowMessageClass(className: string): ExtractedChannel | null {
  switch (className.toLowerCase()) {
    case "mes_nom":
      return "public";
    case "mes_wolf":
      return "wolf";
    case "mes_think":
      return "monologue";
    case "mes_grave":
      return "grave";
    default:
      return null;
  }
}

export function parseSowDayHtml(options: ParseSowDayHtmlOptions): {
  readonly speeches: readonly ExtractedSpeech[];
  readonly participants: readonly string[];
} {
  const speeches: ExtractedSpeech[] = [];
  const participants = new Set<string>();
  const markerRe =
    /<div\s+class=["'](mes_nom|mes_wolf|mes_think|mes_grave)["']>/gi;
  const matches = [...options.html.matchAll(markerRe)];
  const textRe = options.allowLoudText
    ? /<p[^>]*class=["']mes_text(?:_loud)?["'][^>]*>([\s\S]*?)<\/p>/i
    : /<p[^>]*class=["']mes_text["'][^>]*>([\s\S]*?)<\/p>/i;
  const isTargetSpeaker = createCharacterMatcher(options.targetCharacterName);

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    if (match === undefined || match.index === undefined) {
      continue;
    }
    const channel = mapSowMessageClass(match[1] ?? "");
    if (channel === null) {
      continue;
    }
    const start = match.index;
    const nextStart = matches[i + 1]?.index ?? options.html.length;
    const block = options.html.slice(
      start,
      Math.min(nextStart, start + 12_000),
    );

    const nameMatch = block.match(
      /<h3[^>]*class=["']mesname["'][^>]*>([\s\S]*?)<\/h3>/i,
    );
    if (nameMatch === null || nameMatch[1] === undefined) {
      continue;
    }
    const anchorMatch = nameMatch[1].match(/<a[^>]*>([\s\S]*?)<\/a>/i);
    const speakerName = normalizeSpeakerLabel(
      anchorMatch !== null && anchorMatch[1] !== undefined
        ? anchorMatch[1]
        : nameMatch[1],
    );
    if (speakerName.length === 0) {
      continue;
    }

    if (!isTargetSpeaker(speakerName)) {
      participants.add(speakerName);
      continue;
    }

    const textMatch = block.match(textRe);
    if (textMatch === null || textMatch[1] === undefined) {
      continue;
    }
    const content = htmlFragmentToText(textMatch[1]);
    if (content.length === 0) {
      continue;
    }

    const dateMatch = block.match(
      /<div[^>]*class=["']mes_date["'][^>]*>([\s\S]*?)<\/div>/i,
    );
    const timestamp =
      dateMatch !== null && dateMatch[1] !== undefined
        ? htmlFragmentToText(dateMatch[1]).replace(/\s+/g, " ").trim()
        : undefined;

    speeches.push({
      villageUrl: options.villageUrl,
      siteId: options.siteId,
      dayNumber: options.dayNumber,
      isPrologue: options.isPrologue,
      isEpilogue: options.isEpilogue,
      channel,
      speakerName,
      content,
      ...(timestamp !== undefined && timestamp.length > 0 ? { timestamp } : {}),
      ...(options.roleHint !== undefined ? { roleHint: options.roleHint } : {}),
    });
  }

  return { speeches, participants: [...participants] };
}

export function createSowSiteAdapter(config: SowAdapterConfig): SiteLogAdapter {
  const titleTag = config.titleTag ?? "h2";
  const turnLinkMode = config.turnLinkMode ?? "sow-cgi";

  return {
    siteId: config.siteId,
    host: config.host,
    label: config.label,
    matchesUrl(rawUrl) {
      try {
        return config.matchesUrl(new URL(rawUrl));
      } catch {
        return false;
      }
    },
    async extractVillage(input) {
      const topHtml = await input.fetchText(input.villageUrl, config.charset);
      const villageTitle = extractSowVillageTitle(topHtml, titleTag);
      const turnLinks = parseSowTurnLinks(
        topHtml,
        input.villageUrl,
        turnLinkMode,
      );

      const participantSet = new Set<string>();
      const allSpeeches: ExtractedSpeech[] = [];

      const collectTurn = (
        html: string,
        dayNumber: number,
        isPrologue: boolean,
        isEpilogue: boolean,
      ): void => {
        const parsed = parseSowDayHtml({
          html,
          siteId: config.siteId,
          villageUrl: input.villageUrl,
          dayNumber,
          isPrologue,
          isEpilogue,
          targetCharacterName: input.targetCharacterName,
          roleHint: input.roleHint,
          allowLoudText: config.allowLoudText,
        });
        allSpeeches.push(...parsed.speeches);
        for (const name of parsed.participants) {
          participantSet.add(name);
        }
      };

      if (turnLinks.length === 0) {
        collectTurn(topHtml, 0, true, false);
      } else {
        for (const turn of turnLinks) {
          const dayHtml = await input.fetchText(turn.url, config.charset);
          collectTurn(
            dayHtml,
            turn.dayNumber,
            turn.isPrologue,
            turn.isEpilogue,
          );
        }
      }

      return {
        siteId: config.siteId,
        siteHost: config.host,
        villageUrl: input.villageUrl,
        villageTitle,
        targetCharacterName: input.targetCharacterName,
        targetPlayerId: input.targetPlayerId,
        role: input.roleHint ?? null,
        otherParticipantNames: [...participantSet],
        fetchedAt: input.fetchedAt ?? new Date().toISOString(),
        speeches: allSpeeches,
      };
    },
  };
}
