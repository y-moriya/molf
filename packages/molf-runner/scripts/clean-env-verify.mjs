#!/usr/bin/env node
import "../bin/ts-loader.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = await import(
  "@modelcontextprotocol/sdk/client/stdio.js"
);
const { StreamableHTTPClientTransport } = await import(
  "@modelcontextprotocol/sdk/client/streamableHttp.js"
);
const { MOLF_API_VERSION, MOLF_CLIENT_API_VERSION_HEADER } = await import(
  "@molf/engine"
);
const { VANILLA_PERSONA_ID } = await import("@molf/persona");

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const RUNNER_PACKAGE_DIR = resolve(SCRIPT_DIR, "..");
const ROOT_DIR = resolve(RUNNER_PACKAGE_DIR, "../..");
const API_PACKAGE_DIR = join(ROOT_DIR, "packages", "molf-api");
const MCP_PACKAGE_DIR = join(ROOT_DIR, "packages", "molf-mcp");
const WRANGLER_BIN = join(API_PACKAGE_DIR, "node_modules", ".bin", "wrangler");
const MCP_NODE_SERVER = join(MCP_PACKAGE_DIR, "scripts", "node-server.mjs");
const RUNNER_BIN = join(RUNNER_PACKAGE_DIR, "bin", "molf-runner.mjs");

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

