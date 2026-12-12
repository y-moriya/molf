#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = resolve(SCRIPT_DIR, "..");
const WRANGLER_BIN = join(PACKAGE_DIR, "node_modules", ".bin", "wrangler");
const TOKENS_SCRIPT = join(SCRIPT_DIR, "tokens.mjs");

const PRIVATE_SELF_KINDS = new Set([
  "role_assigned",
  "fortune_result",
  "medium_result",
  "guard_submitted",
  "night_action_submitted",
  "vote_submitted",
  "speech_monologue",
]);

const PRIVATE_WOLF_KINDS = new Set([
  "speech_wolf",
  "wolf_roster_revealed",
  "wolf_attack_selected",
]);

const PRIVATE_DEAD_KINDS = new Set(["speech_grave"]);

const ALL_SECRET_KINDS = new Set([
  ...PRIVATE_SELF_KINDS,
  ...PRIVATE_WOLF_KINDS,
  ...PRIVATE_DEAD_KINDS,
]);

function findFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to resolve free port")));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolvePort(port);
        }
      });
    });
  });
}

function runTokensCli(args) {
  const stdout = execFileSync(process.execPath, [TOKENS_SCRIPT, ...args], {
    cwd: PACKAGE_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(stdout);
}

function applyLocalMigrations() {
  execFileSync(WRANGLER_BIN, ["d1", "migrations", "apply", "DB", "--local"], {
    cwd: PACKAGE_DIR,
    encoding: "utf8",
    env: { ...process.env, CI: "true" },
    input: "y\n",
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function startWranglerDev(port, inspectorPort) {
  const child = spawn(
    WRANGLER_BIN,
    [
      "dev",
      "--port",
      String(port),
      "--inspector-port",
      String(inspectorPort),
      "--ip",
      "127.0.0.1",
      "--show-interactive-dev-session",
      "false",
    ],
    {
      cwd: PACKAGE_DIR,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, CI: "true" },
    },
  );

  const logs = [];
  child.stdout?.on("data", (chunk) => {
    logs.push(chunk.toString("utf8"));
  });
  child.stderr?.on("data", (chunk) => {
    logs.push(chunk.toString("utf8"));
  });

  return { child, logs };
}

async function waitForHealth(baseUrl, child, logs, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `wrangler dev exited prematurely (code=${child.exitCode}):\n${logs.join("")}`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.status === 200) {
        const body = await res.json();
        if (body && body.ok === true) {
          return;
        }
      }
    } catch {
      await sleep(200);
      continue;
    }
    await sleep(200);
  }
  throw new Error(
    `Timed out waiting for wrangler dev /health:\n${logs.join("")}`,
  );
}

async function stopWranglerDev(child) {
  if (!child || child.pid === undefined || child.exitCode !== null) {
    return;
  }

  const waitForExit = new Promise((resolveExit) => {
    child.once("exit", resolveExit);
  });

  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      return;
    }
  }

  const exitedGracefully = await Promise.race([
    waitForExit.then(() => true),
    sleep(3_000).then(() => false),
  ]);

  if (!exitedGracefully && child.exitCode === null) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        return;
      }
    }
    await Promise.race([waitForExit, sleep(2_000)]);
  }
}

async function apiRequest(baseUrl, path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token !== undefined) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  if (text.length > 0) {
    data = JSON.parse(text);
  }
  return { status: res.status, data };
}

async function fetchAllEvents(baseUrl, villageId, token) {
  let afterSeq = 0;
  const events = [];
  let state = null;
  let mixedStatus = false;

  while (true) {
    const res = await apiRequest(
      baseUrl,
      `/villages/${villageId}/events?afterSeq=${afterSeq}&limit=50`,
      { token },
    );
    assert.equal(
      res.status,
      200,
      `GET /events failed (${res.status}): ${JSON.stringify(res.data)}`,
    );
    if (state !== null && res.data.trustedSystemState.status !== state.status) {
      mixedStatus = true;
    }
    state = res.data.trustedSystemState;
    events.push(...res.data.events);
    if (!res.data.hasMoreEvents || res.data.events.length === 0) {
      break;
    }
    afterSeq = res.data.events[res.data.events.length - 1].seq;
  }

  return { state, events, mixedStatus };
}

