#!/usr/bin/env node
import "../../molf-mcp/scripts/ts-loader.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { refineAnnPersona } from "./persona-refinements/ann.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PERSONA_PACKAGE_DIR = resolve(SCRIPT_DIR, "..");
const ROOT_DIR = resolve(PERSONA_PACKAGE_DIR, "../..");
const API_PACKAGE_DIR = join(ROOT_DIR, "packages", "molf-api");
const MCP_PACKAGE_DIR = join(ROOT_DIR, "packages", "molf-mcp");

const mcpRequire = createRequire(join(MCP_PACKAGE_DIR, "package.json"));
const { Client } = await import(
  pathToFileURL(mcpRequire.resolve("@modelcontextprotocol/sdk/client/index.js"))
    .href
);
const { StreamableHTTPClientTransport } = await import(
  pathToFileURL(
    mcpRequire.resolve("@modelcontextprotocol/sdk/client/streamableHttp.js"),
  ).href
);
const { parsePersonaId, ROLE_IDS } = await import("@molf/engine");
const { parsePersonaDocument } = await import("../src/index.ts");
const {
  buildComparisonReportMarkdown,
  buildComplianceTableForRecords,
  buildPersonaFromExtractedLogs,
  createPoliteFetcher,
  findSiteLogAdapter,
  generatePersonaStyleSpeech,
  parseGunjobiyoriRecordHtml,
  parseSgNewUserHtml,
  parseWaoonRecordHtml,
} = await import("../src/log-extract/index.ts");

const WRANGLER_BIN = join(API_PACKAGE_DIR, "node_modules", ".bin", "wrangler");
const MCP_NODE_SERVER = join(MCP_PACKAGE_DIR, "scripts", "node-server.mjs");
const REPORT_DIR = join(ROOT_DIR, "docs", "reports");

