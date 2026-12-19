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

export const ASBNTBY_JUNALOG_HOST = "asbntby.sakura.ne.jp";

interface JunalogTurnLink {
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly url: string;
}

export function extractJunalogVillageTitle(html: string): string {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title !== null && title[1] !== undefined) {
    return htmlFragmentToText(title[1]).replace(/\s+/g, " ").trim();
  }
  return "";
}

export function parseJunalogParticipantsFromIndex(
  html: string,
  targetCharacterName: string,
): readonly string[] {
  const pinMatch = html.match(
    /<div\s+class=["']mes_base_with_pin["']>([\s\S]*?)<\/div>/i,
  );
  if (pinMatch === null || pinMatch[1] === undefined) {
    return [];
  }
  const lines = htmlFragmentToText(pinMatch[1])
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const others: string[] = [];
  const isTargetSpeaker = createCharacterMatcher(targetCharacterName);
  for (const line of lines) {
    if (
      line.startsWith("(") ||
      line.includes("参加者は以下の通りです") ||
      line.length > 40
    ) {
      continue;
    }
    const name = normalizeSpeakerLabel(line);
    if (name.length > 0 && !isTargetSpeaker(name)) {
      others.push(name);
    }
  }
  return others;
}

function collectTurnLinksByPattern(
  html: string,
  baseUrl: string,
  pattern: RegExp,
): readonly JunalogTurnLink[] {
  const seen = new Map<number, JunalogTurnLink>();
  for (const match of html.matchAll(pattern)) {
    const rawHref = match[1];
    const dayStr = match[2];
    const label = htmlFragmentToText(match[3] ?? "").trim();
    if (rawHref === undefined || dayStr === undefined) {
      continue;
    }
    const dayNumber = Number.parseInt(dayStr, 10);
    if (!Number.isSafeInteger(dayNumber) || seen.has(dayNumber)) {
      continue;
    }
    seen.set(dayNumber, {
      dayNumber,
      isPrologue: label === "プロローグ" || dayNumber === 0,
      isEpilogue: label === "エピローグ",
      url: resolveRelativeUrl(baseUrl, rawHref),
    });
  }
  return [...seen.values()].sort((a, b) => a.dayNumber - b.dayNumber);
}

export function parseJunalogPlayerTurnLinks(
  html: string,
  baseUrl: string,
): readonly JunalogTurnLink[] {
  const playerLinks = collectTurnLinksByPattern(
    html,
    baseUrl,
    /<a\s+[^>]*href=["']([^"']*player\/(\d+)_1\.html)["'][^>]*>([\s\S]*?)<\/a>/gi,
  );
  if (playerLinks.length > 0) {
    return playerLinks;
  }
  return collectTurnLinksByPattern(
    html,
    baseUrl,
    /<a\s+[^>]*href=["']([^"']*\/(\d+)_1\.html)["'][^>]*>([\s\S]*?)<\/a>/gi,
  );
}

export function parseJunalogExtraPageUrls(
  dayHtml: string,
  dayPageUrl: string,
  dayNumber: number,
): readonly string[] {
  const extraPages = new Map<number, string>();
  const re = new RegExp(
    `<a\\s+[^>]*href=["']([^"']*\\b${dayNumber}_(\\d+)\\.html)["']`,
    "gi",
  );
  for (const match of dayHtml.matchAll(re)) {
    const rawHref = match[1];
    const pageStr = match[2];
    if (rawHref === undefined || pageStr === undefined) {
      continue;
    }
    const pageNum = Number.parseInt(pageStr, 10);
    if (
      Number.isSafeInteger(pageNum) &&
      pageNum > 1 &&
      !extraPages.has(pageNum)
    ) {
      extraPages.set(
        pageNum,
        resolveRelativeUrl(dayPageUrl, decodeHtmlEntities(rawHref)),
      );
    }
  }
  return [...extraPages.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, url]) => url);
}

function mapJunalogClass(className: string): ExtractedChannel | null {
  switch (className.toLowerCase()) {
    case "mes_normal":
      return "public";
    case "mes_blood":
      return "wolf";
    case "mes_gray":
      return "monologue";
    case "mes_stone":
      return "grave";
    default:
      return null;
  }
}

