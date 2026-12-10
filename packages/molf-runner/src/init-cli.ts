import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { exchangeDeviceCodeViaMcp } from "./auth-exchange";
import {
  DEFAULT_MOLF_MCP_URL,
  getDefaultRunnerConfigPath,
  loadRunnerConfigFile,
  saveRunnerConfig,
} from "./config";

const DEFAULT_RUNNER_BIN_PATH = fileURLToPath(
  new URL("../bin/molf-runner.mjs", import.meta.url),
);

export interface DetectedHostConfig {
  readonly host: "claude-code-project" | "claude-code-user";
  readonly path: string;
  readonly exists: boolean;
}

export interface MolfRunnerServerEntryOptions {
  readonly runnerBinPath?: string | undefined;
  readonly useNpx?: boolean | undefined;
}

export function detectSupportedHostConfigs(options?: {
  readonly cwd?: string | undefined;
  readonly homeDir?: string | undefined;
}): readonly DetectedHostConfig[] {
  const cwd = options?.cwd ?? process.cwd();
  const homeDir = options?.homeDir ?? homedir();
  const projectMcpPath = join(cwd, ".mcp.json");
  const userClaudePath = join(homeDir, ".claude.json");

  return [
    {
      host: "claude-code-project",
      path: projectMcpPath,
      exists: existsSync(projectMcpPath),
    },
    {
      host: "claude-code-user",
      path: userClaudePath,
      exists: existsSync(userClaudePath),
    },
  ];
}

export function buildMolfRunnerServerEntry(
  mcpUrl: string,
  options?: MolfRunnerServerEntryOptions,
): {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
} {
  if (options?.useNpx === true) {
    return {
      command: "npx",
      args: ["-y", "@molf/runner", "serve"],
      env: {
        MOLF_MCP_URL: mcpUrl,
      },
    };
  }

  const resolvedRunnerBinPath =
    options?.runnerBinPath ?? DEFAULT_RUNNER_BIN_PATH;
  return {
    command: process.execPath,
    args: [resolvedRunnerBinPath, "serve"],
    env: {
      MOLF_MCP_URL: mcpUrl,
    },
  };
}

export function registerRunnerInClaudeJsonFile(
  filePath: string,
  mcpUrl: string,
  options?: MolfRunnerServerEntryOptions,
): { readonly path: string; readonly updated: true } {
  let parsed: Record<string, unknown> = {};
  if (existsSync(filePath)) {
    const raw = readFileSync(filePath, "utf8").trim();
    if (raw.length > 0) {
      const loaded: unknown = JSON.parse(raw);
      if (
        typeof loaded === "object" &&
        loaded !== null &&
        !Array.isArray(loaded)
      ) {
        parsed = { ...(loaded as Record<string, unknown>) };
      }
    }
  }

  const existingServers =
    typeof parsed.mcpServers === "object" &&
    parsed.mcpServers !== null &&
    !Array.isArray(parsed.mcpServers)
      ? { ...(parsed.mcpServers as Record<string, unknown>) }
      : {};

  existingServers["molf-runner"] = buildMolfRunnerServerEntry(mcpUrl, options);
  const nextJson: Record<string, unknown> = {
    ...parsed,
    mcpServers: existingServers,
  };

  writeFileSync(filePath, `${JSON.stringify(nextJson, null, 2)}\n`, {
    encoding: "utf8",
  });
  return { path: filePath, updated: true };
}

export function unregisterRunnerFromClaudeJsonFile(filePath: string): {
  readonly path: string;
  readonly removed: boolean;
} {
  if (!existsSync(filePath)) {
    return { path: filePath, removed: false };
  }
  let parsed: Record<string, unknown>;
  try {
    const raw = readFileSync(filePath, "utf8").trim();
    const loaded: unknown = raw.length > 0 ? JSON.parse(raw) : {};
    if (
      typeof loaded !== "object" ||
      loaded === null ||
      Array.isArray(loaded)
    ) {
      return { path: filePath, removed: false };
    }
    parsed = { ...(loaded as Record<string, unknown>) };
  } catch {
    return { path: filePath, removed: false };
  }
  const existingServers = parsed.mcpServers;
  if (
    typeof existingServers !== "object" ||
    existingServers === null ||
    Array.isArray(existingServers) ||
    !("molf-runner" in existingServers)
  ) {
    return { path: filePath, removed: false };
  }
  const nextServers = { ...(existingServers as Record<string, unknown>) };
  delete nextServers["molf-runner"];
  const nextJson: Record<string, unknown> = {
    ...parsed,
    mcpServers: nextServers,
  };
  writeFileSync(filePath, `${JSON.stringify(nextJson, null, 2)}\n`, {
    encoding: "utf8",
  });
  return { path: filePath, removed: true };
}

