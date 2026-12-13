import { createMolfMcpFetchHandler } from "./handler";

export interface ServiceBindingFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface Env {
  readonly API_BASE_URL?: string | undefined;
  readonly API?: ServiceBindingFetcher | undefined;
}

const DEFAULT_API_BASE_URL = "http://127.0.0.1:8787";
const INTERNAL_API_BASE_URL = "https://molf-api.internal";
const WORKERS_WAIT_POLL_INTERVAL_MS = 1_000;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const serviceBinding = env.API;
    const apiBaseUrl =
      env.API_BASE_URL ??
      (serviceBinding !== undefined
        ? INTERNAL_API_BASE_URL
        : DEFAULT_API_BASE_URL);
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
      },
    });
    return handler(request);
  },
};