const PLAYER_PROFILES = {
  euro: {
    playerId: "euro",
    recordUrl: "https://www.waoon.net/record/result.php?id_0=euro&perPage=500",
    personaId: "log-euro-01",
    personaName: "ゆーろ（実ログ抽出）",
    targetCharacterName: "ゆーろ",
    agentDisplayName: "ゆーろAI",
    villageTitle: "euro人格検証村",
    defaultCacheDir: join(tmpdir(), "molf-euro-log-cache"),
    personaOutputPath: join(REPORT_DIR, "euro-persona.json"),
    reportOutputPath: join(REPORT_DIR, "euro-persona-comparison.md"),
    requiredSiteIds: [
      "melon-cirrus",
      "asbntby-junalog",
      "ninjinix-bbs",
      "giji-assets",
      "marchocias-sow",
      "star-hunter-sow",
      "asbntby-sow",
      "real-sow",
      "wolften-gunjobiyori",
    ],
    requireAllNinjinixSubpaths: false,
    minVillagesPerRole: 1,
  },
  "00doll": {
    playerId: "00doll",
    recordUrl:
      "https://www.waoon.net/record/result.php?id_0=00doll&perPage=500",
    personaId: "log-00doll-01",
    personaName: "00doll（実ログ抽出）",
    targetCharacterName: "00doll",
    agentDisplayName: "00dollAI",
    villageTitle: "00doll人格検証村",
    defaultCacheDir: join(tmpdir(), "molf-00doll-log-cache"),
    personaOutputPath: join(REPORT_DIR, "00doll-persona.json"),
    reportOutputPath: join(REPORT_DIR, "00doll-persona-comparison.md"),
    requiredSiteIds: [
      "melon-cirrus",
      "ninjinix-bbs",
      "giji-assets",
      "real-sow",
      "wolften-gunjobiyori",
    ],
    requireAllNinjinixSubpaths: true,
    minVillagesPerRole: 2,
  },
  aice: {
    playerId: "AICE",
    recordUrl:
      "https://www.waoon.net/record/result.php?player=AICE&perPage=500",
    personaId: "log-aice-01",
    personaName: "AICE（実ログ抽出）",
    targetCharacterName: "AICE",
    agentDisplayName: "AICEAI",
    villageTitle: "AICE人格検証村",
    defaultCacheDir: join(tmpdir(), "molf-aice-log-cache"),
    personaOutputPath: join(REPORT_DIR, "aice-persona.json"),
    reportOutputPath: join(REPORT_DIR, "aice-persona-comparison.md"),
    requiredSiteIds: [
      "melon-cirrus",
      "ninjinix-bbs",
      "giji-assets",
      "real-sow",
      "wolften-gunjobiyori",
    ],
    requireAllNinjinixSubpaths: true,
    minVillagesPerRole: 3,
  },
  gemini: {
    playerId: "gemini",
    recordUrl:
      "https://www.waoon.net/record/result.php?player=gemini&perPage=500",
    // 牛村（sg-new・短期）の戦績を記録源に追加する
    extraRecordUrls: ["https://sg-new.gunjobiyori.com/users/gemini"],
    personaId: "log-gemini-01",
    personaName: "gemini（実ログ抽出）",
    targetCharacterName: "gemini",
    agentDisplayName: "geminiAI",
    villageTitle: "gemini人格検証村",
    defaultCacheDir: join(tmpdir(), "molf-gemini-log-cache"),
    personaOutputPath: join(REPORT_DIR, "gemini-persona.json"),
    reportOutputPath: join(REPORT_DIR, "gemini-persona-comparison.md"),
    requiredSiteIds: [
      "melon-cirrus",
      "ninjinix-bbs",
      "giji-assets",
      "real-sow",
      "wolften-gunjobiyori",
      "euros-gunjobiyori",
      "star-hunter-sow",
      "asbntby-junalog",
      "asbntby-sow",
      "sgnew-gunjobiyori",
    ],
    minVillagesPerSite: { "sgnew-gunjobiyori": 12 },
    // 牛村は短期で1発言が短いため、文体統計から短文を除外して補正する
    minSpeechCharsForStyle: 18,
    requireAllNinjinixSubpaths: true,
    minVillagesPerRole: 3,
  },
  gimlet: {
    playerId: "gimlet",
    recordUrl: "https://www.waoon.net/record/result.php?player=gimlet",
    personaId: "log-gimlet-01",
    personaName: "牛男爵（実ログ抽出）",
    targetCharacterName: "牛男爵",
    agentDisplayName: "牛男爵AI",
    villageTitle: "牛男爵人格検証村",
    defaultCacheDir: join(tmpdir(), "molf-gimlet-log-cache"),
    personaOutputPath: join(REPORT_DIR, "gimlet-persona.json"),
    reportOutputPath: join(REPORT_DIR, "gimlet-persona-comparison.md"),
    requiredSiteIds: ["asbntby-sow", "asbntby-junalog", "ninjinix-bbs"],
    requireAllNinjinixSubpaths: true,
    minVillagesPerRole: 2,
  },
  huma: {
    playerId: "huma",
    recordUrl: "https://www.waoon.net/record/result.php?id_0=huma&perPage=500",
    // 短期人狼の戦績（wolften 村へのリンク集）と牛村（sg-new）のユーザーページ
    extraRecordUrls: [
      "https://record.gunjobiyori.com/data/html/huma",
      "https://sg-new.gunjobiyori.com/users/huma",
    ],
    personaId: "log-huma-01",
    personaName: "huma（実ログ抽出）",
    targetCharacterName: "huma",
    agentDisplayName: "humaAI",
    villageTitle: "huma人格検証村",
    defaultCacheDir: join(tmpdir(), "molf-huma-log-cache"),
    personaOutputPath: join(REPORT_DIR, "huma-persona.json"),
    reportOutputPath: join(REPORT_DIR, "huma-persona-comparison.md"),
    // 長期は本人の BBS・審問・瓜科のみ（議事は別人の可能性があるため除外）
    requiredSiteIds: [
      "melon-cirrus",
      "asbntby-junalog",
      "ninjinix-bbs",
      "wolften-gunjobiyori",
      "sgnew-gunjobiyori",
    ],
    includeAllRecordsForSiteIds: [
      "melon-cirrus",
      "asbntby-junalog",
      "ninjinix-bbs",
    ],
    minVillagesPerSite: {
      "wolften-gunjobiyori": 10,
      "sgnew-gunjobiyori": 12,
    },
    // 短期ログは1発言が極端に短いため、文体統計から短文を除外して補正する
    minSpeechCharsForStyle: 18,
    requireAllNinjinixSubpaths: false,
    minVillagesPerRole: 2,
  },
  mitsuhashi: {
    playerId: "mitsuhashi",
    // とりあえず旧天国（wolften）の短期記録のみを記録源にする
    extraRecordUrls: [
      "https://record.gunjobiyori.com/data/html/%E4%B8%89%E6%A9%8B.html",
    ],
    personaId: "log-mitsuhashi-01",
    personaName: "三橋（実ログ抽出）",
    targetCharacterName: "三橋",
    agentDisplayName: "三橋AI",
    villageTitle: "三橋人格検証村",
    defaultCacheDir: join(tmpdir(), "molf-mitsuhashi-log-cache"),
    personaOutputPath: join(REPORT_DIR, "mitsuhashi-persona.json"),
    reportOutputPath: join(REPORT_DIR, "mitsuhashi-persona-comparison.md"),
    requiredSiteIds: ["wolften-gunjobiyori"],
    minVillagesPerSite: { "wolften-gunjobiyori": 12 },
    // 短期ログは1発言が極端に短いため、文体統計から短文を除外して補正する
    minSpeechCharsForStyle: 18,
    requireAllNinjinixSubpaths: false,
    minVillagesPerRole: 3,
  },
  yuu: {
    playerId: "幽",
    recordUrl:
      "https://www.waoon.net/record/result.php?id_0=%E5%B9%BD&perPage=500",
    personaId: "log-yuu-01",
    personaName: "幽（実ログ抽出）",
    targetCharacterName: "幽",
    agentDisplayName: "幽AI",
    villageTitle: "幽人格検証村",
    defaultCacheDir: join(tmpdir(), "molf-yuu-log-cache"),
    personaOutputPath: join(REPORT_DIR, "yuu-persona.json"),
    reportOutputPath: join(REPORT_DIR, "yuu-persona-comparison.md"),
    // 対応サイトのみ（moonpupa / lunare はアダプタ未対応のため除外）
    requiredSiteIds: ["melon-cirrus", "marchocias-sow", "real-sow"],
    minVillagesPerSite: {
      "melon-cirrus": 18,
      "marchocias-sow": 10,
      "real-sow": 4,
    },
    // 各役職を母集団から等間隔で満遍なくサンプリングする
    evenRoleSampling: true,
    requireAllNinjinixSubpaths: false,
    minVillagesPerRole: 3,
  },
  ann: {
    playerId: "ann",
    recordUrl: "https://www.waoon.net/record/result.php?id_0=ann&perPage=500",
    personaId: "log-ann-01",
    personaName: "ann（実ログ抽出）",
    targetCharacterName: "ann",
    agentDisplayName: "annAI",
    villageTitle: "ann人格検証村",
    defaultCacheDir: join(tmpdir(), "molf-ann-log-cache"),
    personaOutputPath: join(REPORT_DIR, "ann-persona.json"),
    reportOutputPath: join(REPORT_DIR, "ann-persona-comparison.md"),
    requiredSiteIds: [
      "star-hunter-sow",
      "real-sow",
      "melon-cirrus",
      "marchocias-sow",
      "asbntby-junalog",
      "giji-assets",
      "asbntby-sow",
      "ninjinix-bbs",
    ],
    minVillagesPerSite: {
      "star-hunter-sow": 8,
      "real-sow": 8,
      "melon-cirrus": 8,
      "marchocias-sow": 7,
      "asbntby-junalog": 5,
      "giji-assets": 2,
      "asbntby-sow": 1,
      "ninjinix-bbs": 1,
    },
    evenRoleSampling: true,
    requireAllNinjinixSubpaths: false,
    minVillagesPerRole: 4,
    refinePersona: refineAnnPersona,
  },
};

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