export interface RunUninstallCliOptions {
  readonly cwd?: string | undefined;
  readonly homeDir?: string | undefined;
  readonly configPath?: string | undefined;
  /** true のとき設定ディレクトリごと削除する（ノートブックも消える）。 */
  readonly purge?: boolean | undefined;
}

export interface RunUninstallCliResult {
  readonly configDir: string;
  readonly updatedHostFiles: readonly string[];
  readonly removedFiles: readonly string[];
  readonly purged: boolean;
}

export function runUninstallCli(
  options: RunUninstallCliOptions = {},
): RunUninstallCliResult {
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? homedir();
  const configPath = options.configPath ?? getDefaultRunnerConfigPath(homeDir);
  const configDir = dirname(configPath);
  const purge = options.purge === true;

  const updatedHostFiles: string[] = [];
  for (const target of detectSupportedHostConfigs({ cwd, homeDir })) {
    if (!target.exists) {
      continue;
    }
    const res = unregisterRunnerFromClaudeJsonFile(target.path);
    if (res.removed) {
      updatedHostFiles.push(res.path);
    }
  }

  const removedFiles: string[] = [];
  const removeIfExists = (path: string): void => {
    if (existsSync(path)) {
      rmSync(path, { recursive: true, force: true });
      removedFiles.push(path);
    }
  };

  if (purge) {
    removeIfExists(configDir);
  } else {
    removeIfExists(configPath);
    removeIfExists(join(configDir, "sessions.json"));
    removeIfExists(join(configDir, "muse-connector.json"));
    removeIfExists(join(configDir, "leases"));
  }

  return { configDir, updatedHostFiles, removedFiles, purged: purge };
}

export function buildMuseConnectorSnippet(
  mcpUrl: string,
  options?: MolfRunnerServerEntryOptions,
): Record<string, unknown> {
  return {
    recommendedPlugin: {
      mcpServers: {
        "molf-runner": buildMolfRunnerServerEntry(mcpUrl, options),
      },
    },
    directStreamableHttp: {
      connectorUrl: mcpUrl,
      transport: "streamable-http",
      headers: {
        Authorization:
          "Bearer <set via ~/.config/molf-runner/config.json or MOLF_TOKEN>",
      },
    },
    requiredEnv: ["MOLF_MCP_URL", "MOLF_TOKEN"],
    notes: [
      "Tokens are stored with 0600 permissions in ~/.config/molf-runner/config.json and are never written to .mcp.json or muse-connector.json.",
      "Prefer recommendedPlugin for local stdio runner (molf-runner serve) to avoid exposing raw game tools or tokens.",
    ],
  };
}

