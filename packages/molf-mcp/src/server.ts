import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { MOLF_MCP_VERSION } from "@molf/engine";
import type { MolfApiClient } from "./api-client";
import { registerGameActionTools } from "./tools/game-actions";
import { createServerToolHelpers, type McpToolDeps } from "./tools/helpers";
import { registerPersonaTools } from "./tools/persona";
import { registerResourcesAndPrompts } from "./tools/resources-prompts";
import { registerVillageTools } from "./tools/village";
import type { McpUsageRecorder } from "./usage";
import type { WaitTimingConfig } from "./wait-constants";

export interface CreateMolfMcpServerOptions {
  readonly apiClient: MolfApiClient;
  readonly waitTiming?: Partial<WaitTimingConfig> | undefined;
  readonly usageRecorder?: McpUsageRecorder | undefined;
}

export function createMolfMcpServer(
  options: CreateMolfMcpServerOptions,
): McpServer {
  const { apiClient, waitTiming, usageRecorder } = options;

  const server = new McpServer(
    {
      name: "molf-mcp",
      version: MOLF_MCP_VERSION,
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
    },
  );
  const { makeJsonToolResult } = createServerToolHelpers(usageRecorder);
  const deps: McpToolDeps = {
    apiClient,
    waitTiming,
    makeJsonToolResult,
  };

  registerVillageTools(server, deps);
  registerGameActionTools(server, deps);
  registerPersonaTools(server, deps);
  registerResourcesAndPrompts(server, apiClient);

  return server;
}
