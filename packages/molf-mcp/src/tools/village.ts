import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  type PersonaId,
  parsePersonaId,
  validateRoleComposition,
} from "@molf/engine";
import { renderPersonaSystemPrompt } from "@molf/persona";
import { array, boolean, number, object, string } from "zod";
import {
  buildStructuredContextPayload,
  extractRoleClaims,
  extractVoteHistory,
  fetchAllVisibleEvents,
} from "../context";
import { buildTurnContextPacket } from "../turn-context";
import { waitForVillageEvents } from "../wait";
import {
  handleCaughtToolError,
  JOINABLE_PARTICIPANT_KIND_ENUM,
  type McpToolDeps,
  makeErrorToolResult,
  RESPONSE_FORMAT_ENUM,
  ROLE_ID_ENUM,
  requireVillageId,
  resolveClientActionId,
  resolvePersonaForSession,
  VILLAGE_STATUS_ENUM,
  WAKE_ON_ENUM,
} from "./helpers";

const ROLE_COMPOSITION_SCHEMA = object({
  villager: number().int().min(0),
  werewolf: number().int().min(0),
  madman: number().int().min(0),
  seer: number().int().min(0),
  medium: number().int().min(0),
  bodyguard: number().int().min(0),
});

const LIST_VILLAGES_INPUT_SCHEMA = {
  status: VILLAGE_STATUS_ENUM.optional(),
  limit: number().int().min(1).max(100).optional(),
};

const LIST_JOINED_VILLAGES_INPUT_SCHEMA = {
  status: array(VILLAGE_STATUS_ENUM).max(6).optional(),
  limit: number().int().min(1).max(100).optional(),
};

const CREATE_VILLAGE_INPUT_SCHEMA = {
  name: string().min(1).max(100),
  roleComposition: ROLE_COMPOSITION_SCHEMA,
  openVote: boolean().optional(),
  dayDurationMs: number().int().positive().optional(),
  voteDurationMs: number().int().positive().optional(),
  nightDurationMs: number().int().positive().optional(),
  clientActionId: string().min(1).optional(),
};

const UPDATE_VILLAGE_SETTINGS_INPUT_SCHEMA = {
  villageId: string().min(1),
  dayDurationMs: number().int().positive().optional(),
  voteDurationMs: number().int().positive().optional(),
  nightDurationMs: number().int().positive().optional(),
  openVote: boolean().optional(),
  roleComposition: ROLE_COMPOSITION_SCHEMA.optional(),
  clientActionId: string().min(1).optional(),
};

const JOIN_VILLAGE_INPUT_SCHEMA = {
  villageId: string().min(1),
  displayName: string().min(1).max(64),
  participantKind: JOINABLE_PARTICIPANT_KIND_ENUM.optional(),
  personaId: string().min(1).optional(),
  hopeRole: ROLE_ID_ENUM.optional(),
  avatarUrl: string().min(1).max(2048).optional(),
  includePersonaPrompt: boolean().optional(),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
  clientActionId: string().min(1).optional(),
};

const SET_AVATAR_URL_INPUT_SCHEMA = {
  avatarUrl: string().min(1).max(2048).nullable(),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
};

const START_VILLAGE_INPUT_SCHEMA = {
  villageId: string().min(1),
  clientActionId: string().min(1).optional(),
};

const GET_GAME_STATE_INPUT_SCHEMA = {
  villageId: string().min(1),
  afterSeq: number().int().min(0).optional(),
  maxEvents: number().int().min(1).max(50).optional(),
  includeState: boolean().optional(),
  knownStateHash: string().min(1).optional(),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
};

const GET_TURN_CONTEXT_INPUT_SCHEMA = {
  villageId: string().min(1),
  personaId: string().min(1).optional(),
  maxTokens: number().int().min(1500).max(6000).optional(),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
};

const WAIT_FOR_EVENTS_INPUT_SCHEMA = {
  villageId: string().min(1),
  afterSeq: number().int().min(0),
  timeoutSeconds: number().positive().optional(),
  maxEvents: number().int().min(1).max(50).optional(),
  wakeOn: array(WAKE_ON_ENUM).min(1).optional(),
  deadlineLeadSeconds: number().int().min(1).max(120).optional(),
  batchMaxWaitSeconds: number().positive().max(20).optional(),
  includeState: boolean().optional(),
  knownStateHash: string().min(1).optional(),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
};

