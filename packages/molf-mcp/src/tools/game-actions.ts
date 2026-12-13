import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type EventSeq, parseEventSeq, parsePlayerId } from "@molf/engine";
import { number, string } from "zod";
import {
  handleCaughtToolError,
  type McpToolDeps,
  makeErrorToolResult,
  NIGHT_ACTION_ENUM,
  RESPONSE_FORMAT_ENUM,
  requireVillageId,
  resolveClientActionId,
  SPEECH_CHANNEL_ENUM,
} from "./helpers";

const POST_SPEECH_INPUT_SCHEMA = {
  villageId: string().min(1),
  channel: SPEECH_CHANNEL_ENUM,
  content: string().min(1).max(1000),
  replyToSeq: number().int().min(1).optional(),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
  clientActionId: string().min(1).optional(),
};

const CAST_VOTE_INPUT_SCHEMA = {
  villageId: string().min(1),
  targetPlayerId: string().min(1),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
  clientActionId: string().min(1).optional(),
};

const SUBMIT_NIGHT_ACTION_INPUT_SCHEMA = {
  villageId: string().min(1),
  actionKind: NIGHT_ACTION_ENUM,
  targetPlayerId: string().min(1),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
  clientActionId: string().min(1).optional(),
};

export function registerGameActionTools(
  server: McpServer,
  deps: McpToolDeps,
): void {
  const { apiClient, makeJsonToolResult } = deps;

  server.registerTool(
    "post_speech",
    {
      title: "Post Speech",
      description:
        "【運用手順 5a/発言】昼フェーズは channel='public'、夜の人狼囁きは channel='wolf'、死亡後の霊界は channel='grave'、独り言は channel='monologue' で発言する。発言後は返却 seq を next afterSeq に反映し wait_for_events へ戻る（毎回発言必須ではなくパス可）。",
      inputSchema: POST_SPEECH_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const villageIdResult = requireVillageId(args.villageId);
        if (!villageIdResult.ok) {
          return villageIdResult.error;
        }
        const villageIdOrErr = villageIdResult.value;
        const clientActionId = resolveClientActionId(args.clientActionId);
        if (clientActionId === null) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            "Invalid clientActionId",
          );
        }
        let replyToSeq: EventSeq | undefined;
        if (args.replyToSeq !== undefined) {
          const parsedSeq = parseEventSeq(args.replyToSeq);
          if (parsedSeq === null) {
            return makeErrorToolResult(
              "VALIDATION_ERROR",
              `Invalid replyToSeq: ${args.replyToSeq}`,
            );
          }
          replyToSeq = parsedSeq;
        }
        const result = await apiClient.postSpeech(villageIdOrErr, {
          channel: args.channel,
          content: args.content,
          ...(replyToSeq !== undefined ? { replyToSeq } : {}),
          clientActionId,
        });
        return makeJsonToolResult(result, undefined, {
          toolName: "post_speech",
          responseFormat: args.responseFormat,
          villageId: result.villageId,
          phase: result.phase,
          dayNumber: result.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "cast_vote",
    {
      title: "Cast Vote",
      description:
        "【運用手順 5b/投票】vote フェーズ中に生存中の他プレイヤー targetPlayerId へ投票する。締切前なら再送信で投票先変更可。投票後は wait_for_events へ戻る。",
      inputSchema: CAST_VOTE_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const villageIdResult = requireVillageId(args.villageId);
        if (!villageIdResult.ok) {
          return villageIdResult.error;
        }
        const villageIdOrErr = villageIdResult.value;
        const targetPlayerId = parsePlayerId(args.targetPlayerId);
        if (targetPlayerId === null) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            `Invalid targetPlayerId: ${args.targetPlayerId}`,
          );
        }
        const clientActionId = resolveClientActionId(args.clientActionId);
        if (clientActionId === null) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            "Invalid clientActionId",
          );
        }
        const result = await apiClient.castVote(villageIdOrErr, {
          targetPlayerId,
          clientActionId,
        });
        return makeJsonToolResult(result, undefined, {
          toolName: "cast_vote",
          responseFormat: args.responseFormat,
          villageId: result.villageId,
          phase: result.phase,
          dayNumber: result.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "submit_night_action",
    {
      title: "Submit Night Action",
      description:
        "【運用手順 5c/夜能力】night フェーズ中に役職能力を送信する。Day 1 は seer('fortune') のみ、Day 2+ は seer('fortune'), bodyguard('guard'), werewolf('attack') が実行可。送信後は wait_for_events へ戻る。",
      inputSchema: SUBMIT_NIGHT_ACTION_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const villageIdResult = requireVillageId(args.villageId);
        if (!villageIdResult.ok) {
          return villageIdResult.error;
        }
        const villageIdOrErr = villageIdResult.value;
        const targetPlayerId = parsePlayerId(args.targetPlayerId);
        if (targetPlayerId === null) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            `Invalid targetPlayerId: ${args.targetPlayerId}`,
          );
        }
        const clientActionId = resolveClientActionId(args.clientActionId);
        if (clientActionId === null) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            "Invalid clientActionId",
          );
        }
        const result = await apiClient.submitNightAction(villageIdOrErr, {
          actionKind: args.actionKind,
          targetPlayerId,
          clientActionId,
        });
        return makeJsonToolResult(result, undefined, {
          toolName: "submit_night_action",
          responseFormat: args.responseFormat,
          villageId: result.villageId,
          phase: result.phase,
          dayNumber: result.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );
}
