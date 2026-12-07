import { parsePersonaId, ROLE_IDS, type RoleId } from "@molf/engine";
import {
  type FewShotExample,
  type LengthRangeChars,
  PERSONA_SOURCES,
  type PersonaDocument,
  type PersonaProvenance,
  type PersonaSource,
  type PersonaValidationResult,
  type RoleTendency,
  SITUATION_TAGS,
  type SituationTag,
  type SpeakingStyle,
} from "./types";

const PERSONA_ID_PATTERN = /^[a-z0-9_-]{3,64}$/;
const ISO_UTC_DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const UNTRUSTED_MESSAGE_TAG_PATTERN = /<\/?untrusted_player_message/i;
const SYSTEM_TAG_PATTERN = /<\/?system(?:\s[^>]*)?>/i;

const MAX_FEW_SHOT_EXAMPLES = 12;
const MAX_FEW_SHOT_TOTAL_UTTERANCE_CHARS = 2400;
const MIN_LENGTH_RANGE_CHARS = 20;
const MAX_LENGTH_RANGE_CHARS = 400;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function hasInjectionTag(value: string): boolean {
  return (
    UNTRUSTED_MESSAGE_TAG_PATTERN.test(value) || SYSTEM_TAG_PATTERN.test(value)
  );
}

function validateBoundedText(
  value: unknown,
  fieldPath: string,
  minLength: number,
  maxLength: number,
  errors: string[],
): string | null {
  if (typeof value !== "string") {
    errors.push(`${fieldPath} must be a string`);
    return null;
  }

  let valid = true;
  if (hasControlCharacters(value)) {
    errors.push(`${fieldPath} must not contain control characters`);
    valid = false;
  }
  if (hasInjectionTag(value)) {
    errors.push(`${fieldPath} must not contain forbidden prompt boundary tags`);
    valid = false;
  }
  if (value.length < minLength || value.length > maxLength) {
    errors.push(
      `${fieldPath} length must be between ${minLength} and ${maxLength}`,
    );
    valid = false;
  } else if (minLength >= 1 && value.trim().length === 0) {
    errors.push(`${fieldPath} must not be blank`);
    valid = false;
  }

  return valid ? value : null;
}

function validateStringArray(
  value: unknown,
  fieldPath: string,
  maxItems: number,
  minItemLength: number,
  maxItemLength: number,
  errors: string[],
): readonly string[] | null {
  if (!Array.isArray(value)) {
    errors.push(`${fieldPath} must be an array`);
    return null;
  }

  let valid = true;
  if (value.length > maxItems) {
    errors.push(`${fieldPath} must have at most ${maxItems} items`);
    valid = false;
  }

  const items: string[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const item = validateBoundedText(
      value[i],
      `${fieldPath}[${i}]`,
      minItemLength,
      maxItemLength,
      errors,
    );
    if (item === null) {
      valid = false;
    } else {
      items.push(item);
    }
  }

  return valid ? items : null;
}

function parseIsoUtcTimestamp(
  value: unknown,
  fieldPath: string,
  errors: string[],
): string | null {
  const text = validateBoundedText(value, fieldPath, 20, 40, errors);
  if (text === null) {
    return null;
  }
  if (!ISO_UTC_DATETIME_PATTERN.test(text)) {
    errors.push(`${fieldPath} must be an ISO 8601 UTC datetime string`);
    return null;
  }
  const parsedMs = Date.parse(text);
  if (Number.isNaN(parsedMs)) {
    errors.push(`${fieldPath} is not a valid datetime`);
    return null;
  }
  const roundTripDate = new Date(parsedMs).toISOString().slice(0, 10);
  if (roundTripDate !== text.slice(0, 10)) {
    errors.push(`${fieldPath} contains an invalid calendar date`);
    return null;
  }
  return text;
}

function parsePersonaSource(value: unknown): PersonaSource | null {
  if (typeof value !== "string") {
    return null;
  }
  for (const source of PERSONA_SOURCES) {
    if (source === value) {
      return source;
    }
  }
  return null;
}

function parseSituationTag(value: unknown): SituationTag | null {
  if (typeof value !== "string") {
    return null;
  }
  for (const tag of SITUATION_TAGS) {
    if (tag === value) {
      return tag;
    }
  }
  return null;
}

