import { parseVillageId } from "@molf/engine";
import { Hono } from "hono";
import type { Env } from "../env";
import {
  errorJson,
  findVillageIndexRow,
  getVillageStub,
  readJsonBody,
  requireAdminPrincipal,
} from "../http/context";
import {
  isPlainObject,
  parseSystemMessageInput,
  type SystemMessageInput,
} from "../validation";

interface SystemMessageRecipient {
  readonly villageId: string;
  readonly title: string;
  readonly status: string;
  readonly deliverable: boolean;
}

async function listSystemMessageRecipients(
  db: D1Database,
  input: SystemMessageInput,
): Promise<readonly SystemMessageRecipient[] | null> {
  if (input.scope === "all") {
    const { results } = await db
      .prepare(
        "SELECT id, title, status FROM villages_index WHERE status IN ('recruiting', 'playing') ORDER BY created_at ASC LIMIT 1000",
      )
      .all();
    const recipients: SystemMessageRecipient[] = [];
    for (const row of results) {
      if (
        isPlainObject(row) &&
        typeof row.id === "string" &&
        typeof row.title === "string" &&
        typeof row.status === "string"
      ) {
        recipients.push({
          villageId: row.id,
          title: row.title,
          status: row.status,
          deliverable: true,
        });
      }
    }
    return recipients;
  }
  if (input.villageId === null) {
    return [];
  }
  const row = await findVillageIndexRow(db, input.villageId);
  if (row === null) {
    return null;
  }
  return [
    {
      villageId: row.id,
      title: row.title,
      status: row.status,
      deliverable:
        row.status === "recruiting" ||
        row.status === "playing" ||
        row.status === "epilogue",
    },
  ];
}

interface DeliveryOutcome {
  readonly villageId: string;
  readonly status: string;
  readonly seq: number | null;
  readonly detail: string | null;
}

async function prepareSystemMessageDispatch(
  c: import("hono").Context<{ Bindings: Env }>,
): Promise<
  | {
      readonly ok: true;
      readonly adminUserId: import("@molf/engine").UserId;
      readonly input: SystemMessageInput;
      readonly recipients: readonly SystemMessageRecipient[];
    }
  | { readonly ok: false; readonly response: Response }
> {
  const admin = await requireAdminPrincipal(
    c,
    "System message broadcast is restricted to the administrator",
  );
  if (!admin.ok) {
    return admin;
  }
  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return { ok: false, response: errorJson(c, rawBodyResult.error) };
  }
  const parsed = parseSystemMessageInput(rawBodyResult.value);
  if (!parsed.ok) {
    return { ok: false, response: errorJson(c, parsed.error) };
  }
  const recipients = await listSystemMessageRecipients(c.env.DB, parsed.value);
  if (recipients === null) {
    return {
      ok: false,
      response: errorJson(c, {
        code: "NOT_FOUND",
        message: "Village not found",
        retryable: false,
      }),
    };
  }
  return {
    ok: true,
    adminUserId: admin.principal.userId,
    input: parsed.value,
    recipients,
  };
}

export const adminRoutes = new Hono<{ Bindings: Env }>();

adminRoutes.post("/admin/system-messages/preview", async (c) => {
  const prepared = await prepareSystemMessageDispatch(c);
  if (!prepared.ok) {
    return prepared.response;
  }
  const { input, recipients } = prepared;
  return c.json({
    scope: input.scope,
    villageId: input.villageId,
    title: input.title,
    expiresAt: input.expiresAt,
    recipientCount: recipients.length,
    recipients,
  });
});

