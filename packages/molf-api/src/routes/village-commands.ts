import {
  getTotalSeats,
  isPlainObject,
  type Viewer,
  type VillageCommand,
  type VillageId,
  type VillageStatus,
} from "@molf/engine";
import { Hono } from "hono";
import type { Env } from "../env";
import {
  type AppContext,
  type AuthenticatedAuthResult,
  errorJson,
  findVillageIndexRow,
  getVillageStub,
  isAdminUserId,
  readJsonBody,
  requireAuthenticatedPrincipal,
  requireVillageIdParam,
  setUserAvatarUrl,
  type VillageIndexRow,
} from "../http/context";
import { forwardDoJsonResponse } from "../services/archive";
import {
  parseJoinVillageBody,
  parseJsonUnknown,
  parseLeaveBody,
  parseNightActionBody,
  parseRawRoleComposition,
  parseSpeechBody,
  parseStartBody,
  parseUpdateVillageSettingsBody,
  parseVillageStatusValue,
  parseVoteBody,
} from "../validation";

interface ParsedCommandResponse {
  readonly deduplicated: boolean;
  readonly status: VillageStatus;
  readonly phase: string;
  readonly dayNumber: number;
  readonly phaseEndsAt: string | null;
  readonly playerCount: number;
  readonly emittedEvents: readonly Record<string, unknown>[];
  readonly trustedSystemState: Record<string, unknown>;
}

function parseCommandResponsePayload(
  raw: unknown,
): ParsedCommandResponse | null {
  if (
    !isPlainObject(raw) ||
    typeof raw.deduplicated !== "boolean" ||
    typeof raw.phase !== "string" ||
    typeof raw.dayNumber !== "number" ||
    typeof raw.playerCount !== "number" ||
    !Array.isArray(raw.emittedEvents) ||
    !isPlainObject(raw.trustedSystemState)
  ) {
    return null;
  }
  const status = parseVillageStatusValue(raw.status);
  if (
    status === null ||
    (raw.phaseEndsAt !== null && typeof raw.phaseEndsAt !== "string")
  ) {
    return null;
  }
  const emittedEvents: Record<string, unknown>[] = [];
  for (const item of raw.emittedEvents) {
    if (!isPlainObject(item)) {
      return null;
    }
    emittedEvents.push(item);
  }
  return {
    deduplicated: raw.deduplicated,
    status,
    phase: raw.phase,
    dayNumber: raw.dayNumber,
    phaseEndsAt: raw.phaseEndsAt,
    playerCount: raw.playerCount,
    emittedEvents,
    trustedSystemState: raw.trustedSystemState,
  };
}

function findEmittedEventByKind(
  emittedEvents: readonly Record<string, unknown>[],
  kind: string,
): Record<string, unknown> | null {
  for (const event of emittedEvents) {
    if (isPlainObject(event.payload) && event.payload.kind === kind) {
      return event;
    }
  }
  return null;
}

async function executeVillageCommand(
  c: AppContext,
  villageId: VillageId,
  viewer: Viewer,
  command: VillageCommand,
  preloadedIndexRow?: VillageIndexRow,
): Promise<
  | { readonly ok: true; readonly data: ParsedCommandResponse }
  | { readonly ok: false; readonly response: Response }
