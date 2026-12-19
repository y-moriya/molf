import { createMolfMcpFetchHandler } from "./handler";

export interface ServiceBindingFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface Env {
  readonly API_BASE_URL?: string | undefined;
  readonly API?: ServiceBindingFetcher | undefined;
}

type McpFetchHandler = (request: Request) => Promise<Response>;

const DEFAULT_API_BASE_URL = "http://127.0.0.1:8787";
const INTERNAL_API_BASE_URL = "https://molf-api.internal";
const WORKERS_WAIT_POLL_INTERVAL_MS = 1_000;

const cachedHandlersByBinding = new WeakMap<
  ServiceBindingFetcher,
  Map<string, McpFetchHandler>
>();
const cachedHandlersWithoutBinding = new Map<string, McpFetchHandler>();

function getOrCreateWorkerHandler(
  apiBaseUrl: string,
  serviceBinding: ServiceBindingFetcher | undefined,
): McpFetchHandler {
  let byBaseUrl: Map<string, McpFetchHandler>;
  if (serviceBinding !== undefined) {
    const existingMap = cachedHandlersByBinding.get(serviceBinding);
    if (existingMap !== undefined) {
      byBaseUrl = existingMap;
    } else {
      byBaseUrl = new Map<string, McpFetchHandler>();
      cachedHandlersByBinding.set(serviceBinding, byBaseUrl);
    }
  } else {
    byBaseUrl = cachedHandlersWithoutBinding;
  }

  const cached = byBaseUrl.get(apiBaseUrl);
  if (cached !== undefined) {
    return cached;
  }

  const handler = createMolfMcpFetchHandler({
    apiBaseUrl,
    ...(serviceBinding !== undefined
      ? {
          fetchImpl: (input, init) =>
            serviceBinding.fetch(new Request(input, init)),
        }
      : {}),
    waitTiming: {
      pollIntervalMs: WORKERS_WAIT_POLL_INTERVAL_MS,
      adaptiveBackoff: true,
    },
  });
  byBaseUrl.set(apiBaseUrl, handler);
  return handler;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const serviceBinding = env.API;
    const apiBaseUrl =
      env.API_BASE_URL ??
      (serviceBinding !== undefined
        ? INTERNAL_API_BASE_URL
        : DEFAULT_API_BASE_URL);
    return getOrCreateWorkerHandler(apiBaseUrl, serviceBinding)(request);
  },
};
