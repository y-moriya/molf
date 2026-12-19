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
} from "../types";

export const NINJINIX_HOST = "ninjinix.x0.com";

interface NinjinixTurnLink {
  readonly order: number;
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly url: string;
}

export function resolveNinjinixCharset(
  villageUrl: string,
): "utf-8" | "shift_jis" {
  try {
    const pathname = new URL(villageUrl).pathname.toLowerCase();
    return pathname.startsWith("/wolfg/") ? "utf-8" : "shift_jis";
  } catch {
    return "shift_jis";
  }
}

export function extractNinjinixVillageTitle(html: string): string {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return title !== null && title[1] !== undefined
    ? htmlFragmentToText(title[1]).replace(/\s+/g, " ").trim()
    : "";
}

export function parseNinjinixTurnLinks(
  html: string,
  baseUrl: string,
): readonly NinjinixTurnLink[] {
  const seen = new Map<string, NinjinixTurnLink>();
  let order = 0;

  for (const match of html.matchAll(
    /<a\s+[^>]*href=["']([^"']*index\.rb\?[^"']*meslog=([^"'&]+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const rawHref = match[1];
    const meslog = match[2];
    const label = htmlFragmentToText(match[3] ?? "").trim();
    if (rawHref === undefined || meslog === undefined) {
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
    if (seen.has(meslog)) {
      continue;
    }
    const isPrologue =
      label === "プロローグ" || /_ready(?:_\d+)?$/.test(meslog);
    const isEpilogue =
      label === "エピローグ" || /_party(?:_\d+)?$/.test(meslog);
    const dayMatch = label.match(/^(\d+)日目$/);
    const progressNum = meslog.match(/_progress_(\d+)$/);
    const meslogNum = meslog.match(/^(\d+)_/);
    const dayNumber = isPrologue
      ? 0
      : dayMatch !== null && dayMatch[1] !== undefined
        ? Number.parseInt(dayMatch[1], 10)
        : isEpilogue
          ? order
          : progressNum !== null && progressNum[1] !== undefined
            ? Number.parseInt(progressNum[1], 10) + 1
            : meslogNum !== null && meslogNum[1] !== undefined
              ? Number.parseInt(meslogNum[1], 10) + 1
              : order;

    seen.set(meslog, {
      order,
      dayNumber,
      isPrologue,
      isEpilogue,
      url: resolveRelativeUrl(baseUrl, decodedHref),
    });
    order += 1;
  }

  return [...seen.values()].sort((a, b) => a.order - b.order);
}

function mapNinjinixBodyClass(bodyKind: string): ExtractedChannel | null {
  switch (bodyKind.toLowerCase()) {
    case "say":
      return "public";
    case "whisper":
      return "wolf";
    case "think":
      return "monologue";
    case "groan":
      return "grave";
    default:
      return null;
  }
}

export function parseNinjinixDayHtml(options: {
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
  const isTargetSpeaker = createCharacterMatcher(options.targetCharacterName);
  const markerRe = /<div\s+class=["']message\b[^"']*["']>/gi;
  const matches = [...options.html.matchAll(markerRe)];

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    if (match === undefined || match.index === undefined) {
      continue;
    }
    const start = match.index;
    const nextStart = matches[i + 1]?.index ?? options.html.length;
    const block = options.html.slice(
      start,
      Math.min(nextStart, start + 12_000),
    );

    const nameMatch =
      block.match(/<a[^>]*class=["']ch_name["'][^>]*>([\s\S]*?)<\/a>/i) ??
      block.match(/<a[^>]*name=["']mes\d+["'][^>]*>([\s\S]*?)<\/a>/i);
    if (nameMatch === null || nameMatch[1] === undefined) {
      continue;
    }
    const speakerName = normalizeSpeakerLabel(nameMatch[1]);
    if (speakerName.length === 0) {
      continue;
    }

    if (!isTargetSpeaker(speakerName)) {
      participants.add(speakerName);
      continue;
    }

    const bodyMatch = block.match(
      /<div\s+class=["']mes_(say|whisper|think|groan)_body1["']>([\s\S]*?)<\/div>/i,
    );
    if (
      bodyMatch === null ||
      bodyMatch[1] === undefined ||
      bodyMatch[2] === undefined
    ) {
      continue;
    }
    const channel = mapNinjinixBodyClass(bodyMatch[1]);
    if (channel === null) {
      continue;
    }
    const content = htmlFragmentToText(bodyMatch[2]);
    if (content.length === 0) {
      continue;
    }

    const timeMatch = block.match(
      /<span[^>]*class=["']time["'][^>]*>([\s\S]*?)<\/span>/i,
    );
    const timestamp =
      timeMatch !== null && timeMatch[1] !== undefined
        ? htmlFragmentToText(timeMatch[1]).replace(/\s+/g, " ").trim()
        : undefined;

    speeches.push({
      villageUrl: options.villageUrl,
      siteId: "ninjinix-bbs",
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

export const ninjinixBbsAdapter: SiteLogAdapter = {
  siteId: "ninjinix-bbs",
  host: NINJINIX_HOST,
  label: "人狼BBS（G / F / D / Z / 0 / 旧）",
  matchesUrl(rawUrl) {
    try {
      return new URL(rawUrl).host === NINJINIX_HOST;
    } catch {
      return false;
    }
  },
  async extractVillage(input) {
    const charset = resolveNinjinixCharset(input.villageUrl);
    const topHtml = await input.fetchText(input.villageUrl, charset);
    const villageTitle = extractNinjinixVillageTitle(topHtml);
    const turnLinks = parseNinjinixTurnLinks(topHtml, input.villageUrl);

    const participantSet = new Set<string>();
    const allSpeeches: ExtractedSpeech[] = [];

    for (const turn of turnLinks) {
      const dayHtml = await input.fetchText(turn.url, charset);
      const parsed = parseNinjinixDayHtml({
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

    return {
      siteId: "ninjinix-bbs",
      siteHost: NINJINIX_HOST,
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
