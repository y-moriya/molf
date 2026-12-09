import type { RoleId } from "@molf/engine";

export const SUPPORTED_SITE_IDS = [
  "melon-cirrus",
  "asbntby-junalog",
  "ninjinix-bbs",
  "giji-assets",
  "marchocias-sow",
  "star-hunter-sow",
  "asbntby-sow",
  "real-sow",
  "wolften-gunjobiyori",
  "euros-gunjobiyori",
  "sgnew-gunjobiyori",
] as const;

export type SupportedSiteId = (typeof SUPPORTED_SITE_IDS)[number];

export type ExtractedChannel = "public" | "wolf" | "monologue" | "grave";

export interface ExtractedSpeech {
  readonly villageUrl: string;
  readonly siteId: SupportedSiteId;
  readonly dayNumber: number;
  readonly isPrologue: boolean;
  readonly isEpilogue: boolean;
  readonly channel: ExtractedChannel;
  readonly speakerName: string;
  readonly content: string;
  readonly timestamp?: string | undefined;
  readonly roleHint?: RoleId | null | undefined;
}

export interface ExtractedVillageLog {
  readonly siteId: SupportedSiteId;
  readonly siteHost: string;
  readonly villageUrl: string;
  readonly villageTitle: string;
  readonly targetCharacterName: string;
  readonly targetPlayerId: string;
  readonly role: RoleId | null;
  readonly otherParticipantNames: readonly string[];
  readonly fetchedAt: string;
  readonly speeches: readonly ExtractedSpeech[];
}

export interface WaoonVillageRecord {
  readonly date: string;
  readonly country: string;
  readonly title: string;
  readonly url: string;
  readonly host: string;
  readonly siteId: SupportedSiteId | null;
  readonly characterName: string;
  readonly rawRole: string;
  readonly normalizedRole: RoleId | null;
  readonly outcome: string;
  readonly result: string;
}

export type SiteComplianceStatus =
  | "supported"
  | "disallowed_by_robots"
  | "spa_or_unsupported"
  | "unreachable";

export interface SiteComplianceInfo {
  readonly host: string;
  readonly siteId: SupportedSiteId | null;
  readonly label: string;
  readonly villageCountInRecord: number;
  readonly status: SiteComplianceStatus;
  readonly robotsSummary: string;
  readonly termsSummary: string;
}

export type FetchTextFn = (
  url: string,
  charset: "utf-8" | "shift_jis" | "euc-jp",
) => Promise<string>;

export interface ExtractVillageInput {
  readonly villageUrl: string;
  readonly targetCharacterName: string;
  readonly targetPlayerId: string;
  readonly roleHint?: RoleId | null | undefined;
  readonly fetchText: FetchTextFn;
  readonly fetchedAt?: string | undefined;
}

export interface SiteLogAdapter {
  readonly siteId: SupportedSiteId;
  readonly host: string;
  readonly label: string;
  readonly matchesUrl: (url: string) => boolean;
  readonly extractVillage: (
    input: ExtractVillageInput,
  ) => Promise<ExtractedVillageLog>;
}
