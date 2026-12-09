import {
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

export const WOLFTEN_HOST = "wolften.gunjobiyori.com";
export const WOLFTEN2_HOST = "wolften2.gunjobiyori.com";
const EUROS_HOST = "euros.sakura.ne.jp";

const CHANNEL_BY_BODY_CLASS: Readonly<Record<string, ExtractedChannel>> = {
  say: "public",
  think: "monologue",
  whisper: "wolf",
  groan: "grave",
};

export function extractWolftenVillageTitle(html: string): string {
  const h2 = html.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
  if (h2 !== null && h2[1] !== undefined) {
    return htmlFragmentToText(h2[1]).replace(/\s+/g, " ").trim();
  }
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return title !== null && title[1] !== undefined
    ? htmlFragmentToText(title[1]).replace(/\s+/g, " ").trim()
    : "";
}

interface WolftenVillageRef {
  readonly origins: readonly string[];
  readonly villageId: string;
}

// 旧 euros.sakura.ne.jp の wolften/wolften2 URL は村番号がそのまま
// wolften.gunjobiyori.com / wolften2.gunjobiyori.com へ移行している。
export function resolveWolftenVillageRef(
  rawUrl: string,
): WolftenVillageRef | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  const bothOrigins = (primary: string): readonly string[] => [
    primary,
    primary === `https://${WOLFTEN_HOST}`
      ? `https://${WOLFTEN2_HOST}`
      : `https://${WOLFTEN_HOST}`,
  ];

  const dayPathMatch = parsed.pathname.match(/\/villages\/(\d+)\/day\d*/i);
  if (
    (parsed.host === WOLFTEN_HOST || parsed.host === WOLFTEN2_HOST) &&
    dayPathMatch !== null &&
    dayPathMatch[1] !== undefined
  ) {
    return { origins: bothOrigins(parsed.origin), villageId: dayPathMatch[1] };
  }

  if (parsed.host === EUROS_HOST) {
    const vid = parsed.searchParams.get("vid");
    if (vid === null || !/^\d+$/.test(vid)) {
      return null;
    }
    if (parsed.pathname.includes("/wolften2/")) {
      return {
        origins: bothOrigins(`https://${WOLFTEN2_HOST}`),
        villageId: vid,
      };
    }
    if (parsed.pathname.includes("/wolften/")) {
      return {
        origins: bothOrigins(`https://${WOLFTEN_HOST}`),
        villageId: vid,
      };
    }
  }

  return null;
}

export function parseWolftenDayNumbers(html: string): readonly number[] {
  const days = new Set<number>();
  for (const match of html.matchAll(/\/villages\/\d+\/day(\d+)/gi)) {
    const value = match[1] !== undefined ? Number.parseInt(match[1], 10) : NaN;
    if (Number.isSafeInteger(value) && value >= 1) {
      days.add(value);
    }
  }
  return [...days].sort((a, b) => a - b);
}

