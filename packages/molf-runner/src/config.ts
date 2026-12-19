import { chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isPlainObject, TOKEN_PREFIX } from "@molf/engine";
import { writeFileAtomicSync } from "./atomic-fs";

const TOKEN_REDACT_RE = new RegExp(`${TOKEN_PREFIX}[a-zA-Z0-9_-]+`, "g");

export const DEFAULT_MOLF_MCP_URL = "http://127.0.0.1:8788/mcp";

export function deriveMcpOriginUrl(mcpUrl: string): string {
  const parsed = new URL(mcpUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported MCP URL protocol: ${parsed.protocol}`);
  }
  return parsed.origin;
}

export interface RunnerConfig {
  readonly mcpUrl: string;
  readonly token?: string | undefined;
  readonly llmEndpoint?: string | undefined;
  readonly llmApiKey?: string | undefined;
  readonly llmModel?: string | undefined;
}

export function getDefaultRunnerConfigPath(homeDir = homedir()): string {
  return join(homeDir, ".config", "molf-runner", "config.json");
}

export function getDefaultNotebookDir(homeDir = homedir()): string {
  return join(homeDir, ".config", "molf-runner", "notebooks");
}

export function redactSecrets(
  text: string,
  extraSecrets: readonly (string | undefined)[] = [],
): string {
  let redacted = text.replace(TOKEN_REDACT_RE, `${TOKEN_PREFIX}[REDACTED]`);
  redacted = redacted.replace(
    /MOLF-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/gi,
    "MOLF-[REDACTED]",
  );
  redacted = redacted.replace(/\bsk-[a-zA-Z0-9_-]{12,}/g, "sk-[REDACTED]");
  for (const secret of extraSecrets) {
    if (secret !== undefined && secret.length >= 6) {
      redacted = redacted.replaceAll(secret, "[REDACTED]");
    }
  }
  return redacted;
}

export function saveRunnerConfig(
  config: RunnerConfig,
  configPath = getDefaultRunnerConfigPath(),
): void {
  const payload = {
    mcpUrl: config.mcpUrl,
    ...(config.token !== undefined ? { token: config.token } : {}),
    ...(config.llmEndpoint !== undefined
      ? { llmEndpoint: config.llmEndpoint }
      : {}),
    ...(config.llmApiKey !== undefined ? { llmApiKey: config.llmApiKey } : {}),
    ...(config.llmModel !== undefined ? { llmModel: config.llmModel } : {}),
  };
  writeFileAtomicSync(
    configPath,
    `${JSON.stringify(payload, null, 2)}\n`,
    0o600,
  );
  chmodSync(dirname(configPath), 0o700);
}

export function loadRunnerConfigFile(
  configPath = getDefaultRunnerConfigPath(),
): Partial<RunnerConfig> {
  if (!existsSync(configPath)) {
    return {};
  }
  let parsed: unknown;
  try {
    const raw = readFileSync(configPath, "utf8");
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isPlainObject(parsed)) {
    return {};
  }
  return {
    ...(typeof parsed.mcpUrl === "string" ? { mcpUrl: parsed.mcpUrl } : {}),
    ...(typeof parsed.token === "string" ? { token: parsed.token } : {}),
    ...(typeof parsed.llmEndpoint === "string"
      ? { llmEndpoint: parsed.llmEndpoint }
      : {}),
    ...(typeof parsed.llmApiKey === "string"
      ? { llmApiKey: parsed.llmApiKey }
      : {}),
    ...(typeof parsed.llmModel === "string"
      ? { llmModel: parsed.llmModel }
      : {}),
  };
}

export function getConfigFileMode(configPath: string): number {
  return statSync(configPath).mode & 0o777;
}

export function resolveRunnerConfig(options?: {
  readonly mcpUrl?: string | undefined;
  readonly token?: string | undefined;
  readonly llmEndpoint?: string | undefined;
  readonly llmApiKey?: string | undefined;
  readonly llmModel?: string | undefined;
  readonly configPath?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}): RunnerConfig {
  const env = options?.env ?? process.env;
  const fromFile = loadRunnerConfigFile(options?.configPath);

  return {
    mcpUrl:
      options?.mcpUrl ??
      env.MOLF_MCP_URL ??
      fromFile.mcpUrl ??
      DEFAULT_MOLF_MCP_URL,
    token: options?.token ?? env.MOLF_TOKEN ?? fromFile.token,
    llmEndpoint:
      options?.llmEndpoint ?? env.MOLF_LLM_ENDPOINT ?? fromFile.llmEndpoint,
    llmApiKey: options?.llmApiKey ?? env.MOLF_LLM_API_KEY ?? fromFile.llmApiKey,
    llmModel: options?.llmModel ?? env.MOLF_LLM_MODEL ?? fromFile.llmModel,
  };
}