function isKnownRoleId(value: string): boolean {
  for (const role of ROLE_IDS) {
    if (role === value) {
      return true;
    }
  }
  return false;
}

function isKnownSituationTag(value: string): boolean {
  for (const tag of SITUATION_TAGS) {
    if (tag === value) {
      return true;
    }
  }
  return false;
}

function validateLengthRangeChars(
  raw: unknown,
  fieldPath: string,
  errors: string[],
): LengthRangeChars | null {
  if (!isRecord(raw)) {
    errors.push(`${fieldPath} must be an object`);
    return null;
  }

  const rawMin = raw.min;
  const rawMax = raw.max;
  let valid = true;

  if (typeof rawMin !== "number" || !Number.isSafeInteger(rawMin)) {
    errors.push(`${fieldPath}.min must be an integer`);
    valid = false;
  }
  if (typeof rawMax !== "number" || !Number.isSafeInteger(rawMax)) {
    errors.push(`${fieldPath}.max must be an integer`);
    valid = false;
  }
  if (!valid || typeof rawMin !== "number" || typeof rawMax !== "number") {
    return null;
  }

  if (rawMin < MIN_LENGTH_RANGE_CHARS || rawMax > MAX_LENGTH_RANGE_CHARS) {
    errors.push(
      `${fieldPath} must satisfy ${MIN_LENGTH_RANGE_CHARS} <= min <= max <= ${MAX_LENGTH_RANGE_CHARS}`,
    );
    valid = false;
  }
  if (rawMin > rawMax) {
    errors.push(`${fieldPath}.min must be <= ${fieldPath}.max`);
    valid = false;
  }

  return valid ? { min: rawMin, max: rawMax } : null;
}

function validateSpeakingStyle(
  raw: unknown,
  errors: string[],
): SpeakingStyle | null {
  if (!isRecord(raw)) {
    errors.push("speakingStyle must be an object");
    return null;
  }

  const firstPerson = validateBoundedText(
    raw.firstPerson,
    "speakingStyle.firstPerson",
    1,
    16,
    errors,
  );
  const secondPersonStyle = validateBoundedText(
    raw.secondPersonStyle,
    "speakingStyle.secondPersonStyle",
    1,
    64,
    errors,
  );
  const tone = validateBoundedText(
    raw.tone,
    "speakingStyle.tone",
    1,
    120,
    errors,
  );
  const sentenceEndings = validateStringArray(
    raw.sentenceEndings,
    "speakingStyle.sentenceEndings",
    20,
    1,
    32,
    errors,
  );
  const lengthRangeChars = validateLengthRangeChars(
    raw.lengthRangeChars,
    "speakingStyle.lengthRangeChars",
    errors,
  );
  const catchphrases = validateStringArray(
    raw.catchphrases,
    "speakingStyle.catchphrases",
    15,
    1,
    64,
    errors,
  );
  const ngWords = validateStringArray(
    raw.ngWords,
    "speakingStyle.ngWords",
    50,
    1,
    64,
    errors,
  );
  const reactionStyle = validateBoundedText(
    raw.reactionStyle,
    "speakingStyle.reactionStyle",
    1,
    200,
    errors,
  );

  if (
    firstPerson === null ||
    secondPersonStyle === null ||
    tone === null ||
    sentenceEndings === null ||
    lengthRangeChars === null ||
    catchphrases === null ||
    ngWords === null ||
    reactionStyle === null
  ) {
    return null;
  }

  return {
    firstPerson,
    secondPersonStyle,
    tone,
    sentenceEndings,
    lengthRangeChars,
    catchphrases,
    ngWords,
    reactionStyle,
  };
}