export function parseWolftenDayHtml(options: {
  readonly html: string;
  readonly villageUrl: string;
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly targetCharacterName: string;
  readonly siteId?: ExtractedSpeech["siteId"] | undefined;
  readonly roleHint?: ExtractedVillageLog["role"] | undefined;
}): {
  readonly speeches: readonly ExtractedSpeech[];
  readonly participants: readonly string[];
} {
  const speeches: ExtractedSpeech[] = [];
  const participants = new Set<string>();
  const siteId = options.siteId ?? "wolften-gunjobiyori";

  // wolften は <table class="message">、euros は <div class="message"> 内の
  // message_box テーブル。共通して発言アンカー <a name="sayN"> で区切れる。
  const anchorRe = /<a\s+name="(?:say|think|whisper|groan)-?\d+"/gi;
  const anchors = [...options.html.matchAll(anchorRe)];

  for (let i = 0; i < anchors.length; i += 1) {
    const anchor = anchors[i];
    if (anchor === undefined || anchor.index === undefined) {
      continue;
    }
    const end = anchors[i + 1]?.index ?? options.html.length;
    const block = options.html.slice(anchor.index, end);

    const bodyClassMatch = block.match(
      /class=["']mes_(say|think|whisper|groan)_body1["']/i,
    );
    const channel =
      bodyClassMatch !== null && bodyClassMatch[1] !== undefined
        ? CHANNEL_BY_BODY_CLASS[bodyClassMatch[1].toLowerCase()]
        : undefined;
    if (channel === undefined) {
      continue;
    }

    const timeMatch = block.match(
      /<span\s+class=["']time["']>([\s\S]*?)<\/span>/i,
    );
    if (timeMatch === null || timeMatch.index === undefined) {
      continue;
    }
    const header = block.slice(0, timeMatch.index);
    let speakerName = "";
    for (const anchorMatch of header.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)) {
      const candidate =
        anchorMatch[1] !== undefined
          ? normalizeSpeakerLabel(anchorMatch[1])
          : "";
      if (candidate.length > 0 && !/^\*?\d+$/.test(candidate)) {
        speakerName = candidate;
      }
    }
    if (speakerName.length === 0) {
      continue;
    }

    if (!matchCharacterName(speakerName, options.targetCharacterName)) {
      participants.add(speakerName);
      continue;
    }

    const bodyStart = block.search(
      /class=["']mes_(?:say|think|whisper|groan)_body1["']/i,
    );
    if (bodyStart < 0) {
      continue;
    }
    const afterTag = block.indexOf(">", bodyStart);
    if (afterTag < 0) {
      continue;
    }
    const bodyEndMatch = block
      .slice(afterTag + 1)
      .match(/<\/div>\s*<\/div>\s*<\/td>/);
    if (bodyEndMatch === null || bodyEndMatch.index === undefined) {
      continue;
    }
    const bodyEnd = afterTag + 1 + bodyEndMatch.index;
    const content = htmlFragmentToText(block.slice(afterTag + 1, bodyEnd));
    if (content.length === 0) {
      continue;
    }

    const timestamp =
      timeMatch[1] !== undefined
        ? htmlFragmentToText(timeMatch[1]).replace(/\s+/g, " ").trim()
        : undefined;

    speeches.push({
      villageUrl: options.villageUrl,
      siteId,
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

export const wolftenGunjobiyoriAdapter: SiteLogAdapter = {
  siteId: "wolften-gunjobiyori",
  host: WOLFTEN_HOST,
  label: "人狼天国（wolften/wolften2）",
  matchesUrl(rawUrl) {
    return resolveWolftenVillageRef(rawUrl) !== null;
  },
  async extractVillage(input) {
    const ref = resolveWolftenVillageRef(input.villageUrl);
    if (ref === null) {
      throw new Error(`Unsupported wolften village URL: ${input.villageUrl}`);
    }
    const origin = ref.origins[0] ?? `https://${WOLFTEN_HOST}`;
    const dayUrl = (day: number): string =>
      `${origin}/villages/${ref.villageId}/day${day}`;

    const firstDayHtml = await input.fetchText(dayUrl(1), "utf-8");
    const villageTitle = extractWolftenVillageTitle(firstDayHtml);
    const discovered = parseWolftenDayNumbers(firstDayHtml);
    const dayNumbers = [1, ...discovered.filter((d) => d > 1)];
    const lastDay = dayNumbers[dayNumbers.length - 1] ?? 1;

    const participantSet = new Set<string>();
    const allSpeeches: ExtractedSpeech[] = [];

    for (const day of dayNumbers) {
      const html =
        day === 1 ? firstDayHtml : await input.fetchText(dayUrl(day), "utf-8");
      const parsed = parseWolftenDayHtml({
        html,
        villageUrl: input.villageUrl,
        dayNumber: day === 1 ? 0 : day - 1,
        isPrologue: day === 1,
        isEpilogue: day === lastDay && day > 1,
        targetCharacterName: input.targetCharacterName,
        roleHint: input.roleHint,
      });
      allSpeeches.push(...parsed.speeches);
      for (const name of parsed.participants) {
        participantSet.add(name);
      }
    }

    return {
      siteId: "wolften-gunjobiyori",
      siteHost: WOLFTEN_HOST,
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