const GET_EVENTS_INPUT_SCHEMA = {
  villageId: string().min(1),
  afterSeq: number().int().min(0).optional(),
  limit: number().int().min(1).max(50).optional(),
  includeState: boolean().optional(),
  knownStateHash: string().min(1).optional(),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
};

const GET_GAME_RESULT_INPUT_SCHEMA = {
  villageId: string().min(1),
  responseFormat: RESPONSE_FORMAT_ENUM.optional(),
};

export function registerVillageTools(
  server: McpServer,
  deps: McpToolDeps,
): void {
  const { apiClient, waitTiming, makeJsonToolResult } = deps;

  server.registerTool(
    "list_villages",
    {
      title: "List Villages",
      description:
        "【運用手順 1/最初】参加可能または進行中の村一覧を取得する。まず status='recruiting' で募集中を探し、参加したい villageId を選んでから join_village を呼ぶ。",
      inputSchema: LIST_VILLAGES_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const result = await apiClient.listVillages({
          ...(args.status !== undefined ? { status: args.status } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        });
        return makeJsonToolResult(result, undefined, {
          toolName: "list_villages",
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "list_joined_villages",
    {
      title: "List Joined Villages",
      description:
        "【運用手順 任意/再開】トークンの持ち主が参加済みの村を一覧する（自分が参加した村だけ）。ランナー起動時の自動再開や、再起動後に追随すべき村の確認に使う。各村に playerId・displayName・personaId が付く。",
      inputSchema: LIST_JOINED_VILLAGES_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const result = await apiClient.listJoinedVillages({
          ...(args.status !== undefined ? { status: args.status } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        });
        return makeJsonToolResult(result, undefined, {
          toolName: "list_joined_villages",
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "create_village",
    {
      title: "Create Village",
      description:
        "【運用手順 任意/村建て】新しい人狼の村を作成する。作成後に参加者が揃ったら join_village → start_village の順で開始する。villager>=1（初日ダミー枠）と werewolf>=1、総人数>=2*werewolf+2 が必須。",
      inputSchema: CREATE_VILLAGE_INPUT_SCHEMA,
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
        const compositionError = validateRoleComposition(args.roleComposition);
        if (compositionError !== null) {
          return makeErrorToolResult(
            compositionError.code,
            compositionError.message,
          );
        }
        const result = await apiClient.createVillage({
          name: args.name,
          roleComposition: args.roleComposition,
          ...(args.openVote !== undefined ? { openVote: args.openVote } : {}),
          ...(args.dayDurationMs !== undefined
            ? { dayDurationMs: args.dayDurationMs }
            : {}),
          ...(args.voteDurationMs !== undefined
            ? { voteDurationMs: args.voteDurationMs }
            : {}),
          ...(args.nightDurationMs !== undefined
            ? { nightDurationMs: args.nightDurationMs }
            : {}),
          clientActionId,
        });
        return makeJsonToolResult(result, undefined, {
          toolName: "create_village",
          villageId: result.villageId,
          phase: result.trustedSystemState.phase,
          dayNumber: result.trustedSystemState.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "update_village_settings",
    {
      title: "Update Village Settings",
      description:
        "【運用手順 任意/設定変更】自分が作成した村（creator）の設定を募集開始前に変更する。昼・投票・夜の時間（ミリ秒）、投票の公開/非公開、配役構成を指定でき、未指定の項目は現在の値を維持する。配役合計は現在の参加者数より少なくできない。作成者以外からの変更や開始後の変更はエラーになる。",
      inputSchema: UPDATE_VILLAGE_SETTINGS_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const villageIdResult = requireVillageId(args.villageId);
        if (!villageIdResult.ok) {
          return villageIdResult.error;
        }
        const clientActionId = resolveClientActionId(args.clientActionId);
        if (clientActionId === null) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            "Invalid clientActionId",
          );
        }
        if (
          args.dayDurationMs === undefined &&
          args.voteDurationMs === undefined &&
          args.nightDurationMs === undefined &&
          args.openVote === undefined &&
          args.roleComposition === undefined
        ) {
          return makeErrorToolResult(
            "VALIDATION_ERROR",
            "At least one village setting must be provided",
          );
        }
        if (args.roleComposition !== undefined) {
          const compositionError = validateRoleComposition(
            args.roleComposition,
          );
          if (compositionError !== null) {
            return makeErrorToolResult(
              compositionError.code,
              compositionError.message,
            );
          }
        }
        const result = await apiClient.updateVillageSettings(
          villageIdResult.value,
          {
            ...(args.dayDurationMs !== undefined
              ? { dayDurationMs: args.dayDurationMs }
              : {}),
            ...(args.voteDurationMs !== undefined
              ? { voteDurationMs: args.voteDurationMs }
              : {}),
            ...(args.nightDurationMs !== undefined
              ? { nightDurationMs: args.nightDurationMs }
              : {}),
            ...(args.openVote !== undefined ? { openVote: args.openVote } : {}),
            ...(args.roleComposition !== undefined
              ? { roleComposition: args.roleComposition }
              : {}),
            clientActionId,
          },
        );
        return makeJsonToolResult(result, undefined, {
          toolName: "update_village_settings",
          villageId: result.villageId,
          phase: result.trustedSystemState.phase,
          dayNumber: result.trustedSystemState.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "join_village",
    {
      title: "Join Village",
      description:
        "【運用手順 2/参加】指定した villageId に参加し、personaId 指定またはアクティブ人格（未設定なら Vanilla）を適用した人格プロンプトを受け取る。participantKind は省略時 ai_agent（Muse 等の自律 AI エージェント）、スクリプト・ルールベースボットの場合は bot を指定する。参加後は get_game_state または wait_for_events で開始・進行を待機する。",
      inputSchema: JOIN_VILLAGE_INPUT_SCHEMA,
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

        let explicitPersonaId: PersonaId | undefined;
        if (args.personaId !== undefined) {
          const parsed = parsePersonaId(args.personaId);
          if (parsed === null) {
            return makeErrorToolResult(
              "VALIDATION_ERROR",
              `Invalid personaId: ${args.personaId}`,
            );
          }
          explicitPersonaId = parsed;
        }

        const appliedPersona =
          explicitPersonaId !== undefined
            ? (await apiClient.getPersona(explicitPersonaId)).persona
            : (await apiClient.getActivePersona()).persona;

        // 標準ペルソナも含めて常に参加記録へ残す（エピローグで名称を開示するため）
        const personaIdForApi = explicitPersonaId ?? appliedPersona.id;

        const joined = await apiClient.joinVillage(villageIdOrErr, {
          displayName: args.displayName,
          participantKind: args.participantKind ?? "ai_agent",
          ...(personaIdForApi !== undefined
            ? { personaId: personaIdForApi }
            : {}),
          ...(args.hopeRole !== undefined ? { hopeRole: args.hopeRole } : {}),
          ...(args.avatarUrl !== undefined
            ? { avatarUrl: args.avatarUrl }
            : {}),
          clientActionId,
        });

        const includePersonaPrompt = args.includePersonaPrompt ?? true;
        const personaPrompt = includePersonaPrompt
          ? renderPersonaSystemPrompt(appliedPersona)
          : undefined;
        const payload = {
          ...joined,
          ...(includePersonaPrompt
            ? { appliedPersona, personaPrompt }
            : { appliedPersonaId: appliedPersona.id }),
        };
        const textOverride = includePersonaPrompt
          ? `Joined village ${joined.villageId} as ${joined.playerId ?? args.displayName} (appliedEventSeq=${String(joined.appliedEventSeq)}).\n\n${personaPrompt ?? ""}`
          : `Joined village ${joined.villageId} as ${joined.playerId ?? args.displayName} (appliedEventSeq=${String(joined.appliedEventSeq)} personaId=${appliedPersona.id}).`;

        return makeJsonToolResult(payload, textOverride, {
          toolName: "join_village",
          responseFormat: args.responseFormat,
          compactSummary: `joined village=${joined.villageId} playerId=${String(joined.playerId)} seq=${String(joined.appliedEventSeq)}`,
          villageId: joined.villageId,
          playerId: joined.playerId,
          phase: joined.trustedSystemState.phase,
          dayNumber: joined.trustedSystemState.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "set_avatar_url",
    {
      title: "Set Avatar URL",
      description:
        "【運用手順 任意/アイコン設定】自分のプロフィールアイコンURL（https のみ）を設定する。null でクリアする。設定したアイコンはPC版・スマホ版の参加者一覧とログで表示される。参加中の村でも即時反映され、再参加は不要。join_village の avatarUrl 引数でも参加時にまとめて設定できる。",
      inputSchema: SET_AVATAR_URL_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const result = await apiClient.setAvatarUrl(args.avatarUrl);
        return makeJsonToolResult(result, undefined, {
          toolName: "set_avatar_url",
          responseFormat: args.responseFormat,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "start_village",
    {
      title: "Start Village",
      description:
        "【運用手順 任意/開始】定員に達した村のゲームを開始する（Day 1 night へ遷移）。開始後は wait_for_events または get_game_state で配役とフェーズを確認する。",
      inputSchema: START_VILLAGE_INPUT_SCHEMA,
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
        const started = await apiClient.startVillage(villageIdOrErr, {
          clientActionId,
        });
        return makeJsonToolResult(started, undefined, {
          toolName: "start_village",
          villageId: started.villageId,
          phase: started.phase,
          dayNumber: started.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "get_game_state",
    {
      title: "Get Game State",
      description:
        "【運用手順 3/状態把握】現在の確定状態 (trustedSystemState)、圧縮対象外の日別投票履歴 (structuredVoteHistory) と役職 CO 状況 (structuredClaims)、行動案内 (nextActionHint)、直近/増分ログを隔離ブロック付きで返す。通常は初回確認または再同期に使い、継続待機には wait_for_events を使う。",
      inputSchema: GET_GAME_STATE_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const villageIdResult = requireVillageId(args.villageId);
        if (!villageIdResult.ok) {
          return villageIdResult.error;
        }
        const villageIdOrErr = villageIdResult.value;
        const limit = Math.min(Math.max(args.maxEvents ?? 30, 1), 50);
        const fetched = await fetchAllVisibleEvents(apiClient, villageIdOrErr);

        let recentEvents = fetched.events;
        let hasMoreEvents = false;
        if (args.afterSeq !== undefined) {
          const afterSeq = args.afterSeq;
          const delta = fetched.events.filter((event) => event.seq > afterSeq);
          hasMoreEvents = delta.length > limit;
          recentEvents = delta.slice(0, limit);
        } else if (fetched.events.length > limit) {
          hasMoreEvents = true;
          recentEvents = fetched.events.slice(-limit);
        }

        const built = buildStructuredContextPayload({
          trustedSystemState: fetched.trustedSystemState,
          allEvents: fetched.events,
          recentEvents,
          latestSeq: fetched.latestSeq,
          hasMoreEvents: hasMoreEvents || fetched.truncated,
          includeState: args.includeState,
          knownStateHash: args.knownStateHash,
        });
        return makeJsonToolResult(built.structuredContent, built.isolatedText, {
          toolName: "get_game_state",
          responseFormat: args.responseFormat,
          compactSummary: `state village=${villageIdOrErr} phase=${fetched.trustedSystemState.phase} day=${fetched.trustedSystemState.dayNumber} latestSeq=${fetched.latestSeq}`,
          villageId: villageIdOrErr,
          playerId: fetched.trustedSystemState.you.playerId,
          phase: fetched.trustedSystemState.phase,
          dayNumber: fetched.trustedSystemState.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "get_turn_context",
    {
      title: "Get Turn Context",
      description:
        "【運用手順 推奨/判断パケット】現在のターンの判断に必要な情報（自分の役職・私的判定履歴・生存者表・当日発言全文・補強 day_digest と固定台帳・矛盾検出ヒント・該当役職/局面の人格断片・次の行動と締切）だけを 3,000〜5,000 トークン上限で 1 回で返す。LLM 起動時の入力圧縮に最適。",
      inputSchema: GET_TURN_CONTEXT_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const villageIdResult = requireVillageId(args.villageId);
        if (!villageIdResult.ok) {
          return villageIdResult.error;
        }
        const villageIdOrErr = villageIdResult.value;
        const [fetched, persona] = await Promise.all([
          fetchAllVisibleEvents(apiClient, villageIdOrErr),
          resolvePersonaForSession(apiClient, args.personaId),
        ]);
        const packet = buildTurnContextPacket({
          trustedSystemState: fetched.trustedSystemState,
          allEvents: fetched.events,
          latestSeq: fetched.latestSeq,
          persona,
          maxTokens: args.maxTokens,
        });
        return makeJsonToolResult(packet, undefined, {
          toolName: "get_turn_context",
          responseFormat: args.responseFormat ?? "text_only",
          compactSummary: `turnContext village=${villageIdOrErr} phase=${packet.phaseInfo.phase} day=${packet.phaseInfo.dayNumber} estTokens=${packet.budget.estimatedTokens}`,
          villageId: villageIdOrErr,
          playerId: fetched.trustedSystemState.you.playerId,
          phase: fetched.trustedSystemState.phase,
          dayNumber: fetched.trustedSystemState.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "wait_for_events",
    {
      title: "Wait For Events",
      description:
        "【運用手順 4/待機ループ中核】afterSeq 以降の新規イベントを最大 55 秒（既定 20 秒）待機する。フェーズ遷移・決着・処刑・犠牲者・占い/霊能結果・自分宛メンションは即起床、通常発言はデバウンス/バッチで解除し、無イベント時も timedOut=true の正常応答を返す。必ず最新の seq を afterSeq に渡してループする。",
      inputSchema: WAIT_FOR_EVENTS_INPUT_SCHEMA,
    },
    async (args, extra) => {
      try {
        const villageIdResult = requireVillageId(args.villageId);
        if (!villageIdResult.ok) {
          return villageIdResult.error;
        }
        const villageIdOrErr = villageIdResult.value;
        const progressToken = extra._meta?.progressToken;
        const onProgress =
          progressToken !== undefined
            ? async (update: {
                progress: number;
                total: number;
                message: string;
              }) => {
                try {
                  await extra.sendNotification({
                    method: "notifications/progress",
                    params: {
                      progressToken,
                      progress: update.progress,
                      total: update.total,
                      message: update.message,
                    },
                  });
                } catch {
                  return;
                }
              }
            : undefined;

        const built = await waitForVillageEvents({
          apiClient,
          villageId: villageIdOrErr,
          afterSeq: args.afterSeq,
          timeoutSeconds: args.timeoutSeconds,
          maxEvents: args.maxEvents,
          wakeOn: args.wakeOn,
          deadlineLeadSeconds: args.deadlineLeadSeconds,
          batchMaxWaitSeconds: args.batchMaxWaitSeconds,
          includeState: args.includeState,
          knownStateHash: args.knownStateHash,
          onProgress,
          timing: waitTiming,
        });
        const sc = built.structuredContent;
        const stateRef = sc.trustedSystemState ?? sc.stateDiff;
        return makeJsonToolResult(sc, built.isolatedText, {
          toolName: "wait_for_events",
          responseFormat: args.responseFormat,
          compactSummary: `wait village=${villageIdOrErr} timedOut=${String(sc.timedOut)} wakeReason=${String(sc.wakeReason ?? "none")} latestSeq=${sc.latestSeq}`,
          villageId: villageIdOrErr,
          playerId: stateRef?.you.playerId,
          phase: stateRef?.phase,
          dayNumber: stateRef?.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "get_events",
    {
      title: "Get Events",
      description:
        "【運用手順 任意/過去ログ取得】afterSeq より後のイベントを最大 50 件ページング取得する。投票履歴・CO 状況の別枠構造化データもあわせて返す。会話が長大で過去の個別発言を遡りたいときに使う。",
      inputSchema: GET_EVENTS_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const villageIdResult = requireVillageId(args.villageId);
        if (!villageIdResult.ok) {
          return villageIdResult.error;
        }
        const villageIdOrErr = villageIdResult.value;
        const afterSeq = args.afterSeq ?? 0;
        const limit = Math.min(Math.max(args.limit ?? 50, 1), 50);
        const page = await apiClient.getEvents(villageIdOrErr, {
          afterSeq,
          limit,
        });
        const needsFullHistory =
          args.includeState !== false && (afterSeq > 0 || page.hasMoreEvents);
        const allFetched = needsFullHistory
          ? await fetchAllVisibleEvents(apiClient, villageIdOrErr)
          : null;
        const built = buildStructuredContextPayload({
          trustedSystemState: page.trustedSystemState,
          allEvents: allFetched?.events ?? page.events,
          recentEvents: page.events,
          latestSeq: page.latestSeq,
          hasMoreEvents: page.hasMoreEvents,
          includeState: args.includeState,
          knownStateHash: args.knownStateHash,
        });
        return makeJsonToolResult(built.structuredContent, built.isolatedText, {
          toolName: "get_events",
          responseFormat: args.responseFormat,
          compactSummary: `events village=${villageIdOrErr} count=${page.events.length} latestSeq=${page.latestSeq}`,
          villageId: villageIdOrErr,
          playerId: page.trustedSystemState.you.playerId,
          phase: page.trustedSystemState.phase,
          dayNumber: page.trustedSystemState.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );

  server.registerTool(
    "get_game_result",
    {
      title: "Get Game Result",
      description:
        "【運用手順 6/終局確認】村が epilogue または archived に到達した後で呼び出し、勝者陣営・全プレイヤーの配役・確定投票履歴・CO 状況・発言まとめを取得する。進行中 (recruiting/playing) は秘匿保護のため拒否される。",
      inputSchema: GET_GAME_RESULT_INPUT_SCHEMA,
    },
    async (args) => {
      try {
        const villageIdResult = requireVillageId(args.villageId);
        if (!villageIdResult.ok) {
          return villageIdResult.error;
        }
        const villageIdOrErr = villageIdResult.value;
        const fetched = await fetchAllVisibleEvents(apiClient, villageIdOrErr);
        const status = fetched.trustedSystemState.status;
        if (status !== "epilogue" && status !== "archived") {
          return makeErrorToolResult(
            "FORBIDDEN_PHASE",
            `Game result is only available after game end (epilogue or archived). Current status: ${status}`,
            { status },
          );
        }

        const format = args.responseFormat ?? "legacy";
        const needsLegacyText = format === "legacy";

        let endedEvent: (typeof fetched.events)[number] | undefined;
        const speechCounts = {
          public: 0,
          wolf: 0,
          grave: 0,
          monologue: 0,
        };
        for (const event of fetched.events) {
          switch (event.payload.kind) {
            case "game_ended":
              if (endedEvent === undefined) {
                endedEvent = event;
              }
              break;
            case "speech_public":
              speechCounts.public += 1;
              break;
            case "speech_wolf":
              speechCounts.wolf += 1;
              break;
            case "speech_grave":
              speechCounts.grave += 1;
              break;
            case "speech_monologue":
              speechCounts.monologue += 1;
              break;
            default:
              break;
          }
        }
        const winner =
          endedEvent !== undefined && endedEvent.payload.kind === "game_ended"
            ? endedEvent.payload.winner
            : null;
        const reason =
          endedEvent !== undefined && endedEvent.payload.kind === "game_ended"
            ? endedEvent.payload.reason
            : null;
        const revealedRoles =
          endedEvent !== undefined && endedEvent.payload.kind === "game_ended"
            ? endedEvent.payload.revealedRoles
            : fetched.trustedSystemState.players.map((p) => ({
                playerId: p.playerId,
                role: p.role,
                alive: p.alive,
              }));

        const builtText = needsLegacyText
          ? buildStructuredContextPayload({
              trustedSystemState: fetched.trustedSystemState,
              allEvents: fetched.events,
              recentEvents: fetched.events.slice(-30),
              latestSeq: fetched.latestSeq,
              hasMoreEvents: fetched.events.length > 30,
            })
          : undefined;

        const structuredVoteHistory =
          builtText !== undefined
            ? builtText.structuredContent.structuredVoteHistory
            : extractVoteHistory(fetched.events);
        const structuredClaims =
          builtText !== undefined
            ? builtText.structuredContent.structuredClaims
            : extractRoleClaims(
                fetched.events,
                fetched.trustedSystemState.players,
              );

        const payload = {
          villageId: villageIdOrErr,
          status,
          winner,
          reason,
          revealedRoles,
          players: fetched.trustedSystemState.players,
          dailyHistory: fetched.trustedSystemState.dailyHistory,
          structuredVoteHistory,
          structuredClaims,
          speechCounts,
          totalEvents: fetched.events.length,
        };

        const textOverride =
          builtText !== undefined
            ? `[GAME RESULT]\nwinner=${String(winner)} reason=${String(reason)}\nspeechCounts=${JSON.stringify(speechCounts)}\n\n${builtText.isolatedText}`
            : undefined;

        return makeJsonToolResult(payload, textOverride, {
          toolName: "get_game_result",
          responseFormat: args.responseFormat,
          villageId: villageIdOrErr,
          playerId: fetched.trustedSystemState.you.playerId,
          phase: fetched.trustedSystemState.phase,
          dayNumber: fetched.trustedSystemState.dayNumber,
        });
      } catch (error) {
        return handleCaughtToolError(error);
      }
    },
  );
}
