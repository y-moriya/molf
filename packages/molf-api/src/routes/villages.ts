import {
  parseVillageId,
  projectEventsForViewer,
  projectStateForViewer,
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
  authenticateFromContext,
  errorJson,
  findVillageIndexRow,
  getVillageStub,
  isAdminUserId,
  isStoredInR2,
  parseVillageIndexRow,
  readJsonBody,
  requireAdminPrincipal,
  requireAllowedOrigin,
  requireAuthenticatedPrincipal,
  requireVillageIdParam,
  setUserAvatarUrl,
  unauthorizedJson,
  type VillageIndexRow,
} from "../http/context";
import {
  forwardDoJsonResponse,
  forwardDoSnapshotWithAvatars,
  loadArchiveFromR2,
  loadPersonaNamesForState,
  loadUserAvatarsForState,
} from "../services/archive";
import {
  isPlainObject,
  parseAfterSeqQuery,
  parseCreateVillageBody,
  parseEventsLimitQuery,
  parseJoinVillageBody,
  parseJsonUnknown,
  parseLeaveBody,
  parseListLimitQuery,
  parseNightActionBody,
  parseSpeechBody,
  parseStartBody,
  parseUpdateVillageSettingsBody,
  parseVillageStatusListQuery,
  parseVillageStatusValue,
  parseVoteBody,
} from "../validation";

function randomUint32(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] ?? 1;
}

function generateVillageId(): VillageId {
  const raw = `v_${crypto.randomUUID()}`;
  const parsed = parseVillageId(raw);
  if (parsed === null) {
    throw new Error("Failed to generate valid VillageId");
  }
  return parsed;
}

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

async function handleVillageEventsOrSnapshot(
  c: AppContext,
  villageId: VillageId,
  viewer: Viewer,
  internalEndpoint: "snapshot" | "events",
): Promise<Response> {
  const afterSeqResult = parseAfterSeqQuery(c.req.query("afterSeq") ?? null);
  if (!afterSeqResult.ok) {
    return errorJson(c, afterSeqResult.error);
  }
  const limitResult = parseEventsLimitQuery(c.req.query("limit") ?? null);
  if (!limitResult.ok) {
    return errorJson(c, limitResult.error);
  }
  const includeAvatars = c.req.query("includeAvatars") !== "0";

  const indexRow = await findVillageIndexRow(c.env.DB, villageId);
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }

  if (isStoredInR2(indexRow)) {
    const archive = await loadArchiveFromR2(
      c.env.ARCHIVES,
      villageId,
      indexRow.r2Prefix,
    );
    if (!archive.ok) {
      return errorJson(c, archive.error);
    }
    const state = archive.state;
    const filtered = state.events.filter((e) => e.seq > afterSeqResult.value);
    const sliced = filtered.slice(0, limitResult.value);
    const lastSliced = sliced[sliced.length - 1];
    const trustedSystemState = projectStateForViewer(state, viewer);
    const [userAvatars, personaNames] = includeAvatars
      ? await Promise.all([
          loadUserAvatarsForState(c.env.DB, state),
          loadPersonaNamesForState(c.env.DB, trustedSystemState),
        ])
      : [undefined, undefined];

    return c.json(
      {
        latestSeq: archive.summary.lastSeq,
        hasMoreEvents: filtered.length > limitResult.value,
        nextAfterSeq:
          lastSliced !== undefined ? lastSliced.seq : afterSeqResult.value,
        trustedSystemState,
        events: projectEventsForViewer(sliced, viewer, state),
        ...(userAvatars !== undefined ? { userAvatars } : {}),
        ...(personaNames !== undefined ? { personaNames } : {}),
      },
      200,
      { "Cache-Control": "private, max-age=300" },
    );
  }

  const stub = getVillageStub(c.env, villageId);
  const doRes = await stub.fetch(
    `https://village-do/internal/${internalEndpoint}?afterSeq=${afterSeqResult.value}&limit=${limitResult.value}&includeAvatars=${includeAvatars ? "1" : "0"}`,
    {
      method: "GET",
      headers: {
        "X-Molf-Viewer": JSON.stringify(viewer),
      },
    },
  );
  return forwardDoSnapshotWithAvatars(c.env.DB, doRes, includeAvatars);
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
  const compositionObj =
    configObj !== null && isPlainObject(configObj.roleComposition)
      ? configObj.roleComposition
      : null;
  let maxPlayers: number | null = null;
  if (compositionObj !== null) {
    const counts = Object.values(compositionObj);
    if (
      counts.length > 0 &&
      counts.every((value) => typeof value === "number")
    ) {
      maxPlayers = counts.reduce((sum, count) => sum + (count as number), 0);
    }
  }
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

export const villageRoutes = new Hono<{ Bindings: Env }>();

