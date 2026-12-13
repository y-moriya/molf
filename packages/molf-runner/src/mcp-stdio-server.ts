import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ROLE_IDS, type RoleId, VILLAGE_STATUSES } from "@molf/engine";
import type { JoinedVillageSummary } from "@molf/mcp";
import { z } from "zod";
import {
  type RunnerConfig,
  redactSecrets,
  resolveRunnerConfig,
} from "./config";
import {
  type DriverSessionStatus,
  MolfGameDriver,
  parseToolPayload,
  readToolText,
} from "./driver";
import { VillageLeaseManager } from "./lease";
import {
  ExternalHttpLlmAdapter,
  McpSamplingLlmAdapter,
  type RunnerLlmAdapter,
} from "./llm-adapter";
import { ManagedSessionManager } from "./managed-session-store";
import {
  getDefaultSessionStorePath,
  type ManagedSessionOrigin,
  removeStoredSession,
  type StoredVillageSession,
  upsertStoredSession,
} from "./session-store";

interface ActiveSessionEntry {
  readonly driver: MolfGameDriver;
  promise: Promise<void>;
  status: DriverSessionStatus;
  finalResult: Record<string, unknown> | null;
}

export interface CreateRunnerStdioMcpServerOptions {
  readonly config?: RunnerConfig | undefined;
  readonly llmAdapterFactory?:
    | ((server: McpServer, config: RunnerConfig) => RunnerLlmAdapter)
    | undefined;
  /** 参加記録ストアのパス（既定: ~/.config/molf-runner/sessions.json） */
  readonly sessionStorePath?: string | undefined;
  /** 起動時の自動再開と参加村の検出を行うか（既定: true） */
  readonly autoResume?: boolean | undefined;
  /** 参加村一覧の取得（テスト注入用。既定はHTTP APIの list_joined_villages 相当） */
  readonly listJoinedVillages?:
    | ((config: RunnerConfig) => Promise<readonly JoinedVillageSummary[]>)
    | undefined;
  /** ドライバのノートブック保存先（テスト注入用） */
  readonly notebookDir?: string | undefined;
  /** ドライバのMCP接続fetch（テスト注入用） */
  readonly driverClientFetch?: FetchLike | undefined;
}

type StartManagedResult =
  | { kind: "started"; entry: ActiveSessionEntry; adapterKind: string }
  | { kind: "conflict" }
  | { kind: "llm_unavailable" };

interface StartManagedParams {
  readonly villageId: string;
  readonly displayName: string;
  readonly personaId?: string | undefined;
  readonly participantKind?: "ai_agent" | "bot" | undefined;
  readonly hopeRole?: RoleId | undefined;
  readonly avatarUrl?: string | undefined;
  readonly resumePlayerId?: string | undefined;
  readonly origin: ManagedSessionOrigin;
  readonly runtimeConfig: RunnerConfig;
}

const TERMINAL_VILLAGE_STATUSES = new Set([
  "epilogue",
  "archived",
  "abandoned",
]);

const JOINED_VILLAGES_RESPONSE_SCHEMA = z.object({
  villages: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        status: z.enum(VILLAGE_STATUSES),
        playerCount: z.number(),
        maxPlayers: z.number(),
        createdBy: z.string(),
        r2Prefix: z.string().nullable(),
        createdAt: z.string(),
        archivedAt: z.string().nullable(),
        playerId: z.string(),
        playerDisplayName: z.string().optional(),
        personaId: z.string().nullable().optional(),
        participantKind: z.string().nullable().optional(),
      }),
    )
    .default([]),
});

