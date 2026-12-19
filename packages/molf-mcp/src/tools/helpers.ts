import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  type EventPhase,
  isPlainObject,
  NIGHT_ACTION_KINDS,
  type PlayerId,
  parseClientActionId,
  parsePersonaId,
  parseVillageId,
  ROLE_IDS,
  SPEECH_CHANNELS,
  VILLAGE_STATUSES,
  type VillageId,
} from "@molf/engine";
import { type PersonaDocument, SITUATION_TAGS } from "@molf/persona";
import { enum as zEnum } from "zod";
import { type MolfApiClient, MolfApiError } from "../api-client";
import {
  type McpUsageRecorder,
  RESPONSE_FORMATS,
  type ResponseFormat,
} from "../usage";
import { WAKE_ON_CONDITIONS, type WaitTimingConfig } from "../wait-constants";

export const ROLE_ID_ENUM = zEnum(ROLE_IDS);
export const JOINABLE_PARTICIPANT_KIND_ENUM = zEnum(["ai_agent", "bot"]);
export const RESPONSE_FORMAT_ENUM = zEnum(RESPONSE_FORMATS);
export const WAKE_ON_ENUM = zEnum(WAKE_ON_CONDITIONS);
export const SITUATION_TAG_ENUM = zEnum(SITUATION_TAGS);
export const VILLAGE_STATUS_ENUM = zEnum(VILLAGE_STATUSES);
export const SPEECH_CHANNEL_ENUM = zEnum(SPEECH_CHANNELS);
export const NIGHT_ACTION_ENUM = zEnum(NIGHT_ACTION_KINDS);

export interface MakeJsonToolResultOptions {
  readonly toolName?: string | undefined;
  readonly responseFormat?: ResponseFormat | undefined;
  readonly compactSummary?: string | undefined;
  readonly villageId?: VillageId | null | undefined;
  readonly playerId?: PlayerId | null | undefined;
  readonly phase?: EventPhase | null | undefined;
  readonly dayNumber?: number | null | undefined;
  readonly usageRecorder?: McpUsageRecorder | undefined;
}

export type MakeJsonToolResult = (
  payload: object,
  textOverride?: string,
  options?: Omit<MakeJsonToolResultOptions, "usageRecorder">,
) => CallToolResult;

export interface McpToolDeps {
  readonly apiClient: MolfApiClient;
  readonly waitTiming?: Partial<WaitTimingConfig> | undefined;
  readonly makeJsonToolResult: MakeJsonToolResult;
}

export function makeJsonToolResult(
  payload: object,
  textOverride?: string,
  options?: MakeJsonToolResultOptions,
): CallToolResult {
  const format: ResponseFormat = options?.responseFormat ?? "legacy";
  let text: string;
  let serializedPayload: string | undefined;
  let includeStructured = true;

  if (format === "text_only") {
    serializedPayload = JSON.stringify(payload);
    text = serializedPayload;
    includeStructured = false;
  } else if (format === "compact_structured") {
    if (options?.compactSummary !== undefined) {
      text = options.compactSummary;
    } else {
      serializedPayload = JSON.stringify(payload);
      text = serializedPayload;
    }
    includeStructured = true;
  } else {
    text = textOverride ?? JSON.stringify(payload, null, 2);
    includeStructured = true;
  }

  const structured =
    includeStructured && isPlainObject(payload) ? payload : undefined;

  if (options?.usageRecorder !== undefined) {
    const serializedForUsage =
      structured !== undefined
        ? `${text}\n${serializedPayload ?? JSON.stringify(structured)}`
        : text;
    options.usageRecorder.record({
      villageId: options.villageId,
      playerId: options.playerId,
      phase: options.phase,
      dayNumber: options.dayNumber,
      toolName: options.toolName ?? "unknown",
      responseFormat: format,
      serializedPayloadText: serializedForUsage,
    });
  }

  return {
    content: [{ type: "text", text }],
    ...(structured !== undefined ? { structuredContent: structured } : {}),
  };
}

export function createServerToolHelpers(usageRecorder?: McpUsageRecorder): {
  makeJsonToolResult: MakeJsonToolResult;
} {
  return {
    makeJsonToolResult(payload, textOverride, options) {
      return makeJsonToolResult(payload, textOverride, {
        ...options,
        usageRecorder,
      });
    },
  };
}

export function makeErrorToolResult(
  code: string,
  message: string,
  details?: Readonly<Record<string, unknown>>,
): CallToolResult {
  const errorPayload = {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(errorPayload, null, 2),
      },
    ],
    structuredContent: errorPayload,
  };
}

export function handleCaughtToolError(error: unknown): CallToolResult {
  if (error instanceof MolfApiError) {
    return makeErrorToolResult(
      error.apiError.code,
      error.apiError.message,
      error.apiError.details,
    );
  }
  const message = error instanceof Error ? error.message : String(error);
  return makeErrorToolResult("INTERNAL_ERROR", message);
}

export function resolveClientActionId(raw: string | undefined) {
  const candidate = raw ?? crypto.randomUUID();
  return parseClientActionId(candidate);
}

type ParsedVillageIdResult =
  | { readonly ok: true; readonly value: VillageId }
  | { readonly ok: false; readonly error: CallToolResult };

export function requireVillageId(raw: string): ParsedVillageIdResult {
  const parsed = parseVillageId(raw);
  if (parsed === null) {
    return {
      ok: false,
      error: makeErrorToolResult(
        "VALIDATION_ERROR",
        `Invalid villageId: ${raw}`,
      ),
    };
  }
  return { ok: true, value: parsed };
}

export function readTemplateVar(
  raw: string | string[] | undefined,
): string | undefined {
  if (typeof raw === "string") {
    return raw;
  }
  if (Array.isArray(raw)) {
    return raw[0];
  }
  return undefined;
}

export async function resolvePersonaForSession(
  apiClient: MolfApiClient,
  rawPersonaId?: string,
): Promise<PersonaDocument> {
  if (rawPersonaId !== undefined && rawPersonaId.trim().length > 0) {
    const parsedId = parsePersonaId(rawPersonaId.trim());
    if (parsedId === null) {
      throw new MolfApiError(400, {
        code: "VALIDATION_ERROR",
        message: `Invalid personaId: ${rawPersonaId}`,
        retryable: false,
      });
    }
    const fetched = await apiClient.getPersona(parsedId);
    return fetched.persona;
  }
  const active = await apiClient.getActivePersona();
  return active.persona;
}