villageRoutes.get("/villages", async (c) => {
  const originDenied = requireAllowedOrigin(c);
  if (originDenied !== null) {
    return originDenied;
  }

  const auth = await authenticateFromContext(c);
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  const statusResult = parseVillageStatusListQuery(
    c.req.query("status") ?? null,
  );
  if (!statusResult.ok) {
    return errorJson(c, statusResult.error);
  }
  const limitResult = parseListLimitQuery(c.req.query("limit") ?? null);
  if (!limitResult.ok) {
    return errorJson(c, limitResult.error);
  }

  const participantParam = c.req.query("participant") ?? null;
  if (participantParam !== null && participantParam !== "me") {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "participant is invalid",
      retryable: false,
    });
  }

  const statuses = statusResult.value;

  if (participantParam === "me") {
    if (auth.kind !== "authenticated") {
      return unauthorizedJson(c, {
        code: "UNAUTHORIZED",
        message: "Authentication required",
        retryable: false,
      });
    }
    const joinedQuery =
      statuses !== null && statuses.length > 0
        ? c.env.DB.prepare(
            `SELECT vi.id, vi.title, vi.status, vi.player_count, vi.max_players, vi.created_by, vi.r2_prefix, vi.created_at, vi.archived_at, vp.player_id, vp.display_name, vp.persona_id, vp.participant_kind FROM village_players vp JOIN villages_index vi ON vi.id = vp.village_id WHERE vp.user_id = ? AND vi.status IN (${statuses.map(() => "?").join(", ")}) ORDER BY vi.created_at DESC LIMIT ?`,
          ).bind(auth.principal.userId, ...statuses, limitResult.value)
        : c.env.DB.prepare(
            "SELECT vi.id, vi.title, vi.status, vi.player_count, vi.max_players, vi.created_by, vi.r2_prefix, vi.created_at, vi.archived_at, vp.player_id, vp.display_name, vp.persona_id, vp.participant_kind FROM village_players vp JOIN villages_index vi ON vi.id = vp.village_id WHERE vp.user_id = ? ORDER BY vi.created_at DESC LIMIT ?",
          ).bind(auth.principal.userId, limitResult.value);
    const joinedResult = await joinedQuery.all();
    const joinedVillages: VillageIndexRow[] = [];
    for (const rawRow of joinedResult.results) {
      const parsed = parseVillageIndexRow(rawRow);
      if (parsed !== null) {
        joinedVillages.push(parsed);
      }
    }
    return c.json({ villages: joinedVillages });
  }
  const query =
    statuses !== null && statuses.length > 0
      ? c.env.DB.prepare(
          `SELECT id, title, status, player_count, max_players, created_by, r2_prefix, created_at, archived_at FROM villages_index WHERE status IN (${statuses.map(() => "?").join(", ")}) ORDER BY created_at DESC LIMIT ?`,
        ).bind(...statuses, limitResult.value)
      : c.env.DB.prepare(
          "SELECT id, title, status, player_count, max_players, created_by, r2_prefix, created_at, archived_at FROM villages_index ORDER BY created_at DESC LIMIT ?",
        ).bind(limitResult.value);

  const dbResult = await query.all();
  const villages: VillageIndexRow[] = [];
  for (const rawRow of dbResult.results) {
    const parsed = parseVillageIndexRow(rawRow);
    if (parsed !== null) {
      villages.push(parsed);
    }
  }
  return c.json({ villages });
});

villageRoutes.post("/villages", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return errorJson(c, rawBodyResult.error);
  }
  const parsedBody = parseCreateVillageBody(rawBodyResult.value);
  if (!parsedBody.ok) {
    return errorJson(c, parsedBody.error);
  }

  const body = parsedBody.value;
  const villageId = body.villageId ?? generateVillageId();
  const rngSeed = body.rngSeed ?? randomUint32();

  const existing = await findVillageIndexRow(c.env.DB, villageId);
  if (existing !== null) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: "Village already exists",
      retryable: false,
    });
  }

  const stub = getVillageStub(c.env, villageId);
  const doRes = await stub.fetch("https://village-do/internal/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      villageId,
      creatorUserId: auth.principal.userId,
      name: body.name,
      roleComposition: body.roleComposition,
      rngSeed,
      openVote: body.openVote,
      dummyDisplayName: body.dummyDisplayName,
      dayDurationMs: body.dayDurationMs,
      voteDurationMs: body.voteDurationMs,
      nightDurationMs: body.nightDurationMs,
      epilogueDurationMs: body.epilogueDurationMs,
      speechCooldownMs: body.speechCooldownMs,
      maxSpeechLength: body.maxSpeechLength,
      maxDailySpeeches: body.maxDailySpeeches,
    }),
  });

  if (!doRes.ok) {
    return forwardDoJsonResponse(doRes);
  }

  const doRawText = await doRes.text();
  const doPayload = parseJsonUnknown(doRawText);
  if (
    !isPlainObject(doPayload) ||
    typeof doPayload.playerCount !== "number" ||
    typeof doPayload.maxPlayers !== "number" ||
    typeof doPayload.status !== "string"
  ) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Unexpected response from VillageDO",
      retryable: false,
    });
  }

  await c.env.DB.prepare(
    `INSERT INTO villages_index (id, title, status, player_count, max_players, created_by, r2_prefix, created_at, archived_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL)
     ON CONFLICT(id) DO NOTHING`,
  )
    .bind(
      villageId,
      body.name,
      doPayload.status,
      doPayload.playerCount,
      doPayload.maxPlayers,
      auth.principal.userId,
      new Date().toISOString(),
    )
    .run();

  return new Response(doRawText, {
    status: 201,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
});

