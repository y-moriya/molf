import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { parsePersonaId, type RoleId } from "@molf/engine";
import {
  createPersonaDraftFromVanilla,
  type FewShotExample,
  PERSONA_LIMITS,
  type PersonaDocument,
  type PersonaDraftPatch,
  parsePersonaDocument,
  patchPersonaDraft,
  renderPersonaSystemPrompt,
  VANILLA_PERSONA_ID,
} from "@molf/persona";
import {
  array,
  boolean,
  number,
  object,
  record,
  string,
  unknown,
  type infer as ZodInfer,
} from "zod";
import {
  handleCaughtToolError,
  type McpToolDeps,
  makeErrorToolResult,
  ROLE_ID_ENUM,
  resolveClientActionId,
  SITUATION_TAG_ENUM,
} from "./helpers";

const ROLE_TENDENCY_PATCH_SCHEMA = object({
  playStyle: string().min(1).max(PERSONA_LIMITS.playStyleMax).optional(),
  coTiming: string().min(1).max(PERSONA_LIMITS.coTimingMax).optional(),
  targetPolicy: string().min(1).max(PERSONA_LIMITS.targetPolicyMax).optional(),
  speechGuidance: string()
    .min(1)
    .max(PERSONA_LIMITS.speechGuidanceMax)
    .optional(),
});

const FEW_SHOT_EXAMPLE_SCHEMA = object({
  situation: SITUATION_TAG_ENUM,
  context: string().min(1).max(PERSONA_LIMITS.fewShotContextMax).optional(),
  utterance: string().min(1).max(PERSONA_LIMITS.fewShotUtteranceMax),
  note: string().min(1).max(PERSONA_LIMITS.fewShotNoteMax).optional(),
});

const SITUATION_HEURISTIC_SCHEMA = string()
  .min(1)
  .max(PERSONA_LIMITS.situationHeuristicMax)
  .optional();

const PERSONA_PATCH_SCHEMA = object({
  name: string().min(1).max(PERSONA_LIMITS.nameMax).optional(),
  summary: string().min(1).max(PERSONA_LIMITS.summaryMax).optional(),
  speakingStyle: object({
    firstPerson: string().min(1).max(PERSONA_LIMITS.firstPersonMax).optional(),
    secondPersonStyle: string()
      .min(1)
      .max(PERSONA_LIMITS.secondPersonStyleMax)
      .optional(),
    tone: string().min(1).max(PERSONA_LIMITS.toneMax).optional(),
    sentenceEndings: array(
      string().min(1).max(PERSONA_LIMITS.sentenceEndingMax),
    )
      .max(PERSONA_LIMITS.sentenceEndingsMaxCount)
      .optional(),
    lengthRangeChars: object({
      min: number()
        .int()
        .min(PERSONA_LIMITS.lengthRangeMin)
        .max(PERSONA_LIMITS.lengthRangeMax)
        .optional(),
      max: number()
        .int()
        .min(PERSONA_LIMITS.lengthRangeMin)
        .max(PERSONA_LIMITS.lengthRangeMax)
        .optional(),
    }).optional(),
    catchphrases: array(string().min(1).max(PERSONA_LIMITS.catchphraseMax))
      .max(PERSONA_LIMITS.catchphrasesMaxCount)
      .optional(),
    ngWords: array(string().min(1).max(PERSONA_LIMITS.ngWordMax))
      .max(PERSONA_LIMITS.ngWordsMaxCount)
      .optional(),
    reactionStyle: string()
      .min(1)
      .max(PERSONA_LIMITS.reactionStyleMax)
      .optional(),
  }).optional(),
  roleTendencies: object({
    villager: ROLE_TENDENCY_PATCH_SCHEMA.optional(),
    werewolf: ROLE_TENDENCY_PATCH_SCHEMA.optional(),
    madman: ROLE_TENDENCY_PATCH_SCHEMA.optional(),
    seer: ROLE_TENDENCY_PATCH_SCHEMA.optional(),
    medium: ROLE_TENDENCY_PATCH_SCHEMA.optional(),
    bodyguard: ROLE_TENDENCY_PATCH_SCHEMA.optional(),
  }).optional(),
  situationHeuristics: object({
    prologue: SITUATION_HEURISTIC_SCHEMA,
    earlyDay: SITUATION_HEURISTIC_SCHEMA,
    midDay: SITUATION_HEURISTIC_SCHEMA,
    lateDay: SITUATION_HEURISTIC_SCHEMA,
    underSuspicion: SITUATION_HEURISTIC_SCHEMA,
    voteDecision: SITUATION_HEURISTIC_SCHEMA,
    nightAction: SITUATION_HEURISTIC_SCHEMA,
    wolfWhisper: SITUATION_HEURISTIC_SCHEMA,
    epilogue: SITUATION_HEURISTIC_SCHEMA,
  }).optional(),
  fewShotExamples: array(FEW_SHOT_EXAMPLE_SCHEMA)
    .max(PERSONA_LIMITS.fewShotExamplesMaxCount)
    .optional(),
  conversationSummary: string()
    .min(1)
    .max(PERSONA_LIMITS.conversationSummaryMax)
    .optional(),
});