> {
  const indexRow =
    preloadedIndexRow ?? (await findVillageIndexRow(c.env.DB, villageId));
  if (indexRow === null) {
    return {
      ok: false,
      response: errorJson(c, {
        code: "NOT_FOUND",
        message: "Village not found",
        retryable: false,
      }),
    };
  }
  if (indexRow.status === "archived" || indexRow.status === "abandoned") {
    return {
      ok: false,
      response: errorJson(c, {
        code: "VILLAGE_ENDED",
        message: "Village has already ended",
        retryable: false,
      }),
    };
  }

  const stub = getVillageStub(c.env, villageId);
  const doRes = await stub.fetch("https://village-do/internal/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command, viewer }),
  });

  if (!doRes.ok) {
    return {
      ok: false,
      response: await forwardDoJsonResponse(doRes),
    };
  }

  const rawText = await doRes.text();
  const parsed = parseCommandResponsePayload(parseJsonUnknown(rawText));
  if (parsed === null) {
    return {
      ok: false,
      response: errorJson(c, {
        code: "VALIDATION_ERROR",
        message: "Unexpected response from VillageDO",
        retryable: false,
      }),
    };
  }

  const configObj = isPlainObject(parsed.trustedSystemState.config)
    ? parsed.trustedSystemState.config
    : null;
  const composition =
    configObj !== null
      ? parseRawRoleComposition(configObj.roleComposition)
      : null;
  const maxPlayers = composition !== null ? getTotalSeats(composition) : null;
  const indexChanged =
    parsed.status !== indexRow.status ||
    parsed.playerCount !== indexRow.playerCount ||
    (maxPlayers !== null && maxPlayers !== indexRow.maxPlayers);
  if (indexChanged) {
    await c.env.DB.prepare(
      "UPDATE villages_index SET status = ?, player_count = ?, max_players = COALESCE(?, max_players) WHERE id = ?",
    )
      .bind(parsed.status, parsed.playerCount, maxPlayers, villageId)
      .run();
  }

  return { ok: true, data: parsed };
}

async function prepareAuthenticatedCommand(c: AppContext): Promise<
  | {
      readonly ok: true;
      readonly villageId: VillageId;
      readonly principal: AuthenticatedAuthResult["principal"];
      readonly viewer: Viewer;
      readonly body: unknown;
    }
  | { readonly ok: false; readonly response: Response }
> {
  const villageIdParam = requireVillageIdParam(c);
  if (!villageIdParam.ok) {
    return villageIdParam;
  }

  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth;
  }

  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return { ok: false, response: errorJson(c, rawBodyResult.error) };
  }

  return {
    ok: true,
    villageId: villageIdParam.villageId,
    principal: auth.principal,
    viewer: auth.viewer,
    body: rawBodyResult.value,
  };
}

export const villageCommandRoutes = new Hono<{ Bindings: Env }>();

villageCommandRoutes.post("/villages/:villageId/join", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseJoinVillageBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  if (parsed.value.avatarUrl !== undefined) {
    await setUserAvatarUrl(
      c.env.DB,
      prep.principal.userId,
      parsed.value.avatarUrl,
    );
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "join_village",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    displayName: parsed.value.displayName,
    participantKind: parsed.value.participantKind,
    hopeRole: parsed.value.hopeRole,
    personaId: parsed.value.personaId,
  });
  if (!res.ok) {
    return res.response;
  }

  const joinedEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "player_joined",
  );
  const youObj = isPlainObject(res.data.trustedSystemState.you)
    ? res.data.trustedSystemState.you
    : null;
  const playerId =
    joinedEvent !== null &&
    isPlainObject(joinedEvent.payload) &&
    typeof joinedEvent.payload.playerId === "string"
      ? joinedEvent.payload.playerId
      : youObj !== null && typeof youObj.playerId === "string"
        ? youObj.playerId
        : null;
  const appliedEventSeq =
    joinedEvent !== null && typeof joinedEvent.seq === "number"
      ? joinedEvent.seq
      : null;

  return c.json({
    villageId: prep.villageId,
    playerId,
    status: res.data.status,
    appliedEventSeq,
    playerCount: res.data.playerCount,
    trustedSystemState: res.data.trustedSystemState,
    events: res.data.emittedEvents,
  });
});

villageCommandRoutes.post("/villages/:villageId/leave", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseLeaveBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "leave_village",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
  });
  if (!res.ok) {
    return res.response;
  }

  const leftEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "player_left",
  );
  return c.json({
    villageId: prep.villageId,
    status: res.data.status,
    appliedEventSeq:
      leftEvent !== null && typeof leftEvent.seq === "number"
        ? leftEvent.seq
        : null,
    playerCount: res.data.playerCount,
    trustedSystemState: res.data.trustedSystemState,
    events: res.data.emittedEvents,
  });
});