villageRoutes.get("/villages/:villageId/snapshot", async (c) => {
  const villageIdParam = requireVillageIdParam(c);
  if (!villageIdParam.ok) {
    return villageIdParam.response;
  }
  const originDenied = requireAllowedOrigin(c);
  if (originDenied !== null) {
    return originDenied;
  }

  const auth = await authenticateFromContext(c);
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  return handleVillageEventsOrSnapshot(
    c,
    villageIdParam.villageId,
    auth.viewer,
    "snapshot",
  );
});

villageRoutes.get("/villages/:villageId/events", async (c) => {
  const villageIdParam = requireVillageIdParam(c);
  if (!villageIdParam.ok) {
    return villageIdParam.response;
  }

  const auth = await authenticateFromContext(c);
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  return handleVillageEventsOrSnapshot(
    c,
    villageIdParam.villageId,
    auth.viewer,
    "events",
  );
});

villageRoutes.get("/villages/:villageId/ws", async (c) => {
  const villageIdParam = requireVillageIdParam(c);
  if (!villageIdParam.ok) {
    return villageIdParam.response;
  }
  const originDenied = requireAllowedOrigin(c);
  if (originDenied !== null) {
    return originDenied;
  }

  const auth = await authenticateFromContext(c);
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  const upgradeHeader = c.req.header("Upgrade");
  if (upgradeHeader?.toLowerCase() !== "websocket") {
    return c.json(
      {
        code: "VALIDATION_ERROR",
        message: "WebSocket upgrade required",
        retryable: false,
      },
      426,
    );
  }

  const afterSeqResult = parseAfterSeqQuery(c.req.query("afterSeq") ?? null);
  if (!afterSeqResult.ok) {
    return errorJson(c, afterSeqResult.error);
  }

  const indexRow = await findVillageIndexRow(
    c.env.DB,
    villageIdParam.villageId,
  );
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }
  if (indexRow.status === "archived" || indexRow.status === "abandoned") {
    return errorJson(c, {
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
  }

  const modeQuery = c.req.query("mode") === "wait" ? "wait" : "ui";
  const headers = new Headers(c.req.raw.headers);
  headers.set("X-Molf-Viewer", JSON.stringify(auth.viewer));

  const stub = getVillageStub(c.env, villageIdParam.villageId);
  return stub.fetch(
    `https://village-do/internal/ws?afterSeq=${afterSeqResult.value}&mode=${modeQuery}`,
    {
      method: "GET",
      headers,
    },
  );
});

villageRoutes.get("/villages/:villageId/archive", async (c) => {
  const villageIdParam = requireVillageIdParam(c);
  if (!villageIdParam.ok) {
    return villageIdParam.response;
  }
  const originDenied = requireAllowedOrigin(c);
  if (originDenied !== null) {
    return originDenied;
  }

  const auth = await authenticateFromContext(c);
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  const indexRow = await findVillageIndexRow(
    c.env.DB,
    villageIdParam.villageId,
  );
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }
  if (indexRow.status !== "archived") {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: "Village archive is only available after archival",
      retryable: false,
    });
  }

  const archive = await loadArchiveFromR2(
    c.env.ARCHIVES,
    villageIdParam.villageId,
    indexRow.r2Prefix,
  );
  if (!archive.ok) {
    return errorJson(c, archive.error);
  }

  return c.json(
    {
      summary: archive.summary,
      events: archive.events,
    },
    200,
    { "Cache-Control": "public, max-age=31536000, immutable" },
  );
});

villageRoutes.post("/villages/:villageId/join", async (c) => {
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

villageRoutes.post("/villages/:villageId/leave", async (c) => {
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

villageRoutes.post("/villages/:villageId/start", async (c) => {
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

villageRoutes.post("/villages/:villageId/settings", async (c) => {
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

villageRoutes.post("/villages/:villageId/speeches", async (c) => {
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

villageRoutes.post("/villages/:villageId/votes", async (c) => {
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

villageRoutes.post("/villages/:villageId/night-actions", async (c) => {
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

villageRoutes.post("/villages/:villageId/archive", async (c) => {
  const villageIdParam = requireVillageIdParam(c);
  if (!villageIdParam.ok) {
    return villageIdParam.response;
  }

  const admin = await requireAdminPrincipal(
    c,
    "Village archive is restricted to the administrator",
  );
  if (!admin.ok) {
    return admin.response;
  }

  const indexRow = await findVillageIndexRow(
    c.env.DB,
    villageIdParam.villageId,
  );
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }

  if (isStoredInR2(indexRow)) {
    return c.json({
      ok: true,
      status: indexRow.status,
      r2Prefix: indexRow.r2Prefix ?? `archives/${villageIdParam.villageId}`,
    });
  }

  const stub = getVillageStub(c.env, villageIdParam.villageId);
  const doRes = await stub.fetch("https://village-do/internal/archive", {
    method: "POST",
  });
  return forwardDoJsonResponse(doRes);
});
