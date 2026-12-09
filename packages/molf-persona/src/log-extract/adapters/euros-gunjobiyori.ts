import type {
  ExtractedSpeech,
  ExtractedVillageLog,
  SiteLogAdapter,
} from "../types";
import {
  extractWolftenVillageTitle,
  parseWolftenDayHtml,
  parseWolftenDayNumbers,
} from "./wolften-gunjobiyori";

export const EUROS_HOST = "euros.gunjobiyori.com";
const EUROS_SAKURA_HOST = "euros.sakura.ne.jp";
const EURO_NACHT_HOST = "euro.nacht.jp";

interface EurosVillageRef {
  readonly villageId: string;
}

// 人狼欧州の長期ログは euro.nacht.jp/long/log_{N}_*.html から
// euros.gunjobiyori.com/villages/{N} へ移行している（村番号が対応する）。
// 旧 euros.sakura.ne.jp/sow/sow.cgi?vid={N} も同番号として試行するが、
// 移行されていない村は 404 になるため抽出側でスキップされる。
export function resolveEurosVillageRef(rawUrl: string): EurosVillageRef | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.host === EUROS_HOST) {
    const dayPathMatch = parsed.pathname.match(/\/villages\/(\d+)/i);
    return dayPathMatch !== null && dayPathMatch[1] !== undefined
      ? { villageId: dayPathMatch[1] }
      : null;
  }

  if (parsed.host === EURO_NACHT_HOST) {
    const logMatch = parsed.pathname.match(/\/long\/log_(\d+)_/i);
    return logMatch !== null && logMatch[1] !== undefined
      ? { villageId: logMatch[1] }
      : null;
  }

  if (parsed.host === EUROS_SAKURA_HOST && parsed.pathname.includes("/sow/")) {
    const vid = parsed.searchParams.get("vid");
    return vid !== null && /^\d+$/.test(vid) ? { villageId: vid } : null;
  }

  return null;
}

export const eurosGunjobiyoriAdapter: SiteLogAdapter = {
  siteId: "euros-gunjobiyori",
  host: EUROS_HOST,
  label: "人狼欧州（euros）",
  matchesUrl(rawUrl) {
    return resolveEurosVillageRef(rawUrl) !== null;
  },
  async extractVillage(input) {
    const ref = resolveEurosVillageRef(input.villageUrl);
    if (ref === null) {
      throw new Error(`Unsupported euros village URL: ${input.villageUrl}`);
    }
    const origin = `https://${EUROS_HOST}`;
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
        siteId: "euros-gunjobiyori",
        roleHint: input.roleHint,
      });
      allSpeeches.push(...parsed.speeches);
      for (const name of parsed.participants) {
        participantSet.add(name);
      }
    }

    const log: ExtractedVillageLog = {
      siteId: "euros-gunjobiyori",
      siteHost: EUROS_HOST,
      villageUrl: input.villageUrl,
      villageTitle,
      targetCharacterName: input.targetCharacterName,
      targetPlayerId: input.targetPlayerId,
      role: input.roleHint ?? null,
      otherParticipantNames: [...participantSet],
      fetchedAt: input.fetchedAt ?? new Date().toISOString(),
      speeches: allSpeeches,
    };
    return log;
  },
};
