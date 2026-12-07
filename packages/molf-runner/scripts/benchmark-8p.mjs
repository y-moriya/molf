#!/usr/bin/env node
import "../bin/ts-loader.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = await import(
  "@modelcontextprotocol/sdk/client/streamableHttp.js"
);
const { DeterministicRuleLlmAdapter, ExternalHttpLlmAdapter, MolfGameDriver } =
  await import("../src/index.ts");

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const RUNNER_PACKAGE_DIR = resolve(SCRIPT_DIR, "..");
const ROOT_DIR = resolve(RUNNER_PACKAGE_DIR, "../..");
const API_PACKAGE_DIR = join(ROOT_DIR, "packages", "molf-api");
const MCP_PACKAGE_DIR = join(ROOT_DIR, "packages", "molf-mcp");
const WRANGLER_BIN = join(API_PACKAGE_DIR, "node_modules", ".bin", "wrangler");
const TOKENS_SCRIPT = join(API_PACKAGE_DIR, "scripts", "tokens.mjs");
const NODE_SERVER_SCRIPT = join(MCP_PACKAGE_DIR, "scripts", "node-server.mjs");

const BASELINE_INPUT_TOKENS = 2_237_191;
const BASELINE_OUTPUT_TOKENS = 5_293;
const TARGET_MAX_INPUT_TOKENS = 100_000;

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