function encodeBase64Url(buf) {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function startMockDiscordServer(port) {
  const codeMap = new Map();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (req.method === "GET" && url.pathname === "/oauth2/authorize") {
      const redirectUri = url.searchParams.get("redirect_uri");
      const oauthState = url.searchParams.get("state");
      const codeChallenge = url.searchParams.get("code_challenge");
      const method = url.searchParams.get("code_challenge_method");
      assert.equal(method, "S256");
      assert.ok(redirectUri && oauthState && codeChallenge);

      const code = `mock_code_${randomUUID()}`;
      codeMap.set(code, {
        codeChallenge,
        discordUserId: "100200300400",
        displayName: "OnboardingTester",
      });

      const dest = new URL(redirectUri);
      dest.searchParams.set("code", code);
      dest.searchParams.set("state", oauthState);
      res.writeHead(302, { Location: dest.toString() });
      res.end();
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/v10/oauth2/token") {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const params = new URLSearchParams(
        Buffer.concat(chunks).toString("utf8"),
      );
      const code = params.get("code") ?? "";
      const verifier = params.get("code_verifier") ?? "";
      const record = codeMap.get(code);
      if (!record) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_grant" }));
        return;
      }
      const computed = encodeBase64Url(
        createHash("sha256").update(verifier).digest(),
      );
      assert.equal(computed, record.codeChallenge);
      codeMap.delete(code);

      const accessToken = `mock_access_${randomUUID()}`;
      codeMap.set(`tok:${accessToken}`, record);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({ access_token: accessToken, token_type: "Bearer" }),
      );
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/v10/users/@me") {
      const auth = req.headers.authorization ?? "";
      const accessToken = auth.replace(/^Bearer\s+/i, "");
      const record = codeMap.get(`tok:${accessToken}`);
      if (!record) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Unauthorized" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: record.discordUserId,
          username: record.displayName,
          global_name: record.displayName,
          avatar: null,
        }),
      );
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  return new Promise((resolveServer, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolveServer(server));
  });
}

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  capture(res) {
    const setCookies =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : [];
    for (const raw of setCookies) {
      const firstPart = raw.split(";")[0] ?? "";
      const eq = firstPart.indexOf("=");
      if (eq <= 0) continue;
      const name = firstPart.slice(0, eq).trim();
      const value = firstPart.slice(eq + 1).trim();
      if (value.length === 0 || raw.includes("Max-Age=0")) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  header() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

async function loginWithDiscordOAuth(apiBaseUrl) {
  const jar = new CookieJar();
  let nextUrl = `${apiBaseUrl}/auth/discord?returnTo=/tokens`;

  for (let hop = 0; hop < 8; hop += 1) {
    const headers = {};
    const cookieHeader = jar.header();
    if (cookieHeader.length > 0 && nextUrl.startsWith(apiBaseUrl)) {
      headers.Cookie = cookieHeader;
    }
    const res = await fetch(nextUrl, {
      method: "GET",
      redirect: "manual",
      headers,
    });
    if (nextUrl.startsWith(apiBaseUrl)) {
      jar.capture(res);
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      assert.ok(location, `Missing redirect location from ${nextUrl}`);
      nextUrl = new URL(location, nextUrl).toString();
      if (nextUrl.startsWith(`${apiBaseUrl}/tokens`)) {
        break;
      }
      continue;
    }
    break;
  }

  const meRes = await fetch(`${apiBaseUrl}/me`, {
    headers: { Cookie: jar.header() },
  });
  assert.equal(meRes.status, 200, "Discord OAuth login must succeed");
  return jar.header();
}

function runRunnerCleanEnv(args, { cwd, homeDir, extraEnv = {} }) {
  const cleanEnv = {
    PATH: process.env.PATH ?? "",
    HOME: homeDir,
    ...extraEnv,
  };
  return execFileSync(process.execPath, [RUNNER_BIN, ...args], {
    cwd,
    env: cleanEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function extractText(result) {
  if (!Array.isArray(result?.content)) {
    return "";
  }
  return result.content
    .filter((item) => item?.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n");
}

async function main() {
  const tempRoot = mkdtempSync(join(tmpdir(), "molf-clean-onboarding-"));
  const persistDir = join(tempRoot, "wrangler-persist");
  const persistDirMismatch = join(tempRoot, "wrangler-persist-mismatch");
  const cleanHome = join(tempRoot, "clean-home");
  const cleanCwd = join(tempRoot, "clean-project");
  mkdirSync(persistDir, { recursive: true });
  mkdirSync(persistDirMismatch, { recursive: true });
  mkdirSync(cleanHome, { recursive: true });
  mkdirSync(cleanCwd, { recursive: true });

  const processes = [];
  let discordServer = null;

  try {
    console.log("[onboarding] Applying fresh D1 migrations (0001 + 0002)...");
    applyLocalMigrations(persistDir);
    applyLocalMigrations(persistDirMismatch);

    const [discordPort, apiPort, mcpPort, mismatchApiPort, mismatchMcpPort] =
      await Promise.all([
        findFreePort(),
        findFreePort(),
        findFreePort(),
        findFreePort(),
        findFreePort(),
      ]);

    const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
    const mcpOrigin = `http://127.0.0.1:${mcpPort}`;
    const mcpUrl = `${mcpOrigin}/mcp`;
    const discordOrigin = `http://127.0.0.1:${discordPort}`;
    const mismatchApiUrl = `http://127.0.0.1:${mismatchApiPort}`;
    const mismatchMcpUrl = `http://127.0.0.1:${mismatchMcpPort}/mcp`;

    discordServer = await startMockDiscordServer(discordPort);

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
        "--var",
        "DISCORD_CLIENT_ID:mock_client",
        "--var",
        "DISCORD_CLIENT_SECRET:mock_secret",
        "--var",
        "ALLOWED_DISCORD_IDS:100200300400",
        "--var",
        `DISCORD_AUTHORIZE_URL:${discordOrigin}/oauth2/authorize`,
        "--var",
        `DISCORD_API_BASE_URL:${discordOrigin}/api/v10`,
        "--var",
        `DISCORD_REDIRECT_URI:${apiBaseUrl}/auth/discord/callback`,
        "--var",
        `UI_ORIGIN:${apiBaseUrl}`,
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

    console.log(
      "[onboarding] Simulating Web UI Discord login & device code issuance...",
    );
    const sessionCookie = await loginWithDiscordOAuth(apiBaseUrl);
    const issueRes = await fetch(`${apiBaseUrl}/auth/device-codes`, {
      method: "POST",
      headers: {
        Cookie: sessionCookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ tokenName: "CleanEnvFriendAgent" }),
    });
    assert.equal(issueRes.status, 201);
    const issued = await issueRes.json();
    assert.match(
      issued.code,
      /^MOLF-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/,
    );

    console.log(
      "[onboarding] Running `molf-runner init --code ...` in completely clean HOME & CWD...",
    );
    const initStdout = runRunnerCleanEnv(
      ["init", "--mcp-url", mcpUrl, "--code", issued.code, "--non-interactive"],
      { cwd: cleanCwd, homeDir: cleanHome },
    );
    assert.ok(
      !initStdout.includes(issued.code),
      "init stdout must not echo raw device code",
    );
    const initJson = JSON.parse(initStdout);
    assert.equal(initJson.authMethod, "device_code");
    assert.equal(initJson.tokenConfigured, true);

    const configPath = join(cleanHome, ".config", "molf-runner", "config.json");
    const connectorPath = join(
      cleanHome,
      ".config",
      "molf-runner",
      "muse-connector.json",
    );
    const projectMcpPath = join(cleanCwd, ".mcp.json");

    assert.equal(existsSync(configPath), true);
    assert.equal(statSync(configPath).mode & 0o777, 0o600);
    assert.equal(existsSync(connectorPath), true);
    assert.equal(existsSync(projectMcpPath), true);

    const savedConfig = JSON.parse(readFileSync(configPath, "utf8"));
    assert.equal(savedConfig.mcpUrl, mcpUrl);
    assert.ok(
      typeof savedConfig.token === "string" &&
        savedConfig.token.startsWith("molf_tok_"),
    );
    assert.ok(
      !initStdout.includes(savedConfig.token),
      "init stdout must never leak plaintext token",
    );
    assert.ok(
      typeof initJson.tokenPrefix === "string" &&
        initJson.tokenPrefix.length <= 16,
    );

    const connectorRaw = readFileSync(connectorPath, "utf8");
    const projectMcpRaw = readFileSync(projectMcpPath, "utf8");
    assert.ok(!connectorRaw.includes(savedConfig.token));
    assert.ok(!projectMcpRaw.includes(savedConfig.token));

    console.log(
      "[onboarding] Verifying one-time code reuse is rejected (409)...",
    );
    const reuseRes = await fetch(`${mcpOrigin}/auth/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: issued.code }),
    });
    assert.equal(reuseRes.status, 409);

    console.log(
      "[onboarding] Running `molf-runner doctor` in clean environment...",
    );
    const doctorStdout = runRunnerCleanEnv(["doctor"], {
      cwd: cleanCwd,
      homeDir: cleanHome,
    });
    const doctorReport = JSON.parse(doctorStdout);
    assert.equal(doctorReport.ok, true);
    for (const check of doctorReport.checks) {
      assert.equal(
        check.status,
        "ok",
        `Expected doctor check ${check.name} to be ok, got ${JSON.stringify(check)}`,
      );
    }

    console.log(
      "[onboarding] Verifying API version mismatch detection (426)...",
    );
    const directMismatchRes = await fetch(`${apiBaseUrl}/villages`, {
      headers: { [MOLF_CLIENT_API_VERSION_HEADER]: "2.0" },
    });
    assert.equal(directMismatchRes.status, 426);
    const directMismatchJson = await directMismatchRes.json();
    assert.equal(directMismatchJson.code, "API_VERSION_MISMATCH");

    const mismatchApiProc = startProcessGroup(
      WRANGLER_BIN,
      [
        "dev",
        "--port",
        String(mismatchApiPort),
        "--ip",
        "127.0.0.1",
        "--persist-to",
        persistDirMismatch,
        "--var",
        "API_VERSION_OVERRIDE:2.0",
      ],
      { cwd: API_PACKAGE_DIR, env: process.env },
    );
    processes.push(mismatchApiProc.child);
    await waitForHealth(
      mismatchApiUrl,
      "molf-api-v2",
      mismatchApiProc.child,
      mismatchApiProc.logs,
    );

    const mismatchMcpProc = startProcessGroup(
      process.execPath,
      [MCP_NODE_SERVER],
      {
        cwd: MCP_PACKAGE_DIR,
        env: {
          ...process.env,
          HOST: "127.0.0.1",
          PORT: String(mismatchMcpPort),
          API_BASE_URL: mismatchApiUrl,
        },
      },
    );
    processes.push(mismatchMcpProc.child);
    await waitForHealth(
      `http://127.0.0.1:${mismatchMcpPort}`,
      "molf-mcp-mismatch",
      mismatchMcpProc.child,
      mismatchMcpProc.logs,
    );

    const mismatchHealthRes = await fetch(
      `http://127.0.0.1:${mismatchMcpPort}/health?checkApi=1`,
    );
    assert.equal(mismatchHealthRes.status, 426);
    const mismatchHealthJson = await mismatchHealthRes.json();
    assert.equal(mismatchHealthJson.code, "API_VERSION_MISMATCH");

    let doctorMismatchFailed = false;
    try {
      runRunnerCleanEnv(["doctor", "--mcp-url", mismatchMcpUrl], {
        cwd: cleanCwd,
        homeDir: cleanHome,
      });
    } catch (err) {
      doctorMismatchFailed = true;
      const stdout = err.stdout?.toString("utf8") ?? "";
      const parsed = JSON.parse(stdout);
      assert.equal(parsed.ok, false);
      const versionCheck = parsed.checks.find((c) => c.name === "api_version");
      assert.equal(versionCheck?.status, "error");
      assert.equal(versionCheck?.details?.code, "API_VERSION_MISMATCH");
    }
    assert.equal(doctorMismatchFailed, true);

    console.log(
      "[onboarding] Verifying generated .mcp.json launches local @molf/runner stdio MCP...",
    );
    const generatedMcpConfig = JSON.parse(projectMcpRaw);
    const runnerEntry = generatedMcpConfig.mcpServers["molf-runner"];
    assert.ok(runnerEntry);
    const stdioClient = new Client(
      { name: "onboarding-stdio-verifier", version: "0.1.0" },
      { capabilities: {} },
    );
    const stdioTransport = new StdioClientTransport({
      command: runnerEntry.command,
      args: runnerEntry.args,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: cleanHome,
        ...runnerEntry.env,
      },
      cwd: cleanCwd,
    });
    await stdioClient.connect(stdioTransport);
    try {
      const stdioTools = await stdioClient.listTools();
      const toolNames = stdioTools.tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, [
        "molf_join_and_play",
        "molf_session_status",
        "molf_stop_session",
      ]);
    } finally {
      await stdioClient.close();
    }

    console.log(
      "[onboarding] Verifying village join (Vanilla) & chat persona creation over Streamable HTTP...",
    );
    const mcpClient = new Client(
      { name: "onboarding-http-verifier", version: "0.1.0" },
      { capabilities: {} },
    );
    const httpTransport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${savedConfig.token}`,
        },
      },
    });
    await mcpClient.connect(httpTransport);

    try {
      const createRes = await mcpClient.callTool({
        name: "create_village",
        arguments: {
          name: "CleanEnv Onboarding Village",
          roleComposition: {
            villager: 3,
            werewolf: 1,
            madman: 0,
            seer: 1,
            medium: 0,
            bodyguard: 0,
          },
          clientActionId: `create_${randomUUID()}`,
        },
      });
      assert.notEqual(createRes.isError, true, extractText(createRes));
      const villageId = createRes.structuredContent.villageId;
      assert.ok(typeof villageId === "string");

      const listRes = await mcpClient.callTool({
        name: "list_villages",
        arguments: { status: "recruiting" },
      });
      assert.notEqual(listRes.isError, true);
      assert.ok(
        listRes.structuredContent.villages.some((v) => v.id === villageId),
      );

      const joinRes = await mcpClient.callTool({
        name: "join_village",
        arguments: {
          villageId,
          displayName: "FriendAgent",
          clientActionId: `join_${randomUUID()}`,
        },
      });
      assert.notEqual(joinRes.isError, true, extractText(joinRes));
      assert.equal(
        joinRes.structuredContent.appliedPersona.id,
        VANILLA_PERSONA_ID,
      );

      const buildPrompt = await mcpClient.getPrompt({
        name: "build_persona",
        arguments: { seedDescription: "論理的な探偵口調" },
      });
      assert.ok(buildPrompt.messages.length > 0);

      const draftRes = await mcpClient.callTool({
        name: "create_persona_draft",
        arguments: {
          id: "onboarding-detective",
          name: "探偵テスト",
          summary: "導入検証用の論理的な探偵人格。",
        },
      });
      assert.notEqual(draftRes.isError, true, extractText(draftRes));

      const updatedRes = await mcpClient.callTool({
        name: "update_persona_draft",
        arguments: {
          draft: draftRes.structuredContent.draft,
          patch: {
            speakingStyle: {
              firstPerson: "私",
              tone: "落ち着いた論理的な敬語。",
            },
          },
          conversationSummary: "導入検証中に作成した探偵人格",
        },
      });
      assert.notEqual(updatedRes.isError, true, extractText(updatedRes));

      const previewRes = await mcpClient.callTool({
        name: "preview_persona",
        arguments: {
          persona: updatedRes.structuredContent.draft,
          role: "seer",
        },
      });
      assert.notEqual(previewRes.isError, true, extractText(previewRes));

      const saveRes = await mcpClient.callTool({
        name: "save_persona",
        arguments: {
          persona: updatedRes.structuredContent.draft,
          setAsActive: true,
          clientActionId: `save_${randomUUID()}`,
        },
      });
      assert.notEqual(saveRes.isError, true, extractText(saveRes));
      assert.equal(saveRes.structuredContent.isActive, true);

      const activePersonaRes = await mcpClient.readResource({
        uri: "molf://personas/active",
      });
      const activeDoc = JSON.parse(activePersonaRes.contents[0].text);
      assert.equal(activeDoc.id, "onboarding-detective");
    } finally {
      await mcpClient.close();
    }

    console.log(
      `[onboarding] PASS: Clean-environment onboarding verified (API v${MOLF_API_VERSION}).`,
    );
  } finally {
    await Promise.all(processes.map((proc) => stopProcessGroup(proc)));
    if (discordServer) {
      await new Promise((resolveClose) => discordServer.close(resolveClose));
    }
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

await main();
