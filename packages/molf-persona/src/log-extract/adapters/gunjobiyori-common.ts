import type {
  ExtractedSpeech,
  ExtractedVillageLog,
  ExtractVillageInput,
  SupportedSiteId,
} from "../types";

export interface GunjobiyoriDayParseInput {
  readonly html: string;
  readonly villageUrl: string;
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly targetCharacterName: string;
  readonly roleHint?: ExtractedVillageLog["role"] | undefined;
}

export interface GunjobiyoriDayParseResult {
  readonly speeches: readonly ExtractedSpeech[];
  readonly participants: readonly string[];
}

export interface ExtractGunjobiyoriVillageOptions {
  readonly input: ExtractVillageInput;
  readonly siteId: SupportedSiteId;
  readonly siteHost: string;
  readonly origin: string;
  readonly villageId: string;
  readonly extractTitle: (firstDayHtml: string) => string;
  readonly parseDayNumbers: (firstDayHtml: string) => readonly number[];
  readonly parseDayHtml: (
    options: GunjobiyoriDayParseInput,
  ) => GunjobiyoriDayParseResult;
  readonly resolveRoleHint?: (
    firstDayHtml: string,
  ) => ExtractedVillageLog["role"];
}

export async function extractGunjobiyoriVillage(
  options: ExtractGunjobiyoriVillageOptions,
): Promise<ExtractedVillageLog> {
  const { input } = options;
  const dayUrl = (day: number): string =>
    `${options.origin}/villages/${options.villageId}/day${day}`;

  const firstDayHtml = await input.fetchText(dayUrl(1), "utf-8");
  const villageTitle = options.extractTitle(firstDayHtml);
  const roleHint = options.resolveRoleHint?.(firstDayHtml) ?? input.roleHint;
  const discovered = options.parseDayNumbers(firstDayHtml);
  const dayNumbers = [1, ...discovered.filter((d) => d > 1)];
  const lastDay = dayNumbers[dayNumbers.length - 1] ?? 1;

  const participantSet = new Set<string>();
  const allSpeeches: ExtractedSpeech[] = [];

  for (const day of dayNumbers) {
    const html =
      day === 1 ? firstDayHtml : await input.fetchText(dayUrl(day), "utf-8");
    const parsed = options.parseDayHtml({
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
    siteId: options.siteId,
    siteHost: options.siteHost,
    villageUrl: input.villageUrl,
    villageTitle,
    targetCharacterName: input.targetCharacterName,
    targetPlayerId: input.targetPlayerId,
    role: roleHint ?? null,
    otherParticipantNames: [...participantSet],
    fetchedAt: input.fetchedAt ?? new Date().toISOString(),
    speeches: allSpeeches,
  };
}