function validateRoleTendency(
  raw: unknown,
  fieldPath: string,
  errors: string[],
): RoleTendency | null {
  if (!isRecord(raw)) {
    errors.push(`${fieldPath} must be an object`);
    return null;
  }

  const playStyle = validateBoundedText(
    raw.playStyle,
    `${fieldPath}.playStyle`,
    1,
    240,
    errors,
  );
  const coTiming = validateBoundedText(
    raw.coTiming,
    `${fieldPath}.coTiming`,
    1,
    160,
    errors,
  );
  const targetPolicy = validateBoundedText(
    raw.targetPolicy,
    `${fieldPath}.targetPolicy`,
    1,
    160,
    errors,
  );
  const speechGuidance = validateBoundedText(
    raw.speechGuidance,
    `${fieldPath}.speechGuidance`,
    1,
    240,
    errors,
  );

  if (
    playStyle === null ||
    coTiming === null ||
    targetPolicy === null ||
    speechGuidance === null
  ) {
    return null;
  }

  return {
    playStyle,
    coTiming,
    targetPolicy,
    speechGuidance,
  };
}

function validateRoleTendencies(
  raw: unknown,
  errors: string[],
): Readonly<Record<RoleId, RoleTendency>> | null {
  if (!isRecord(raw)) {
    errors.push("roleTendencies must be an object");
    return null;
  }

  let hasUnknownKey = false;
  for (const key of Object.keys(raw)) {
    if (!isKnownRoleId(key)) {
      errors.push(`roleTendencies contains unknown role key "${key}"`);
      hasUnknownKey = true;
    }
  }

  const parsed = new Map<RoleId, RoleTendency>();
  for (const role of ROLE_IDS) {
    const entry = validateRoleTendency(
      raw[role],
      `roleTendencies.${role}`,
      errors,
    );
    if (entry !== null) {
      parsed.set(role, entry);
    }
  }

  if (hasUnknownKey) {
    return null;
  }

  const villager = parsed.get("villager");
  const werewolf = parsed.get("werewolf");
  const madman = parsed.get("madman");
  const seer = parsed.get("seer");
  const medium = parsed.get("medium");
  const bodyguard = parsed.get("bodyguard");

  if (
    villager === undefined ||
    werewolf === undefined ||
    madman === undefined ||
    seer === undefined ||
    medium === undefined ||
    bodyguard === undefined
  ) {
    return null;
  }

  return {
    villager,
    werewolf,
    madman,
    seer,
    medium,
    bodyguard,
  };
}

function validateSituationHeuristics(
  raw: unknown,
  errors: string[],
): Readonly<Record<SituationTag, string>> | null {
  if (!isRecord(raw)) {
    errors.push("situationHeuristics must be an object");
    return null;
  }

  let hasUnknownKey = false;
  for (const key of Object.keys(raw)) {
    if (!isKnownSituationTag(key)) {
      errors.push(
        `situationHeuristics contains unknown situation key "${key}"`,
      );
      hasUnknownKey = true;
    }
  }

  const parsed = new Map<SituationTag, string>();
  for (const tag of SITUATION_TAGS) {
    const text = validateBoundedText(
      raw[tag],
      `situationHeuristics.${tag}`,
      1,
      240,
      errors,
    );
    if (text !== null) {
      parsed.set(tag, text);
    }
  }

  if (hasUnknownKey) {
    return null;
  }

  const prologue = parsed.get("prologue");
  const earlyDay = parsed.get("earlyDay");
  const midDay = parsed.get("midDay");
  const lateDay = parsed.get("lateDay");
  const underSuspicion = parsed.get("underSuspicion");
  const voteDecision = parsed.get("voteDecision");
  const nightAction = parsed.get("nightAction");
  const wolfWhisper = parsed.get("wolfWhisper");
  const epilogue = parsed.get("epilogue");

  if (
    prologue === undefined ||
    earlyDay === undefined ||
    midDay === undefined ||
    lateDay === undefined ||
    underSuspicion === undefined ||
    voteDecision === undefined ||
    nightAction === undefined ||
    wolfWhisper === undefined ||
    epilogue === undefined
  ) {
    return null;
  }

  return {
    prologue,
    earlyDay,
    midDay,
    lateDay,
    underSuspicion,
    voteDecision,
    nightAction,
    wolfWhisper,
    epilogue,
  };
}

