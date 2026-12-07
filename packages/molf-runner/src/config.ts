import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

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
  let redacted = text.replace(
    /molf_tok_[a-zA-Z0-9_-]+/g,
    "molf_tok_[REDACTED]",
  );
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
  const dir = dirname(configPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const payload = {
    mcpUrl: config.mcpUrl,
    ...(config.token !== undefined ? { token: config.token } : {}),
    ...(config.llmEndpoint !== undefined
      ? { llmEndpoint: config.llmEndpoint }
      : {}),
    ...(config.llmApiKey !== undefined ? { llmApiKey: config.llmApiKey } : {}),
    ...(config.llmModel !== undefined ? { llmModel: config.llmModel } : {}),
  };
  writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  chmodSync(configPath, 0o600);
}

export function loadRunnerConfigFile(
  configPath = getDefaultRunnerConfigPath(),
): Partial<RunnerConfig> {
  if (!existsSync(configPath)) {
    return {};
  }
  const raw = readFileSync(configPath, "utf8");
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {};
  }
  const obj = parsed as Record<string, unknown>;
  return {
    ...(typeof obj.mcpUrl === "string" ? { mcpUrl: obj.mcpUrl } : {}),
    ...(typeof obj.token === "string" ? { token: obj.token } : {}),
    ...(typeof obj.llmEndpoint === "string"
      ? { llmEndpoint: obj.llmEndpoint }
      : {}),
    ...(typeof obj.llmApiKey === "string" ? { llmApiKey: obj.llmApiKey } : {}),
    ...(typeof obj.llmModel === "string" ? { llmModel: obj.llmModel } : {}),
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
