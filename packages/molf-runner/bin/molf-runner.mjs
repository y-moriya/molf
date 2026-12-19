#!/usr/bin/env node
import "./ts-loader.mjs";

function parseFlagArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      flags.help = "true";
      continue;
    }
    if (arg?.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = "true";
      }
    }
  }
  return flags;
}

function printHelp() {
  process.stderr.write(
    [
      "Usage: molf-runner <command> [options]",
      "",
      "Commands:",
      "  init    Exchange Web UI device code (--code) or save token (0o600), configure Claude Code (.mcp.json / ~/.claude.json), and write muse-connector.json",
      "  doctor  Diagnose MCP URL, config permissions, server /health, API version compatibility, and Bearer auth",
      "  serve   Start local stdio MCP server exposing molf_join_and_play, molf_session_status, molf_stop_session",
      "  uninstall Remove molf-runner from host configs (.mcp.json / ~/.claude.json) and delete local runner config; add --purge to also delete notebooks",
      "  play    Run one match directly via deterministic driver",
      "",
      "Options:",
      "  --mcp-url <URL>   MCP server endpoint URL (default: MOLF_MCP_URL, config, or http://127.0.0.1:8788/mcp)",
      "  --code <CODE>     Web UI device authorization code (MOLF-XXXX-XXXX-XXXX) for init",
      "  --token <TOKEN>   Bearer API token (molf_tok_...) override",
      "  --config <PATH>   Path to runner config.json",
      "  --use-npx         Emit npx -y @molf/runner serve in host configs instead of absolute node + bin path",
      "",
    ].join("\n"),
  );
}

const [subcommand, ...rest] = process.argv.slice(2);
const flags = parseFlagArgs(rest);

if (
  !subcommand ||
  subcommand === "--help" ||
  subcommand === "-h" ||
  flags.help === "true"
) {
  printHelp();
  process.exit(0);
}

if (subcommand === "init") {
  const [{ runInitCli }, { redactSecrets }] = await Promise.all([
    import("../src/init-cli.ts"),
    import("../src/config.ts"),
  ]);
  try {
    const result = await runInitCli({
      configPath: flags.config,
      mcpUrl: flags["mcp-url"],
      token: flags.token,
      code: flags.code,
      useNpx: flags["use-npx"] === "true",
      nonInteractive: flags["non-interactive"] === "true",
      writeClaudeProject: flags["claude-project"] === "true" ? true : undefined,
      writeClaudeUser: flags["claude-user"] === "true" ? true : undefined,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(
      `Init error: ${redactSecrets(err instanceof Error ? err.message : String(err), [flags.token, flags.code])}\n`,
    );
    process.exit(1);
  }
} else if (subcommand === "uninstall") {
  const { runUninstallCli } = await import("../src/init-cli.ts");
  try {
    const result = runUninstallCli({
      configPath: flags.config,
      purge: flags.purge === "true",
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.stderr.write(
      "Stop any running `molf-runner serve` process to fully disconnect. Village participation itself is not cancelled by uninstall.\n",
    );
  } catch (err) {
    process.stderr.write(
      `Uninstall error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  }
} else if (subcommand === "doctor") {
  const [
    { diagnoseConnection },
    { getDefaultRunnerConfigPath, resolveRunnerConfig },
  ] = await Promise.all([
    import("../src/auth-exchange.ts"),
    import("../src/config.ts"),
  ]);
  const configPath = flags.config ?? getDefaultRunnerConfigPath();
  const config = resolveRunnerConfig({
    mcpUrl: flags["mcp-url"],
    token: flags.token,
    configPath,
  });
  const report = await diagnoseConnection({
    mcpUrl: config.mcpUrl,
    token: config.token,
    configPath,
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok) {
    process.exit(1);
  }
} else if (subcommand === "serve") {
  const [{ runStdioMcpServer }, { resolveRunnerConfig }] = await Promise.all([
    import("../src/mcp-stdio-server.ts"),
    import("../src/config.ts"),
  ]);
  const config = resolveRunnerConfig({
    mcpUrl: flags["mcp-url"],
    token: flags.token,
    configPath: flags.config,
  });
  await runStdioMcpServer({ config });
} else if (subcommand === "play") {
  const [
    { MolfGameDriver },
    { DeterministicRuleLlmAdapter, ExternalHttpLlmAdapter },
    { redactSecrets, resolveRunnerConfig },
  ] = await Promise.all([
    import("../src/driver.ts"),
    import("../src/llm-adapter.ts"),
    import("../src/config.ts"),
  ]);
  const villageId = flags.village ?? process.env.MOLF_VILLAGE_ID;
  const config = resolveRunnerConfig({
    mcpUrl: flags["mcp-url"],
    token: flags.token,
    configPath: flags.config,
  });
  if (!villageId || !config.token) {
    process.stderr.write(
      "Error: --village and bearer token (MOLF_TOKEN or init config) are required.\n",
    );
    process.exit(1);
  }
  const adapter =
    config.llmEndpoint !== undefined && config.llmEndpoint.length > 0
      ? new ExternalHttpLlmAdapter({
          endpoint: config.llmEndpoint,
          apiKey: config.llmApiKey,
          model: config.llmModel,
        })
      : new DeterministicRuleLlmAdapter();

  const driver = new MolfGameDriver({
    mcpUrl: config.mcpUrl,
    bearerToken: config.token,
    villageId,
    displayName: flags.name ?? "Molf-Runner",
    personaId: flags.persona,
    participantKind: flags["participant-kind"] === "bot" ? "bot" : "ai_agent",
    llmAdapter: adapter,
  });
  try {
    const res = await driver.run();
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  } catch (err) {
    process.stderr.write(
      `Runner error: ${redactSecrets(err instanceof Error ? err.message : String(err), [config.token, config.llmApiKey])}\n`,
    );
    process.exit(1);
  }
} else {
  printHelp();
  process.exit(1);
}