function validateFewShotExamples(
  raw: unknown,
  errors: string[],
): readonly FewShotExample[] | null {
  if (!Array.isArray(raw)) {
    errors.push("fewShotExamples must be an array");
    return null;
  }

  let valid = true;
  if (raw.length > MAX_FEW_SHOT_EXAMPLES) {
    errors.push(
      `fewShotExamples must have at most ${MAX_FEW_SHOT_EXAMPLES} items`,
    );
    valid = false;
  }

  const examples: FewShotExample[] = [];
  let totalUtteranceChars = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    const itemPath = `fewShotExamples[${i}]`;
    if (!isRecord(item)) {
      errors.push(`${itemPath} must be an object`);
      valid = false;
      continue;
    }

    const situation = parseSituationTag(item.situation);
    if (situation === null) {
      errors.push(`${itemPath}.situation must be a valid SituationTag`);
      valid = false;
    }

    let context: string | undefined;
    if (item.context !== undefined) {
      const parsedContext = validateBoundedText(
        item.context,
        `${itemPath}.context`,
        1,
        120,
        errors,
      );
      if (parsedContext === null) {
        valid = false;
      } else {
        context = parsedContext;
      }
    }

    const utterance = validateBoundedText(
      item.utterance,
      `${itemPath}.utterance`,
      1,
      280,
      errors,
    );
    if (utterance === null) {
      valid = false;
    } else {
      totalUtteranceChars += utterance.length;
    }

    let note: string | undefined;
    if (item.note !== undefined) {
      const parsedNote = validateBoundedText(
        item.note,
        `${itemPath}.note`,
        1,
        120,
        errors,
      );
      if (parsedNote === null) {
        valid = false;
      } else {
        note = parsedNote;
      }
    }

    if (situation !== null && utterance !== null) {
      examples.push({
        situation,
        utterance,
        ...(context !== undefined ? { context } : {}),
        ...(note !== undefined ? { note } : {}),
      });
    }
  }

  if (totalUtteranceChars > MAX_FEW_SHOT_TOTAL_UTTERANCE_CHARS) {
    errors.push(
      `fewShotExamples total utterance length (${totalUtteranceChars}) must be <= ${MAX_FEW_SHOT_TOTAL_UTTERANCE_CHARS}`,
    );
    valid = false;
  }

  return valid ? examples : null;
}

function validateProvenance(
  raw: unknown,
  source: PersonaSource | null,
  errors: string[],
): PersonaProvenance | null {
  if (!isRecord(raw)) {
    errors.push("provenance must be an object");
    return null;
  }

  const kind = parsePersonaSource(raw.kind);
  if (kind === null) {
    errors.push(
      'provenance.kind must be one of "vanilla", "chat", "log-extract"',
    );
    return null;
  }

  if (source !== null && source !== kind) {
    errors.push(`source ("${source}") must match provenance.kind ("${kind}")`);
  }

  switch (kind) {
    case "vanilla": {
      if (Object.keys(raw).length !== 1) {
        errors.push('provenance for "vanilla" must not have extra properties');
        return null;
      }
      return { kind: "vanilla" };
    }
    case "chat": {
      const conversationSummary = validateBoundedText(
        raw.conversationSummary,
        "provenance.conversationSummary",
        1,
        1000,
        errors,
      );
      const builtAt = parseIsoUtcTimestamp(
        raw.builtAt,
        "provenance.builtAt",
        errors,
      );
      if (conversationSummary === null || builtAt === null) {
        return null;
      }
      return {
        kind: "chat",
        conversationSummary,
        builtAt,
      };
    }
    case "log-extract": {
      const sourceIdentifier = validateBoundedText(
        raw.sourceIdentifier,
        "provenance.sourceIdentifier",
        1,
        200,
        errors,
      );
      const rawAnonymized = raw.anonymized;
      if (rawAnonymized !== true) {
        errors.push("provenance.anonymized must be true");
      }
      const rawCount = raw.extractedMessageCount;
      const validCount =
        typeof rawCount === "number" &&
        Number.isSafeInteger(rawCount) &&
        rawCount >= 1;
      if (!validCount) {
        errors.push("provenance.extractedMessageCount must be an integer >= 1");
      }
      const targetCharacterName = validateBoundedText(
        raw.targetCharacterName,
        "provenance.targetCharacterName",
        1,
        64,
        errors,
      );

      let fetchedAt: string | undefined;
      if (raw.fetchedAt !== undefined) {
        const parsedFetchedAt = parseIsoUtcTimestamp(
          raw.fetchedAt,
          "provenance.fetchedAt",
          errors,
        );
        if (parsedFetchedAt === null) {
          return null;
        }
        fetchedAt = parsedFetchedAt;
      }

      let sourceSites: readonly string[] | undefined;
      if (raw.sourceSites !== undefined) {
        const parsedSites = validateStringArray(
          raw.sourceSites,
          "provenance.sourceSites",
          20,
          1,
          100,
          errors,
        );
        if (parsedSites === null || parsedSites.length === 0) {
          if (parsedSites !== null && parsedSites.length === 0) {
            errors.push("provenance.sourceSites must contain at least 1 site");
          }
          return null;
        }
        sourceSites = parsedSites;
      }

      let targetPlayerId: string | undefined;
      if (raw.targetPlayerId !== undefined) {
        const parsedPlayerId = validateBoundedText(
          raw.targetPlayerId,
          "provenance.targetPlayerId",
          1,
          64,
          errors,
        );
        if (parsedPlayerId === null) {
          return null;
        }
        targetPlayerId = parsedPlayerId;
      }

      if (
        sourceIdentifier === null ||
        rawAnonymized !== true ||
        typeof rawCount !== "number" ||
        !validCount ||
        targetCharacterName === null
      ) {
        return null;
      }
      return {
        kind: "log-extract",
        sourceIdentifier,
        anonymized: true,
        extractedMessageCount: rawCount,
        targetCharacterName,
        ...(fetchedAt !== undefined ? { fetchedAt } : {}),
        ...(sourceSites !== undefined ? { sourceSites } : {}),
        ...(targetPlayerId !== undefined ? { targetPlayerId } : {}),
      };
    }
  }
}

