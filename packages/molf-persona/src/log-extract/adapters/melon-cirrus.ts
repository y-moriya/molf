import {
  decodeHtmlEntities,
  htmlFragmentToText,
  matchCharacterName,
  normalizeSpeakerLabel,
  resolveRelativeUrl,
} from "../html-utils";
import type {
  ExtractedChannel,
  ExtractedSpeech,
  ExtractedVillageLog,
  SiteLogAdapter,
} from "../types";

export const MELON_CIRRUS_HOST = "melon-cirrus.sakura.ne.jp";

interface MelonTurnLink {
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly url: string;
}

export function extractMelonCirrusVillageTitle(html: string): string {
  const h2 = html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
  if (h2 !== null && h2[1] !== undefined) {
    return htmlFragmentToText(h2[1]).replace(/\s+/g, " ").trim();
  }
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return title !== null && title[1] !== undefined
    ? htmlFragmentToText(title[1]).replace(/\s+/g, " ").trim()
    : "";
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

  for (const opt of selectMatch[1].matchAll(
    /<option[^>]*value=["'](-?\d+)["'][^>]*>([\s\S]*?)<\/option>/gi,
  )) {
    const value = opt[1];
    const label = normalizeSpeakerLabel(opt[2] ?? "");
    if (value === undefined || value === "-1" || label.length === 0) {
      continue;
    }
    if (matchCharacterName(label, targetCharacterName)) {
      matchedPno = value;
    } else {
      others.push(label);
    }
  }

  return { pno: matchedPno, otherParticipants: others };
}

function mapMelonMessageClass(className: string): ExtractedChannel | null {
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
  const speeches: ExtractedSpeech[] = [];
  const participants = new Set<string>();
  const markerRe =
    /<div\s+class=["'](mes_nom|mes_wolf|mes_think|mes_grave)["']>/gi;
  const matches = [...options.html.matchAll(markerRe)];

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    if (match === undefined || match.index === undefined) {
      continue;
    }
    const className = match[1] ?? "";
    const channel = mapMelonMessageClass(className);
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
    const rawSpeaker =
      anchorMatch !== null && anchorMatch[1] !== undefined
        ? anchorMatch[1]
        : nameMatch[1];
    const speakerName = normalizeSpeakerLabel(rawSpeaker);
    if (speakerName.length === 0) {
      continue;
    }

    if (!matchCharacterName(speakerName, options.targetCharacterName)) {
      participants.add(speakerName);
      continue;
    }

    const textMatch = block.match(
      /<p[^>]*class=["']mes_text["'][^>]*>([\s\S]*?)<\/p>/i,
    );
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
      siteId: "melon-cirrus",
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

  return {
    speeches,
    participants: [...participants],
  };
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
