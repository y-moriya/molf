import type { PersonaId, RoleId } from "@molf/engine";
import { ROLE_IDS } from "@molf/engine";

export type { PersonaId, RoleId };
export { ROLE_IDS };

export const PERSONA_LIMITS = {
  nameMax: 64,
  summaryMax: 500,
  firstPersonMax: 16,
  secondPersonStyleMax: 64,
  toneMax: 120,
  sentenceEndingMax: 32,
  sentenceEndingsMaxCount: 20,
  lengthRangeMin: 20,
  lengthRangeMax: 400,
  catchphraseMax: 64,
  catchphrasesMaxCount: 15,
  ngWordMax: 64,
  ngWordsMaxCount: 50,
  reactionStyleMax: 200,
  playStyleMax: 240,
  coTimingMax: 160,
  targetPolicyMax: 160,
  speechGuidanceMax: 240,
  situationHeuristicMax: 240,
  fewShotContextMax: 120,
  fewShotUtteranceMax: 280,
  fewShotNoteMax: 120,
  fewShotExamplesMaxCount: 12,
  fewShotTotalUtteranceCharsMax: 2400,
  conversationSummaryMax: 1000,
} as const;

export const PERSONA_SOURCES = ["vanilla", "chat", "log-extract"] as const;
export type PersonaSource = (typeof PERSONA_SOURCES)[number];

export const SITUATION_TAGS = [
  "prologue",
  "earlyDay",
  "midDay",
  "lateDay",
  "underSuspicion",
  "voteDecision",
  "nightAction",
  "wolfWhisper",
  "epilogue",
] as const;
export type SituationTag = (typeof SITUATION_TAGS)[number];

export interface LengthRangeChars {
  readonly min: number;
  readonly max: number;
}

export interface SpeakingStyle {
  readonly firstPerson: string;
  readonly secondPersonStyle: string;
  readonly tone: string;
  readonly sentenceEndings: readonly string[];
  readonly lengthRangeChars: LengthRangeChars;
  readonly catchphrases: readonly string[];
  readonly ngWords: readonly string[];
  readonly reactionStyle: string;
}

export interface RoleTendency {
  readonly playStyle: string;
  readonly coTiming: string;
  readonly targetPolicy: string;
  readonly speechGuidance: string;
}

export interface FewShotExample {
  readonly situation: SituationTag;
  readonly context?: string | undefined;
  readonly utterance: string;
  readonly note?: string | undefined;
}

export type PersonaProvenance =
  | {
      readonly kind: "vanilla";
    }
  | {
      readonly kind: "chat";
      readonly conversationSummary: string;
      readonly builtAt: string;
    }
  | {
      readonly kind: "log-extract";
      readonly sourceIdentifier: string;
      readonly anonymized: true;
      readonly extractedMessageCount: number;
      readonly targetCharacterName: string;
      readonly fetchedAt?: string | undefined;
      readonly sourceSites?: readonly string[] | undefined;
      readonly targetPlayerId?: string | undefined;
    };

export interface PersonaDocument {
  readonly schemaVersion: 1;
  readonly id: PersonaId;
  readonly name: string;
  readonly source: PersonaSource;
  readonly summary: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly speakingStyle: SpeakingStyle;
  readonly roleTendencies: Readonly<Record<RoleId, RoleTendency>>;
  readonly situationHeuristics: Readonly<Record<SituationTag, string>>;
  readonly fewShotExamples: readonly FewShotExample[];
  readonly provenance: PersonaProvenance;
}

export interface LengthRangeCharsPatch {
  readonly min?: number | undefined;
  readonly max?: number | undefined;
}

export interface SpeakingStylePatch {
  readonly firstPerson?: string | undefined;
  readonly secondPersonStyle?: string | undefined;
  readonly tone?: string | undefined;
  readonly sentenceEndings?: readonly string[] | undefined;
  readonly lengthRangeChars?: LengthRangeCharsPatch | undefined;
  readonly catchphrases?: readonly string[] | undefined;
  readonly ngWords?: readonly string[] | undefined;
  readonly reactionStyle?: string | undefined;
}

export interface RoleTendencyPatch {
  readonly playStyle?: string | undefined;
  readonly coTiming?: string | undefined;
  readonly targetPolicy?: string | undefined;
  readonly speechGuidance?: string | undefined;
}

export interface PersonaDraftPatch {
  readonly name?: string | undefined;
  readonly summary?: string | undefined;
  readonly speakingStyle?: SpeakingStylePatch | undefined;
  readonly roleTendencies?:
    | {
        readonly [K in RoleId]?: RoleTendencyPatch | undefined;
      }
    | undefined;
  readonly situationHeuristics?:
    | {
        readonly [K in SituationTag]?: string | undefined;
      }
    | undefined;
  readonly fewShotExamples?: readonly FewShotExample[] | undefined;
  readonly conversationSummary?: string | undefined;
}

export type PersonaValidationResult =
  | {
      readonly ok: true;
      readonly value: PersonaDocument;
    }
  | {
      readonly ok: false;
      readonly errors: readonly string[];
    };
