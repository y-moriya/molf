import { type PersonaId, type Principal, parsePersonaId } from "@molf/engine";
import {
  type PersonaDocument,
  VANILLA_PERSONA,
  VANILLA_PERSONA_ID,
} from "@molf/persona";
import { Hono } from "hono";
import type { Env } from "../env";
import {
  type AppContext,
  errorJson,
  readJsonBody,
  requireAuthenticatedPrincipal,
} from "../http/context";
import {
  parseSavePersonaBody,
  parseStoredPersonaDocument,
} from "../validation";

const MAX_PERSONAS_PER_USER = 20;

function parsePersonaIdParam(
  c: AppContext,
):
  | { readonly ok: true; readonly personaId: PersonaId }
  | { readonly ok: false; readonly response: Response } {
  const raw = c.req.param("personaId");
  const personaId = typeof raw === "string" ? parsePersonaId(raw) : null;
  if (personaId === null) {
    return {
      ok: false,
      response: errorJson(c, {
        code: "VALIDATION_ERROR",
        message: "Invalid personaId",
        retryable: false,
      }),
    };
  }
  return { ok: true, personaId };
}

function getTokenDefaultPersonaId(principal: Principal): PersonaId | null {
  if (
    principal.authMethod !== "api_token" ||
    typeof principal.defaultPersonaId !== "string"
  ) {
    return null;
  }
  return parsePersonaId(principal.defaultPersonaId);
}

export const personaRoutes = new Hono<{ Bindings: Env }>();

personaRoutes.get("/personas", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const dbResult = await c.env.DB.prepare(
    "SELECT id, owner_user_id, document_json, updated_at FROM personas WHERE owner_user_id = ? ORDER BY updated_at DESC",
  )
    .bind(auth.principal.userId)
    .all();

  const personas: PersonaDocument[] = [];
  for (const row of dbResult.results) {
    const doc = parseStoredPersonaDocument(row.document_json);
    if (doc !== null) {
      personas.push(doc);
    }
  }

  const defaultPersonaId = getTokenDefaultPersonaId(auth.principal);
  const activePersonaId =
    defaultPersonaId !== null && personas.some((p) => p.id === defaultPersonaId)
      ? defaultPersonaId
      : VANILLA_PERSONA_ID;

  return c.json({
    activePersonaId,
    personas,
    defaultVanillaPersonaId: VANILLA_PERSONA_ID,
  });
});

personaRoutes.get("/personas/active", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const defaultPersonaId = getTokenDefaultPersonaId(auth.principal);
  if (defaultPersonaId !== null && defaultPersonaId !== VANILLA_PERSONA_ID) {
    const row = await c.env.DB.prepare(
      "SELECT document_json FROM personas WHERE id = ? AND owner_user_id = ?",
    )
      .bind(defaultPersonaId, auth.principal.userId)
      .first();
    const persona =
      row !== null ? parseStoredPersonaDocument(row.document_json) : null;
    if (persona !== null) {
      return c.json({ persona, isDefaultVanilla: false });
    }
  }

  return c.json({
    persona: VANILLA_PERSONA,
    isDefaultVanilla: true,
  });
});

personaRoutes.get("/personas/:personaId", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const param = parsePersonaIdParam(c);
  if (!param.ok) {
    return param.response;
  }

  if (param.personaId === VANILLA_PERSONA_ID) {
    return c.json({
      persona: VANILLA_PERSONA,
      isDefaultVanilla: true,
    });
  }

  const row = await c.env.DB.prepare(
    "SELECT document_json FROM personas WHERE id = ? AND owner_user_id = ?",
  )
    .bind(param.personaId, auth.principal.userId)
    .first();
  const persona =
    row !== null ? parseStoredPersonaDocument(row.document_json) : null;
  if (persona === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Persona not found",
      retryable: false,
    });
  }

  return c.json({ persona, isDefaultVanilla: false });
});

personaRoutes.post("/personas", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return errorJson(c, rawBodyResult.error);
  }
  const parsedBody = parseSavePersonaBody(rawBodyResult.value);
  if (!parsedBody.ok) {
    return errorJson(c, parsedBody.error);
  }

  const { persona, setAsActive } = parsedBody.value;
  const existing = await c.env.DB.prepare(
    "SELECT owner_user_id FROM personas WHERE id = ?",
  )
    .bind(persona.id)
    .first();

  if (existing !== null) {
    if (existing.owner_user_id !== auth.principal.userId) {
      return errorJson(c, {
        code: "CONFLICT_ACTION",
        message: "Persona ID already belongs to another user",
        retryable: false,
      });
    }
  } else {
    const countRow = await c.env.DB.prepare(
      "SELECT COUNT(*) AS count FROM personas WHERE owner_user_id = ?",
    )
      .bind(auth.principal.userId)
      .first();
    const existingCount =
      countRow !== null && typeof countRow.count === "number"
        ? countRow.count
        : 0;
    if (existingCount >= MAX_PERSONAS_PER_USER) {
      return errorJson(c, {
        code: "CONFLICT_ACTION",
        message: `Maximum persona limit (${MAX_PERSONAS_PER_USER}) reached`,
        retryable: false,
      });
    }
  }

  const updatedAt = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO personas (id, owner_user_id, name, source, schema_version, document_json, visibility, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'private', ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       source = excluded.source,
       schema_version = excluded.schema_version,
       document_json = excluded.document_json,
       visibility = excluded.visibility,
       updated_at = excluded.updated_at
     WHERE personas.owner_user_id = excluded.owner_user_id`,
  )
    .bind(
      persona.id,
      auth.principal.userId,
      persona.name,
      persona.source,
      persona.schemaVersion,
      JSON.stringify(persona),
      updatedAt,
      updatedAt,
    )
    .run();

  let isActive = false;
  if (setAsActive && auth.principal.tokenId !== undefined) {
    await c.env.DB.prepare(
      "UPDATE api_tokens SET default_persona_id = ? WHERE id = ?",
    )
      .bind(persona.id, auth.principal.tokenId)
      .run();
    isActive = true;
  } else {
    isActive = getTokenDefaultPersonaId(auth.principal) === persona.id;
  }

  return c.json(
    {
      personaId: persona.id,
      updatedAt,
      isActive,
    },
    existing === null ? 201 : 200,
  );
});

personaRoutes.delete("/personas/:personaId", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const param = parsePersonaIdParam(c);
  if (!param.ok) {
    return param.response;
  }

  if (param.personaId === VANILLA_PERSONA_ID) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Cannot delete reserved vanilla persona",
      retryable: false,
    });
  }

  const existing = await c.env.DB.prepare(
    "SELECT id FROM personas WHERE id = ? AND owner_user_id = ?",
  )
    .bind(param.personaId, auth.principal.userId)
    .first();
  if (existing === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Persona not found",
      retryable: false,
    });
  }

  await c.env.DB.prepare(
    "DELETE FROM personas WHERE id = ? AND owner_user_id = ?",
  )
    .bind(param.personaId, auth.principal.userId)
    .run();

  await c.env.DB.prepare(
    "UPDATE api_tokens SET default_persona_id = NULL WHERE user_id = ? AND default_persona_id = ?",
  )
    .bind(auth.principal.userId, param.personaId)
    .run();

  return c.json({
    ok: true,
    personaId: param.personaId,
  });
});