const LIST_PERSONAS_INPUT_SCHEMA = {};

const GET_PERSONA_INPUT_SCHEMA = {
  personaId: string().min(1).optional(),
};

const CREATE_PERSONA_DRAFT_INPUT_SCHEMA = {
  id: string().min(3).max(PERSONA_LIMITS.nameMax),
  name: string().min(1).max(PERSONA_LIMITS.nameMax),
  summary: string().min(1).max(PERSONA_LIMITS.summaryMax).optional(),
  conversationSummary: string()
    .min(1)
    .max(PERSONA_LIMITS.conversationSummaryMax)
    .optional(),
};

const UPDATE_PERSONA_DRAFT_INPUT_SCHEMA = {
  draft: record(string(), unknown()).optional(),
  personaId: string().min(1).optional(),
  patch: PERSONA_PATCH_SCHEMA,
  conversationSummary: string()
    .min(1)
    .max(PERSONA_LIMITS.conversationSummaryMax)
    .optional(),
};

const PREVIEW_PERSONA_INPUT_SCHEMA = {
  persona: record(string(), unknown()),
  role: ROLE_ID_ENUM.optional(),
};

const SAVE_PERSONA_INPUT_SCHEMA = {
  persona: record(string(), unknown()),
  setAsActive: boolean().optional(),
  clientActionId: string().min(1).optional(),
};

const DELETE_PERSONA_INPUT_SCHEMA = {
  personaId: string().min(1),
};

function buildPersonaPatchFromValidatedInput(
  parsedPatch: ZodInfer<typeof PERSONA_PATCH_SCHEMA>,
  topLevelConversationSummary?: string,
): PersonaDraftPatch {
  const mergedConversationSummary =
    topLevelConversationSummary ?? parsedPatch.conversationSummary;

  const fewShotExamples: readonly FewShotExample[] | undefined =
    parsedPatch.fewShotExamples?.map((ex) => ({
      situation: ex.situation,
      utterance: ex.utterance,
      ...(ex.context !== undefined ? { context: ex.context } : {}),
      ...(ex.note !== undefined ? { note: ex.note } : {}),
    }));

  return {
    ...(parsedPatch.name !== undefined ? { name: parsedPatch.name } : {}),
    ...(parsedPatch.summary !== undefined
      ? { summary: parsedPatch.summary }
      : {}),
    ...(parsedPatch.speakingStyle !== undefined
      ? { speakingStyle: parsedPatch.speakingStyle }
      : {}),
    ...(parsedPatch.roleTendencies !== undefined
      ? { roleTendencies: parsedPatch.roleTendencies }
      : {}),
    ...(parsedPatch.situationHeuristics !== undefined
      ? { situationHeuristics: parsedPatch.situationHeuristics }
      : {}),
    ...(fewShotExamples !== undefined ? { fewShotExamples } : {}),
    ...(mergedConversationSummary !== undefined
      ? { conversationSummary: mergedConversationSummary }
      : {}),
  };
}

