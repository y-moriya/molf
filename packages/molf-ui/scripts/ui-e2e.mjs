#!/usr/bin/env node
import "../../molf-runner/bin/ts-loader.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const { chromium } = await import("playwright-core");
const { DeterministicRuleLlmAdapter, MolfGameDriver } = await import(
  "../../molf-runner/src/index.ts"
);

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const UI_PACKAGE_DIR = resolve(SCRIPT_DIR, "..");
const ROOT_DIR = resolve(UI_PACKAGE_DIR, "../..");
const API_PACKAGE_DIR = join(ROOT_DIR, "packages", "molf-api");
const MCP_PACKAGE_DIR = join(ROOT_DIR, "packages", "molf-mcp");
const WRANGLER_BIN = join(API_PACKAGE_DIR, "node_modules", ".bin", "wrangler");
const VITE_BIN = join(UI_PACKAGE_DIR, "node_modules", ".bin", "vite");
const TOKENS_SCRIPT = join(API_PACKAGE_DIR, "scripts", "tokens.mjs");
const NODE_SERVER_SCRIPT = join(MCP_PACKAGE_DIR, "scripts", "node-server.mjs");
const CHROME_PATH = "/usr/local/bin/google-chrome";

const SECRET_EVENT_KINDS_FOR_SPECTATOR = new Set([
  "role_assigned",
  "wolf_roster_revealed",
  "fortune_result",
  "medium_result",
  "guard_submitted",
  "night_action_submitted",
  "vote_submitted",
  "speech_wolf",
  "speech_monologue",
  "speech_grave",
  "wolf_attack_selected",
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

async function waitForHttpReady(url, label, child, logs, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `${label} exited prematurely (code=${child.exitCode}):\n${logs.join("")}`,
      );
    }
    try {
      const res = await fetch(url);
      if (res.status >= 200 && res.status < 400) {
        return;
      }
    } catch {
      await sleep(200);
      continue;
    }
    await sleep(200);
  }
  throw new Error(
    `Timed out waiting for ${label} at ${url}:\n${logs.join("")}`,
  );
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
  const state = {
    currentDiscordUserId: "999999999999",
    currentDisplayName: "許可外ユーザー",
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (req.method === "GET" && url.pathname === "/oauth2/authorize") {
      const redirectUri = url.searchParams.get("redirect_uri");
      const oauthState = url.searchParams.get("state");
      const codeChallenge = url.searchParams.get("code_challenge");
      const method = url.searchParams.get("code_challenge_method");
      assert.equal(method, "S256", "Discord OAuth must use PKCE S256");
      assert.ok(redirectUri && oauthState && codeChallenge);

      const code = `mock_code_${randomUUID()}`;
      codeMap.set(code, {
        codeChallenge,
        discordUserId: state.currentDiscordUserId,
        displayName: state.currentDisplayName,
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
      const computedChallenge = encodeBase64Url(
        createHash("sha256").update(verifier).digest(),
      );
      assert.equal(
        computedChallenge,
        record.codeChallenge,
        "PKCE code_verifier must match S256 code_challenge",
      );
      codeMap.delete(code);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          access_token: `mock_access_${record.discordUserId}`,
          token_type: "Bearer",
        }),
      );
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/v10/users/@me") {
      const auth = req.headers.authorization ?? "";
      const userId = auth.replace("Bearer mock_access_", "").trim();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: userId,
          username: `user_${userId}`,
          global_name:
            userId === "100200300400" ? "人間アリス" : "未許可ユーザー",
          avatar: null,
        }),
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return new Promise((resolveStart) => {
    server.listen(port, "127.0.0.1", () => {
      resolveStart({ server, state });
    });
  });
}

