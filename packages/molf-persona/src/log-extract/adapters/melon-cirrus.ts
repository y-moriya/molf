import {
  createCharacterMatcher,
  decodeHtmlEntities,
  htmlFragmentToText,
  normalizeSpeakerLabel,
  resolveRelativeUrl,
} from "../html-utils";
import type {
  ExtractedSpeech,
  ExtractedVillageLog,
  SiteLogAdapter,
} from "../types";
import { extractSowVillageTitle, parseSowDayHtml } from "./sow-common";

export const MELON_CIRRUS_HOST = "melon-cirrus.sakura.ne.jp";

interface MelonTurnLink {
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly url: string;
}

export function extractMelonCirrusVillageTitle(html: string): string {
  return extractSowVillageTitle(html, "h2");
}

export function parseMelonCirrusTurnLinks(
  html: string,
  baseUrl: string,
): readonly MelonTurnLink[] {
  const seen = new Map<number, MelonTurnLink>();
  for (const match of html.matchAll(
    /<a\s+[^>]*href=["']([^"']*sow\.cgi\?[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const rawHref = match[1];
    const label = htmlFragmentToText(match[2] ?? "").trim();
    if (rawHref === undefined) {
      continue;
    }
    const decodedHref = decodeHtmlEntities(rawHref);
    const tMatch = decodedHref.match(/[?&]t=(\d+)/i);
    if (tMatch === null || tMatch[1] === undefined) {
      continue;
    }
    if (
      label !== "プロローグ" &&
      label !== "エピローグ" &&
      !/^\d+日目$/.test(label)
    ) {
      continue;
    }
    const dayNumber = Number.parseInt(tMatch[1], 10);
    if (!Number.isSafeInteger(dayNumber) || seen.has(dayNumber)) {
      continue;
    }
    const fullUrl = new URL(resolveRelativeUrl(baseUrl, decodedHref));
    fullUrl.searchParams.delete("mv");
    fullUrl.searchParams.delete("n");
    fullUrl.searchParams.set("ra", "on");
    fullUrl.searchParams.set("m", "a");
    seen.set(dayNumber, {
      dayNumber,
      isPrologue: label === "プロローグ",
      isEpilogue: label === "エピローグ",
      url: fullUrl.toString(),
    });
  }
  return [...seen.values()].sort((a, b) => a.dayNumber - b.dayNumber);
}

export function findMelonCirrusPnoAndParticipants(
  html: string,
  targetCharacterName: string,
): {
  readonly pno: string | null;
  readonly otherParticipants: readonly string[];
} {
  const selectMatch = html.match(
    /<select[^>]*id=["']pno["'][^>]*>([\s\S]*?)<\/select>/i,
  );
  if (selectMatch === null || selectMatch[1] === undefined) {
    return { pno: null, otherParticipants: [] };
  }

  let matchedPno: string | null = null;
  const others: string[] = [];
  const isTargetSpeaker = createCharacterMatcher(targetCharacterName);

  for (const opt of selectMatch[1].matchAll(
    /<option[^>]*value=["'](-?\d+)["'][^>]*>([\s\S]*?)<\/option>/gi,
  )) {
    const value = opt[1];
    const label = normalizeSpeakerLabel(opt[2] ?? "");
    if (value === undefined || value === "-1" || label.length === 0) {
      continue;
    }
    if (isTargetSpeaker(label)) {
      matchedPno = value;
    } else {
      others.push(label);
    }
  }

  return { pno: matchedPno, otherParticipants: others };
}

export function parseMelonCirrusDayHtml(options: {
  readonly html: string;
  readonly villageUrl: string;
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly targetCharacterName: string;
  readonly roleHint?: ExtractedVillageLog["role"] | undefined;
}): {
  readonly speeches: readonly ExtractedSpeech[];
  readonly participants: readonly string[];
} {
  return parseSowDayHtml({ ...options, siteId: "melon-cirrus" });
}

export const melonCirrusAdapter: SiteLogAdapter = {
  siteId: "melon-cirrus",
  host: MELON_CIRRUS_HOST,
  label: "人狼物語（瓜科国）",
  matchesUrl(rawUrl) {
    try {
      return new URL(rawUrl).host === MELON_CIRRUS_HOST;
    } catch {
      return false;
    }
  },
  async extractVillage(input) {
    const topHtml = await input.fetchText(input.villageUrl, "shift_jis");
    const villageTitle = extractMelonCirrusVillageTitle(topHtml);
    const turnLinks = parseMelonCirrusTurnLinks(topHtml, input.villageUrl);
    const initialLookup = findMelonCirrusPnoAndParticipants(
      topHtml,
      input.targetCharacterName,
    );
    let resolvedPno = initialLookup.pno;

    const participantSet = new Set<string>(initialLookup.otherParticipants);
    const allSpeeches: ExtractedSpeech[] = [];

    if (turnLinks.length === 0) {
      const parsed = parseMelonCirrusDayHtml({
        html: topHtml,
        villageUrl: input.villageUrl,
        dayNumber: 0,
        isPrologue: true,
        isEpilogue: false,
        targetCharacterName: input.targetCharacterName,
        roleHint: input.roleHint,
      });
      allSpeeches.push(...parsed.speeches);
      for (const name of parsed.participants) {
        participantSet.add(name);
      }
    } else {
      for (const turn of turnLinks) {
        const turnUrl = new URL(turn.url);
        if (resolvedPno !== null) {
          turnUrl.searchParams.set("pno", resolvedPno);
        }
        const dayHtml = await input.fetchText(turnUrl.toString(), "shift_jis");
        if (resolvedPno === null || participantSet.size === 0) {
          const fromDay = findMelonCirrusPnoAndParticipants(
            dayHtml,
            input.targetCharacterName,
          );
          if (resolvedPno === null) {
            resolvedPno = fromDay.pno;
          }
          for (const name of fromDay.otherParticipants) {
            participantSet.add(name);
          }
        }
        const parsed = parseMelonCirrusDayHtml({
          html: dayHtml,
          villageUrl: input.villageUrl,
          dayNumber: turn.dayNumber,
          isPrologue: turn.isPrologue,
          isEpilogue: turn.isEpilogue,
          targetCharacterName: input.targetCharacterName,
          roleHint: input.roleHint,
        });
        allSpeeches.push(...parsed.speeches);
        for (const name of parsed.participants) {
          participantSet.add(name);
        }
      }
    }

    return {
      siteId: "melon-cirrus",
      siteHost: MELON_CIRRUS_HOST,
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
