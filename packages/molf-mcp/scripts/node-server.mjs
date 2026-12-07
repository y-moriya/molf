import "./ts-loader.mjs";
import http from "node:http";
import { Readable } from "node:stream";

const { createMolfMcpFetchHandler } = await import("../src/handler.ts");
const { McpUsageRecorder } = await import("../src/usage.ts");

const port = Number(process.env.PORT ?? 8788);
const host = process.env.HOST ?? "127.0.0.1";
const apiBaseUrl = process.env.API_BASE_URL ?? "http://127.0.0.1:8787";
const usageRecorder = new McpUsageRecorder();

const fetchHandler = createMolfMcpFetchHandler({
  apiBaseUrl,
  usageRecorder,
});

const server = http.createServer(async (req, res) => {
  try {
    const requestUrl = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? `${host}:${port}`}`,
    );
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          headers.append(key, item);
        }
      } else if (value !== undefined) {
        headers.set(key, value);
      }
    }

    const method = req.method ?? "GET";
    const hasBody = method !== "GET" && method !== "HEAD";
    const webRequest = new Request(requestUrl.toString(), {
      method,
      headers,
      ...(hasBody
        ? {
            body: Readable.toWeb(req),
            duplex: "half",
          }
        : {}),
    });

    const webResponse = await fetchHandler(webRequest);
    res.statusCode = webResponse.status;
    webResponse.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });

    if (webResponse.body === null) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(webResponse.body);
    nodeStream.on("error", (streamError) => {
      if (!res.headersSent) {
        res.statusCode = 500;
      }
      res.end(String(streamError));
    });
    nodeStream.pipe(res);
  } catch (error) {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(
        JSON.stringify({
          error: "internal_error",
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      return;
    }
    res.end();
  }
});

server.listen(port, host, () => {
  process.stdout.write(
    `[molf-mcp] listening on http://${host}:${port}/mcp (API_BASE_URL=${apiBaseUrl})\n`,
  );
});