adminRoutes.post("/admin/system-messages", async (c) => {
  const prepared = await prepareSystemMessageDispatch(c);
  if (!prepared.ok) {
    return prepared.response;
  }
  const { adminUserId, input, recipients } = prepared;

  const broadcastId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  await c.env.DB.prepare(
    "INSERT INTO system_broadcasts (id, title, body, scope, village_id, expires_at, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      broadcastId,
      input.title,
      input.body,
      input.scope,
      input.villageId,
      input.expiresAt,
      adminUserId,
      nowIso,
    )
    .run();

  const DELIVER_CHUNK_SIZE = 10;
  const deliveryRecords: DeliveryOutcome[] = [];

  for (let i = 0; i < recipients.length; i += DELIVER_CHUNK_SIZE) {
    const chunk = recipients.slice(i, i + DELIVER_CHUNK_SIZE);
    const settled = await Promise.allSettled(
      chunk.map(async (recipient): Promise<DeliveryOutcome> => {
        const recipientVillageId = parseVillageId(recipient.villageId);
        if (!recipient.deliverable || recipientVillageId === null) {
          return {
            villageId: recipient.villageId,
            status: "skipped",
            seq: null,
            detail: `Village status ${recipient.status} is not deliverable`,
          };
        }
        let status = "failed";
        let seq: number | null = null;
        let detail: string | null = null;
        try {
          const stub = getVillageStub(c.env, recipientVillageId);
          const doRes = await stub.fetch(
            "https://village-do/internal/system-message",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                messageId: broadcastId,
                title: input.title,
                body: input.body,
                expiresAt: input.expiresAt,
              }),
            },
          );
          if (doRes.ok) {
            const doBody: unknown = await doRes.json().catch(() => null);
            if (isPlainObject(doBody) && typeof doBody.seq === "number") {
              status = "delivered";
              seq = doBody.seq;
            } else {
              detail = "Invalid Durable Object response";
            }
          } else {
            detail = `Durable Object responded HTTP ${doRes.status}`;
          }
        } catch {
          detail = "Durable Object request failed";
        }
        return {
          villageId: recipient.villageId,
          status,
          seq,
          detail,
        };
      }),
    );

    for (let j = 0; j < settled.length; j += 1) {
      const outcome = settled[j];
      const recipient = chunk[j];
      if (outcome !== undefined && outcome.status === "fulfilled") {
        deliveryRecords.push(outcome.value);
      } else if (recipient !== undefined) {
        deliveryRecords.push({
          villageId: recipient.villageId,
          status: "failed",
          seq: null,
          detail: "Durable Object request failed",
        });
      }
    }
  }

  if (deliveryRecords.length > 0) {
    const insertStmt = c.env.DB.prepare(
      "INSERT INTO system_deliveries (broadcast_id, village_id, event_seq, status, detail, delivered_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    const statements = deliveryRecords.map((d) =>
      insertStmt.bind(
        broadcastId,
        d.villageId,
        d.seq,
        d.status,
        d.detail,
        nowIso,
      ),
    );
    for (let i = 0; i < statements.length; i += 50) {
      await c.env.DB.batch(statements.slice(i, i + 50));
    }
  }

  const deliveries = deliveryRecords.map(({ villageId, status, seq }) => ({
    villageId,
    status,
    seq,
  }));

  return c.json({
    ok: true,
    broadcastId,
    scope: input.scope,
    villageId: input.villageId,
    createdAt: nowIso,
    deliveredCount: deliveries.filter((d) => d.status === "delivered").length,
    failedCount: deliveries.filter((d) => d.status === "failed").length,
    skippedCount: deliveries.filter((d) => d.status === "skipped").length,
    deliveries,
  });
});

adminRoutes.get("/admin/system-messages", async (c) => {
  const admin = await requireAdminPrincipal(
    c,
    "System message broadcast is restricted to the administrator",
  );
  if (!admin.ok) {
    return admin.response;
  }
  const { results } = await c.env.DB.prepare(
    "SELECT id, title, body, scope, village_id, expires_at, created_by_user_id, created_at FROM system_broadcasts ORDER BY created_at DESC LIMIT 50",
  ).all();

  const validBroadcasts = results.filter(
    (row): row is Record<string, unknown> & { id: string } =>
      isPlainObject(row) && typeof row.id === "string",
  );
  const broadcastIds = validBroadcasts.map((row) => row.id);
  const deliveriesByBroadcastId = new Map<string, Record<string, unknown>[]>();
  if (broadcastIds.length > 0) {
    const placeholders = broadcastIds.map(() => "?").join(", ");
    const { results: deliveryRows } = await c.env.DB.prepare(
      `SELECT broadcast_id, village_id, event_seq, status, detail, delivered_at FROM system_deliveries WHERE broadcast_id IN (${placeholders}) ORDER BY village_id ASC`,
    )
      .bind(...broadcastIds)
      .all();
    for (const d of deliveryRows) {
      if (!isPlainObject(d) || typeof d.broadcast_id !== "string") {
        continue;
      }
      const list = deliveriesByBroadcastId.get(d.broadcast_id) ?? [];
      list.push({
        village_id: d.village_id,
        event_seq: d.event_seq,
        status: d.status,
        detail: d.detail,
        delivered_at: d.delivered_at,
      });
      deliveriesByBroadcastId.set(d.broadcast_id, list);
    }
  }

  const broadcasts: Record<string, unknown>[] = validBroadcasts.map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    scope: row.scope,
    villageId: row.village_id,
    expiresAt: row.expires_at,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    deliveries: deliveriesByBroadcastId.get(row.id) ?? [],
  }));
  return c.json({ broadcasts });
});