export function parseJunalogDayHtml(options: {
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
  const markerRe =
    /<div\s+class=["'](mes_normal|mes_blood|mes_gray|mes_stone)["']>/gi;
  const matches = [...options.html.matchAll(markerRe)];

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    if (match === undefined || match.index === undefined) {
      continue;
    }
    const channel = mapJunalogClass(match[1] ?? "");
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
      /<div[^>]*class=["']say_name["'][^>]*>([\s\S]*?)<\/div>/i,
    );
    const bodyMatch = block.match(
      /<div[^>]*class=["']say_block["'][^>]*>([\s\S]*?)<\/div>/i,
    );
    if (
      nameMatch === null ||
      nameMatch[1] === undefined ||
      bodyMatch === null ||
      bodyMatch[1] === undefined
    ) {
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

    const content = htmlFragmentToText(bodyMatch[1]);
    if (content.length === 0) {
      continue;
    }

    const timeMatch = block.match(
      /<div[^>]*class=["']say_time["'][^>]*>([\s\S]*?)<\/div>/i,
    );
    const timestamp =
      timeMatch !== null && timeMatch[1] !== undefined
        ? htmlFragmentToText(timeMatch[1]).replace(/\s+/g, " ").trim()
        : undefined;

    speeches.push({
      villageUrl: options.villageUrl,
      siteId: "asbntby-junalog",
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

export const asbntbyJunalogAdapter: SiteLogAdapter = {
  siteId: "asbntby-junalog",
  host: `${ASBNTBY_JUNALOG_HOST}/junalog`,
  label: "人狼審問（過去ログ）",
  matchesUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      return (
        parsed.host === ASBNTBY_JUNALOG_HOST &&
        parsed.pathname.includes("/junalog/")
      );
    } catch {
      return false;
    }
  },
  async extractVillage(input) {
    const indexHtml = await input.fetchText(input.villageUrl, "euc-jp");
    const villageTitle = extractJunalogVillageTitle(indexHtml);
    const turnLinks = parseJunalogPlayerTurnLinks(indexHtml, input.villageUrl);

    const participantSet = new Set<string>(
      parseJunalogParticipantsFromIndex(indexHtml, input.targetCharacterName),
    );
    const allSpeeches: ExtractedSpeech[] = [];

    for (const turn of turnLinks) {
      const firstPageHtml = await input.fetchText(turn.url, "euc-jp");
      const firstParsed = parseJunalogDayHtml({
        html: firstPageHtml,
        villageUrl: input.villageUrl,
        dayNumber: turn.dayNumber,
        isPrologue: turn.isPrologue,
        isEpilogue: turn.isEpilogue,
        targetCharacterName: input.targetCharacterName,
        roleHint: input.roleHint,
      });
      allSpeeches.push(...firstParsed.speeches);
      for (const name of firstParsed.participants) {
        participantSet.add(name);
      }

      const extraUrls = parseJunalogExtraPageUrls(
        firstPageHtml,
        turn.url,
        turn.dayNumber,
      );
      for (const extraUrl of extraUrls) {
        let extraHtml: string;
        try {
          extraHtml = await input.fetchText(extraUrl, "euc-jp");
        } catch (err) {
          if (err instanceof Error && /\bHTTP 404\b/.test(err.message)) {
            break;
          }
          throw err;
        }
        const extraParsed = parseJunalogDayHtml({
          html: extraHtml,
          villageUrl: input.villageUrl,
          dayNumber: turn.dayNumber,
          isPrologue: turn.isPrologue,
          isEpilogue: turn.isEpilogue,
          targetCharacterName: input.targetCharacterName,
          roleHint: input.roleHint,
        });
        allSpeeches.push(...extraParsed.speeches);
        for (const name of extraParsed.participants) {
          participantSet.add(name);
        }
      }
    }

    return {
      siteId: "asbntby-junalog",
      siteHost: `${ASBNTBY_JUNALOG_HOST}/junalog`,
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
