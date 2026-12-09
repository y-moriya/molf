import {
  decodeHtmlEntities,
  htmlFragmentToText,
  matchCharacterName,
  normalizeSpeakerLabel,
} from "../html-utils";
import type {
  ExtractedChannel,
  ExtractedSpeech,
  ExtractedVillageLog,
  SiteLogAdapter,
} from "../types";

export const REAL_SOW_HOST = "real.gunjobiyori.com";

interface RealSowTurnLink {
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly url: string;
}

export function extractRealSowVillageTitle(html: string): string {
  const h2 = html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
  if (h2 !== null && h2[1] !== undefined) {
    return htmlFragmentToText(h2[1]).replace(/\s+/g, " ").trim();
  }
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return title !== null && title[1] !== undefined
    ? htmlFragmentToText(title[1]).replace(/\s+/g, " ").trim()
    : "";
}

// リア充国は /villages/{vid}/day{N} リンクでターンを案内する。
// 実績のある sow.cgi?mode=all&vid=&turn=&rowall=on 形式で取得する。
export function parseRealSowTurnLinks(
  html: string,
  baseUrl: string,
): readonly RealSowTurnLink[] {
  const seen = new Map<number, RealSowTurnLink>();
  for (const match of html.matchAll(
    /<a\s+[^>]*href=["']([^"']*\/villages\/\d+\/day\d+[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
  )) {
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
    const dayMatch = decodedHref.match(/\/villages\/(\d+)\/day(\d+)/i);
    if (
      dayMatch === null ||
      dayMatch[1] === undefined ||
      dayMatch[2] === undefined
    ) {
      continue;
    }
    const dayNumber = Number.parseInt(dayMatch[2], 10);
    if (!Number.isSafeInteger(dayNumber) || seen.has(dayNumber)) {
      continue;
    }
    const url = new URL(baseUrl);
    url.pathname = "/sow.cgi";
    url.search = "";
    url.searchParams.set("mode", "all");
    url.searchParams.set("vid", dayMatch[1]);
    url.searchParams.set("turn", String(dayNumber));
    url.searchParams.set("rowall", "on");
    seen.set(dayNumber, {
      dayNumber,
      isPrologue: label === "プロローグ",
      isEpilogue: label === "エピローグ",
      url: url.toString(),
    });
  }
  return [...seen.values()].sort((a, b) => a.dayNumber - b.dayNumber);
}

function mapRealSowClass(className: string): ExtractedChannel | null {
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

export function parseRealSowDayHtml(options: {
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
    const channel = mapRealSowClass(match[1] ?? "");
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

    if (!matchCharacterName(speakerName, options.targetCharacterName)) {
      participants.add(speakerName);
      continue;
    }

    const textMatch = block.match(
      /<p[^>]*class=["']mes_text(?:_loud)?["'][^>]*>([\s\S]*?)<\/p>/i,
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
      siteId: "real-sow",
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

export const realSowAdapter: SiteLogAdapter = {
  siteId: "real-sow",
  host: REAL_SOW_HOST,
  label: "人狼物語（リア充国）",
  matchesUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      return (
        parsed.host === REAL_SOW_HOST && parsed.pathname.includes("sow.cgi")
      );
    } catch {
      return false;
    }
  },
  async extractVillage(input) {
    const topHtml = await input.fetchText(input.villageUrl, "utf-8");
    const villageTitle = extractRealSowVillageTitle(topHtml);
    const turnLinks = parseRealSowTurnLinks(topHtml, input.villageUrl);

    const participantSet = new Set<string>();
    const allSpeeches: ExtractedSpeech[] = [];

    if (turnLinks.length === 0) {
      const parsed = parseRealSowDayHtml({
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
        const dayHtml = await input.fetchText(turn.url, "utf-8");
        const parsed = parseRealSowDayHtml({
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
      siteId: "real-sow",
      siteHost: REAL_SOW_HOST,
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