export function parsePersonaDocument(raw: unknown): PersonaValidationResult {
  if (!isRecord(raw)) {
    return {
      ok: false,
      errors: ["PersonaDocument must be a non-null plain object"],
    };
  }

  const errors: string[] = [];

  if (raw.schemaVersion !== 1) {
    errors.push("schemaVersion must be 1");
  }

  const idString = validateBoundedText(raw.id, "id", 3, 64, errors);
  let personaId: PersonaDocument["id"] | null = null;
  if (idString !== null) {
    if (!PERSONA_ID_PATTERN.test(idString)) {
      errors.push("id must match ^[a-z0-9_-]{3,64}$");
    } else {
      personaId = parsePersonaId(idString);
      if (personaId === null) {
        errors.push("id failed PersonaId validation");
      }
    }
  }

  const name = validateBoundedText(raw.name, "name", 1, 64, errors);

  const source = parsePersonaSource(raw.source);
  if (source === null) {
    errors.push('source must be one of "vanilla", "chat", "log-extract"');
  }

  const summary = validateBoundedText(raw.summary, "summary", 1, 500, errors);

  const createdAt = parseIsoUtcTimestamp(raw.createdAt, "createdAt", errors);
  const updatedAt = parseIsoUtcTimestamp(raw.updatedAt, "updatedAt", errors);
  if (
    createdAt !== null &&
    updatedAt !== null &&
    Date.parse(updatedAt) < Date.parse(createdAt)
  ) {
    errors.push("updatedAt must be greater than or equal to createdAt");
  }

  const speakingStyle = validateSpeakingStyle(raw.speakingStyle, errors);
  const roleTendencies = validateRoleTendencies(raw.roleTendencies, errors);
  const situationHeuristics = validateSituationHeuristics(
    raw.situationHeuristics,
    errors,
  );
  const fewShotExamples = validateFewShotExamples(raw.fewShotExamples, errors);
  const provenance = validateProvenance(raw.provenance, source, errors);

  if (
    errors.length > 0 ||
    raw.schemaVersion !== 1 ||
    personaId === null ||
    name === null ||
    source === null ||
    summary === null ||
    createdAt === null ||
    updatedAt === null ||
    speakingStyle === null ||
    roleTendencies === null ||
    situationHeuristics === null ||
    fewShotExamples === null ||
    provenance === null ||
    source !== provenance.kind
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      schemaVersion: 1,
      id: personaId,
      name,
      source,
      summary,
      createdAt,
      updatedAt,
      speakingStyle,
      roleTendencies,
      situationHeuristics,
      fewShotExamples,
      provenance,
    },
  };
}
