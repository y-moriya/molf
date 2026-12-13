import {
  checkApiVersionCompatibility,
  MOLF_API_VERSION_HEADER,
  MOLF_CLIENT_API_VERSION_HEADER,
} from "@molf/engine";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { isAllowedOrigin } from "./auth";
import type { Env } from "./env";
import { errorJson, resolveServerApiVersion } from "./http/context";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { personaRoutes } from "./routes/personas";
import { tokenRoutes } from "./routes/tokens";
import { villageRoutes } from "./routes/villages";
import { isPlainObject } from "./validation";

const app = new Hono<{ Bindings: Env }>();

app.use("*", async (c, next) => {
  await next();
  if (c.res.status !== 101) {
    c.res.headers.set(MOLF_API_VERSION_HEADER, resolveServerApiVersion(c.env));
    c.res.headers.set("X-Content-Type-Options", "nosniff");
    c.res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    c.res.headers.set("X-Frame-Options", "DENY");
  }
});

app.use(
  "*",
  cors({
    origin: (origin, c) => {
      const envObj: unknown = c.env;
      const allowedOrigin =
        isPlainObject(envObj) && typeof envObj.CORS_ORIGIN === "string"
          ? envObj.CORS_ORIGIN
          : undefined;
      if (allowedOrigin === undefined || allowedOrigin.trim().length === 0) {
        return origin;
      }
      return isAllowedOrigin(origin, allowedOrigin) ? origin : null;
    },
    credentials: true,
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Authorization",
      MOLF_CLIENT_API_VERSION_HEADER,
    ],
    exposeHeaders: [MOLF_API_VERSION_HEADER],
  }),
);

app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  const clientApiVersion = c.req.header(MOLF_CLIENT_API_VERSION_HEADER);
  if (clientApiVersion !== undefined && url.pathname !== "/health") {
    const serverApiVersion = resolveServerApiVersion(c.env);
    const check = checkApiVersionCompatibility(
      clientApiVersion,
      serverApiVersion,
    );
    if (check.kind === "incompatible") {
      return errorJson(c, {
        code: "API_VERSION_MISMATCH",
        message: check.message,
        retryable: false,
        details: {
          serverApiVersion: check.serverVersion,
          clientApiVersion: check.clientVersion,
          reason: check.reason,
        },
      });
    }
  }
  await next();
});

app.get("/health", (c) => {
  return c.json({
    ok: true,
    service: "molf-api",
    apiVersion: resolveServerApiVersion(c.env),
  });
});

app.route("/", authRoutes);
app.route("/", tokenRoutes);
app.route("/", personaRoutes);
app.route("/", villageRoutes);
app.route("/", adminRoutes);

export { app };
export default app;