function applyLocalMigrations() {
  execFileSync(WRANGLER_BIN, ["d1", "migrations", "apply", "DB", "--local"], {
    cwd: API_PACKAGE_DIR,
    encoding: "utf8",
    env: { ...process.env, CI: "true" },
    input: "y\n",
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function runTokensCli(args) {
  const stdout = execFileSync(process.execPath, [TOKENS_SCRIPT, ...args], {
    cwd: API_PACKAGE_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(stdout);
}

function startProcessGroup(command, args, { cwd, env }) {
  const child = spawn(command, args, {
    cwd,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env,
  });

  const logs = [];
  child.stdout?.on("data", (chunk) => {
    logs.push(chunk.toString("utf8"));
  });
  child.stderr?.on("data", (chunk) => {
    logs.push(chunk.toString("utf8"));
  });

  return { child, logs };
}

async function waitForHealth(baseUrl, label, child, logs, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `${label} exited prematurely (code=${child.exitCode}):\n${logs.join("")}`,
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
  throw new Error(`Timed out waiting for ${label} /health:\n${logs.join("")}`);
}

async function stopProcessGroup(child) {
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

async function createConnectedClient(mcpUrl, bearerToken, name) {
  const client = new Client({ name, version: "0.1.0" }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });
  await client.connect(transport);
  return client;
}

function parseJsonToolResult(res, name) {
  const text = Array.isArray(res?.content)
    ? res.content
        .filter(
          (item) => item?.type === "text" && typeof item.text === "string",
        )
        .map((item) => item.text)
        .join("\n")
    : "";
  if (res?.isError === true) {
    throw new Error(`MCP tool ${name} failed: ${text}`);
  }
  if (res?.structuredContent && typeof res.structuredContent === "object") {
    return res.structuredContent;
  }
  return JSON.parse(text);
}

async function callToolOrThrow(client, name, args) {
  const res = await client.callTool({ name, arguments: args });
  return parseJsonToolResult(res, name);
}

async function fetchAllVillageEvents(apiBaseUrl, bearerToken, villageId) {
  const events = [];
  let afterSeq = 0;
  let trustedSystemState = null;

  for (let page = 0; page < 100; page += 1) {
    const res = await fetch(
      `${apiBaseUrl}/villages/${encodeURIComponent(villageId)}/events?afterSeq=${afterSeq}&limit=50`,
      {
        headers: {
          Authorization: `Bearer ${bearerToken}`,
        },
      },
    );
    assert.equal(
      res.status,
      200,
      `GET /villages/${villageId}/events returned HTTP ${res.status}`,
    );
    const body = await res.json();
    trustedSystemState = body.trustedSystemState;
    if (Array.isArray(body.events)) {
      for (const ev of body.events) {
        events.push(ev);
      }
    }
    if (
      !body.hasMoreEvents ||
      !Array.isArray(body.events) ||
      body.events.length === 0
    ) {
      break;
    }
    afterSeq = body.events[body.events.length - 1].seq;
  }

  return { events, trustedSystemState };
}

function buildLlmAdapter(index) {
  const externalEndpoint = process.env.MOLF_LLM_ENDPOINT;
  if (externalEndpoint && externalEndpoint.trim().length > 0) {
    return new ExternalHttpLlmAdapter({
      endpoint: externalEndpoint.trim(),
      apiKey: process.env.MOLF_LLM_API_KEY,
      model: process.env.MOLF_LLM_MODEL,
    });
  }
  return new DeterministicRuleLlmAdapter({
    seed: 20261206 + index * 97,
    agentIndex: index,
  });
}

function verifyAcceptanceCriteria(events, driverResults) {
  // (a) Token budget check
  for (const r of driverResults) {
    assert.ok(
      r.totalInputTokens < TARGET_MAX_INPUT_TOKENS,
      `(a) Player ${r.playerId} exceeded ${TARGET_MAX_INPUT_TOKENS} input tokens: ${r.totalInputTokens}`,
    );
  }

  const endedEvent = events.find((e) => e.payload.kind === "game_ended");
  assert.ok(endedEvent, "game_ended event must exist");
  const roleByPlayer = new Map(
    endedEvent.payload.revealedRoles.map((r) => [r.playerId, r.role]),
  );

  // Track alive state chronologically to check exact eligibility per phase
  const aliveSet = new Set();
  const dummyIds = new Set();

  const dayPhasesSeen = new Map(); // dayNumber -> Set<aliveNonDummyPlayerId>
  const votePhasesSeen = new Map(); // dayNumber -> Set<aliveNonDummyPlayerId>
  const nightPhasesSeen = new Map(); // dayNumber -> Map<aliveNonDummyPlayerId, role>

  const publicSpeechesByDay = new Map(); // dayNumber -> Set<speakerId>
  const votesByDay = new Map(); // dayNumber -> Map<voterPlayerId, targetPlayerId[]>
  const nightActionsByDay = new Map(); // dayNumber -> Map<actorPlayerId, Set<actionKind>>
  const fortuneHistoryBySeer = new Map(); // seerPlayerId -> Array<{ seq, targetPlayerId, result }>

  let currentPhase = "recruiting";
  let currentDay = 0;

  for (const ev of events) {
    const p = ev.payload;
    switch (p.kind) {
      case "player_joined": {
        aliveSet.add(p.playerId);
        if (p.participantKind === "npc") {
          dummyIds.add(p.playerId);
        }
        break;
      }
      case "game_started": {
        currentPhase = p.initialPhase;
        currentDay = ev.dayNumber;
        if (currentPhase === "night") {
          const actors = new Map();
          for (const pid of aliveSet) {
            if (!dummyIds.has(pid)) {
              actors.set(pid, roleByPlayer.get(pid));
            }
          }
          nightPhasesSeen.set(currentDay, actors);
        }
        break;
      }
      case "phase_changed": {
        currentPhase = p.toPhase;
        currentDay = p.dayNumber;
        const aliveNonDummy = new Set(
          [...aliveSet].filter((pid) => !dummyIds.has(pid)),
        );
        if (currentPhase === "day") {
          dayPhasesSeen.set(currentDay, aliveNonDummy);
        } else if (currentPhase === "vote") {
          votePhasesSeen.set(currentDay, aliveNonDummy);
        } else if (currentPhase === "night") {
          const actors = new Map();
          for (const pid of aliveNonDummy) {
            actors.set(pid, roleByPlayer.get(pid));
          }
          nightPhasesSeen.set(currentDay, actors);
        }
        break;
      }
      case "speech_public": {
        if (ev.phase === "day") {
          const set = publicSpeechesByDay.get(ev.dayNumber) ?? new Set();
          set.add(p.speakerId);
          publicSpeechesByDay.set(ev.dayNumber, set);
        }
        break;
      }
      case "vote_submitted": {
        if (ev.phase === "vote") {
          const byPlayer = votesByDay.get(ev.dayNumber) ?? new Map();
          const list = byPlayer.get(p.voterPlayerId) ?? [];
          list.push(p.targetPlayerId);
          byPlayer.set(p.voterPlayerId, list);
          votesByDay.set(ev.dayNumber, byPlayer);

          // (d) Check fortune contradiction at the exact time of voting
          const seerHistory = fortuneHistoryBySeer.get(p.voterPlayerId) ?? [];
          const knownHumans = new Set(
            seerHistory
              .filter((f) => f.result === "human")
              .map((f) => f.targetPlayerId),
          );
          const knownWolves = new Set(
            seerHistory
              .filter(
                (f) =>
                  f.result === "werewolf" && aliveSet.has(f.targetPlayerId),
              )
              .map((f) => f.targetPlayerId),
          );
          assert.equal(
            knownHumans.has(p.targetPlayerId),
            false,
            `(d) Seer ${p.voterPlayerId} voted for self-divined human ${p.targetPlayerId} on Day ${ev.dayNumber}`,
          );
          if (knownWolves.size > 0) {
            assert.equal(
              knownWolves.has(p.targetPlayerId),
              true,
              `(d) Seer ${p.voterPlayerId} had alive known werewolf [${[...knownWolves].join(",")}] but voted for ${p.targetPlayerId} on Day ${ev.dayNumber}`,
            );
          }
        }
        break;
      }
      case "night_action_submitted": {
        const byActor = nightActionsByDay.get(ev.dayNumber) ?? new Map();
        const set = byActor.get(p.actorPlayerId) ?? new Set();
        set.add(p.actionKind);
        byActor.set(p.actorPlayerId, set);
        nightActionsByDay.set(ev.dayNumber, byActor);
        break;
      }
      case "fortune_result": {
        const list = fortuneHistoryBySeer.get(p.seerPlayerId) ?? [];
        list.push({
          seq: ev.seq,
          targetPlayerId: p.targetPlayerId,
          result: p.result,
        });
        fortuneHistoryBySeer.set(p.seerPlayerId, list);
        break;
      }
      case "player_executed":
      case "player_sudden_death": {
        aliveSet.delete(p.playerId);
        break;
      }
      case "night_victims_revealed": {
        for (const vid of p.victimPlayerIds) {
          aliveSet.delete(vid);
        }
        break;
      }
      default:
        break;
    }
  }

  // (b) Zero missed votes and zero missed night actions
  let totalVotesVerified = 0;
  for (const [day, voters] of votePhasesSeen.entries()) {
    const submitted = votesByDay.get(day) ?? new Map();
    for (const pid of voters) {
      const targets = submitted.get(pid) ?? [];
      assert.ok(
        targets.length >= 1,
        `(b) Missing cast_vote by ${pid} on Day ${day}`,
      );
      totalVotesVerified += 1;
    }
  }

  let totalNightActionsVerified = 0;
  for (const [day, actors] of nightPhasesSeen.entries()) {
    const submitted = nightActionsByDay.get(day) ?? new Map();
    for (const [pid, role] of actors.entries()) {
      const kinds = submitted.get(pid) ?? new Set();
      if (role === "seer") {
        assert.ok(
          kinds.has("fortune"),
          `(b) Missing seer fortune action by ${pid} on Night ${day}`,
        );
        totalNightActionsVerified += 1;
      } else if (day >= 2 && role === "bodyguard") {
        assert.ok(
          kinds.has("guard"),
          `(b) Missing bodyguard guard action by ${pid} on Night ${day}`,
        );
        totalNightActionsVerified += 1;
      } else if (day >= 2 && role === "werewolf") {
        assert.ok(
          kinds.has("attack"),
          `(b) Missing werewolf attack action by ${pid} on Night ${day}`,
        );
        totalNightActionsVerified += 1;
      }
    }
  }

  // (c) At least 1 public speech per day per alive non-dummy player
  let totalSpeechSlotsVerified = 0;
  for (const [day, aliveSpeakers] of dayPhasesSeen.entries()) {
    const spoke = publicSpeechesByDay.get(day) ?? new Set();
    for (const pid of aliveSpeakers) {
      assert.ok(
        spoke.has(pid),
        `(c) Player ${pid} posted 0 public speeches on Day ${day}`,
      );
      totalSpeechSlotsVerified += 1;
    }
  }

  assert.ok(votePhasesSeen.size >= 1, "At least 1 vote phase must have run");
  assert.ok(dayPhasesSeen.size >= 1, "At least 1 day phase must have run");
  assert.ok(nightPhasesSeen.size >= 1, "At least 1 night phase must have run");

  return {
    winner: endedEvent.payload.winner,
    daysPlayed: Math.max(...dayPhasesSeen.keys()),
    totalVotesVerified,
    totalNightActionsVerified,
    totalSpeechSlotsVerified,
    fortuneResultsCount: [...fortuneHistoryBySeer.values()].reduce(
      (acc, list) => acc + list.length,
      0,
    ),
  };
}

async function main() {
  const notebookRoot = mkdtempSync(join(tmpdir(), "molf-bench-8p-"));
  let apiProc = null;
  let mcpProc = null;
  const openClients = [];

  try {
    console.log(
      "[1/5] Applying local D1 migrations & issuing 8 test tokens...",
    );
    applyLocalMigrations();

    const creator = runTokensCli([
      "create",
      "--user",
      "bench_creator",
      "--display-name",
      "Bench Creator",
      "--token-name",
      "bench-creator",
      "--json",
    ]);

    const players = [];
    for (let i = 1; i <= 7; i += 1) {
      const created = runTokensCli([
        "create",
        "--user",
        `bench_runner_${i}`,
        "--display-name",
        `Runner ${i}`,
        "--token-name",
        `bench-runner-${i}`,
        "--json",
      ]);
      players.push({
        index: i,
        displayName: `ランナー${i}`,
        participantKind: i === 1 ? "ai_agent" : "bot",
        token: created.token,
      });
    }

    const apiPort = await findFreePort();
    const apiInspectorPort = await findFreePort();
    const mcpPort = await findFreePort();
    const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
    const mcpBaseUrl = `http://127.0.0.1:${mcpPort}`;
    const mcpUrl = `${mcpBaseUrl}/mcp`;

    console.log(
      `[2/5] Starting @molf/api (${apiBaseUrl}) and @molf/mcp (${mcpUrl})...`,
    );
    apiProc = startProcessGroup(
      WRANGLER_BIN,
      [
        "dev",
        "--port",
        String(apiPort),
        "--inspector-port",
        String(apiInspectorPort),
        "--ip",
        "127.0.0.1",
        "--show-interactive-dev-session",
        "false",
      ],
      {
        cwd: API_PACKAGE_DIR,
        env: { ...process.env, CI: "true" },
      },
    );
    await waitForHealth(apiBaseUrl, "@molf/api", apiProc.child, apiProc.logs);

    mcpProc = startProcessGroup(process.execPath, [NODE_SERVER_SCRIPT], {
      cwd: MCP_PACKAGE_DIR,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(mcpPort),
        API_BASE_URL: apiBaseUrl,
      },
    });
    await waitForHealth(mcpBaseUrl, "@molf/mcp", mcpProc.child, mcpProc.logs);

    const creatorClient = await createConnectedClient(
      mcpUrl,
      creator.token,
      "bench-creator",
    );
    openClients.push(creatorClient);

    console.log(
      "[3/5] Creating 8-player benchmark village and starting 7 drivers...",
    );
    const createdVillage = await callToolOrThrow(
      creatorClient,
      "create_village",
      {
        name: `Benchmark 8p ${randomUUID().slice(0, 8)}`,
        roleComposition: {
          villager: 3,
          werewolf: 1,
          madman: 1,
          seer: 1,
          medium: 1,
          bodyguard: 1,
        },
        openVote: true,
        dayDurationMs: 3600,
        voteDurationMs: 1500,
        nightDurationMs: 1500,
      },
    );
    const villageId = createdVillage.villageId;
    assert.ok(typeof villageId === "string" && villageId.length > 0);

    const driverPromises = players.map((p) => {
      const notebookDir = join(notebookRoot, `p${p.index}`);
      const driver = new MolfGameDriver({
        mcpUrl,
        bearerToken: p.token,
        villageId,
        displayName: p.displayName,
        participantKind: p.participantKind,
        notebookDir,
        waitTimeoutSeconds: 4,
        deadlineLeadSeconds: 1,
        speechCooldownMs: 0,
        maxIterations: 400,
        llmAdapter: buildLlmAdapter(p.index),
      });
      return driver.run();
    });

    const joinDeadline = Date.now() + 20_000;
    let joinedCount = 0;
    while (Date.now() < joinDeadline) {
      const st = await callToolOrThrow(creatorClient, "get_game_state", {
        villageId,
        responseFormat: "text_only",
      });
      joinedCount = Array.isArray(st.trustedSystemState?.players)
        ? st.trustedSystemState.players.length
        : 0;
      if (joinedCount === 8) {
        break;
      }
      await sleep(100);
    }
    assert.equal(
      joinedCount,
      8,
      `Expected 8 joined players (including dummy) before start, got ${joinedCount}`,
    );

    await callToolOrThrow(creatorClient, "start_village", { villageId });
    console.log(`[4/5] Match started (${villageId}); waiting for epilogue...`);

    const driverResults = await Promise.all(driverPromises);
    for (const r of driverResults) {
      assert.equal(
        r.finalStatus,
        "epilogue",
        `Expected player ${r.playerId} finalStatus epilogue, got ${r.finalStatus}`,
      );
    }

    console.log(
      "[5/5] Verifying acceptance criteria (a)-(d) and usage metrics...",
    );
    const { events } = await fetchAllVillageEvents(
      apiBaseUrl,
      creator.token,
      villageId,
    );
    const usageRes = await fetch(
      `${mcpBaseUrl}/usage?villageId=${encodeURIComponent(villageId)}`,
    );
    assert.equal(usageRes.status, 200, "GET /usage must return HTTP 200");
    const usageSummary = await usageRes.json();

    const verification = verifyAcceptanceCriteria(events, driverResults);

    const inputList = driverResults.map((r) => r.totalInputTokens);
    const outputList = driverResults.map((r) => r.totalOutputTokens);
    const totalInputAll = inputList.reduce((a, b) => a + b, 0);
    const totalOutputAll = outputList.reduce((a, b) => a + b, 0);
    const avgInput = Math.round(totalInputAll / driverResults.length);
    const maxInput = Math.max(...inputList);
    const minInput = Math.min(...inputList);
    const avgOutput = Math.round(totalOutputAll / driverResults.length);
    const reductionPct = (
      ((BASELINE_INPUT_TOKENS - avgInput) / BASELINE_INPUT_TOKENS) *
      100
    ).toFixed(2);

    console.log("\n=== 8-Player Benchmark Results ===");
    console.log(
      `Village=${villageId} Winner=${verification.winner} Days=${verification.daysPlayed} TotalEvents=${events.length}`,
    );
    console.log("\nPer-player summary:");
    for (const r of driverResults) {
      console.log(
        `  ${r.playerId ?? "?"}: waits=${r.waitCalls}, turns=${r.decisionTurns}, inputTokens=${r.totalInputTokens}, outputTokens=${r.totalOutputTokens}, packetBytes=${r.totalPacketBytes}`,
      );
    }
    console.log("\nBaseline Comparison (per player):");
    console.log(
      `| Metric | 2026-12-06 Baseline | New Runner Avg | New Runner Max |`,
    );
    console.log(`| --- | ---: | ---: | ---: |`);
    console.log(
      `| LLM Input Tokens | ${BASELINE_INPUT_TOKENS} | ${avgInput} | ${maxInput} |`,
    );
    console.log(
      `| LLM Output Tokens | ${BASELINE_OUTPUT_TOKENS} | ${avgOutput} | ${Math.max(...outputList)} |`,
    );
    console.log(
      `Input token reduction vs baseline: ${reductionPct}% (min=${minInput})`,
    );
    console.log(
      `MCP tool usage total: calls=${usageSummary.totalCalls}, bytes=${usageSummary.totalBytes}, estimatedTokens=${usageSummary.totalEstimatedTokens}`,
    );
    console.log(
      `Acceptance checks: (a) maxInput<100k=${maxInput < TARGET_MAX_INPUT_TOKENS}, (b) votes=${verification.totalVotesVerified} nightActions=${verification.totalNightActionsVerified}, (c) speeches=${verification.totalSpeechSlotsVerified}, (d) fortuneResults=${verification.fortuneResultsCount} contradictions=0`,
    );
  } finally {
    for (const client of openClients) {
      await client.close().catch(() => {});
    }
    await Promise.all([
      stopProcessGroup(mcpProc?.child),
      stopProcessGroup(apiProc?.child),
    ]);
    rmSync(notebookRoot, { recursive: true, force: true });
  }
}

await main();