export function registerPersonaTools(
  server: McpServer,
  deps: McpToolDeps,
): void {
  const { apiClient, makeJsonToolResult } = deps;

  server.registerTool(
    "list_personas",
    {
      title: "List Personas",
      description:
        "【人格管理 1/一覧】自分が保存した人格一覧と現在の activePersonaId（未設定時は Vanilla が使われる）を取得する。",
      inputSchema: LIST_PERSONAS_INPUT_SCHEMA,
    },
    async () => {
      try {
        const listed = await apiClient.listPersonas();
        const payload = {
          personas: listed.personas,
          activePersonaId: listed.activePersonaId,
          fallbackVanillaId: VANILLA_PERSONA_ID,
        };
        return makeJsonToolResult(payload, undefined, {
          toolName: "list_personas",
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "get_persona",
    {
      title: "Get Persona",
      description:
        "【人格管理 2/詳細取得】指定 personaId または現在のアクティブ人格（未設定なら Vanilla）と renderPersonaSystemPrompt 結果を返す。Resources 非対応クライアントのフォールバック経路としても使う。",
      inputSchema: GET_PERSONA_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        let persona: PersonaDocument;
        let isActive = false;
        if (args.personaId !== undefined) {
          const parsedId = parsePersonaId(args.personaId);
          if (parsedId === null) {
            return makeErrorToolResult(
              "VALIDATION_ERROR",
              `Invalid personaId: ${args.personaId}`,
            );
          }
          const fetched = await apiClient.getPersona(parsedId);
          persona = fetched.persona;
          isActive = fetched.isActive ?? false;
        } else {
          const active = await apiClient.getActivePersona();
          persona = active.persona;
          isActive = active.isActive ?? persona.id !== VANILLA_PERSONA_ID;
        }
        const personaPrompt = renderPersonaSystemPrompt(persona);
        return makeJsonToolResult(
          { persona, isActive, personaPrompt },
          personaPrompt,
          { toolName: "get_persona" },
        );
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "create_persona_draft",
    {
      title: "Create Persona Draft",
      description:
        "【人格形成 1/下書き作成】build_persona 対話の最初に呼び出し、Vanilla をベースとした編集用 PersonaDocument JSON 下書きとプロンプトプレビューを生成する。次は update_persona_draft でユーザー要望を反映する。",
      inputSchema: CREATE_PERSONA_DRAFT_INPUT_SCHEMA,
    },
    async (args) => {
      const result = createPersonaDraftFromVanilla({
        id: args.id,
        name: args.name,
        ...(args.summary !== undefined ? { summary: args.summary } : {}),
        ...(args.conversationSummary !== undefined
          ? { conversationSummary: args.conversationSummary }
          : {}),
        nowIso: new Date().toISOString(),
      });
      if (!result.ok) {
        return makeErrorToolResult(
          "VALIDATION_ERROR",
          `Invalid persona draft parameters: ${result.errors.join("; ")}`,
          { errors: result.errors },
        );
      }
      const previewPrompt = renderPersonaSystemPrompt(result.value);
      return makeJsonToolResult(
        { draft: result.value, previewPrompt },
        `Created persona draft ${result.value.id}.\n\n${previewPrompt}`,
        { toolName: "create_persona_draft" },
      );
    },
  );

  server.registerTool(
    "update_persona_draft",
    {
      title: "Update Persona Draft",
      description:
        "【人格形成 2/下書き更新（ステートレス）】渡された draft JSON または保存済み personaId に patch を適用し、検証済みの最新 draft JSON とプレビューを返す。納得できるまで繰り返し、次に preview_persona または save_persona を呼ぶ。",
      inputSchema: UPDATE_PERSONA_DRAFT_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        let baseRaw: unknown = args.draft;
        if (baseRaw === undefined) {
          if (args.personaId === undefined) {
            return makeErrorToolResult(
              "VALIDATION_ERROR",
              "Either draft or personaId must be provided",
            );
          }
          const parsedId = parsePersonaId(args.personaId);
          if (parsedId === null) {
            return makeErrorToolResult(
              "VALIDATION_ERROR",
              `Invalid personaId: ${args.personaId}`,
            );
          }
          const fetched = await apiClient.getPersona(parsedId);
          baseRaw = fetched.persona;
        }

        const parsedBase = parsePersonaDocument(baseRaw);
        if (!parsedBase.ok) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            `Base draft is not a valid PersonaDocument: ${parsedBase.errors.join("; ")}`,
            { errors: parsedBase.errors },
          );
        }

        const normalizedPatch = buildPersonaPatchFromValidatedInput(
          args.patch,
          args.conversationSummary,
        );
        const updated = patchPersonaDraft(
          parsedBase.value,
          normalizedPatch,
          new Date().toISOString(),
        );
        if (!updated.ok) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            `Updated draft failed validation: ${updated.errors.join("; ")}`,
            { errors: updated.errors },
          );
        }

        const previewPrompt = renderPersonaSystemPrompt(updated.value);
        return makeJsonToolResult(
          { draft: updated.value, previewPrompt },
          `Updated persona draft ${updated.value.id}.\n\n${previewPrompt}`,
          { toolName: "update_persona_draft" },
        );
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "preview_persona",
    {
      title: "Preview Persona",
      description:
        "【人格形成 3/プレビュー検証】PersonaDocument の完全性を検証し、特定役職 (role) または全役職向けのシステムプロンプト描画結果を返す。保存前の最終確認に使う。",
      inputSchema: PREVIEW_PERSONA_INPUT_SCHEMA,
    },
    async (args) => {
      const parsed = parsePersonaDocument(args.persona);
      if (!parsed.ok) {
        return makeErrorToolResult(
          "VALIDATION_ERROR",
          `Persona validation failed: ${parsed.errors.join("; ")}`,
          { valid: false, errors: parsed.errors },
        );
      }
      const role: RoleId | undefined = args.role;
      const previewPrompt = renderPersonaSystemPrompt(
        parsed.value,
        role !== undefined ? { role } : undefined,
      );
      return makeJsonToolResult(
        { valid: true, persona: parsed.value, previewPrompt },
        previewPrompt,
        { toolName: "preview_persona" },
      );
    },
  );

  server.registerTool(
    "save_persona",
    {
      title: "Save Persona",
      description:
        "【人格形成 4/保存】6 役職・9 局面・禁止タグ検査をすべて満たした完全な PersonaDocument を D1 へ永続化する（上限 20 件/ユーザー）。必要なら setAsActive=true で既定人格にする。",
      inputSchema: SAVE_PERSONA_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const clientActionId = resolveClientActionId(args.clientActionId);
        if (clientActionId === null) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            "Invalid clientActionId",
          );
        }
        const parsed = parsePersonaDocument(args.persona);
        if (!parsed.ok) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            `Cannot save invalid PersonaDocument: ${parsed.errors.join("; ")}`,
            { errors: parsed.errors },
          );
        }
        const saved = await apiClient.savePersona({
          persona: parsed.value,
          ...(args.setAsActive !== undefined
            ? { setAsActive: args.setAsActive }
            : {}),
          clientActionId,
        });
        return makeJsonToolResult(saved, undefined, {
          toolName: "save_persona",
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "delete_persona",
    {
      title: "Delete Persona",
      description:
        "【人格管理/削除】指定した保存済み人格を削除する（Vanilla 既定人格は削除対象外）。",
      inputSchema: DELETE_PERSONA_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const personaId = parsePersonaId(args.personaId);
        if (personaId === null) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            `Invalid personaId: ${args.personaId}`,
          );
        }
        if (personaId === VANILLA_PERSONA_ID) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            "Built-in vanilla persona cannot be deleted",
          );
        }
        const result = await apiClient.deletePersona(personaId);
        return makeJsonToolResult(result, undefined, {
          toolName: "delete_persona",
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );
}