villageCommandRoutes.post("/villages/:villageId/start", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseStartBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const indexRow = await findVillageIndexRow(c.env.DB, prep.villageId);
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }
  const startedByAdmin =
    prep.principal.userId === indexRow.createdBy
      ? false
      : await isAdminUserId(c, prep.principal.userId);
  const res = await executeVillageCommand(
    c,
    prep.villageId,
    prep.viewer,
    {
      kind: "start_game",
      clientActionId: parsed.value.clientActionId,
      actor: prep.principal,
      startedByAdmin,
    },
    indexRow,
  );
  if (!res.ok) {
    return res.response;
  }

  const startedEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "game_started",
  );
  return c.json({
    villageId: prep.villageId,
    status: res.data.status,
    phase: res.data.phase,
    dayNumber: res.data.dayNumber,
    phaseEndsAt: res.data.phaseEndsAt,
    appliedEventSeq:
      startedEvent !== null && typeof startedEvent.seq === "number"
        ? startedEvent.seq
        : null,
    trustedSystemState: res.data.trustedSystemState,
    events: res.data.emittedEvents,
  });
});

villageCommandRoutes.post("/villages/:villageId/settings", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseUpdateVillageSettingsBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "update_village_settings",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    dayDurationMs: parsed.value.dayDurationMs,
    voteDurationMs: parsed.value.voteDurationMs,
    nightDurationMs: parsed.value.nightDurationMs,
    openVote: parsed.value.openVote,
    roleComposition: parsed.value.roleComposition,
  });
  if (!res.ok) {
    return res.response;
  }

  const updatedEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "village_settings_updated",
  );
  return c.json({
    villageId: prep.villageId,
    status: res.data.status,
    appliedEventSeq:
      updatedEvent !== null && typeof updatedEvent.seq === "number"
        ? updatedEvent.seq
        : null,
    trustedSystemState: res.data.trustedSystemState,
    events: res.data.emittedEvents,
  });
});

villageCommandRoutes.post("/villages/:villageId/speeches", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseSpeechBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "post_speech",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    channel: parsed.value.channel,
    content: parsed.value.content,
    replyToSeq: parsed.value.replyToSeq,
  });
  if (!res.ok) {
    return res.response;
  }

  const speechEvent = res.data.emittedEvents[0] ?? null;
  const seq =
    speechEvent !== null && typeof speechEvent.seq === "number"
      ? speechEvent.seq
      : null;
  const occurredAt =
    speechEvent !== null && typeof speechEvent.occurredAt === "string"
      ? speechEvent.occurredAt
      : null;

  return c.json({
    villageId: prep.villageId,
    seq,
    occurredAt,
    appliedEventSeq: seq,
    status: res.data.status,
    phase: res.data.phase,
    dayNumber: res.data.dayNumber,
  });
});

villageCommandRoutes.post("/villages/:villageId/votes", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseVoteBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "cast_vote",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    targetPlayerId: parsed.value.targetPlayerId,
  });
  if (!res.ok) {
    return res.response;
  }

  const voteEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "vote_submitted",
  );
  const seq =
    voteEvent !== null && typeof voteEvent.seq === "number"
      ? voteEvent.seq
      : null;
  const fastForwarded =
    findEmittedEventByKind(res.data.emittedEvents, "phase_changed") !== null ||
    findEmittedEventByKind(res.data.emittedEvents, "game_ended") !== null;

  return c.json({
    villageId: prep.villageId,
    seq,
    targetPlayerId: parsed.value.targetPlayerId,
    appliedEventSeq: seq,
    status: res.data.status,
    phase: res.data.phase,
    dayNumber: res.data.dayNumber,
    fastForwarded,
  });
});

villageCommandRoutes.post("/villages/:villageId/night-actions", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseNightActionBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "submit_night_action",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    actionKind: parsed.value.actionKind,
    targetPlayerId: parsed.value.targetPlayerId,
  });
  if (!res.ok) {
    return res.response;
  }

  const actionEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "night_action_submitted",
  );
  const seq =
    actionEvent !== null && typeof actionEvent.seq === "number"
      ? actionEvent.seq
      : null;

  return c.json({
    villageId: prep.villageId,
    seq,
    actionKind: parsed.value.actionKind,
    targetPlayerId: parsed.value.targetPlayerId,
    appliedEventSeq: seq,
    status: res.data.status,
    phase: res.data.phase,
    dayNumber: res.data.dayNumber,
  });
});