export function selectDefaultLlmAdapter(
  server: McpServer,
  config: RunnerConfig,
): RunnerLlmAdapter | null {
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
  // 簡易自動プレイ（決定論フォールバック）は廃止した。LLMが使えない場合は
  // 無理に開始せず、呼び出し元に直接プレイへの切り替えを促すエラーにする。
  return null;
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
  const sessionStorePath =
    options.sessionStorePath ?? getDefaultSessionStorePath();
  const sessionManager = new ManagedSessionManager(sessionStorePath);
  const leaseManager = new VillageLeaseManager(sessionStorePath);
  const autoResumeEnabled = options.autoResume ?? true;
  const unavailable = new Map<
    string,
    { villageId: string; reason: string; message: string }
  >();
  let resumePromise: Promise<void> | null = null;
  let resumeWarning: string | null = null;

  const listJoinedVillages =
    options.listJoinedVillages ??
    (async (cfg: RunnerConfig): Promise<readonly JoinedVillageSummary[]> => {
      const token = cfg.token;
      if (token === undefined || token.length === 0) {
        throw new Error("MISSING_TOKEN");
      }
      const client = new Client(
        { name: "molf-runner", version: "0.1.0" },
        { capabilities: {} },
      );
      const transport = new StreamableHTTPClientTransport(new URL(cfg.mcpUrl), {
        requestInit: {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
        ...(options.driverClientFetch !== undefined
          ? { fetch: options.driverClientFetch }
          : {}),
      });
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          (async () => {
            await client.connect(transport);
            const res = await client.callTool(
              { name: "list_joined_villages", arguments: { limit: 100 } },
              undefined,
              { timeout: 5_000 },
            );
            if (res.isError === true) {
              throw new Error(
                `MCP tool list_joined_villages failed: ${readToolText(res)}`,
              );
            }
            const payload = parseToolPayload(res);
            const parsed = JOINED_VILLAGES_RESPONSE_SCHEMA.safeParse(payload);
            return parsed.success ? parsed.data.villages : [];
          })(),
          new Promise<never>((_resolve, reject) => {
            timeoutId = setTimeout(
              () => reject(new Error("list_joined_villages timed out")),
              5_000,
            );
          }),
        ]);
      } finally {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
        }
        await client.close().catch(() => {});
        await transport.close().catch(() => {});
      }
    });

  function isRunning(entry: ActiveSessionEntry | undefined): boolean {
    return (
      entry !== undefined &&
      (entry.status.state === "starting" || entry.status.state === "running")
    );
  }

  function startManagedSession(params: StartManagedParams): StartManagedResult {
    if (isRunning(sessions.get(params.villageId))) {
      return { kind: "conflict" };
    }
    const lease = leaseManager.acquire(params.villageId);
    if (lease === null) {
      return { kind: "conflict" };
    }
    const adapter =
      options.llmAdapterFactory !== undefined
        ? options.llmAdapterFactory(server, params.runtimeConfig)
        : selectDefaultLlmAdapter(server, params.runtimeConfig);
    if (adapter === null) {
      lease.release();
      unavailable.set(params.villageId, {
        villageId: params.villageId,
        reason: "LLM_UNAVAILABLE",
        message:
          "LLMが使えないためドライバを起動できません。sampling対応クライアントで接続するか外部LLMを設定してください。",
      });
      return { kind: "llm_unavailable" };
    }
    unavailable.delete(params.villageId);

    const token = params.runtimeConfig.token ?? "";
    const driver = new MolfGameDriver({
      mcpUrl: params.runtimeConfig.mcpUrl,
      bearerToken: token,
      villageId: params.villageId,
      displayName: params.displayName,
      participantKind: params.participantKind ?? "ai_agent",
      personaId: params.personaId,
      hopeRole: params.hopeRole,
      avatarUrl: params.avatarUrl,
      notebookDir: options.notebookDir,
      clientFetch: options.driverClientFetch,
      resumePlayerId: params.resumePlayerId,
      llmAdapter: adapter,
      onStatusChange: (nextStatus) => {
        const entry = sessions.get(params.villageId);
        if (entry !== undefined) {
          entry.status = nextStatus;
        }
        sessionManager.persistFromStatus(params, nextStatus.playerId);
      },
    });

    const entry: ActiveSessionEntry = {
      driver,
      status: driver.getStatus(),
      finalResult: null,
      promise: Promise.resolve(),
    };
    sessions.set(params.villageId, entry);
    if (
      params.resumePlayerId !== undefined &&
      params.resumePlayerId.length > 0
    ) {
      sessionManager.persistFromStatus(params, driver.getStatus().playerId);
    }

    entry.promise = driver
      .run()
      .then((res) => {
        entry.finalResult = res.finalResult;
        entry.status = driver.getStatus();
        lease.release();
        if (res.finalStatus !== "stopped") {
          sessionManager.remove(params.villageId);
        } else if (res.playerId !== null) {
          sessionManager.persistFromStatus(params, res.playerId);
        }
      })
      .catch((err) => {
        const safeErr = redactSecrets(
          err instanceof Error ? err.message : String(err),
          [token, params.runtimeConfig.llmApiKey],
        );
        entry.status = {
          ...driver.getStatus(),
          state: "error",
          lastError: safeErr,
        };
        lease.release();
      });

    return { kind: "started", entry, adapterKind: adapter.kind };
  }

  async function resumeManagedSessions(): Promise<void> {
    const token = config.token;
    if (token === undefined || token.length === 0) {
      resumeWarning =
        "トークンが設定されていないため自動再開できません。`npx molf-runner init` または MOLF_TOKEN を設定してください。";
      return;
    }
    let joined: readonly JoinedVillageSummary[];
    try {
      joined = await listJoinedVillages(config);
    } catch (error) {
      resumeWarning = `参加村の検出に失敗したため自動再開できませんでした: ${redactSecrets(
        error instanceof Error ? error.message : String(error),
        [token, config.llmApiKey],
      )}`;
      return;
    }
    const now = new Date().toISOString();
    let stored = sessionManager.loadFromDisk();
    for (const village of joined) {
      if (TERMINAL_VILLAGE_STATUSES.has(village.status)) {
        stored = removeStoredSession(stored, village.id);
        continue;
      }
      const existingEntry = stored.find((s) => s.villageId === village.id);
      stored = upsertStoredSession(stored, {
        villageId: village.id,
        playerId: village.playerId,
        displayName:
          village.playerDisplayName ??
          existingEntry?.displayName ??
          "Muse-Player",
        personaId: village.personaId ?? existingEntry?.personaId ?? null,
        participantKind:
          village.participantKind ?? existingEntry?.participantKind ?? null,
        origin: existingEntry?.origin ?? "discovered",
        enabled: existingEntry?.enabled ?? true,
        lastKnownStatus: village.status,
        updatedAt: now,
      });
    }
    sessionManager.replaceAll(stored);
    for (const storedSession of stored) {
      if (!storedSession.enabled) {
        continue;
      }
      if (
        storedSession.lastKnownStatus !== null &&
        TERMINAL_VILLAGE_STATUSES.has(storedSession.lastKnownStatus)
      ) {
        continue;
      }
      if (isRunning(sessions.get(storedSession.villageId))) {
        continue;
      }
      startManagedSession({
        villageId: storedSession.villageId,
        displayName: storedSession.displayName,
        personaId: storedSession.personaId ?? undefined,
        participantKind:
          storedSession.participantKind === "bot"
            ? "bot"
            : storedSession.participantKind === "ai_agent"
              ? "ai_agent"
              : undefined,
        resumePlayerId:
          storedSession.playerId.length > 0
            ? storedSession.playerId
            : undefined,
        origin: storedSession.origin,
        runtimeConfig: config,
      });
    }
  }

  function ensureResumeStarted(): Promise<void> {
    if (!autoResumeEnabled) {
      return Promise.resolve();
    }
    if (resumePromise === null) {
      resumePromise = resumeManagedSessions().catch((error) => {
        resumeWarning = `自動再開に失敗しました: ${redactSecrets(
          error instanceof Error ? error.message : String(error),
          [config.token, config.llmApiKey],
        )}`;
      });
    }
    return resumePromise;
  }

  function buildWarning(storedSession: StoredVillageSession): {
    villageId: string;
    kind: string;
    message: string;
  } {
    const blocked = unavailable.get(storedSession.villageId);
    if (blocked !== undefined) {
      return {
        villageId: storedSession.villageId,
        kind: "llm_unavailable",
        message: blocked.message,
      };
    }
    return {
      villageId: storedSession.villageId,
      kind: "not_running",
      message:
        "参加済みですがドライバが動いていません。村の開始に間に合うよう、ランナーを起動したままにするか、molf_join_and_play で再開してください。",
    };
  }

  function buildWarnings(
    storedSessions: readonly StoredVillageSession[],
  ): { villageId: string | null; kind: string; message: string }[] {
    const warnings: {
      villageId: string | null;
      kind: string;
      message: string;
    }[] = [];
    if (resumeWarning !== null) {
      warnings.push({
        villageId: null,
        kind: "resume_failed",
        message: resumeWarning,
      });
    }
    for (const storedSession of storedSessions) {
      if (!storedSession.enabled) {
        continue;
      }
      if (isRunning(sessions.get(storedSession.villageId))) {
        continue;
      }
      warnings.push(buildWarning(storedSession));
    }
    return warnings;
  }

  server.server.oninitialized = () => {
    void ensureResumeStarted();
  };

  server.registerTool(
    "molf_join_and_play",
    {
      title: "Join and Play Werewolf Match",
      description:
        "指定した村へ参加し、終局までドライバで自律プレイを開始する（sampling対応クライアントまたは外部LLM設定が必要。使えない場合は簡易自動プレイをせずエラーになるため、その場合はホスト自身が molf MCP の join_village / wait_for_events / post_speech / cast_vote / submit_night_action で直接プレイすること）。",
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
      await ensureResumeStarted();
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
      if (isRunning(existing) && existing !== undefined) {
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

      const started = startManagedSession({
        villageId: args.villageId,
        displayName: args.displayName,
        personaId: args.personaId,
        participantKind: args.participantKind ?? "ai_agent",
        hopeRole: args.hopeRole,
        avatarUrl: args.avatarUrl,
        origin: "runner",
        runtimeConfig,
      });
      if (started.kind === "llm_unavailable") {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: "LLM_UNAVAILABLE",
                message:
                  "簡易自動モードは廃止されました。このクライアントでは sampling が使えず、外部LLMエンドポイントも設定されていません。Muse自身が molf MCP の join_village / wait_for_events / post_speech / cast_vote / submit_night_action を使って直接プレイしてください。",
              }),
            },
          ],
        };
      }
      if (started.kind === "conflict") {
        const conflictEntry = sessions.get(args.villageId);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                alreadyRunning: true,
                conflict: true,
                villageId: args.villageId,
                status: conflictEntry?.status ?? null,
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
              started: true,
              villageId: args.villageId,
              displayName: args.displayName,
              adapterKind: started.adapterKind,
              mcpUrl: runtimeConfig.mcpUrl,
              status: started.entry.status,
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
      await ensureResumeStarted();
      const storedSessions = sessionManager.loadFromDisk();
      if (args.villageId !== undefined) {
        const entry = sessions.get(args.villageId);
        const stored =
          storedSessions.find((s) => s.villageId === args.villageId) ?? null;
        if (entry === undefined) {
          if (stored !== null) {
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    villageId: args.villageId,
                    running: false,
                    storedSession: stored,
                    warning: buildWarning(stored),
                  }),
                },
              ],
            };
          }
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
                storedSession: stored,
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
            text: JSON.stringify({
              sessions: list,
              storedSessions,
              warnings: buildWarnings(storedSessions),
            }),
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
      const stopStatus = entry.driver.getStatus();
      sessionManager.disableSession(args.villageId, stopStatus.playerId);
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
