import {
  htmlFragmentToText,
  matchCharacterName,
  normalizeJapaneseRole,
  normalizeSpeakerLabel,
} from "../html-utils";
import type {
  ExtractedChannel,
  ExtractedSpeech,
  ExtractedVillageLog,
  SiteLogAdapter,
} from "../types";
import { parseWolftenDayNumbers } from "./wolften-gunjobiyori";

export const SGNEW_HOST = "sg-new.gunjobiyori.com";

const CHANNEL_BY_MSG_CODE: Readonly<Record<string, ExtractedChannel>> = {
  SAY: "public",
  WLF: "wolf",
  PRI: "monologue",
  RIP: "grave",
};

export function extractSgNewVillageTitle(html: string): string {
  const titleDiv = html.match(/<div\s+class="TITLE1">([\s\S]*?)<\/div>/i);
  if (titleDiv !== null && titleDiv[1] !== undefined) {
    return htmlFragmentToText(titleDiv[1]).replace(/\s+/g, " ").trim();
  }
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return title !== null && title[1] !== undefined
    ? htmlFragmentToText(title[1]).replace(/\s+/g, " ").trim()
    : "";
}

interface SgNewVillageRef {
  readonly villageId: string;
}

export function resolveSgNewVillageRef(rawUrl: string): SgNewVillageRef | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.host !== SGNEW_HOST) {
    return null;
  }
  const dayPathMatch = parsed.pathname.match(/\/villages\/(\d+)/i);
  return dayPathMatch !== null && dayPathMatch[1] !== undefined
    ? { villageId: dayPathMatch[1] }
    : null;
}

// 牛村（sg-new）の発言は <div class="DEF"> の見出しと MSG_{種別}2 本文で構成される。
export function parseSgNewDayHtml(options: {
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

  const anchorRe = /<div\s+class="DEF">/gi;
  const anchors = [...options.html.matchAll(anchorRe)];

  for (let i = 0; i < anchors.length; i += 1) {
    const anchor = anchors[i];
    if (anchor === undefined || anchor.index === undefined) {
      continue;
    }
    const end = anchors[i + 1]?.index ?? options.html.length;
    const segment = options.html.slice(anchor.index, end);

    const codeMatch = segment.match(/class="MSG_(SAY|WLF|PRI|RIP)1"/i);
    if (codeMatch === null || codeMatch[1] === undefined) {
      continue;
    }
    const channel = CHANNEL_BY_MSG_CODE[codeMatch[1].toUpperCase()];
    if (channel === undefined) {
      continue;
    }

    const timeMatch = segment.match(
      /<span[^>]*>(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2})<\/span>/i,
    );
    if (timeMatch === null || timeMatch.index === undefined) {
      continue;
    }
    const rawHeader = htmlFragmentToText(segment.slice(0, timeMatch.index))
      .replace(/^◆\s*/u, "")
      .trim();
    const headerMatch = rawHeader.match(
      /^(.+?)(?:（([^）]*)）|\(([^)]*)\))?\s*$/u,
    );
    const speakerName = normalizeSpeakerLabel(headerMatch?.[1] ?? rawHeader);
    const speakerUserId = (headerMatch?.[2] ?? headerMatch?.[3] ?? "").trim();
    if (speakerName.length === 0) {
      continue;
    }

    // sg-new ではキャラクター表示名が記録ページと一致しないことがあるため、
    // 見出しのユーザーIDでも対象プレイヤーに一致させる
    const isTarget =
      matchCharacterName(speakerName, options.targetCharacterName) ||
      (speakerUserId.length > 0 &&
        speakerUserId === options.targetCharacterName);
    if (!isTarget) {
      participants.add(speakerName);
      continue;
    }

    const bodyMatch = segment.match(
      new RegExp(
        `class="MSG_${codeMatch[1].toUpperCase()}2"[^>]*>([\\s\\S]*?)<\\/div><\\/div>`,
        "i",
      ),
    );
    if (bodyMatch === null || bodyMatch[1] === undefined) {
      continue;
    }
    const content = htmlFragmentToText(bodyMatch[1]);
    if (content.length === 0) {
      continue;
    }

    const timestamp =
      timeMatch[1] !== undefined
        ? timeMatch[1].replace(/\s+/g, " ").trim()
        : undefined;

    speeches.push({
      villageUrl: options.villageUrl,
      siteId: "sgnew-gunjobiyori",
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

// 参加者一覧（MEM_DAT）からユーザーID・表示名に対応する役職を引く。
// 記録ページの役職表示とログ実物が食い違う村があるため、ログ側を正とする。
export function extractSgNewRoleForTarget(
  html: string,
  target: string,
): ExtractedVillageLog["role"] {
  const memberRe =
    /<b>([^<]+)<\/b><br>ID：<a href='\/users\/([^']+)'[^>]*>[^<]*<\/a><br>\[([^\]]+)\]/g;
  for (const match of html.matchAll(memberRe)) {
    const displayName = match[1] ?? "";
    const userId = match[2] ?? "";
    if (userId === target || displayName === target) {
      const rawRole = (match[3] ?? "").replace(/[\s\u3000]+/g, "");
      return normalizeJapaneseRole(rawRole);
    }
  }
  return null;
}

export const sgnewGunjobiyoriAdapter: SiteLogAdapter = {
  siteId: "sgnew-gunjobiyori",
  host: SGNEW_HOST,
  label: "牛村（sg-new）",
  matchesUrl(rawUrl) {
    return resolveSgNewVillageRef(rawUrl) !== null;
  },
  async extractVillage(input) {
    const ref = resolveSgNewVillageRef(input.villageUrl);
    if (ref === null) {
      throw new Error(`Unsupported sg-new village URL: ${input.villageUrl}`);
    }
    const origin = `https://${SGNEW_HOST}`;
    const dayUrl = (day: number): string =>
      `${origin}/villages/${ref.villageId}/day${day}`;

    const firstDayHtml = await input.fetchText(dayUrl(1), "utf-8");
    const villageTitle = extractSgNewVillageTitle(firstDayHtml);
    const roleHint =
      extractSgNewRoleForTarget(firstDayHtml, input.targetCharacterName) ??
      input.roleHint;
    const discovered = parseWolftenDayNumbers(firstDayHtml);
    const dayNumbers = [1, ...discovered.filter((d) => d > 1)];
    const lastDay = dayNumbers[dayNumbers.length - 1] ?? 1;

    const participantSet = new Set<string>();
    const allSpeeches: ExtractedSpeech[] = [];

    for (const day of dayNumbers) {
      const html =
        day === 1 ? firstDayHtml : await input.fetchText(dayUrl(day), "utf-8");
      const parsed = parseSgNewDayHtml({
        html,
        villageUrl: input.villageUrl,
        dayNumber: day === 1 ? 0 : day - 1,
        isPrologue: day === 1,
        isEpilogue: day === lastDay && day > 1,
        targetCharacterName: input.targetCharacterName,
        roleHint,
      });
      allSpeeches.push(...parsed.speeches);
      for (const name of parsed.participants) {
        participantSet.add(name);
      }
    }

    return {
      siteId: "sgnew-gunjobiyori",
      siteHost: SGNEW_HOST,
      villageUrl: input.villageUrl,
      villageTitle,
      targetCharacterName: input.targetCharacterName,
      targetPlayerId: input.targetPlayerId,
      role: roleHint ?? null,
      otherParticipantNames: [...participantSet],
      fetchedAt: input.fetchedAt ?? new Date().toISOString(),
      speeches: allSpeeches,
    };
  },
};