export interface RunInitCliOptions {
  readonly cwd?: string | undefined;
  readonly homeDir?: string | undefined;
  readonly configPath?: string | undefined;
  readonly mcpUrl?: string | undefined;
  readonly token?: string | undefined;
  readonly code?: string | undefined;
  readonly runnerBinPath?: string | undefined;
  readonly useNpx?: boolean | undefined;
  readonly writeClaudeProject?: boolean | undefined;
  readonly writeClaudeUser?: boolean | undefined;
  readonly writeMuseConnector?: boolean | undefined;
  readonly nonInteractive?: boolean | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface RunInitCliResult {
  readonly configPath: string;
  readonly museConnectorPath?: string | undefined;
  readonly mcpUrl: string;
  readonly updatedHostFiles: readonly string[];
  readonly museSnippet: Record<string, unknown>;
  readonly authMethod: "device_code" | "token" | "none";
  readonly tokenConfigured: boolean;
  readonly tokenPrefix?: string | undefined;
}

export async function runInitCli(
  options: RunInitCliOptions = {},
): Promise<RunInitCliResult> {
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? homedir();
  const configPath = options.configPath ?? getDefaultRunnerConfigPath(homeDir);
  const existingConfig = loadRunnerConfigFile(configPath);
  const detected = detectSupportedHostConfigs({ cwd, homeDir });

  let mcpUrl = options.mcpUrl ?? existingConfig.mcpUrl ?? DEFAULT_MOLF_MCP_URL;
  let token = options.token ?? existingConfig.token;
  let code = options.code?.trim();

  if (!options.nonInteractive) {
    const rl = createInterface({
      input: process.stdin,
      output: process.stderr,
    });
    try {
      const enteredUrl = (await rl.question(`MCP URL [${mcpUrl}]: `)).trim();
      if (enteredUrl.length > 0) {
        mcpUrl = enteredUrl;
      }
      const enteredCredential = (
        await rl.question(
          "Web UI の連携コード (MOLF-...) または既存 Bearer トークン (molf_tok_...): ",
        )
      ).trim();
      if (enteredCredential.length > 0) {
        if (/^molf-/i.test(enteredCredential)) {
          code = enteredCredential;
        } else {
          token = enteredCredential;
          code = undefined;
        }
      }
    } finally {
      rl.close();
    }
  }

  let authMethod: "device_code" | "token" | "none";
  let tokenPrefix: string | undefined;

  if (code !== undefined && code.length > 0) {
    const exchanged = await exchangeDeviceCodeViaMcp({
      mcpUrl,
      code,
      fetchImpl: options.fetchImpl,
    });
    token = exchanged.token;
    authMethod = "device_code";
    tokenPrefix = exchanged.tokenPrefix;
  } else if (token !== undefined && token.trim().length > 0) {
    token = token.trim();
    authMethod = "token";
  } else {
    token = undefined;
    authMethod = "none";
  }

  saveRunnerConfig(
    {
      mcpUrl,
      ...(token !== undefined && token.length > 0 ? { token } : {}),
      ...(existingConfig.llmEndpoint !== undefined
        ? { llmEndpoint: existingConfig.llmEndpoint }
        : {}),
      ...(existingConfig.llmApiKey !== undefined
        ? { llmApiKey: existingConfig.llmApiKey }
        : {}),
      ...(existingConfig.llmModel !== undefined
        ? { llmModel: existingConfig.llmModel }
        : {}),
    },
    configPath,
  );

  const serverEntryOptions: MolfRunnerServerEntryOptions = {
    runnerBinPath: options.runnerBinPath,
    useNpx: options.useNpx,
  };

  const updatedHostFiles: string[] = [];
  const projectTarget = detected.find((d) => d.host === "claude-code-project");
  const userTarget = detected.find((d) => d.host === "claude-code-user");

  if (
    options.writeClaudeProject === true ||
    (options.writeClaudeProject !== false && projectTarget?.exists === true)
  ) {
    if (projectTarget !== undefined) {
      registerRunnerInClaudeJsonFile(
        projectTarget.path,
        mcpUrl,
        serverEntryOptions,
      );
      updatedHostFiles.push(projectTarget.path);
    }
  }

  if (
    options.writeClaudeUser === true ||
    (options.writeClaudeUser !== false && userTarget?.exists === true)
  ) {
    if (userTarget !== undefined && existsSync(dirname(userTarget.path))) {
      registerRunnerInClaudeJsonFile(
        userTarget.path,
        mcpUrl,
        serverEntryOptions,
      );
      updatedHostFiles.push(userTarget.path);
    }
  }

  if (updatedHostFiles.length === 0 && projectTarget !== undefined) {
    registerRunnerInClaudeJsonFile(
      projectTarget.path,
      mcpUrl,
      serverEntryOptions,
    );
    updatedHostFiles.push(projectTarget.path);
  }

  const museSnippet = buildMuseConnectorSnippet(mcpUrl, serverEntryOptions);
  let museConnectorPath: string | undefined;

  if (options.writeMuseConnector !== false) {
    museConnectorPath = join(dirname(configPath), "muse-connector.json");
    const connectorDir = dirname(museConnectorPath);
    mkdirSync(connectorDir, { recursive: true, mode: 0o700 });
    chmodSync(connectorDir, 0o700);
    writeFileSync(
      museConnectorPath,
      `${JSON.stringify(museSnippet, null, 2)}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
    chmodSync(museConnectorPath, 0o600);
  }

  return {
    configPath,
    ...(museConnectorPath !== undefined ? { museConnectorPath } : {}),
    mcpUrl,
    updatedHostFiles,
    museSnippet,
    authMethod,
    tokenConfigured: token !== undefined && token.length > 0,
    ...(tokenPrefix !== undefined ? { tokenPrefix } : {}),
  };
}