function connectWsRecorder(wsUrl, token) {
  return new Promise((resolveConn, rejectConn) => {
    const ws = new WebSocket(
      wsUrl,
      token !== undefined
        ? { headers: { Authorization: `Bearer ${token}` } }
        : undefined,
    );

    let settled = false;
    let initialFrameReceived = false;
    const gameEndWaiters = [];

    const recorder = {
      ws,
      playingEvents: [],
      allEvents: [],
      archivedNotices: [],
      seenGameEnded: false,
      waitForGameEnded(timeoutMs = 3_000) {
        if (recorder.seenGameEnded) {
          return Promise.resolve();
        }
        return new Promise((resolveEnd, rejectEnd) => {
          const endTimer = setTimeout(() => {
            rejectEnd(new Error("Timed out waiting for WebSocket game_ended"));
          }, timeoutMs);
          gameEndWaiters.push(() => {
            clearTimeout(endTimer);
            resolveEnd();
          });
        });
      },
      close() {
        try {
          if (
            ws.readyState === WebSocket.OPEN ||
            ws.readyState === WebSocket.CONNECTING
          ) {
            ws.close(1000, "e2e done");
          }
        } catch {
          return;
        }
      },
    };

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        recorder.close();
        rejectConn(new Error(`WebSocket initial events timed out: ${wsUrl}`));
      }
    }, 5_000);

    ws.once("error", (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        rejectConn(err);
      }
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8"));
      if (msg.type === "events" && Array.isArray(msg.events)) {
        recorder.allEvents.push(...msg.events);
        const containsGameEnd = msg.events.some(
          (ev) => ev.payload?.kind === "game_ended",
        );
        if (!recorder.seenGameEnded) {
          if (containsGameEnd) {
            recorder.seenGameEnded = true;
            while (gameEndWaiters.length > 0) {
              const notify = gameEndWaiters.shift();
              notify();
            }
          } else {
            recorder.playingEvents.push(...msg.events);
          }
        }
        if (!initialFrameReceived) {
          initialFrameReceived = true;
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolveConn(recorder);
          }
        }
      } else if (msg.type === "archived") {
        recorder.archivedNotices.push(msg);
      }
    });
  });
}

async function sampleDayPhaseHttpEvents(baseUrl, villageId, bots, specToken) {
  const viewers = [
    ...bots.map((bot) => ({
      label: `bot:${bot.userId}`,
      token: bot.token,
      playerId: bot.playerId,
      role: bot.role,
    })),
    {
      label: "spectator:e2e_spec",
      token: specToken.token,
      playerId: null,
      role: null,
    },
    {
      label: "guest:unauthenticated",
      token: undefined,
      playerId: null,
      role: null,
    },
  ];

  return Promise.all(
    viewers.map(async (viewer) => {
      const fetched = await fetchAllEvents(baseUrl, villageId, viewer.token);
      return { viewer, ...fetched };
    }),
  );
}

function assertCumulativeBotWsEvents(label, recorder, bot) {
  assert.ok(
    recorder.playingEvents.length > 0,
    `${label}: expected playing WebSocket events before game_ended`,
  );
  for (const event of recorder.playingEvents) {
    const kind = event.payload.kind;
    if (PRIVATE_SELF_KINDS.has(kind)) {
      const ownerId = getEventOwnerPlayerId(event);
      assert.equal(
        ownerId,
        bot.playerId,
        `${label}: leaked self-only event ${kind} owned by ${ownerId} to ${bot.playerId}`,
      );
    } else if (PRIVATE_WOLF_KINDS.has(kind)) {
      assert.equal(
        bot.role,
        "werewolf",
        `${label}: non-werewolf bot (${bot.role}) received wolf event ${kind}`,
      );
    }
  }
}

