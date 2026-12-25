import type { RoleId } from "@molf/engine";
import type { FetchTextFn } from "./types";

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeHtmlEntities(raw: string): string {
  return raw.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g,
    (full, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const cp = Number.parseInt(entity.slice(2), 16);
        return Number.isSafeInteger(cp) && cp > 0 && cp <= 0x10ffff
          ? String.fromCodePoint(cp)
          : full;
      }
      if (entity.startsWith("#")) {
        const cp = Number.parseInt(entity.slice(1), 10);
        return Number.isSafeInteger(cp) && cp > 0 && cp <= 0x10ffff
          ? String.fromCodePoint(cp)
          : full;
      }
      return NAMED_HTML_ENTITIES[entity] ?? full;
    },
  );
}

export function htmlFragmentToText(rawHtml: string): string {
  const withLineBreaks = rawHtml
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr)>/gi, "\n");
  const stripped = withLineBreaks.replace(/<[^>]+>/g, "");
  const decoded = decodeHtmlEntities(stripped);
  return decoded
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\u3000]+$/g, "").trimStart())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const TEXT_DECODER_CACHE = new Map<string, TextDecoder>();

export function decodeBufferWithCharset(
  buffer: Uint8Array,
  charset: "utf-8" | "shift_jis" | "euc-jp",
): string {
  let decoder = TEXT_DECODER_CACHE.get(charset);
  if (decoder === undefined) {
    decoder = new TextDecoder(charset);
    TEXT_DECODER_CACHE.set(charset, decoder);
  }
  return decoder.decode(buffer);
}

export function normalizeSpeakerLabel(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ""))
    .replace(/^【[墓見]】\s*/, "")
    .replace(/^\[見物\]\s*/, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractShortCharacterName(fullName: string): string {
  const normalized = normalizeSpeakerLabel(fullName).replace(
    /^【[^】]+】\s*/,
    "",
  );
  const parts = normalized.split(/\s+/).filter((p) => p.length > 0);
  if (parts.length >= 2) {
    return parts[parts.length - 1] ?? normalized;
  }
  return normalized;
}

export function createCharacterMatcher(
  targetCharacterName: string,
): (speakerName: string) => boolean {
  const normTarget = normalizeSpeakerLabel(targetCharacterName);
  if (normTarget.length === 0) {
    return () => false;
  }
  const shortTarget = extractShortCharacterName(normTarget);
  const canMatchShort = shortTarget.length >= 2;
  return (speakerName: string): boolean => {
    const normSpeaker = normalizeSpeakerLabel(speakerName);
    if (normSpeaker.length === 0) {
      return false;
    }
    if (normSpeaker === normTarget) {
      return true;
    }
    if (!canMatchShort) {
      return false;
    }
    const shortSpeaker = extractShortCharacterName(normSpeaker);
    return shortSpeaker.length >= 2 && shortSpeaker === shortTarget;
  };
}

export function matchCharacterName(
  speakerName: string,
  targetCharacterName: string,
): boolean {
  return createCharacterMatcher(targetCharacterName)(speakerName);
}

export function normalizeJapaneseRole(rawRole: string): RoleId | null {
  const trimmed = rawRole.trim();
  if (trimmed === "村人" || trimmed === "むらびと" || trimmed === "villager") {
    return "villager";
  }
  if (trimmed === "人狼" || trimmed === "じんろー" || trimmed === "werewolf") {
    return "werewolf";
  }
  if (
    trimmed === "狂人" ||
    trimmed === "Ｃ国狂人" ||
    trimmed === "madman" ||
    trimmed === "狂信者"
  ) {
    return "madman";
  }
  if (trimmed === "占い師" || trimmed === "うらないし" || trimmed === "seer") {
    return "seer";
  }
  if (trimmed === "霊能者" || trimmed === "medium") {
    return "medium";
  }
  if (trimmed === "狩人" || trimmed === "守護者" || trimmed === "bodyguard") {
    return "bodyguard";
  }
  return null;
}

export function resolveRelativeUrl(baseUrl: string, href: string): string {
  const decodedHref = decodeHtmlEntities(href.trim());
  return new URL(decodedHref, baseUrl).toString();
}

export interface CreatePoliteFetcherOptions {
  readonly delayMs?: number | undefined;
  readonly userAgent?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly cacheRead?: ((url: string) => string | null) | undefined;
  readonly cacheWrite?: ((url: string, text: string) => void) | undefined;
}

export function createPoliteFetcher(
  options: CreatePoliteFetcherOptions = {},
): FetchTextFn {
  const delayMs = options.delayMs ?? 500;
  const userAgent =
    options.userAgent ?? "molf-persona-extractor/0.1 (respectful single pass)";
  const fetchFn = options.fetchImpl ?? fetch;
  let lastFetchAtMs = 0;

  return async (url, charset) => {
    const cached = options.cacheRead?.(url) ?? null;
    if (cached !== null) {
      return cached;
    }

    if (delayMs > 0 && lastFetchAtMs > 0) {
      const waitMs = delayMs - (Date.now() - lastFetchAtMs);
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
    lastFetchAtMs = Date.now();

    const response = await fetchFn(url, {
      headers: {
        "User-Agent": userAgent,
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching ${url}`);
    }
    const buf = new Uint8Array(await response.arrayBuffer());
    const text = decodeBufferWithCharset(buf, charset);
    options.cacheWrite?.(url, text);
    return text;
  };
}
