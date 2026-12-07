interface ServiceBindingFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

interface PagesEnv {
  readonly MOLF_API?: ServiceBindingFetcher | undefined;
  readonly API_BASE_URL?: string | undefined;
}

interface PagesContext {
  readonly request: Request;
  readonly env: PagesEnv;
}

function buildForwardedRequest(
  targetUrl: URL,
  request: Request,
  incomingUrl: URL,
): Request {
  const headers = new Headers(request.headers);
  if (!headers.has("X-Forwarded-Host")) {
    headers.set("X-Forwarded-Host", incomingUrl.host);
  }
  if (!headers.has("X-Forwarded-Proto")) {
    headers.set("X-Forwarded-Proto", incomingUrl.protocol.replace(":", ""));
  }
  const hasBody =
    request.method !== "GET" &&
    request.method !== "HEAD" &&
    request.body !== null;

  return new Request(targetUrl.toString(), {
    method: request.method,
    headers,
    redirect: "manual",
    ...(hasBody ? { body: request.body } : {}),
  });
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);
  const strippedPath =
    incomingUrl.pathname.replace(/^\/api(?=\/|$)/, "") || "/";

  if (env.MOLF_API !== undefined) {
    const targetUrl = new URL(
      `${strippedPath}${incomingUrl.search}`,
      "https://molf-api.internal",
    );
    return env.MOLF_API.fetch(
      buildForwardedRequest(targetUrl, request, incomingUrl),
    );
  }

  const baseUrl = env.API_BASE_URL?.trim();
  if (baseUrl === undefined || baseUrl.length === 0) {
    return new Response(
      JSON.stringify({
        code: "NOT_FOUND",
        message: "MOLF_API binding or API_BASE_URL is not configured",
        retryable: false,
      }),
      {
        status: 502,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      },
    );
  }

  const upstreamBase = baseUrl.replace(/\/+$/g, "");
  const targetUrl = new URL(
    `${upstreamBase}${strippedPath}${incomingUrl.search}`,
  );
  return fetch(buildForwardedRequest(targetUrl, request, incomingUrl));
}
