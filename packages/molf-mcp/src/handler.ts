import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  MOLF_API_VERSION,
  MOLF_API_VERSION_HEADER,
  MOLF_CLIENT_API_VERSION_HEADER,
  MOLF_MCP_VERSION,
} from "@molf/engine";
import {
  checkUpstreamApiHealth,
  createHttpMolfApiClient,
  exchangeDeviceAuthCode,
  type MolfApiClient,
} from "./api-client";
import { createMolfMcpServer } from "./server";
import type { McpUsageRecorder } from "./usage";
import type { WaitTimingConfig } from "./wait";

const TOKEN_PREFIX = "molf_tok_";

const CORS_HEADERS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": `Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID, ${MOLF_CLIENT_API_VERSION_HEADER}`,
  "Access-Control-Expose-Headers": `Mcp-Session-Id, Mcp-Protocol-Version, ${MOLF_API_VERSION_HEADER}`,
};

export interface CreateMolfMcpFetchHandlerOptions {
  readonly apiBaseUrl: string;
  readonly clientApiVersion?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly apiClientFactory?:
    | ((bearerToken: string) => MolfApiClient)
    | undefined;
  readonly waitTiming?: Partial<WaitTimingConfig> | undefined;
  readonly usageRecorder?: McpUsageRecorder | undefined;
}

export function extractValidatedBearerToken(
  authorizationHeader: string | null,
): string | null {
  if (authorizationHeader === null) {
    return null;
  }
  if (!authorizationHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authorizationHeader.slice("Bearer ".length).trim();
  if (token.length <= TOKEN_PREFIX.length || /\s/.test(token)) {
    return null;
  }
  if (!token.startsWith(TOKEN_PREFIX)) {
    return null;
  }
  return token;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(
  body: unknown,
  status: number,
  defaultApiVersion: string,
  extraHeaders?: Readonly<Record<string, string>>,
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    [MOLF_API_VERSION_HEADER]: defaultApiVersion,
    ...CORS_HEADERS,
    ...extraHeaders,
  });
  headers.delete("WWW-Authenticate");
  return new Response(JSON.stringify(body), {
    status,
    headers,
  });
}