function applyLocalMigrations(persistDir) {
  execFileSync(
    WRANGLER_BIN,
    ["d1", "migrations", "apply", "DB", "--local", "--persist-to", persistDir],
    {
      cwd: API_PACKAGE_DIR,
      encoding: "utf8",
      env: { ...process.env, CI: "true" },
      input: "y\n",
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
}

function issueTokenWithPersist(persistDir, user, displayName) {
  const rawToken = `molf_tok_${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const tokenPrefix = rawToken.slice(0, 16);
  const tokenId = `tok_${randomUUID()}`;
  const createdAt = new Date().toISOString();
  const esc = (s) => `'${String(s).replaceAll("'", "''")}'`;
  const sql = [
    `INSERT OR IGNORE INTO users (id, display_name, role, created_at) VALUES (${esc(user)}, ${esc(displayName)}, 'player', ${esc(createdAt)});`,
    `INSERT INTO api_tokens (id, user_id, token_hash, token_prefix, name, scope, created_at) VALUES (${esc(tokenId)}, ${esc(user)}, ${esc(tokenHash)}, ${esc(tokenPrefix)}, ${esc(`phase6-${user}`)}, 'village:participate', ${esc(createdAt)});`,
  ].join("\n");

  execFileSync(
    WRANGLER_BIN,
    [
      "d1",
      "execute",
      "DB",
      "--local",
      "--persist-to",
      persistDir,
      "--command",
      sql,
    ],
    {
      cwd: API_PACKAGE_DIR,
      encoding: "utf8",
      env: { ...process.env, CI: "true" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return rawToken;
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

async function waitForHealth(baseUrl, label, child, logs, timeoutMs = 30_000) {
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

function getNinjinixSubpath(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.host !== "ninjinix.x0.com") {
      return null;
    }
    return u.pathname.split("/")[1] ?? null;
  } catch {
    return null;
  }
}

function selectTargetVillages(records, profile) {
  const selected = [];
  const selectedUrls = new Set();

  const playerRecords = records.filter(
    (r) =>
      r.siteId !== null &&
      profile.requiredSiteIds.includes(r.siteId) &&
      r.rawRole !== "見物人",
  );

  for (const siteId of profile.requiredSiteIds) {
    const candidates = playerRecords.filter((r) => r.siteId === siteId);
    const chosen =
      candidates.find((r) => r.normalizedRole !== null) ?? candidates[0];
    if (chosen && !selectedUrls.has(chosen.url)) {
      selected.push(chosen);
      selectedUrls.add(chosen.url);
    }
  }

  if (profile.includeAllRecordsForSiteIds) {
    for (const record of playerRecords) {
      if (
        profile.includeAllRecordsForSiteIds.includes(record.siteId) &&
        !selectedUrls.has(record.url)
      ) {
        selected.push(record);
        selectedUrls.add(record.url);
      }
    }
  }

  if (profile.requireAllNinjinixSubpaths) {
    const subpaths = [
      ...new Set(
        playerRecords
          .map((r) => getNinjinixSubpath(r.url))
          .filter((s) => s !== null),
      ),
    ];
    for (const sub of subpaths) {
      if (selected.some((r) => getNinjinixSubpath(r.url) === sub)) {
        continue;
      }
      const candidates = playerRecords.filter(
        (r) => getNinjinixSubpath(r.url) === sub && !selectedUrls.has(r.url),
      );
      const chosen =
        candidates.find((r) => r.normalizedRole !== null) ?? candidates[0];
      if (chosen) {
        selected.push(chosen);
        selectedUrls.add(chosen.url);
      }
    }
  }

  if (profile.minVillagesPerSite) {
    for (const [siteId, minCount] of Object.entries(
      profile.minVillagesPerSite,
    )) {
      const alreadySelected = selected.filter(
        (r) => r.siteId === siteId,
      ).length;
      const needed = minCount - alreadySelected;
      if (needed <= 0) {
        continue;
      }
      const pool = playerRecords.filter(
        (r) => r.siteId === siteId && !selectedUrls.has(r.url),
      );
      if (pool.length === 0) {
        continue;
      }
      // 分量の多い記録源では先頭ばかりに偏らないよう等間隔に抽出する
      const stride = pool.length / needed;
      const pickedIndices = new Set();
      for (let i = 0; i < needed; i += 1) {
        pickedIndices.add(Math.min(pool.length - 1, Math.floor(i * stride)));
      }
      for (const idx of [...pickedIndices].sort((a, b) => a - b)) {
        const candidate = pool[idx];
        if (candidate) {
          selected.push(candidate);
          selectedUrls.add(candidate.url);
        }
      }
    }
  }

  if (profile.evenRoleSampling) {
    // 役職ごとに母集団から等間隔で抜く（先頭ばかりに偏らない）
    for (const role of ROLE_IDS) {
      const already = selected.filter((r) => r.normalizedRole === role).length;
      const needed = profile.minVillagesPerRole - already;
      if (needed <= 0) {
        continue;
      }
      const pool = playerRecords.filter(
        (r) => r.normalizedRole === role && !selectedUrls.has(r.url),
      );
      if (pool.length === 0) {
        continue;
      }
      const stride = pool.length / needed;
      const pickedIndices = new Set();
      for (let i = 0; i < needed; i += 1) {
        pickedIndices.add(Math.min(pool.length - 1, Math.floor(i * stride)));
      }
      for (const idx of [...pickedIndices].sort((a, b) => a - b)) {
        const candidate = pool[idx];
        if (candidate) {
          selected.push(candidate);
          selectedUrls.add(candidate.url);
        }
      }
    }
    return selected;
  }

  for (const role of ROLE_IDS) {
    while (
      selected.filter((r) => r.normalizedRole === role).length <
      profile.minVillagesPerRole
    ) {
      const candidate = playerRecords.find(
        (r) => r.normalizedRole === role && !selectedUrls.has(r.url),
      );
      if (!candidate) {
        break;
      }
      selected.push(candidate);
      selectedUrls.add(candidate.url);
    }
  }

  return selected;
}

function makeCachedPoliteFetcher(cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  return createPoliteFetcher({
    delayMs: 500,
    cacheRead: (url) => {
      const key = createHash("sha256").update(url).digest("hex");
      const filePath = join(cacheDir, `${key}.txt`);
      return existsSync(filePath) ? readFileSync(filePath, "utf8") : null;
    },
    cacheWrite: (url, text) => {
      const key = createHash("sha256").update(url).digest("hex");
      const filePath = join(cacheDir, `${key}.txt`);
      writeFileSync(filePath, text, "utf8");
    },
  });
}

function createConnectedMcpClient(mcpUrl, bearerToken, name) {
  const client = new Client({ name, version: "0.1.0" }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });
  return { client, transport };
}

async function callToolOrThrow(client, name, args) {
  const res = await client.callTool({ name, arguments: args });
  if (res.isError === true) {
    const text = Array.isArray(res.content)
      ? res.content.map((c) => c.text ?? "").join("\n")
      : JSON.stringify(res);
    throw new Error(`MCP tool ${name} failed: ${text}`);
  }
  return res.structuredContent ?? {};
}

function isExpectedPhaseRaceError(err) {
  return (
    err instanceof Error &&
    /phase|voted|acted|already|not alive|ended|INVALID_PHASE|WRONG_PHASE/i.test(
      err.message,
    )
  );
}

async function runLiveMatchWithPersona({
  mcpUrl,
  playerToken,
  botTokens,
  persona,
  profile,
}) {
  const { client: playerClient, transport: playerTransport } =
    createConnectedMcpClient(
      mcpUrl,
      playerToken,
      `${profile.playerId}-persona-agent`,
    );
  await playerClient.connect(playerTransport);

  const botClients = [];
  for (let i = 0; i < botTokens.length; i += 1) {
    const { client, transport } = createConnectedMcpClient(
      mcpUrl,
      botTokens[i],
      `bot-${i + 1}`,
    );
    await client.connect(transport);
    botClients.push({ client, name: `Bot-${i + 1}` });
  }

  try {
    const saved = await callToolOrThrow(playerClient, "save_persona", {
      persona,
      setAsActive: true,
      clientActionId: `save_${profile.playerId}_${randomUUID()}`,
    });
    assert.equal(saved.isActive, true);

    const activeResource = await playerClient.readResource({
      uri: "molf://personas/active",
    });
    const activeDoc = JSON.parse(activeResource.contents[0].text);
    assert.equal(activeDoc.id, persona.id);
    const activeCheck = parsePersonaDocument(activeDoc);
    assert.equal(activeCheck.ok, true);

    const created = await callToolOrThrow(playerClient, "create_village", {
      name: profile.villageTitle,
      roleComposition: {
        villager: 3,
        werewolf: 1,
        madman: 0,
        seer: 1,
        medium: 0,
        bodyguard: 0,
      },
      dayDurationMs: 12_000,
      voteDurationMs: 6_000,
      nightDurationMs: 3_000,
      clientActionId: `create_${profile.playerId}_${randomUUID()}`,
    });
    const villageId = created.villageId;

    const joinedPlayer = await callToolOrThrow(playerClient, "join_village", {
      villageId,
      displayName: profile.agentDisplayName,
      participantKind: "ai_agent",
      clientActionId: `join_${profile.playerId}_${randomUUID()}`,
    });
    assert.equal(joinedPlayer.appliedPersona?.id, persona.id);

    for (let i = 0; i < botClients.length; i += 1) {
      await callToolOrThrow(botClients[i].client, "join_village", {
        villageId,
        displayName: botClients[i].name,
        participantKind: "bot",
        clientActionId: `join_bot_${i}_${randomUUID()}`,
      });
    }

    await callToolOrThrow(playerClient, "start_village", {
      villageId,
      clientActionId: `start_${profile.playerId}_${randomUUID()}`,
    });

    const playedSpeeches = [];
    const actedKeys = new Set();
    let totalTurns = 0;
    let finalState = null;

    for (let iter = 0; iter < 60; iter += 1) {
      const stateRes = await callToolOrThrow(playerClient, "get_game_state", {
        villageId,
      });
      const st = stateRes.trustedSystemState;
      finalState = st;

      if (st.status === "epilogue" || st.status === "archived") {
        const epiKey = `epilogue_${st.dayNumber}`;
        if (!actedKeys.has(epiKey)) {
          actedKeys.add(epiKey);
          const content = generatePersonaStyleSpeech(persona, {
            phase: "epilogue",
            dayNumber: st.dayNumber,
            role: st.you.role ?? "villager",
          });
          await callToolOrThrow(playerClient, "post_speech", {
            villageId,
            channel: "public",
            content,
            clientActionId: `sp_${epiKey}_${randomUUID()}`,
          });
          playedSpeeches.push({
            dayNumber: st.dayNumber,
            phase: "epilogue",
            channel: "public",
            situation: "epilogue",
            content,
          });
        }
        break;
      }

      totalTurns += 1;
      const myId = st.you.playerId;
      const myRole = st.you.role ?? "villager";
      const me = st.players.find((p) => p.playerId === myId);
      const aliveOthers = st.players.filter(
        (p) => p.alive && p.playerId !== myId,
      );
      const targetPlayer =
        aliveOthers[st.dayNumber % Math.max(1, aliveOthers.length)];

      if (me?.alive && st.phase === "night") {
        const nightKey = `night_${st.dayNumber}`;
        if (!actedKeys.has(nightKey) && targetPlayer) {
          actedKeys.add(nightKey);
          if (myRole === "seer" && !me.acted) {
            await callToolOrThrow(playerClient, "submit_night_action", {
              villageId,
              actionKind: "fortune",
              targetPlayerId: targetPlayer.playerId,
              clientActionId: `na_${nightKey}_${randomUUID()}`,
            });
          } else if (myRole === "werewolf") {
            const whisperContent = generatePersonaStyleSpeech(persona, {
              phase: "night",
              dayNumber: st.dayNumber,
              role: "werewolf",
              targetName: targetPlayer.displayName,
            });
            await callToolOrThrow(playerClient, "post_speech", {
              villageId,
              channel: "wolf",
              content: whisperContent,
              clientActionId: `sp_w_${nightKey}_${randomUUID()}`,
            });
            playedSpeeches.push({
              dayNumber: st.dayNumber,
              phase: "night",
              channel: "wolf",
              situation: "wolfWhisper",
              content: whisperContent,
            });
            if (st.dayNumber >= 2 && !me.acted) {
              await callToolOrThrow(playerClient, "submit_night_action", {
                villageId,
                actionKind: "attack",
                targetPlayerId: targetPlayer.playerId,
                clientActionId: `na_atk_${nightKey}_${randomUUID()}`,
              });
            }
          }
        }
      } else if (me?.alive && st.phase === "day") {
        const dayKey = `day_${st.dayNumber}`;
        if (!actedKeys.has(dayKey) && targetPlayer) {
          actedKeys.add(dayKey);
          const latestFortune = st.privateAbilityHistory.find(
            (h) => h.kind === "fortune" && h.dayNumber === st.dayNumber - 1,
          );
          const fortuneTarget = latestFortune
            ? st.players.find(
                (p) => p.playerId === latestFortune.targetPlayerId,
              )
            : undefined;
          const content = generatePersonaStyleSpeech(persona, {
            phase: "day",
            dayNumber: st.dayNumber,
            role: myRole,
            targetName: (fortuneTarget ?? targetPlayer).displayName,
            fortuneResult: latestFortune?.result,
          });
          await callToolOrThrow(playerClient, "post_speech", {
            villageId,
            channel: "public",
            content,
            clientActionId: `sp_${dayKey}_${randomUUID()}`,
          });
          playedSpeeches.push({
            dayNumber: st.dayNumber,
            phase: "day",
            channel: "public",
            situation:
              st.dayNumber <= 2
                ? "earlyDay"
                : st.dayNumber >= 5
                  ? "lateDay"
                  : "midDay",
            content,
          });
        }
      } else if (me?.alive && st.phase === "vote") {
        const voteKey = `vote_${st.dayNumber}`;
        if (!actedKeys.has(voteKey) && targetPlayer) {
          actedKeys.add(voteKey);
          const content = generatePersonaStyleSpeech(persona, {
            phase: "vote",
            dayNumber: st.dayNumber,
            role: myRole,
            targetName: targetPlayer.displayName,
          });
          try {
            await callToolOrThrow(playerClient, "post_speech", {
              villageId,
              channel: "monologue",
              content,
              clientActionId: `sp_v_${voteKey}_${randomUUID()}`,
            });
            playedSpeeches.push({
              dayNumber: st.dayNumber,
              phase: "vote",
              channel: "monologue",
              situation: "voteDecision",
              content,
            });
          } catch (err) {
            if (!isExpectedPhaseRaceError(err)) {
              throw err;
            }
          }
          if (!me.voted) {
            try {
              await callToolOrThrow(playerClient, "cast_vote", {
                villageId,
                targetPlayerId: targetPlayer.playerId,
                clientActionId: `vt_${voteKey}_${randomUUID()}`,
              });
            } catch (err) {
              if (!isExpectedPhaseRaceError(err)) {
                throw err;
              }
            }
          }
        }
      }

      for (const bot of botClients) {
        try {
          const bStateRes = await callToolOrThrow(
            bot.client,
            "get_game_state",
            {
              villageId,
            },
          );
          const bst = bStateRes.trustedSystemState;
          const bMe = bst.players.find((p) => p.playerId === bst.you.playerId);
          if (!bMe?.alive) continue;
          const bTargets = bst.players.filter(
            (p) => p.alive && p.playerId !== bMe.playerId,
          );
          const bTarget = bTargets[0];
          if (!bTarget) continue;

          if (bst.phase === "night" && !bMe.acted) {
            if (bst.you.role === "seer") {
              await callToolOrThrow(bot.client, "submit_night_action", {
                villageId,
                actionKind: "fortune",
                targetPlayerId: bTarget.playerId,
                clientActionId: `bna_${bot.name}_${bst.dayNumber}`,
              });
            } else if (bst.you.role === "werewolf" && bst.dayNumber >= 2) {
              await callToolOrThrow(bot.client, "submit_night_action", {
                villageId,
                actionKind: "attack",
                targetPlayerId: bTarget.playerId,
                clientActionId: `bna_w_${bot.name}_${bst.dayNumber}`,
              });
            }
          } else if (bst.phase === "vote" && !bMe.voted) {
            await callToolOrThrow(bot.client, "cast_vote", {
              villageId,
              targetPlayerId: bTarget.playerId,
              clientActionId: `bvt_${bot.name}_${bst.dayNumber}`,
            });
          }
        } catch (err) {
          if (!isExpectedPhaseRaceError(err)) {
            throw err;
          }
        }
      }

      await sleep(750);
    }

    assert.ok(finalState !== null);
    assert.equal(finalState.status, "epilogue", "Match must reach epilogue");

    const resultRes = await callToolOrThrow(playerClient, "get_game_result", {
      villageId,
    });
    const winner =
      typeof resultRes.winner === "string"
        ? resultRes.winner
        : (resultRes.gameEndedEvent?.winner ?? "unknown");

    return {
      villageId,
      playerId: joinedPlayer.playerId ?? finalState.you.playerId,
      assignedRole: finalState.you.role,
      winner,
      totalTurns,
      playedSpeeches,
    };
  } finally {
    await playerClient.close().catch(() => {});
    for (const bot of botClients) {
      await bot.client.close().catch(() => {});
    }
  }
}

function parseCliPlayerName(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--player" && argv[i + 1]) {
      return argv[i + 1];
    }
  }
  return "euro";
}

export async function runPlayerExtractionAndVerification(playerKey) {
  const profile = PLAYER_PROFILES[playerKey];
  if (!profile) {
    throw new Error(
      `Unknown player profile: ${playerKey}. Expected one of: ${Object.keys(PLAYER_PROFILES).join(", ")}`,
    );
  }

  const cacheDir = process.env.MOLF_LOG_CACHE_DIR ?? profile.defaultCacheDir;
  const fetchText = makeCachedPoliteFetcher(cacheDir);
  console.log(
    `[phase6:${profile.playerId}] Fetching record list (cache=${cacheDir})...`,
  );
  const allRecords = [];
  if (profile.recordUrl) {
    const recordHtml = await fetchText(profile.recordUrl, "utf-8");
    allRecords.push(...parseWaoonRecordHtml(recordHtml));
  }
  for (const extraUrl of profile.extraRecordUrls ?? []) {
    const extraHtml = await fetchText(extraUrl, "utf-8");
    const extraHost = new URL(extraUrl).host;
    const extraRecords =
      extraHost === "sg-new.gunjobiyori.com"
        ? parseSgNewUserHtml(extraHtml)
        : parseGunjobiyoriRecordHtml(extraHtml);
    console.log(
      `[phase6:${profile.playerId}] Parsed ${extraRecords.length} additional records from ${extraUrl}.`,
    );
    allRecords.push(...extraRecords);
  }
  const complianceTable = buildComplianceTableForRecords(allRecords);
  console.log(
    `[phase6:${profile.playerId}] Parsed ${allRecords.length} village records across ${complianceTable.length} site groups.`,
  );

  const targetVillages = selectTargetVillages(allRecords, profile);
  console.log(
    `[phase6:${profile.playerId}] Selected ${targetVillages.length} villages covering ${new Set(targetVillages.map((v) => v.siteId)).size} supported sites.`,
  );

  const fetchedAt = new Date().toISOString();
  const extractedLogs = [];

  for (const record of targetVillages) {
    const adapter = findSiteLogAdapter(record.url);
    if (!adapter) {
      throw new Error(`No adapter found for ${record.url}`);
    }
    console.log(
      `[phase6:${profile.playerId}] Extracting [${adapter.siteId}] ${record.title} (${record.characterName}, role=${record.rawRole})...`,
    );
    let log;
    try {
      log = await adapter.extractVillage({
        villageUrl: record.url,
        targetCharacterName: record.characterName,
        targetPlayerId: profile.playerId,
        roleHint: record.normalizedRole,
        fetchText,
        fetchedAt,
      });
    } catch (error) {
      console.log(
        `[phase6:${profile.playerId}]   -> skipped (extract failed: ${error instanceof Error ? error.message : String(error)})`,
      );
      continue;
    }
    console.log(
      `[phase6:${profile.playerId}]   -> extracted ${log.speeches.length} speeches (${log.otherParticipantNames.length} co-players)`,
    );
    if (log.speeches.length === 0) {
      console.log(
        `[phase6:${profile.playerId}]   -> skipped (0 speeches from ${record.url})`,
      );
      continue;
    }
    extractedLogs.push(log);
  }

  for (const siteId of profile.requiredSiteIds) {
    assert.ok(
      extractedLogs.some((l) => l.siteId === siteId && l.speeches.length > 0),
      `Missing extracted speeches for siteId=${siteId}`,
    );
  }

  const personaId = parsePersonaId(profile.personaId);
  assert.ok(personaId !== null);

  const built = buildPersonaFromExtractedLogs({
    id: personaId,
    name: profile.personaName,
    targetPlayerId: profile.playerId,
    targetCharacterName: profile.targetCharacterName,
    logs: extractedLogs,
    fetchedAt,
    sourceIdentifier: [profile.recordUrl, ...(profile.extraRecordUrls ?? [])]
      .filter(Boolean)
      .join(", "),
    minSpeechCharsForStyle: profile.minSpeechCharsForStyle,
  });

  const persona = profile.refinePersona
    ? profile.refinePersona(built.persona, built.stats, built.roleProfiles)
    : built.persona;

  const validated = parsePersonaDocument(persona);
  assert.equal(
    validated.ok,
    true,
    `Persona validation failed: ${validated.ok ? "" : validated.errors.join("; ")}`,
  );

  mkdirSync(REPORT_DIR, { recursive: true });
  writeFileSync(
    profile.personaOutputPath,
    `${JSON.stringify(persona, null, 2)}\n`,
    "utf8",
  );
  console.log(
    `[phase6:${profile.playerId}] Saved PersonaDocument to ${profile.personaOutputPath}`,
  );

  const tempRoot = mkdtempSync(
    join(tmpdir(), `molf-phase6-${profile.playerId}-`),
  );
  const persistDir = join(tempRoot, "wrangler-persist");
  mkdirSync(persistDir, { recursive: true });

  const processes = [];
  try {
    applyLocalMigrations(persistDir);
    const [apiPort, mcpPort] = await Promise.all([
      findFreePort(),
      findFreePort(),
    ]);
    const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
    const mcpOrigin = `http://127.0.0.1:${mcpPort}`;
    const mcpUrl = `${mcpOrigin}/mcp`;

    const apiProc = startProcessGroup(
      WRANGLER_BIN,
      [
        "dev",
        "--port",
        String(apiPort),
        "--ip",
        "127.0.0.1",
        "--persist-to",
        persistDir,
      ],
      { cwd: API_PACKAGE_DIR, env: process.env },
    );
    processes.push(apiProc.child);
    await waitForHealth(apiBaseUrl, "molf-api", apiProc.child, apiProc.logs);

    const mcpProc = startProcessGroup(process.execPath, [MCP_NODE_SERVER], {
      cwd: MCP_PACKAGE_DIR,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(mcpPort),
        API_BASE_URL: apiBaseUrl,
      },
    });
    processes.push(mcpProc.child);
    await waitForHealth(mcpOrigin, "molf-mcp", mcpProc.child, mcpProc.logs);

    const playerToken = issueTokenWithPersist(
      persistDir,
      `u_${profile.playerId}`,
      profile.targetCharacterName,
    );
    const botTokens = [1, 2, 3].map((i) =>
      issueTokenWithPersist(persistDir, `u_bot_${i}`, `Bot-${i}`),
    );

    console.log(
      `[phase6:${profile.playerId}] Running live molf match with ${profile.personaId}...`,
    );
    const matchSummary = await runLiveMatchWithPersona({
      mcpUrl,
      playerToken,
      botTokens,
      persona,
      profile,
    });

    const reportMd = buildComparisonReportMarkdown({
      persona,
      stats: built.stats,
      logs: extractedLogs,
      complianceTable,
      anonymizedSamplesBySituation: built.anonymizedSamplesBySituation,
      matchSummary,
    });
    writeFileSync(profile.reportOutputPath, reportMd, "utf8");
    console.log(
      `[phase6:${profile.playerId}] Saved comparison report to ${profile.reportOutputPath}`,
    );
    console.log(
      `[phase6:${profile.playerId}] PASS: extracted ${built.stats.totalSpeeches} speeches across ${extractedLogs.length} villages (${persona.provenance.sourceSites?.length ?? 0} sites), played match ${matchSummary.villageId} (${matchSummary.assignedRole} -> winner=${matchSummary.winner}).`,
    );
  } finally {
    await Promise.all(processes.map((proc) => stopProcessGroup(proc)));
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const playerKey = parseCliPlayerName(process.argv.slice(2));
  await runPlayerExtractionAndVerification(playerKey);
}