async function main() {
  const notebookRoot = mkdtempSync(join(tmpdir(), "molf-ui-e2e-"));
  const emptyEnvFile = join(notebookRoot, "e2e.env");
  writeFileSync(emptyEnvFile, "", "utf8");
  let apiProc = null;
  let mcpProc = null;
  let uiProc = null;
  let mockDiscord = null;
  let browser = null;

  try {
    console.log("[1/6] Applying D1 migrations and preparing test tokens...");
    applyLocalMigrations();

    const aiTokens = [];
    for (let i = 1; i <= 6; i += 1) {
      const created = runTokensCli([
        "create",
        "--user",
        `ui_e2e_ai_${i}`,
        "--display-name",
        `AIPlayer${i}`,
        "--token-name",
        `ui-e2e-ai-${i}`,
        "--json",
      ]);
      aiTokens.push(created.token);
    }

    const discordPort = await findFreePort();
    const apiPort = await findFreePort();
    const apiInspectorPort = await findFreePort();
    const mcpPort = await findFreePort();
    const uiPort = await findFreePort();

    const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
    const mcpBaseUrl = `http://127.0.0.1:${mcpPort}`;
    const mcpUrl = `${mcpBaseUrl}/mcp`;
    const uiBaseUrl = `http://127.0.0.1:${uiPort}`;

    mockDiscord = await startMockDiscordServer(discordPort);

    console.log(
      `[2/6] Starting @molf/api (${apiBaseUrl}), @molf/mcp (${mcpUrl}), and @molf/ui (${uiBaseUrl})...`,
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
        "--env-file",
        emptyEnvFile,
        "--var",
        "DISCORD_CLIENT_ID:e2e_discord_client",
        "--var",
        "DISCORD_CLIENT_SECRET:e2e_discord_secret",
        "--var",
        `DISCORD_REDIRECT_URI:${apiBaseUrl}/auth/discord/callback`,
        "--var",
        "ALLOWED_DISCORD_IDS:100200300400",
        "--var",
        `UI_ORIGIN:${uiBaseUrl}`,
        "--var",
        `CORS_ORIGIN:${uiBaseUrl}`,
        "--var",
        `DISCORD_AUTHORIZE_URL:http://127.0.0.1:${discordPort}/oauth2/authorize`,
        "--var",
        `DISCORD_API_BASE_URL:http://127.0.0.1:${discordPort}/api/v10`,
      ],
      {
        cwd: API_PACKAGE_DIR,
        env: { ...process.env, CI: "true" },
      },
    );
    await waitForHttpReady(
      `${apiBaseUrl}/health`,
      "@molf/api",
      apiProc.child,
      apiProc.logs,
    );

    mcpProc = startProcessGroup(process.execPath, [NODE_SERVER_SCRIPT], {
      cwd: MCP_PACKAGE_DIR,
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(mcpPort),
        API_BASE_URL: apiBaseUrl,
      },
    });
    await waitForHttpReady(
      `${mcpBaseUrl}/health`,
      "@molf/mcp",
      mcpProc.child,
      mcpProc.logs,
    );

    uiProc = startProcessGroup(
      VITE_BIN,
      ["--host", "127.0.0.1", "--port", String(uiPort), "--strictPort"],
      {
        cwd: UI_PACKAGE_DIR,
        env: {
          ...process.env,
          VITE_API_PROXY_TARGET: apiBaseUrl,
        },
      },
    );
    await waitForHttpReady(uiBaseUrl, "@molf/ui", uiProc.child, uiProc.logs);

    console.log(
      "[3/6] Verifying Discord OAuth2 allowlist, PKCE, and session cookie in Chrome...",
    );
    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
    });

    const humanCtx = await browser.newContext();
    const humanPage = await humanCtx.newPage();
    humanPage.on("dialog", (d) => d.dismiss().catch(() => {}));

    await humanPage.goto(uiBaseUrl, { waitUntil: "networkidle" });

    // Step 3a: Non-allowlisted Discord user must be rejected without session cookie
    mockDiscord.state.currentDiscordUserId = "999999999999";
    await humanPage.getByRole("link", { name: "Discordでログイン" }).click();
    await humanPage.locator(".auth-alert").waitFor({ timeout: 10_000 });
    const alertText =
      (await humanPage.locator(".auth-alert").textContent()) ?? "";
    assert.ok(
      alertText.includes("許可リストに登録されていません"),
      `Expected allowlist denial message, got URL=${humanPage.url()} alert="${alertText}"`,
    );
    const rejectedCookies = await humanCtx.cookies(uiBaseUrl);
    assert.equal(
      rejectedCookies.some(
        (c) => c.name === "molf_session" || c.name === "__Host-molf_session",
      ),
      false,
      "Rejected Discord user must not receive session cookie",
    );

    // Step 3b: Allowlisted Discord user logs in and receives HttpOnly+Secure+SameSite=Lax cookie
    mockDiscord.state.currentDiscordUserId = "100200300400";
    await humanPage.getByRole("link", { name: "Discordでログイン" }).click();
    await humanPage.getByText("人間アリス").waitFor({ timeout: 10_000 });

    const cookies = await humanCtx.cookies(uiBaseUrl);
    const sessionCookie = cookies.find((c) => c.name === "molf_session");
    assert.ok(sessionCookie, "molf_session cookie must be present");
    assert.equal(sessionCookie.httpOnly, true);
    assert.equal(sessionCookie.secure, true);
    assert.equal(sessionCookie.sameSite, "Lax");

    console.log("[4/6] Issuing and revoking API tokens from /tokens UI...");
    await humanPage.getByRole("link", { name: "APIトークン管理" }).click();
    await humanPage
      .getByRole("heading", { name: "APIトークン管理" })
      .waitFor({ timeout: 10_000 });

    // Issue token #1 and revoke it
    await humanPage.getByLabel("トークン名 *").fill("E2E Revokable Bot");
    await humanPage.getByRole("button", { name: "トークンを発行" }).click();
    const revokableToken = (
      await humanPage.locator(".token-value").textContent()
    )?.trim();
    assert.ok(revokableToken?.startsWith("molf_tok_"));
    const revPrefix = revokableToken.slice(0, 12);
    await humanPage
      .getByRole("button", { name: "控え終わったので閉じる" })
      .click();

    await humanPage
      .getByRole("row", { name: new RegExp(revPrefix) })
      .getByRole("button", { name: "失効する" })
      .click();
    await humanPage.getByRole("button", { name: "失効を確定" }).click();
    await humanPage
      .getByRole("row", { name: new RegExp(revPrefix) })
      .getByText("失効済み")
      .waitFor({ timeout: 10_000 });

    const revokedApiRes = await fetch(`${apiBaseUrl}/me`, {
      headers: { Authorization: `Bearer ${revokableToken}` },
    });
    assert.equal(
      revokedApiRes.status,
      401,
      "Revoked API token from UI must return 401",
    );

    // Issue token #2 and verify it authenticates the human account via API token
    await humanPage.getByLabel("トークン名 *").fill("E2E AI Bot 6");
    await humanPage.getByRole("button", { name: "トークンを発行" }).click();
    const uiIssuedAiToken = (
      await humanPage.locator(".token-value").textContent()
    )?.trim();
    assert.ok(uiIssuedAiToken?.startsWith("molf_tok_"));
    await humanPage
      .getByRole("button", { name: "控え終わったので閉じる" })
      .click();

    const issuedMeRes = await fetch(`${apiBaseUrl}/me`, {
      headers: { Authorization: `Bearer ${uiIssuedAiToken}` },
    });
    assert.equal(
      issuedMeRes.status,
      200,
      "Active API token issued from UI must authenticate GET /me",
    );
    const issuedMeJson = await issuedMeRes.json();
    assert.equal(issuedMeJson.user?.userId, "u_discord_100200300400");

    console.log(
      "[5/6] Creating 8-player village from UI, joining 1 human + 6 MCP AI agents, and watching via unauthenticated spectator...",
    );
    await humanPage.getByRole("link", { name: "村一覧" }).click();
    await humanPage.getByRole("button", { name: "新しい村を作成" }).click();

    await humanPage
      .getByLabel("村名 *")
      .fill(`UI E2E 混成村 ${randomUUID().slice(0, 6)}`);
    await humanPage.getByLabel("昼（議論）", { exact: true }).fill("5");
    await humanPage.getByLabel("投票", { exact: true }).fill("25");
    await humanPage.getByLabel("夜", { exact: true }).fill("4");
    await humanPage
      .getByRole("button", { name: "村を作成", exact: true })
      .click();

    await humanPage.waitForURL(/\/villages\/v_/, { timeout: 10_000 });
    const villageUrl = new URL(humanPage.url());
    const villageId = decodeURIComponent(
      villageUrl.pathname.replace("/villages/", ""),
    );
    assert.ok(villageId.startsWith("v_"));

    // Human joins the village
    await humanPage
      .getByRole("button", { name: "参加する", exact: true })
      .click();
    await humanPage.getByText("ゲームを開始する").waitFor({ timeout: 10_000 });

    // Launch spectator browser context (unauthenticated)
    const spectatorCtx = await browser.newContext();
    const spectatorPage = await spectatorCtx.newPage();
    let spectatorWsFramesDuringPlaying = 0;

    spectatorPage.on("websocket", (ws) => {
      ws.on("framereceived", (frame) => {
        if (typeof frame.payload !== "string") return;
        let msg;
        try {
          msg = JSON.parse(frame.payload);
        } catch {
          return;
        }
        if (msg?.type === "events" && Array.isArray(msg.events)) {
          const st = msg.trustedSystemState?.status;
          if (st === "playing") {
            spectatorWsFramesDuringPlaying += 1;
            for (const ev of msg.events) {
              assert.equal(
                SECRET_EVENT_KINDS_FOR_SPECTATOR.has(ev.payload?.kind),
                false,
                `Spectator received secret event ${ev.payload?.kind} during playing!`,
              );
            }
            for (const pl of msg.trustedSystemState?.players ?? []) {
              assert.equal(
                pl.role,
                null,
                `Spectator saw non-null role for ${pl.playerId} during playing!`,
              );
            }
          }
        }
      });
    });

    spectatorPage.on("response", async (res) => {
      const u = res.url();
      if (
        (u.includes(`/villages/${villageId}/snapshot`) ||
          u.includes(`/villages/${villageId}/events`)) &&
        res.status() === 200
      ) {
        try {
          const body = await res.json();
          if (body?.trustedSystemState?.status === "playing") {
            for (const ev of body.events ?? []) {
              assert.equal(
                SECRET_EVENT_KINDS_FOR_SPECTATOR.has(ev.payload?.kind),
                false,
                `Spectator REST received secret event ${ev.payload?.kind} during playing!`,
              );
            }
            for (const pl of body.trustedSystemState?.players ?? []) {
              assert.equal(
                pl.role,
                null,
                `Spectator REST saw non-null role during playing!`,
              );
            }
          }
        } catch {
          // ignore
        }
      }
    });

    await spectatorPage.goto(`${uiBaseUrl}/villages/${villageId}`, {
      waitUntil: "networkidle",
    });

    // Launch 6 MCP AI drivers (distinct AI user accounts)
    const driverErrors = [];
    const driverPromises = aiTokens.map((tok, idx) => {
      const driver = new MolfGameDriver({
        mcpUrl,
        bearerToken: tok,
        villageId,
        displayName: `AIエージェント${idx + 1}`,
        participantKind: "ai_agent",
        notebookDir: join(notebookRoot, `ai_${idx + 1}`),
        waitTimeoutSeconds: 4,
        deadlineLeadSeconds: 1,
        speechCooldownMs: 0,
        maxIterations: 400,
        llmAdapter: new DeterministicRuleLlmAdapter({
          seed: 9900 + idx * 31,
          agentIndex: idx + 1,
        }),
      });
      return driver.run().catch((err) => {
        driverErrors.push({ index: idx + 1, err });
        throw err;
      });
    });

    // Wait until all 8 seats (dummy + 1 human + 6 AI) appear in UI via WebSocket
    await humanPage.getByText("参加者（8名）").waitFor({ timeout: 15_000 });
    console.log("  -> All 8 participants visible in UI; starting game...");

    await humanPage
      .getByRole("button", { name: "ゲームを開始する", exact: true })
      .click();

    // Verify human sees secret role card once game starts
    await humanPage
      .getByRole("region", { name: "あなたの情報" })
      .waitFor({ timeout: 10_000 });
    console.log("  -> Game started; human secret role card visible.");

    // Confirm spectator DOM shows NO secret info card or role tags while playing
    const spectatorSecretCardCount = await spectatorPage
      .getByRole("region", { name: "あなたの情報" })
      .count();
    assert.equal(spectatorSecretCardCount, 0);

    // Human plays interactively via UI until epilogue
    const humanSpokenDays = new Set();
    const humanVotedDays = new Set();
    const humanNightDays = new Set();
    let humanSpokeAtLeastOnce = false;
    let humanVotedAtLeastOnce = false;
    let spectatorPlayingChecked = false;

    const matchDeadline = Date.now() + 90_000;
    while (Date.now() < matchDeadline) {
      const phaseTitle =
        (await humanPage.locator(".phase-title").textContent()) ?? "";
      if (
        phaseTitle.includes("エピローグ") ||
        phaseTitle.includes("アーカイブ")
      ) {
        break;
      }

      if (!spectatorPlayingChecked && phaseTitle.includes("昼フェーズ")) {
        const specText =
          (await spectatorPage.locator("main").textContent()) ?? "";
        assert.equal(
          specText.includes("あなたの役職・秘匿情報"),
          false,
          "Spectator DOM must not expose secret section while playing",
        );
        const roleTagCount = await spectatorPage.locator(".role-tag").count();
        assert.equal(
          roleTagCount,
          0,
          "Spectator DOM must not display player role tags while playing",
        );
        spectatorPlayingChecked = true;
      }

      const dayMatch = phaseTitle.match(/Day (\d+)/);
      const dayNum = dayMatch ? Number(dayMatch[1]) : 0;

      // Post public speech during Day if input is enabled and not yet spoken today
      if (
        dayNum > 0 &&
        !humanSpokenDays.has(dayNum) &&
        phaseTitle.includes("昼フェーズ")
      ) {
        const speechBtn = humanPage.getByRole("button", {
          name: "発言する",
          exact: true,
        });
        if ((await speechBtn.count()) > 0 && (await speechBtn.isEnabled())) {
          const msgText = `Day ${dayNum} の人間発言です。みんなの議論を確認します。`;
          const textarea = humanPage.getByLabel(
            "発言内容（Enterで送信・Shift+Enterで改行）",
          );
          await textarea.fill(msgText);
          await speechBtn.click();
          humanSpokenDays.add(dayNum);
          humanSpokeAtLeastOnce = true;
          console.log(`  -> Human posted speech on Day ${dayNum}`);
          await humanPage
            .getByText(msgText)
            .first()
            .waitFor({ timeout: 8_000 });
        }
      }

      // Cast vote during Vote phase
      if (
        dayNum > 0 &&
        !humanVotedDays.has(dayNum) &&
        phaseTitle.includes("投票フェーズ")
      ) {
        const voteBtn = humanPage.getByRole("button", {
          name: "この相手に投票する",
          exact: true,
        });
        if ((await voteBtn.count()) > 0 && (await voteBtn.isEnabled())) {
          await voteBtn.click();
          humanVotedDays.add(dayNum);
          humanVotedAtLeastOnce = true;
          console.log(`  -> Human cast vote on Day ${dayNum}`);
        }
      }

      // Perform night action if human's role has one
      if (
        dayNum > 0 &&
        !humanNightDays.has(dayNum) &&
        phaseTitle.includes("夜フェーズ")
      ) {
        const nightBtn = humanPage.getByRole("button", {
          name: "実行を送信する",
          exact: true,
        });
        if ((await nightBtn.count()) > 0 && (await nightBtn.isEnabled())) {
          await nightBtn.click();
          humanNightDays.add(dayNum);
          console.log(`  -> Human submitted night action on Night ${dayNum}`);
        }
      }

      await sleep(250);
    }

    const driverResults = await Promise.all(driverPromises);
    for (const r of driverResults) {
      assert.equal(r.finalStatus, "epilogue");
    }

    assert.equal(humanSpokeAtLeastOnce, true, "Human must speak via UI");
    assert.equal(humanVotedAtLeastOnce, true, "Human must vote via UI");
    assert.ok(
      spectatorWsFramesDuringPlaying >= 1,
      "Spectator must have received realtime WS updates while playing",
    );

    console.log(
      "[6/6] Verifying epilogue full-log disclosure & replay mode in spectator view...",
    );
    await humanPage.locator(".result-banner").waitFor({ timeout: 10_000 });
    await spectatorPage.locator(".result-banner").waitFor({ timeout: 10_000 });

    const replayBtn = spectatorPage.getByRole("button", {
      name: "全ログ再生（リプレイ）",
    });
    await replayBtn.waitFor({ timeout: 5_000 });
    await replayBtn.click();
    await spectatorPage.getByRole("button", { name: "1件進む" }).click();
    await spectatorPage.getByRole("button", { name: "通常表示へ戻る" }).click();

    const spectatorRoleTagsAfterEnd = await spectatorPage
      .locator(".role-tag")
      .count();
    assert.equal(
      spectatorRoleTagsAfterEnd,
      8,
      "Spectator view after epilogue must reveal all 8 player roles",
    );
    const spectatorSecretLogsCount = await spectatorPage
      .locator(".log-secret")
      .count();
    assert.ok(
      spectatorSecretLogsCount >= 1,
      `Expected spectator epilogue replay to disclose secret events, got ${spectatorSecretLogsCount}`,
    );

    await spectatorCtx.close();
    await humanCtx.close();

    console.log("\n=== UI Hybrid E2E Summary ===");
    console.log(
      `villageId=${villageId}, humanSpoke=${humanSpokeAtLeastOnce}, humanVoted=${humanVotedAtLeastOnce}, spectatorWsFrames=${spectatorWsFramesDuringPlaying}, aiPlayersFinished=${driverResults.length}`,
    );
  } catch (err) {
    console.error("E2E failed with error:", err);
    if (typeof driverErrors !== "undefined" && driverErrors.length > 0) {
      console.error("Driver errors:", driverErrors);
    }
    try {
      if (typeof humanPage !== "undefined" && !humanPage.isClosed()) {
        console.error(
          "humanPage WS badge:",
          await humanPage
            .locator(".ws-badge")
            .textContent()
            .catch(() => "n/a"),
        );
        console.error(
          "humanPage players heading:",
          await humanPage
            .getByRole("heading", { name: /参加者/ })
            .textContent()
            .catch(() => "n/a"),
        );
      }
    } catch {}
    if (uiProc?.logs.length) {
      console.error(`--- molf-ui tail ---\n${uiProc.logs.slice(-15).join("")}`);
    }
    if (apiProc?.logs.length) {
      console.error(
        `--- molf-api tail ---\n${apiProc.logs.slice(-15).join("")}`,
      );
    }
    if (mcpProc?.logs.length) {
      console.error(
        `--- molf-mcp tail ---\n${mcpProc.logs.slice(-15).join("")}`,
      );
    }
    throw err;
  } finally {
    if (browser !== null) {
      await browser.close().catch(() => {});
    }
    if (mockDiscord?.server) {
      await new Promise((r) => mockDiscord.server.close(r));
    }
    await Promise.all([
      stopProcessGroup(uiProc?.child),
      stopProcessGroup(mcpProc?.child),
      stopProcessGroup(apiProc?.child),
    ]);
    rmSync(notebookRoot, { recursive: true, force: true });
  }
}

await main();