function withCorsHeaders(
  response: Response,
  defaultApiVersion: string,
): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  if (!headers.has(MOLF_API_VERSION_HEADER)) {
    headers.set(MOLF_API_VERSION_HEADER, defaultApiVersion);
  }
  headers.delete("WWW-Authenticate");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function createMolfMcpFetchHandler(
  options: CreateMolfMcpFetchHandlerOptions,
): (request: Request) => Promise<Response> {
  const clientApiVersion = options.clientApiVersion ?? MOLF_API_VERSION;
  const createApiClient =
    options.apiClientFactory ??
    ((bearerToken: string) =>
      createHttpMolfApiClient({
        apiBaseUrl: options.apiBaseUrl,
        bearerToken,
        clientApiVersion,
        fetchImpl: options.fetchImpl,
      }));

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...CORS_HEADERS,
          [MOLF_API_VERSION_HEADER]: clientApiVersion,
        },
      });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      const checkUpstream =
        url.searchParams.get("checkApi") === "1" ||
        url.searchParams.get("checkUpstream") === "1";

      if (!checkUpstream) {
        return jsonResponse(
          {
            ok: true,
            service: "molf-mcp",
            mcpVersion: MOLF_MCP_VERSION,
            apiVersion: clientApiVersion,
          },
          200,
          clientApiVersion,
        );
      }

      const upstream = await checkUpstreamApiHealth({
        apiBaseUrl: options.apiBaseUrl,
        clientApiVersion,
        fetchImpl: options.fetchImpl,
      });

      if (upstream.kind === "compatible") {
        return jsonResponse(
          {
            ok: true,
            service: "molf-mcp",
            mcpVersion: MOLF_MCP_VERSION,
            apiVersion: clientApiVersion,
            upstream: {
              reachable: true,
              apiVersion: upstream.apiVersion,
              compatible: true,
            },
          },
          200,
          clientApiVersion,
        );
      }

      if (upstream.kind === "incompatible") {
        return jsonResponse(
          {
            ok: false,
            code: "API_VERSION_MISMATCH",
            message: upstream.message,
            service: "molf-mcp",
            mcpVersion: MOLF_MCP_VERSION,
            apiVersion: clientApiVersion,
            upstream: {
              reachable: true,
              apiVersion: upstream.apiVersion,
              compatible: false,
              reason: upstream.reason,
            },
          },
          426,
          clientApiVersion,
        );
      }

      return jsonResponse(
        {
          ok: false,
          code: "UPSTREAM_UNREACHABLE",
          message: upstream.message,
          service: "molf-mcp",
          mcpVersion: MOLF_MCP_VERSION,
          apiVersion: clientApiVersion,
          upstream: {
            reachable: false,
            error: upstream.message,
          },
        },
        502,
        clientApiVersion,
      );
    }

    if (request.method === "POST" && url.pathname === "/auth/exchange") {
      let parsedBody: unknown;
      try {
        const rawText = await request.text();
        parsedBody = JSON.parse(rawText);
      } catch {
        return jsonResponse(
          {
            code: "VALIDATION_ERROR",
            message: "Request body must be valid JSON",
            retryable: false,
          },
          400,
          clientApiVersion,
        );
      }

      if (
        !isPlainObject(parsedBody) ||
        typeof parsedBody.code !== "string" ||
        parsedBody.code.trim().length === 0
      ) {
        return jsonResponse(
          {
            code: "VALIDATION_ERROR",
            message: "code must be a non-empty string",
            retryable: false,
          },
          400,
          clientApiVersion,
        );
      }

      const exchanged = await exchangeDeviceAuthCode({
        apiBaseUrl: options.apiBaseUrl,
        code: parsedBody.code,
        clientApiVersion,
        fetchImpl: options.fetchImpl,
      });

      return jsonResponse(
        exchanged.body,
        exchanged.status,
        clientApiVersion,
        exchanged.serverApiVersion !== undefined
          ? { [MOLF_API_VERSION_HEADER]: exchanged.serverApiVersion }
          : undefined,
      );
    }

    if (request.method === "GET" && url.pathname === "/usage") {
      const villageId = url.searchParams.get("villageId") ?? undefined;
      return jsonResponse(
        options.usageRecorder !== undefined
          ? options.usageRecorder.summarize(
              villageId !== undefined ? { villageId } : undefined,
            )
          : {
              totalCalls: 0,
              totalBytes: 0,
              totalEstimatedTokens: 0,
              byVillage: {},
              byPlayer: {},
              byPhase: {},
              byTool: {},
              records: [],
            },
        200,
        clientApiVersion,
      );
    }

    if (url.pathname === "/mcp") {
      const bearerToken = extractValidatedBearerToken(
        request.headers.get("Authorization"),
      );
      if (bearerToken === null) {
        return jsonResponse(
          {
            error: "unauthorized",
            code: "UNAUTHORIZED",
            message: "Missing or invalid Bearer token",
            retryable: false,
          },
          401,
          clientApiVersion,
        );
      }

      const apiClient = createApiClient(bearerToken);
      const server = createMolfMcpServer({
        apiClient,
        waitTiming: options.waitTiming,
        usageRecorder: options.usageRecorder,
      });
      const transport = new WebStandardStreamableHTTPServerTransport({
        enableJsonResponse: false,
      });

      await server.connect(transport);
      const response = await transport.handleRequest(request);
      return withCorsHeaders(response, clientApiVersion);
    }

    return jsonResponse(
      {
        error: "not_found",
        code: "NOT_FOUND",
        message: "Route not found",
        retryable: false,
      },
      404,
      clientApiVersion,
    );
  };
}