function getEventOwnerPlayerId(event) {
  const p = event.payload;
  switch (p.kind) {
    case "role_assigned":
      return p.playerId;
    case "fortune_result":
      return p.seerPlayerId;
    case "medium_result":
      return p.mediumPlayerId;
    case "guard_submitted":
      return p.bodyguardPlayerId;
    case "night_action_submitted":
      return p.actorPlayerId;
    case "vote_submitted":
      return p.voterPlayerId;
    case "speech_monologue":
      return p.speakerId;
    default:
      return null;
  }
}

function assertPlayingVisibilityForEvents({
  label,
  events,
  playerId,
  role,
  alive,
}) {
  for (const event of events) {
    const kind = event.payload.kind;
    if (PRIVATE_SELF_KINDS.has(kind)) {
      const ownerId = getEventOwnerPlayerId(event);
      assert.notEqual(
        playerId,
        null,
        `${label}: non-participant received self-only event ${kind}`,
      );
      assert.equal(
        ownerId,
        playerId,
        `${label}: leaked self-only event ${kind} owned by ${ownerId} to ${playerId}`,
      );
    } else if (PRIVATE_WOLF_KINDS.has(kind)) {
      assert.equal(
        role === "werewolf" && alive === true,
        true,
        `${label}: leaked wolf event ${kind} (role=${role}, alive=${alive})`,
      );
    } else if (PRIVATE_DEAD_KINDS.has(kind)) {
      assert.equal(
        alive === false && playerId !== null,
        true,
        `${label}: leaked dead event ${kind} (alive=${alive})`,
      );
    } else if (kind === "player_joined") {
      assert.equal(
        event.payload.userId,
        null,
        `${label}: player_joined.userId must be null while playing`,
      );
      assert.equal(
        ["human", "ai_agent", "bot", "npc"].includes(
          event.payload.participantKind,
        ),
        true,
        `${label}: player_joined.participantKind must be a valid kind while playing`,
      );
    }
  }
}

function assertMaskedPlayersDuringPlaying(label, state, selfPlayerId) {
  for (const player of state.players) {
    assert.equal(
      player.userId,
      null,
      `${label}: players[].userId must be null while playing`,
    );
    assert.equal(
      ["human", "ai_agent", "bot", "npc"].includes(player.participantKind),
      true,
      `${label}: players[].participantKind must be a valid kind while playing`,
    );
    if (selfPlayerId === null) {
      assert.equal(
        player.role,
        null,
        `${label}: players[].role must be null for non-participant while playing`,
      );
    }
  }
}

function pickVoteTarget(snapshot, selfPlayerId) {
  const aliveOthers = snapshot.players.filter(
    (p) => p.alive && p.playerId !== selfPlayerId,
  );
  assert.ok(aliveOthers.length > 0, "Expected at least one alive vote target");
  return aliveOthers[0].playerId;
}

function pickNightTarget(snapshot, selfPlayerId, actionKind) {
  const wolfSet = new Set(snapshot.you.wolfMateIds ?? []);
  const aliveOthers = snapshot.players.filter((p) => {
    if (!p.alive || p.playerId === selfPlayerId) {
      return false;
    }
    if (actionKind === "attack" && wolfSet.has(p.playerId)) {
      return false;
    }
    return true;
  });
  assert.ok(
    aliveOthers.length > 0,
    `Expected alive night target for ${actionKind}`,
  );
  return aliveOthers[0].playerId;
}

function isIgnorablePhaseRaceError(res) {
  const code = res.data?.code;
  return code === "FORBIDDEN_PHASE" || code === "VILLAGE_ENDED";
}

