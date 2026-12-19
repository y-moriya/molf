import { extractShortCharacterName, normalizeSpeakerLabel } from "./html-utils";

const UNTRUSTED_TAG_RE = /<\/?untrusted_player_message[^>]*>/gi;
const SYSTEM_TAG_RE = /<\/?system(?:\s[^>]*)?>/gi;
const URL_RE = /https?:\/\/[^\s<>"{}|\\^`[\]]+/gi;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const CONTROL_CHAR_RE = /\p{Cc}/gu;

const NON_NAME_STOPWORDS = new Set([
  "村人",
  "人狼",
  "占い",
  "霊能",
  "狩人",
  "狂人",
  "共有",
  "妖魔",
  "見物",
  "情報",
  "全員",
  "管理",
  "master",
  "admin",
]);

export function sanitizePersonaText(raw: string): string {
  return raw
    .replace(CONTROL_CHAR_RE, (ch) =>
      ch === "\n" || ch === "\r" || ch === "\t" ? " " : "",
    )
    .replace(UNTRUSTED_TAG_RE, "[tag-removed]")
    .replace(SYSTEM_TAG_RE, "[tag-removed]")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildAnonymizationTokens(
  otherParticipantNames: readonly string[],
): readonly string[] {
  const tokens = new Set<string>();
  for (const rawName of otherParticipantNames) {
    const full = normalizeSpeakerLabel(rawName);
    if (full.length >= 2 && !NON_NAME_STOPWORDS.has(full)) {
      tokens.add(full);
    }
    const short = extractShortCharacterName(full);
    if (short.length >= 2 && !NON_NAME_STOPWORDS.has(short)) {
      tokens.add(short);
    }
  }
  return [...tokens].sort((a, b) => b.length - a.length);
}

export function anonymizeUtterance(
  raw: string,
  otherParticipantNames: readonly string[],
  precomputedTokens?: readonly string[],
): string {
  let text = raw
    .replace(URL_RE, "[URL]")
    .replace(EMAIL_RE, "[EMAIL]")
    .replace(/>>%?\d+/g, ">>N");

  const nameTokens =
    precomputedTokens ?? buildAnonymizationTokens(otherParticipantNames);
  for (const token of nameTokens) {
    if (text.includes(token)) {
      text = text.replaceAll(token, "〇〇");
    }
  }

  text = text.replace(/(〇〇){2,}/g, "〇〇");
  text = text.replace(/〇〇さんさん/g, "〇〇さん");
  return sanitizePersonaText(text);
}
