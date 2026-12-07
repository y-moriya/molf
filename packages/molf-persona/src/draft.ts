import type { RoleId } from "@molf/engine";
import type {
  LengthRangeChars,
  PersonaDocument,
  PersonaDraftPatch,
  PersonaProvenance,
  PersonaValidationResult,
  RoleTendency,
  RoleTendencyPatch,
  SituationTag,
  SpeakingStyle,
  SpeakingStylePatch,
} from "./types";
import { parsePersonaDocument } from "./validation";
import { VANILLA_PERSONA } from "./vanilla";

const DEFAULT_CHAT_CONVERSATION_SUMMARY =
  "標準人格をベースに作成した対話形成用の初期下書き。";

export interface CreatePersonaDraftFromVanillaInput {
  readonly id: string;
  readonly name: string;
  readonly summary?: string | undefined;
  readonly conversationSummary?: string | undefined;
  readonly nowIso: string;
}

function mergeLengthRangeChars(
  base: LengthRangeChars,
  patch: SpeakingStylePatch["lengthRangeChars"],
): LengthRangeChars {
  if (patch === undefined) {
    return { ...base };
  }
  return {
    min: patch.min !== undefined ? patch.min : base.min,
    max: patch.max !== undefined ? patch.max : base.max,
  };
}

function mergeSpeakingStyle(
  base: SpeakingStyle,
  patch: SpeakingStylePatch | undefined,
): SpeakingStyle {
  if (patch === undefined) {
    return {
      ...base,
      sentenceEndings: [...base.sentenceEndings],
      lengthRangeChars: { ...base.lengthRangeChars },
      catchphrases: [...base.catchphrases],
      ngWords: [...base.ngWords],
    };
  }
  return {
    firstPerson:
      patch.firstPerson !== undefined ? patch.firstPerson : base.firstPerson,
    secondPersonStyle:
      patch.secondPersonStyle !== undefined
        ? patch.secondPersonStyle
        : base.secondPersonStyle,
    tone: patch.tone !== undefined ? patch.tone : base.tone,
    sentenceEndings:
      patch.sentenceEndings !== undefined
        ? [...patch.sentenceEndings]
        : [...base.sentenceEndings],
    lengthRangeChars: mergeLengthRangeChars(
      base.lengthRangeChars,
      patch.lengthRangeChars,
    ),
    catchphrases:
      patch.catchphrases !== undefined
        ? [...patch.catchphrases]
        : [...base.catchphrases],
    ngWords:
      patch.ngWords !== undefined ? [...patch.ngWords] : [...base.ngWords],
    reactionStyle:
      patch.reactionStyle !== undefined
        ? patch.reactionStyle
        : base.reactionStyle,
  };
}

function mergeRoleTendency(
  base: RoleTendency,
  patch: RoleTendencyPatch | undefined,
): RoleTendency {
  if (patch === undefined) {
    return { ...base };
  }
  return {
    playStyle: patch.playStyle !== undefined ? patch.playStyle : base.playStyle,
    coTiming: patch.coTiming !== undefined ? patch.coTiming : base.coTiming,
    targetPolicy:
      patch.targetPolicy !== undefined ? patch.targetPolicy : base.targetPolicy,
    speechGuidance:
      patch.speechGuidance !== undefined
        ? patch.speechGuidance
        : base.speechGuidance,
  };
}

function mergeRoleTendencies(
  base: Readonly<Record<RoleId, RoleTendency>>,
  patch: PersonaDraftPatch["roleTendencies"],
): Readonly<Record<RoleId, RoleTendency>> {
  return {
    villager: mergeRoleTendency(base.villager, patch?.villager),
    werewolf: mergeRoleTendency(base.werewolf, patch?.werewolf),
    madman: mergeRoleTendency(base.madman, patch?.madman),
    seer: mergeRoleTendency(base.seer, patch?.seer),
    medium: mergeRoleTendency(base.medium, patch?.medium),
    bodyguard: mergeRoleTendency(base.bodyguard, patch?.bodyguard),
  };
}

