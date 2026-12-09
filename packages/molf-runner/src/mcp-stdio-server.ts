import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ROLE_IDS } from "@molf/engine";
import { z } from "zod";
import {
  type RunnerConfig,
  redactSecrets,
  resolveRunnerConfig,
} from "./config";
import { type DriverSessionStatus, MolfGameDriver } from "./driver";
import {
  DeterministicRuleLlmAdapter,
  ExternalHttpLlmAdapter,
  McpSamplingLlmAdapter,
  type RunnerLlmAdapter,
} from "./llm-adapter";

interface ActiveSessionEntry {
  readonly driver: MolfGameDriver;
  readonly promise: Promise<void>;
  status: DriverSessionStatus;
  finalResult: Record<string, unknown> | null;
}

export interface CreateRunnerStdioMcpServerOptions {
  readonly config?: RunnerConfig | undefined;
  readonly llmAdapterFactory?:
    | ((server: McpServer, config: RunnerConfig) => RunnerLlmAdapter)
    | undefined;
}

export function selectDefaultLlmAdapter(
  server: McpServer,
  config: RunnerConfig,
): RunnerLlmAdapter {
  const clientCaps = server.server.getClientCapabilities();
  if (clientCaps?.sampling !== undefined) {
    return new McpSamplingLlmAdapter(server);
  }
  if (config.llmEndpoint !== undefined && config.llmEndpoint.length > 0) {
    return new ExternalHttpLlmAdapter({
      endpoint: config.llmEndpoint,
      apiKey: config.llmApiKey,
      model: config.llmModel,
    });
  }
  return new DeterministicRuleLlmAdapter();
}

export function createRunnerStdioMcpServer(
  options: CreateRunnerStdioMcpServerOptions = {},
): McpServer {
  const server = new McpServer(
    {
      name: "molf-runner",
      version: "0.1.0",
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  const sessions = new Map<string, ActiveSessionEntry>();
  const config = options.config ?? resolveRunnerConfig();

  server.registerTool(
    "molf_join_and_play",
    {
      title: "Join and Play Werewolf Match",
      description:
        "指定した村へ参加し、終局まで決定論ドライバで自律プレイを開始する。待機ループや締切監視はドライバが担当するため、ホスト側で wait_for_events を直接ループしないこと。",
      inputSchema: {
        villageId: z.string().min(1),
        displayName: z.string().min(1).max(64).default("Muse-Player"),
        personaId: z.string().min(1).optional(),
        hopeRole: z.enum(ROLE_IDS).optional(),
        mcpUrl: z.string().url().optional(),
        participantKind: z.enum(["ai_agent", "bot"]).optional(),
        avatarUrl: z.string().min(1).max(2048).optional(),
      },
    },
    async (args) => {
      const runtimeConfig = resolveRunnerConfig({
        mcpUrl: args.mcpUrl ?? config.mcpUrl,
        token: config.token,
        llmEndpoint: config.llmEndpoint,
        llmApiKey: config.llmApiKey,
        llmModel: config.llmModel,
      });

      if (
        runtimeConfig.token === undefined ||
        runtimeConfig.token.length === 0
      ) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: "MISSING_TOKEN",
                message:
                  "Bearer token is not configured. Run `npx molf-runner init` or set MOLF_TOKEN.",
              }),
            },
          ],
        };
      }

      const existing = sessions.get(args.villageId);
      if (
        existing !== undefined &&
        (existing.status.state === "starting" ||
          existing.status.state === "running")
      ) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                alreadyRunning: true,
                status: existing.status,
              }),
            },
          ],
        };
      }

      const adapter =
        options.llmAdapterFactory !== undefined
          ? options.llmAdapterFactory(server, runtimeConfig)
          : selectDefaultLlmAdapter(server, runtimeConfig);

      const driver = new MolfGameDriver({
        mcpUrl: runtimeConfig.mcpUrl,
        bearerToken: runtimeConfig.token,
        villageId: args.villageId,
        displayName: args.displayName,
        participantKind: args.participantKind ?? "ai_agent",
        personaId: args.personaId,
        hopeRole: args.hopeRole,
        avatarUrl: args.avatarUrl,
        llmAdapter: adapter,
        onStatusChange: (nextStatus) => {
          const entry = sessions.get(args.villageId);
          if (entry !== undefined) {
            entry.status = nextStatus;
          }
        },
      });

      const entry: ActiveSessionEntry = {
        driver,
        status: driver.getStatus(),
        finalResult: null,
        promise: Promise.resolve(),
      };

      const runPromise = driver
        .run()
        .then((res) => {
          entry.finalResult = res.finalResult;
          entry.status = driver.getStatus();
        })
        .catch((err) => {
          const safeErr = redactSecrets(
            err instanceof Error ? err.message : String(err),
            [runtimeConfig.token, runtimeConfig.llmApiKey],
          );
          entry.status = {
            ...driver.getStatus(),
            state: "error",
            lastError: safeErr,
          };
        });

      const startedEntry: ActiveSessionEntry = {
        ...entry,
        promise: runPromise,
      };
      sessions.set(args.villageId, startedEntry);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              started: true,
              villageId: args.villageId,
              displayName: args.displayName,
              adapterKind: adapter.kind,
              mcpUrl: runtimeConfig.mcpUrl,
              status: startedEntry.status,
            }),
          },
        ],
      };
    },
  );

  server.registerTool(
    "molf_session_status",
    {
      title: "Get Runner Session Status",
      description:
        "実行中または終了済みの自律プレイセッションの状態（現在フェーズ、lastSeq、累計トークン消費量）を返す。",
      inputSchema: {
        villageId: z.string().min(1).optional(),
      },
    },
    async (args) => {
      if (args.villageId !== undefined) {
        const entry = sessions.get(args.villageId);
        if (entry === undefined) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  error: "SESSION_NOT_FOUND",
                  villageId: args.villageId,
                }),
              },
            ],
          };
        }
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                status: entry.status,
                finalResult: entry.finalResult,
              }),
            },
          ],
        };
      }

      const list = Array.from(sessions.values()).map((entry) => ({
        status: entry.status,
        hasFinalResult: entry.finalResult !== null,
      }));
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ sessions: list }),
          },
        ],
      };
    },
  );

  server.registerTool(
    "molf_stop_session",
    {
      title: "Stop Runner Session",
      description:
        "指定した村の自律プレイセッションへ停止要求を送り、安全に中断する。",
      inputSchema: {
        villageId: z.string().min(1),
      },
    },
    async (args) => {
      const entry = sessions.get(args.villageId);
      if (entry === undefined) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: "SESSION_NOT_FOUND",
                villageId: args.villageId,
              }),
            },
          ],
        };
      }
      entry.driver.requestStop();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              stopRequested: true,
              villageId: args.villageId,
              status: entry.driver.getStatus(),
            }),
          },
        ],
      };
    },
  );

  return server;
}

export async function runStdioMcpServer(
  options?: CreateRunnerStdioMcpServerOptions,
): Promise<void> {
  const server = createRunnerStdioMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
