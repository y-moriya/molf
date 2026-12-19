import {
  type GameEventEnvelope,
  isPlainObject,
  parseVillageId,
  projectEventsForViewer,
  projectStateForViewer,
  type Viewer,
  type VillageId,
} from "@molf/engine";
import { Hono } from "hono";
import type { Env } from "../env";
import {
  type AppContext,
  authenticateFromContext,
  errorJson,
  findVillageIndexRow,
  getVillageStub,
  isStoredInR2,
  parseVillageIndexRow,
  readJsonBody,
  requireAdminPrincipal,
  requireAllowedOrigin,
  requireAuthenticatedPrincipal,
  requireVillageIdParam,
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
  parseAfterSeqQuery,
  parseCreateVillageBody,
  parseEventsLimitQuery,
  parseJsonUnknown,
  parseListLimitQuery,
  parseVillageStatusListQuery,
} from "../validation";
import { villageCommandRoutes } from "./village-commands";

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

function findFirstEventIndexAfter(
  events: readonly GameEventEnvelope[],
  afterSeq: number,
): number {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const midSeq = events[mid]?.seq ?? 0;
    if (midSeq <= afterSeq) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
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
    const startIdx = findFirstEventIndexAfter(
      state.events,
      afterSeqResult.value,
    );
    const sliced = state.events.slice(startIdx, startIdx + limitResult.value);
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
        hasMoreEvents: state.events.length - startIdx > limitResult.value,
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

villageRoutes.route("/", villageCommandRoutes);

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