function pickSituation(
  base: Readonly<Record<SituationTag, string>>,
  patch: PersonaDraftPatch["situationHeuristics"],
  tag: SituationTag,
): string {
  const updated = patch?.[tag];
  return updated !== undefined ? updated : base[tag];
}

function mergeSituationHeuristics(
  base: Readonly<Record<SituationTag, string>>,
  patch: PersonaDraftPatch["situationHeuristics"],
): Readonly<Record<SituationTag, string>> {
  return {
    prologue: pickSituation(base, patch, "prologue"),
    earlyDay: pickSituation(base, patch, "earlyDay"),
    midDay: pickSituation(base, patch, "midDay"),
    lateDay: pickSituation(base, patch, "lateDay"),
    underSuspicion: pickSituation(base, patch, "underSuspicion"),
    voteDecision: pickSituation(base, patch, "voteDecision"),
    nightAction: pickSituation(base, patch, "nightAction"),
    wolfWhisper: pickSituation(base, patch, "wolfWhisper"),
    epilogue: pickSituation(base, patch, "epilogue"),
  };
}

export function createPersonaDraftFromVanilla(
  input: CreatePersonaDraftFromVanillaInput,
): PersonaValidationResult {
  const candidate = {
    schemaVersion: 1,
    id: input.id,
    name: input.name,
    source: "chat",
    summary: input.summary ?? VANILLA_PERSONA.summary,
    createdAt: input.nowIso,
    updatedAt: input.nowIso,
    speakingStyle: mergeSpeakingStyle(VANILLA_PERSONA.speakingStyle, undefined),
    roleTendencies: mergeRoleTendencies(
      VANILLA_PERSONA.roleTendencies,
      undefined,
    ),
    situationHeuristics: mergeSituationHeuristics(
      VANILLA_PERSONA.situationHeuristics,
      undefined,
    ),
    fewShotExamples: VANILLA_PERSONA.fewShotExamples.map((example) => ({
      ...example,
    })),
    provenance: {
      kind: "chat",
      conversationSummary:
        input.conversationSummary ?? DEFAULT_CHAT_CONVERSATION_SUMMARY,
      builtAt: input.nowIso,
    },
  };

  return parsePersonaDocument(candidate);
}

export function patchPersonaDraft(
  draft: PersonaDocument,
  patch: PersonaDraftPatch,
  nowIso: string,
): PersonaValidationResult {
  let provenance: PersonaProvenance = draft.provenance;
  if (patch.conversationSummary !== undefined) {
    if (draft.provenance.kind !== "chat") {
      return {
        ok: false,
        errors: [
          'provenance.conversationSummary can only be updated when provenance.kind is "chat"',
        ],
      };
    }
    provenance = {
      kind: "chat",
      conversationSummary: patch.conversationSummary,
      builtAt: nowIso,
    };
  }

  const candidate = {
    schemaVersion: draft.schemaVersion,
    id: draft.id,
    name: patch.name !== undefined ? patch.name : draft.name,
    source: draft.source,
    summary: patch.summary !== undefined ? patch.summary : draft.summary,
    createdAt: draft.createdAt,
    updatedAt: nowIso,
    speakingStyle: mergeSpeakingStyle(draft.speakingStyle, patch.speakingStyle),
    roleTendencies: mergeRoleTendencies(
      draft.roleTendencies,
      patch.roleTendencies,
    ),
    situationHeuristics: mergeSituationHeuristics(
      draft.situationHeuristics,
      patch.situationHeuristics,
    ),
    fewShotExamples:
      patch.fewShotExamples !== undefined
        ? patch.fewShotExamples.map((example) => ({ ...example }))
        : draft.fewShotExamples.map((example) => ({ ...example })),
    provenance,
  };

  return parsePersonaDocument(candidate);
}
