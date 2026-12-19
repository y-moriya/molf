import {
  isPlainObject,
  parsePersonaId,
  ROLE_IDS,
  type RoleId,
} from "@molf/engine";
import {
  type FewShotExample,
  type LengthRangeChars,
  PERSONA_LIMITS,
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

function isCompleteFixedKeyRecord<K extends string, V>(
  record: Partial<Record<K, V>>,
  keys: readonly K[],
): record is Record<K, V> {
  for (const key of keys) {
    if (!(key in record) || record[key] === undefined) {
      return false;
    }
  }
  return true;
}

function validateFixedKeyRecord<K extends string, V>(
  raw: unknown,
  keys: readonly K[],
  fieldName: string,
  parseValue: (
    rawValue: unknown,
    fieldPath: string,
    errors: string[],
  ) => V | null,
  errors: string[],
): Readonly<Record<K, V>> | null {
  if (!isPlainObject(raw)) {
    errors.push(`${fieldName} must be an object`);
    return null;
  }

  const knownKeys = new Set<string>(keys);
  let hasUnknownKey = false;
  for (const key of Object.keys(raw)) {
    if (!knownKeys.has(key)) {
      errors.push(`${fieldName} contains unknown key "${key}"`);
      hasUnknownKey = true;
    }
  }

  const result: Partial<Record<K, V>> = {};
  for (const key of keys) {
    const parsed = parseValue(raw[key], `${fieldName}.${key}`, errors);
    if (parsed !== null) {
      result[key] = parsed;
    }
  }

  if (hasUnknownKey || !isCompleteFixedKeyRecord(result, keys)) {
    return null;
  }
  return result;
}

function validateLengthRangeChars(
  raw: unknown,
  fieldPath: string,
  errors: string[],
): LengthRangeChars | null {
  if (!isPlainObject(raw)) {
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

  if (
    rawMin < PERSONA_LIMITS.lengthRangeMin ||
    rawMax > PERSONA_LIMITS.lengthRangeMax
  ) {
    errors.push(
      `${fieldPath} must satisfy ${PERSONA_LIMITS.lengthRangeMin} <= min <= max <= ${PERSONA_LIMITS.lengthRangeMax}`,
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
  if (!isPlainObject(raw)) {
    errors.push("speakingStyle must be an object");
    return null;
  }

  const firstPerson = validateBoundedText(
    raw.firstPerson,
    "speakingStyle.firstPerson",
    1,
    PERSONA_LIMITS.firstPersonMax,
    errors,
  );
  const secondPersonStyle = validateBoundedText(
    raw.secondPersonStyle,
    "speakingStyle.secondPersonStyle",
    1,
    PERSONA_LIMITS.secondPersonStyleMax,
    errors,
  );
  const tone = validateBoundedText(
    raw.tone,
    "speakingStyle.tone",
    1,
    PERSONA_LIMITS.toneMax,
    errors,
  );
  const sentenceEndings = validateStringArray(
    raw.sentenceEndings,
    "speakingStyle.sentenceEndings",
    PERSONA_LIMITS.sentenceEndingsMaxCount,
    1,
    PERSONA_LIMITS.sentenceEndingMax,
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
    PERSONA_LIMITS.catchphrasesMaxCount,
    1,
    PERSONA_LIMITS.catchphraseMax,
    errors,
  );
  const ngWords = validateStringArray(
    raw.ngWords,
    "speakingStyle.ngWords",
    PERSONA_LIMITS.ngWordsMaxCount,
    1,
    PERSONA_LIMITS.ngWordMax,
    errors,
  );
  const reactionStyle = validateBoundedText(
    raw.reactionStyle,
    "speakingStyle.reactionStyle",
    1,
    PERSONA_LIMITS.reactionStyleMax,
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
  if (!isPlainObject(raw)) {
    errors.push(`${fieldPath} must be an object`);
    return null;
  }

  const playStyle = validateBoundedText(
    raw.playStyle,
    `${fieldPath}.playStyle`,
    1,
    PERSONA_LIMITS.playStyleMax,
    errors,
  );
  const coTiming = validateBoundedText(
    raw.coTiming,
    `${fieldPath}.coTiming`,
    1,
    PERSONA_LIMITS.coTimingMax,
    errors,
  );
  const targetPolicy = validateBoundedText(
    raw.targetPolicy,
    `${fieldPath}.targetPolicy`,
    1,
    PERSONA_LIMITS.targetPolicyMax,
    errors,
  );
  const speechGuidance = validateBoundedText(
    raw.speechGuidance,
    `${fieldPath}.speechGuidance`,
    1,
    PERSONA_LIMITS.speechGuidanceMax,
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
  return validateFixedKeyRecord(
    raw,
    ROLE_IDS,
    "roleTendencies",
    validateRoleTendency,
    errors,
  );
}

function validateSituationHeuristics(
  raw: unknown,
  errors: string[],
): Readonly<Record<SituationTag, string>> | null {
  return validateFixedKeyRecord(
    raw,
    SITUATION_TAGS,
    "situationHeuristics",
    (val, path, errs) =>
      validateBoundedText(
        val,
        path,
        1,
        PERSONA_LIMITS.situationHeuristicMax,
        errs,
      ),
    errors,
  );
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
  if (raw.length > PERSONA_LIMITS.fewShotExamplesMaxCount) {
    errors.push(
      `fewShotExamples must have at most ${PERSONA_LIMITS.fewShotExamplesMaxCount} items`,
    );
    valid = false;
  }

  const examples: FewShotExample[] = [];
  let totalUtteranceChars = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    const itemPath = `fewShotExamples[${i}]`;
    if (!isPlainObject(item)) {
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
        PERSONA_LIMITS.fewShotContextMax,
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
      PERSONA_LIMITS.fewShotUtteranceMax,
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
        PERSONA_LIMITS.fewShotNoteMax,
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

  if (totalUtteranceChars > PERSONA_LIMITS.fewShotTotalUtteranceCharsMax) {
    errors.push(
      `fewShotExamples total utterance length (${totalUtteranceChars}) must be <= ${PERSONA_LIMITS.fewShotTotalUtteranceCharsMax}`,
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
  if (!isPlainObject(raw)) {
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
        PERSONA_LIMITS.conversationSummaryMax,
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
      let valid = true;
      const sourceIdentifier = validateBoundedText(
        raw.sourceIdentifier,
        "provenance.sourceIdentifier",
        1,
        200,
        errors,
      );
      if (sourceIdentifier === null) {
        valid = false;
      }
      const rawAnonymized = raw.anonymized;
      if (rawAnonymized !== true) {
        errors.push("provenance.anonymized must be true");
        valid = false;
      }
      const rawCount = raw.extractedMessageCount;
      const validCount =
        typeof rawCount === "number" &&
        Number.isSafeInteger(rawCount) &&
        rawCount >= 1;
      if (!validCount) {
        errors.push("provenance.extractedMessageCount must be an integer >= 1");
        valid = false;
      }
      const targetCharacterName = validateBoundedText(
        raw.targetCharacterName,
        "provenance.targetCharacterName",
        1,
        PERSONA_LIMITS.nameMax,
        errors,
      );
      if (targetCharacterName === null) {
        valid = false;
      }

      let fetchedAt: string | undefined;
      if (raw.fetchedAt !== undefined) {
        const parsedFetchedAt = parseIsoUtcTimestamp(
          raw.fetchedAt,
          "provenance.fetchedAt",
          errors,
        );
        if (parsedFetchedAt === null) {
          valid = false;
        } else {
          fetchedAt = parsedFetchedAt;
        }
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
        if (parsedSites === null) {
          valid = false;
        } else if (parsedSites.length === 0) {
          errors.push("provenance.sourceSites must contain at least 1 site");
          valid = false;
        } else {
          sourceSites = parsedSites;
        }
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
          valid = false;
        } else {
          targetPlayerId = parsedPlayerId;
        }
      }

      if (
        !valid ||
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
  if (!isPlainObject(raw)) {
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

  const name = validateBoundedText(
    raw.name,
    "name",
    1,
    PERSONA_LIMITS.nameMax,
    errors,
  );

  const source = parsePersonaSource(raw.source);
  if (source === null) {
    errors.push('source must be one of "vanilla", "chat", "log-extract"');
  }

  const summary = validateBoundedText(
    raw.summary,
    "summary",
    1,
    PERSONA_LIMITS.summaryMax,
    errors,
  );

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
