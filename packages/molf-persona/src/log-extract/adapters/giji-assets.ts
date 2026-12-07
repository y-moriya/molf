import type { RoleId } from "@molf/engine";
import {
  htmlFragmentToText,
  matchCharacterName,
  normalizeJapaneseRole,
  normalizeSpeakerLabel,
} from "../html-utils";
import type {
  ExtractedChannel,
  ExtractedSpeech,
  SiteLogAdapter,
} from "../types";

export const GIJI_ASSETS_HOST =
  "giji-assets.s3-website-ap-northeast-1.amazonaws.com";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractGonAssignmentJson(html: string, key: string): unknown | null {
  const marker = `gon.${key}=`;
  const idx = html.indexOf(marker);
  if (idx < 0) {
    return null;
  }
  const start = idx + marker.length;
  const firstChar = html[start];
  if (firstChar !== "{" && firstChar !== "[") {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") {
      depth += 1;
    } else if (ch === "}" || ch === "]") {
      depth -= 1;
      if (depth === 0) {
        const jsonText = html.slice(start, i + 1);
        return JSON.parse(jsonText) as unknown;
      }
    }
  }
  return null;
}

function mapGijiChannel(mestype: string): ExtractedChannel | null {
  switch (mestype) {
    case "SAY":
    case "VSAY":
      return "public";
    case "WSAY":
      return "wolf";
    case "TSAY":
      return "monologue";
    case "GSAY":
      return "grave";
    default:
      return null;
  }
}

function mapGijiRole(rawRoles: unknown): RoleId | null {
  if (!Array.isArray(rawRoles)) {
    return null;
  }
  for (const item of rawRoles) {
    if (typeof item !== "string") {
      continue;
    }
    const lower = item.toLowerCase();
    if (lower === "wolf" || lower === "werewolf") return "werewolf";
    if (lower === "seer") return "seer";
    if (lower === "medium") return "medium";
    if (lower === "guard" || lower === "bodyguard") return "bodyguard";
    if (lower === "madman" || lower === "fanatic") return "madman";
    if (lower === "villager") return "villager";
    const ja = normalizeJapaneseRole(item);
    if (ja !== null) return ja;
  }
  return null;
}

export function parseGijiAssetsHtml(options: {
  readonly html: string;
  readonly villageUrl: string;
  readonly targetCharacterName: string;
  readonly targetPlayerId: string;
  readonly roleHint?: RoleId | null | undefined;
  readonly fetchedAt?: string | undefined;
}) {
  const story = extractGonAssignmentJson(options.html, "story");
  const potofsRaw = extractGonAssignmentJson(options.html, "potofs");
  const eventsRaw = extractGonAssignmentJson(options.html, "events");

  const villageTitle =
    isPlainRecord(story) && typeof story.name === "string"
      ? story.name
      : "人狼議事アーカイブ";

  let detectedRole: RoleId | null = options.roleHint ?? null;
  const otherParticipantNames: string[] = [];

  if (Array.isArray(potofsRaw)) {
    for (const potof of potofsRaw) {
      if (!isPlainRecord(potof)) {
        continue;
      }
      const name =
        typeof potof.name === "string" ? normalizeSpeakerLabel(potof.name) : "";
      const authId =
        typeof potof.sow_auth_id === "string" ? potof.sow_auth_id : "";
      const isTarget =
        (authId.length > 0 && authId === options.targetPlayerId) ||
        (name.length > 0 &&
          matchCharacterName(name, options.targetCharacterName));
      if (isTarget) {
        if (detectedRole === null) {
          detectedRole = mapGijiRole(potof.role);
        }
      } else if (name.length > 0) {
        otherParticipantNames.push(name);
      }
    }
  }

  const speeches: ExtractedSpeech[] = [];
  if (Array.isArray(eventsRaw)) {
    const events = eventsRaw.filter(isPlainRecord);
    const maxTurn = events.reduce(
      (max, ev) =>
        typeof ev.turn === "number" && ev.turn > max ? ev.turn : max,
      0,
    );

    for (const ev of events) {
      const turn = typeof ev.turn === "number" ? ev.turn : 0;
      const turnName = typeof ev.name === "string" ? ev.name : "";
      const isPrologue = turn === 0 || turnName.includes("プロローグ");
      const isEpilogue =
        turnName.includes("エピローグ") || (maxTurn > 0 && turn === maxTurn);

      if (!Array.isArray(ev.messages)) {
        continue;
      }

      for (const msg of ev.messages) {
        if (!isPlainRecord(msg)) {
          continue;
        }
        const mestype = typeof msg.mestype === "string" ? msg.mestype : "";
        const subid = typeof msg.subid === "string" ? msg.subid : "";
        if (subid === "I" || subid === "A") {
          continue;
        }
        const channel = mapGijiChannel(mestype);
        if (channel === null) {
          continue;
        }

        const speakerName =
          typeof msg.name === "string" ? normalizeSpeakerLabel(msg.name) : "";
        const authId =
          typeof msg.sow_auth_id === "string" ? msg.sow_auth_id : "";
        const isTarget =
          (authId.length > 0 && authId === options.targetPlayerId) ||
          (speakerName.length > 0 &&
            matchCharacterName(speakerName, options.targetCharacterName));
        if (!isTarget) {
          continue;
        }

        const rawLog = typeof msg.log === "string" ? msg.log : "";
        const content = htmlFragmentToText(rawLog);
        if (content.length === 0) {
          continue;
        }

        const timestamp =
          typeof msg.date === "number" && Number.isFinite(msg.date)
            ? new Date(msg.date).toISOString()
            : undefined;

        speeches.push({
          villageUrl: options.villageUrl,
          siteId: "giji-assets",
          dayNumber: turn,
          isPrologue,
          isEpilogue,
          channel,
          speakerName:
            speakerName.length > 0 ? speakerName : options.targetCharacterName,
          content,
          ...(timestamp !== undefined ? { timestamp } : {}),
          ...(detectedRole !== null ? { roleHint: detectedRole } : {}),
        });
      }
    }
  }

  return {
    siteId: "giji-assets" as const,
    siteHost: GIJI_ASSETS_HOST,
    villageUrl: options.villageUrl,
    villageTitle,
    targetCharacterName: options.targetCharacterName,
    targetPlayerId: options.targetPlayerId,
    role: detectedRole,
    otherParticipantNames,
    fetchedAt: options.fetchedAt ?? new Date().toISOString(),
    speeches,
  };
}

export const gijiAssetsAdapter: SiteLogAdapter = {
  siteId: "giji-assets",
  host: GIJI_ASSETS_HOST,
  label: "人狼議事（静的S3アーカイブ）",
  matchesUrl(rawUrl) {
    try {
      return new URL(rawUrl).host === GIJI_ASSETS_HOST;
    } catch {
      return false;
    }
  },
  async extractVillage(input) {
    const html = await input.fetchText(input.villageUrl, "utf-8");
    return parseGijiAssetsHtml({
      html,
      villageUrl: input.villageUrl,
      targetCharacterName: input.targetCharacterName,
      targetPlayerId: input.targetPlayerId,
      roleHint: input.roleHint,
      fetchedAt: input.fetchedAt,
    });
  },
};