async function run() {
  console.log("[1/9] Applying local D1 migrations...");
  applyLocalMigrations();

  console.log("[2/9] Issuing dev API tokens and revoking test token...");
  const bots = [];
  for (let i = 1; i <= 7; i += 1) {
    const created = runTokensCli([
      "create",
      "--user",
      `e2e_bot_${i}`,
      "--display-name",
      `E2E Bot ${i}`,
      "--token-name",
      `e2e-bot-${i}`,
      "--json",
    ]);
    bots.push({
      index: i,
      userId: created.userId,
      displayName: `E2E Bot ${i}`,
      token: created.token,
      tokenId: created.tokenId,
      playerId: null,
      role: null,
    });
  }

  const specToken = runTokensCli([
    "create",
    "--user",
    "e2e_spec",
    "--display-name",
    "E2E Spectator",
    "--token-name",
    "e2e-spec",
    "--json",
  ]);

  const revokedToken = runTokensCli([
    "create",
    "--user",
    "e2e_revoked",
    "--display-name",
    "E2E Revoked",
    "--token-name",
    "e2e-revoked",
    "--json",
  ]);

  const revokeResult = runTokensCli([
    "revoke",
    "--id",
    revokedToken.tokenId,
    "--json",
  ]);
  assert.equal(
    revokeResult.revoked,
    true,
    "Revoked token must return revoked=true",
  );

  const listedRevoked = runTokensCli([
    "list",
    "--user",
    "e2e_revoked",
    "--json",
  ]);
  assert.ok(
    listedRevoked.tokens.some(
      (t) => t.id === revokedToken.tokenId && t.revoked_at !== null,
    ),
    "tokens list must show revoked_at for revoked token",
  );
  for (const row of listedRevoked.tokens) {
    assert.equal(
      "token_hash" in row,
      false,
      "tokens list must not expose hash",
    );
    assert.equal(
      "token" in row,
      false,
      "tokens list must not expose plaintext",
    );
  }

  const port = await findFreePort();
  const inspectorPort = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}`;

  console.log(`[3/9] Starting wrangler dev on ${baseUrl}...`);
  const { child, logs } = startWranglerDev(port, inspectorPort);
  const wsRecorders = [];

  const handleSignal = async (signal) => {
    for (const rec of wsRecorders) {
      rec.close();
    }
    await stopWranglerDev(child);
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);

  try {
    await waitForHealth(baseUrl, child, logs);

    console.log(
      "[4/9] Verifying unauthenticated and revoked token rejections...",
    );
    const noAuthCreate = await apiRequest(baseUrl, "/villages", {
      method: "POST",
      body: {},
    });
    assert.equal(
      noAuthCreate.status,
      401,
      "POST /villages without token must return 401",
    );

    const revokedCreate = await apiRequest(baseUrl, "/villages", {
      method: "POST",
      token: revokedToken.token,
      body: {},
    });
    assert.equal(
      revokedCreate.status,
      401,
      "POST /villages with revoked token must return 401",
    );

    const revokedList = await apiRequest(baseUrl, "/villages", {
      method: "GET",
      token: revokedToken.token,
    });
    assert.equal(
      revokedList.status,
      401,
      "GET /villages with revoked token must return 401",
    );

    console.log("[5/9] Creating 8-player village and joining 7 bots...");
    const createRes = await apiRequest(baseUrl, "/villages", {
      method: "POST",
      token: bots[0].token,
      body: {
        name: `E2E Bot Match ${randomUUID().slice(0, 8)}`,
        roleComposition: {
          villager: 3,
          werewolf: 1,
          madman: 1,
          seer: 1,
          medium: 1,
          bodyguard: 1,
        },
        rngSeed: 20261206,
        openVote: true,
        nightDurationMs: 1500,
        dayDurationMs: 1500,
        voteDurationMs: 1500,
        epilogueDurationMs: 1200,
        speechCooldownMs: 0,
        clientActionId: randomUUID(),
      },
    });
    assert.equal(
      createRes.status,
      201,
      `POST /villages failed: ${JSON.stringify(createRes.data)}`,
    );
    const villageId = createRes.data.villageId;

    for (const bot of bots) {
      const joinRes = await apiRequest(baseUrl, `/villages/${villageId}/join`, {
        method: "POST",
        token: bot.token,
        body: {
          displayName: bot.displayName,
          participantKind: "bot",
          clientActionId: randomUUID(),
        },
      });
      assert.equal(
        joinRes.status,
        200,
        `Bot ${bot.userId} join failed: ${JSON.stringify(joinRes.data)}`,
      );
      bot.playerId = joinRes.data.playerId;
      assert.ok(bot.playerId, `Expected playerId for ${bot.userId}`);
    }

    console.log(
      "[6/9] Connecting 3 concurrent WebSockets (bot1, bot2, guest)...",
    );
    const wsBot1 = await connectWsRecorder(
      `${wsBaseUrl}/villages/${villageId}/ws?afterSeq=0`,
      bots[0].token,
    );
    const wsBot2 = await connectWsRecorder(
      `${wsBaseUrl}/villages/${villageId}/ws?afterSeq=0`,
      bots[1].token,
    );
    const wsGuest = await connectWsRecorder(
      `${wsBaseUrl}/villages/${villageId}/ws?afterSeq=0`,
    );
    wsRecorders.push(wsBot1, wsBot2, wsGuest);

    console.log(
      "[7/9] Starting game and running autonomous Alarm-driven loop...",
    );
    const startRes = await apiRequest(baseUrl, `/villages/${villageId}/start`, {
      method: "POST",
      token: bots[0].token,
      body: { clientActionId: randomUUID() },
    });
    assert.equal(
      startRes.status,
      200,
      `POST /start failed: ${JSON.stringify(startRes.data)}`,
    );

    const actedNightDays = new Set();
    const wolfSpokeNightDays = new Set();
    const publicSpokeDays = new Set();
    const monologueSpokeDays = new Set();
    const votedDays = new Set();
    const sampledPhaseKeys = new Set();

    const playingHttpSamples = [];
    const gameDeadline = Date.now() + 30_000;
    let reachedEpilogue = false;

    while (Date.now() < gameDeadline) {
      const snapshots = await Promise.all(
        bots.map(async (bot) => {
          const res = await apiRequest(
            baseUrl,
            `/villages/${villageId}/snapshot`,
            { token: bot.token },
          );
          assert.equal(
            res.status,
            200,
            `GET /snapshot failed for ${bot.userId}: ${JSON.stringify(res.data)}`,
          );
          return { bot, state: res.data.trustedSystemState };
        }),
      );

      for (const { bot, state } of snapshots) {
        if (bot.role === null && state.you.role !== null) {
          bot.role = state.you.role;
        }
      }

      if (snapshots.some((s) => s.state.status !== "playing")) {
        reachedEpilogue = true;
        break;
      }

      const currentPhase = snapshots[0].state.phase;
      const currentDay = snapshots[0].state.dayNumber;

      await Promise.all(
        snapshots.map(async ({ bot, state }) => {
          if (state.you.alive !== true) {
            return;
          }
          const dayKey = `${bot.userId}:${state.dayNumber}`;

          if (state.phase === "night") {
            let actionKind = null;
            if (state.you.role === "seer") {
              actionKind = "fortune";
            } else if (state.you.role === "bodyguard" && state.dayNumber >= 2) {
              actionKind = "guard";
            } else if (state.you.role === "werewolf" && state.dayNumber >= 2) {
              actionKind = "attack";
            }

            if (actionKind !== null && !actedNightDays.has(dayKey)) {
              actedNightDays.add(dayKey);
              const targetPlayerId = pickNightTarget(
                state,
                state.you.playerId,
                actionKind,
              );
              const res = await apiRequest(
                baseUrl,
                `/villages/${villageId}/night-actions`,
                {
                  method: "POST",
                  token: bot.token,
                  body: {
                    actionKind,
                    targetPlayerId,
                    clientActionId: randomUUID(),
                  },
                },
              );
              if (res.status !== 200 && !isIgnorablePhaseRaceError(res)) {
                assert.fail(
                  `Night action failed for ${bot.userId}: ${JSON.stringify(res.data)}`,
                );
              }
            }

            if (
              state.you.role === "werewolf" &&
              !wolfSpokeNightDays.has(dayKey)
            ) {
              wolfSpokeNightDays.add(dayKey);
              const res = await apiRequest(
                baseUrl,
                `/villages/${villageId}/speeches`,
                {
                  method: "POST",
                  token: bot.token,
                  body: {
                    channel: "wolf",
                    content: `wolf whisper day ${state.dayNumber} from ${bot.playerId}`,
                    clientActionId: randomUUID(),
                  },
                },
              );
              if (res.status !== 200 && !isIgnorablePhaseRaceError(res)) {
                assert.fail(
                  `Wolf speech failed for ${bot.userId}: ${JSON.stringify(res.data)}`,
                );
              }
            }
          } else if (state.phase === "day") {
            if (!publicSpokeDays.has(dayKey)) {
              publicSpokeDays.add(dayKey);
              const res = await apiRequest(
                baseUrl,
                `/villages/${villageId}/speeches`,
                {
                  method: "POST",
                  token: bot.token,
                  body: {
                    channel: "public",
                    content: `day ${state.dayNumber} public from ${bot.playerId}`,
                    clientActionId: randomUUID(),
                  },
                },
              );
              if (res.status !== 200 && !isIgnorablePhaseRaceError(res)) {
                assert.fail(
                  `Public speech failed for ${bot.userId}: ${JSON.stringify(res.data)}`,
                );
              }
            }

            if (!monologueSpokeDays.has(dayKey)) {
              monologueSpokeDays.add(dayKey);
              const res = await apiRequest(
                baseUrl,
                `/villages/${villageId}/speeches`,
                {
                  method: "POST",
                  token: bot.token,
                  body: {
                    channel: "monologue",
                    content: `day ${state.dayNumber} monologue from ${bot.playerId}`,
                    clientActionId: randomUUID(),
                  },
                },
              );
              if (res.status !== 200 && !isIgnorablePhaseRaceError(res)) {
                assert.fail(
                  `Monologue speech failed for ${bot.userId}: ${JSON.stringify(res.data)}`,
                );
              }
            }
          } else if (state.phase === "vote") {
            if (!votedDays.has(dayKey)) {
              votedDays.add(dayKey);
              const targetPlayerId = pickVoteTarget(state, state.you.playerId);
              const res = await apiRequest(
                baseUrl,
                `/villages/${villageId}/votes`,
                {
                  method: "POST",
                  token: bot.token,
                  body: {
                    targetPlayerId,
                    clientActionId: randomUUID(),
                  },
                },
              );
              if (res.status !== 200 && !isIgnorablePhaseRaceError(res)) {
                assert.fail(
                  `Vote failed for ${bot.userId}: ${JSON.stringify(res.data)}`,
                );
              }
            }
          }
        }),
      );

      const phaseKey = `${currentDay}:${currentPhase}`;
      if (currentPhase === "day" && !sampledPhaseKeys.has(phaseKey)) {
        sampledPhaseKeys.add(phaseKey);
        const sampleBatch = await sampleDayPhaseHttpEvents(
          baseUrl,
          villageId,
          bots,
          specToken,
        );

        if (
          sampleBatch.every(
            (entry) => !entry.mixedStatus && entry.state.status === "playing",
          )
        ) {
          playingHttpSamples.push(sampleBatch);
        } else {
          reachedEpilogue = true;
          break;
        }
      }

      await sleep(currentPhase === "vote" ? 20 : 60);
    }

    assert.equal(
      reachedEpilogue,
      true,
      "Game did not reach epilogue within 30s timeout",
    );
    assert.ok(
      playingHttpSamples.length > 0,
      "Expected at least one full-playing HTTP /events sample batch",
    );

    await Promise.all([
      wsBot1.waitForGameEnded(),
      wsBot2.waitForGameEnded(),
      wsGuest.waitForGameEnded(),
    ]);

    console.log("[8/9] Asserting strict secret-event isolation (HTTP + WS)...");
    for (const batch of playingHttpSamples) {
      for (const { viewer, state, events } of batch) {
        assertPlayingVisibilityForEvents({
          label: `HTTP(${viewer.label}, day=${state.dayNumber}, phase=${state.phase})`,
          events,
          playerId: viewer.playerId,
          role: viewer.role,
          alive: state.you.alive,
        });
        assertMaskedPlayersDuringPlaying(
          `HTTP(${viewer.label})`,
          state,
          viewer.playerId,
        );
      }
    }

    const wsChecks = [
      { label: "WS(bot1)", recorder: wsBot1, bot: bots[0] },
      { label: "WS(bot2)", recorder: wsBot2, bot: bots[1] },
    ];
    const wsBotSelfSeqs = [];
    for (const { label, recorder, bot } of wsChecks) {
      assertCumulativeBotWsEvents(label, recorder, bot);

      const selfRoleEvents = recorder.playingEvents.filter(
        (e) => e.payload.kind === "role_assigned",
      );
      assert.equal(
        selfRoleEvents.length,
        1,
        `${label}: expected exactly 1 own role_assigned event via WS`,
      );
      assert.equal(selfRoleEvents[0].payload.playerId, bot.playerId);

      const selfMonologues = recorder.playingEvents.filter(
        (e) => e.payload.kind === "speech_monologue",
      );
      assert.ok(
        selfMonologues.length >= 1,
        `${label}: expected at least 1 own speech_monologue via WS`,
      );

      const selfVotes = recorder.playingEvents.filter(
        (e) => e.payload.kind === "vote_submitted",
      );
      assert.ok(
        selfVotes.length >= 1,
        `${label}: expected at least 1 own vote_submitted via WS`,
      );

      wsBotSelfSeqs.push(
        new Set(
          recorder.playingEvents
            .filter((e) => PRIVATE_SELF_KINDS.has(e.payload.kind))
            .map((e) => e.seq),
        ),
      );
    }

    for (const seq of wsBotSelfSeqs[0]) {
      assert.equal(
        wsBotSelfSeqs[1].has(seq),
        false,
        `WS cross-leakage: seq=${seq} appeared in both bot1 and bot2 self-only streams`,
      );
    }

    assert.ok(
      wsGuest.playingEvents.length > 0,
      "WS(guest): expected public playing events via WebSocket",
    );
    assertPlayingVisibilityForEvents({
      label: "WS(guest)",
      events: wsGuest.playingEvents,
      playerId: null,
      role: null,
      alive: null,
    });
    const guestJoinedEvents = wsGuest.playingEvents.filter(
      (e) => e.payload.kind === "player_joined",
    );
    assert.equal(
      guestJoinedEvents.length,
      7,
      "WS(guest): expected 7 masked player_joined events",
    );

    console.log(
      "[9/9] Waiting for R2 archival and verifying archive playback...",
    );
    const archiveDeadline = Date.now() + 10_000;
    let archivedVillageRow = null;
    while (Date.now() < archiveDeadline) {
      const listRes = await apiRequest(baseUrl, "/villages");
      assert.equal(listRes.status, 200, "GET /villages failed");
      const found = listRes.data.villages.find((v) => v.id === villageId);
      if (found && found.status === "archived") {
        archivedVillageRow = found;
        break;
      }
      await sleep(150);
    }
    assert.ok(
      archivedVillageRow,
      "Village did not transition to archived within 10s",
    );

    const archiveRes = await apiRequest(
      baseUrl,
      `/villages/${villageId}/archive`,
      { token: bots[0].token },
    );
    assert.equal(
      archiveRes.status,
      200,
      `GET /archive failed: ${JSON.stringify(archiveRes.data)}`,
    );

    const { summary, events: archivedEvents } = archiveRes.data;
    assert.equal(summary.villageId, villageId);
    assert.equal(summary.status, "archived");
    assert.ok(
      summary.winner === "villager" || summary.winner === "werewolf",
      `Unexpected winner: ${summary.winner}`,
    );
    assert.equal(
      archivedEvents.length,
      summary.eventCount,
      "Archive events.length must match summary.eventCount",
    );

    const expectedSecretKindsInArchive = [
      "role_assigned",
      "wolf_roster_revealed",
      "fortune_result",
      "guard_submitted",
      "wolf_attack_selected",
      "speech_wolf",
      "speech_monologue",
      "vote_submitted",
      "game_ended",
    ];
    for (const kind of expectedSecretKindsInArchive) {
      const count = archivedEvents.filter(
        (e) => e.payload.kind === kind,
      ).length;
      const voteTallies = archivedEvents
        .filter((e) => e.payload.kind === "vote_tallied")
        .map((e) => ({ day: e.dayNumber, ...e.payload }));
      const diag = `roles=${summary.players.map((p) => `${p.playerId}:${p.role}`).join(",")}; history=${JSON.stringify(summary.dailyHistory)}; voteTallies=${JSON.stringify(voteTallies)}`;
      assert.ok(
        count >= 1,
        `Expected at least 1 '${kind}' event in archived R2 events (found ${count}). ${diag}`,
      );
    }

    const postArchiveEventsRes = await fetchAllEvents(
      baseUrl,
      villageId,
      specToken.token,
    );
    assert.equal(postArchiveEventsRes.state.status, "archived");
    assert.equal(
      postArchiveEventsRes.events.length,
      summary.eventCount,
      "GET /events after archival must return all events per epilogue rule",
    );
    assert.ok(
      postArchiveEventsRes.events.some((e) => e.payload.kind === "speech_wolf"),
      "GET /events after archival must expose wolf speeches",
    );
    assert.ok(
      postArchiveEventsRes.events.some(
        (e) => e.payload.kind === "speech_monologue",
      ),
      "GET /events after archival must expose monologues",
    );
    for (const player of postArchiveEventsRes.state.players) {
      assert.ok(
        player.role !== null,
        "Archived state must reveal player roles",
      );
    }

    const secretEventCount = archivedEvents.filter((e) =>
      ALL_SECRET_KINDS.has(e.payload.kind),
    ).length;

    console.log("");
    console.log("=== E2E Summary ===");
    console.log(`villageId:          ${villageId}`);
    console.log(`winner:             ${summary.winner} (${summary.winReason})`);
    console.log(`days:               ${summary.dayNumber}`);
    console.log(`totalEvents:        ${summary.eventCount}`);
    console.log(`secretEventsInLog:  ${secretEventCount}`);
    console.log(
      `httpPlayingSamples: ${playingHttpSamples.length} rounds x 9 viewers`,
    );
    console.log(
      `wsEventsRecorded:   bot1=${wsBot1.playingEvents.length}, bot2=${wsBot2.playingEvents.length}, guest=${wsGuest.playingEvents.length}`,
    );
    console.log(
      `r2ArchiveVerified:  true (r2Prefix=${archivedVillageRow.r2Prefix})`,
    );
  } finally {
    process.off("SIGINT", handleSignal);
    process.off("SIGTERM", handleSignal);
    for (const rec of wsRecorders) {
      rec.close();
    }
    await stopWranglerDev(child);
  }
}

run().catch((err) => {
  console.error("E2E failed:", err);
  process.exit(1);
});
