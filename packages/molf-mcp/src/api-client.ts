import {
  type ApiError,
  type ApiVersionIncompatibilityReason,
  type ArchiveSummary,
  type ClientActionId,
  checkApiVersionCompatibility,
  ERROR_CODES,
  type ErrorCode,
  type EventPhase,
  type EventSeq,
  type GameEventEnvelope,
  type JoinableParticipantKind,
  type JoinedVillageSummary,
  MOLF_API_VERSION,
  MOLF_API_VERSION_HEADER,
  MOLF_CLIENT_API_VERSION_HEADER,
  type NightActionKind,
  type PersonaId,
  type PlayerId,
  parseVillageId,
  type RoleId,
  type SpeechChannel,
  type TrustedSystemState,
  type UserId,
  type VillageId,
  type VillageStatus,
  type VillageSummary,
  type VisibleEvent,
} from "@molf/engine";
import {
  type PersonaDocument,
  type PersonaSource,
  parsePersonaDocument,
  VANILLA_PERSONA,
} from "@molf/persona";

export type { ArchiveSummary, JoinedVillageSummary, VillageSummary };

export interface ListVillagesInput {
  readonly status?: VillageStatus | undefined;
  readonly limit?: number | undefined;
}

export interface ListVillagesResult {
  readonly villages: readonly VillageSummary[];
}

export interface ListJoinedVillagesInput {
  readonly status?: readonly VillageStatus[] | undefined;
  readonly limit?: number | undefined;
}

export interface ListJoinedVillagesResult {
  readonly villages: readonly JoinedVillageSummary[];
}

export interface CreateVillageInput {
  readonly name: string;
  readonly roleComposition: Readonly<Record<RoleId, number>>;
  readonly openVote?: boolean | undefined;
  readonly dayDurationMs?: number | undefined;
  readonly voteDurationMs?: number | undefined;
  readonly nightDurationMs?: number | undefined;
  readonly clientActionId: ClientActionId;
}

export interface CreateVillageResult {
  readonly villageId: VillageId;
  readonly status: VillageStatus;
  readonly playerCount: number;
  readonly maxPlayers: number;
  readonly seq: number;
  readonly trustedSystemState: TrustedSystemState;
  readonly events: readonly VisibleEvent[];
}

export interface EventsPageResult {
  readonly latestSeq: number;
  readonly hasMoreEvents: boolean;
  readonly trustedSystemState: TrustedSystemState;
  readonly events: readonly VisibleEvent[];
}

export interface GetEventsInput {
  readonly afterSeq?: number | undefined;
  readonly limit?: number | undefined;
}

export interface JoinVillageInput {
  readonly displayName: string;
  readonly participantKind?: JoinableParticipantKind | undefined;
  readonly personaId?: PersonaId | undefined;
  readonly hopeRole?: RoleId | undefined;
  readonly avatarUrl?: string | undefined;
  readonly clientActionId: ClientActionId;
}

export interface SetAvatarUrlResult {
  readonly ok: boolean;
  readonly userId: UserId;
  readonly avatarUrl: string | null;
}

export interface JoinVillageResult {
  readonly villageId: VillageId;
  readonly playerId: PlayerId | null;
  readonly status: VillageStatus;
  readonly appliedEventSeq: EventSeq | number | null;
  readonly playerCount: number;
  readonly trustedSystemState: TrustedSystemState;
  readonly events: readonly VisibleEvent[];
}

export interface StartVillageInput {
  readonly clientActionId: ClientActionId;
}

export interface StartVillageResult {
  readonly villageId: VillageId;
  readonly status: VillageStatus;
  readonly phase: EventPhase;
  readonly dayNumber: number;
  readonly phaseEndsAt: string | null;
  readonly appliedEventSeq: EventSeq | number | null;
  readonly trustedSystemState: TrustedSystemState;
  readonly events: readonly VisibleEvent[];
}

export interface UpdateVillageSettingsInput {
  readonly dayDurationMs?: number | undefined;
  readonly voteDurationMs?: number | undefined;
  readonly nightDurationMs?: number | undefined;
  readonly openVote?: boolean | undefined;
  readonly roleComposition?: Readonly<Record<RoleId, number>> | undefined;
  readonly clientActionId: ClientActionId;
}

export interface UpdateVillageSettingsResult {
  readonly villageId: VillageId;
  readonly status: VillageStatus;
  readonly appliedEventSeq: EventSeq | number | null;
  readonly trustedSystemState: TrustedSystemState;
  readonly events: readonly VisibleEvent[];
}

export interface PostSpeechInput {
  readonly channel: SpeechChannel;
  readonly content: string;
  readonly replyToSeq?: EventSeq | undefined;
  readonly clientActionId: ClientActionId;
}

export interface PostSpeechResult {
  readonly villageId: VillageId;
  readonly seq: EventSeq | number | null;
  readonly occurredAt: string | null;
  readonly appliedEventSeq: EventSeq | number | null;
  readonly status: VillageStatus;
  readonly phase: EventPhase;
  readonly dayNumber: number;
}

export interface CastVoteInput {
  readonly targetPlayerId: PlayerId;
  readonly clientActionId: ClientActionId;
}

export interface CastVoteResult {
  readonly villageId: VillageId;
  readonly seq: EventSeq | number | null;
  readonly targetPlayerId: PlayerId;
  readonly appliedEventSeq: EventSeq | number | null;
  readonly status: VillageStatus;
  readonly phase: EventPhase;
  readonly dayNumber: number;
  readonly fastForwarded: boolean;
}

export interface SubmitNightActionInput {
  readonly actionKind: NightActionKind;
  readonly targetPlayerId: PlayerId;
  readonly clientActionId: ClientActionId;
}

export interface SubmitNightActionResult {
  readonly villageId: VillageId;
  readonly seq: EventSeq | number | null;
  readonly actionKind: NightActionKind;
  readonly targetPlayerId: PlayerId;
  readonly appliedEventSeq: EventSeq | number | null;
  readonly status: VillageStatus;
  readonly phase: EventPhase;
  readonly dayNumber: number;
}

export interface ArchiveResult {
  readonly summary: ArchiveSummary;
  readonly events: readonly GameEventEnvelope[];
}

export interface PersonaListEntry {
  readonly id: PersonaId;
  readonly name: string;
  readonly source: PersonaSource;
  readonly summary: string;
  readonly updatedAt: string;
  readonly isActive?: boolean | undefined;
}

export interface ListPersonasResult {
  readonly personas: readonly PersonaListEntry[];
  readonly activePersonaId: PersonaId | null;
}

export interface GetPersonaResult {
  readonly persona: PersonaDocument;
  readonly isActive?: boolean | undefined;
}

export interface SavePersonaInput {
  readonly persona: PersonaDocument;
  readonly setAsActive?: boolean | undefined;
  readonly clientActionId: ClientActionId;
}

export interface SavePersonaResult {
  readonly personaId: PersonaId;
  readonly updatedAt: string;
  readonly isActive: boolean;
}

export interface DeletePersonaResult {
  readonly deleted: boolean;
  readonly personaId: PersonaId;
}

export type VillageEventPushFrame =
  | {
      readonly type: "events";
      readonly events: readonly VisibleEvent[];
      readonly latestSeq: number;
      readonly trustedSystemState?: TrustedSystemState | undefined;
    }
  | {
      readonly type: "archived";
      readonly villageId: VillageId;
      readonly archivedAt: string;
    };

export interface SubscribeVillageEventsInput {
  readonly afterSeq: number;
  readonly onFrame: (frame: VillageEventPushFrame) => void;
  readonly onClose?:
    | ((event: { readonly code?: number; readonly reason?: string }) => void)
    | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
}

export interface VillageEventSubscription {
  close(): void;
}

export interface MolfApiClient {
  listVillages(input?: ListVillagesInput): Promise<ListVillagesResult>;
  listJoinedVillages(
    input?: ListJoinedVillagesInput,
  ): Promise<ListJoinedVillagesResult>;
  createVillage(input: CreateVillageInput): Promise<CreateVillageResult>;
  getSnapshot(
    villageId: VillageId,
    options?: GetEventsInput,
  ): Promise<EventsPageResult>;
  getEvents(
    villageId: VillageId,
    input?: GetEventsInput,
  ): Promise<EventsPageResult>;
  subscribeVillageEvents?(
    villageId: VillageId,
    input: SubscribeVillageEventsInput,
  ): Promise<VillageEventSubscription | null>;
  joinVillage(
    villageId: VillageId,
    input: JoinVillageInput,
  ): Promise<JoinVillageResult>;
  setAvatarUrl(avatarUrl: string | null): Promise<SetAvatarUrlResult>;
  startVillage(
    villageId: VillageId,
    input: StartVillageInput,
  ): Promise<StartVillageResult>;
  updateVillageSettings(
    villageId: VillageId,
    input: UpdateVillageSettingsInput,
  ): Promise<UpdateVillageSettingsResult>;
  postSpeech(
    villageId: VillageId,
    input: PostSpeechInput,
  ): Promise<PostSpeechResult>;
  castVote(villageId: VillageId, input: CastVoteInput): Promise<CastVoteResult>;
  submitNightAction(
    villageId: VillageId,
    input: SubmitNightActionInput,
  ): Promise<SubmitNightActionResult>;
  getArchive(villageId: VillageId): Promise<ArchiveResult>;
  listPersonas(): Promise<ListPersonasResult>;
  getActivePersona(): Promise<GetPersonaResult>;
  getPersona(personaId: PersonaId): Promise<GetPersonaResult>;
  savePersona(input: SavePersonaInput): Promise<SavePersonaResult>;
  deletePersona(personaId: PersonaId): Promise<DeletePersonaResult>;
}

export class MolfApiError extends Error {
  readonly status: number;
  readonly apiError: ApiError;

  constructor(status: number, apiError: ApiError) {
    super(`${apiError.code}: ${apiError.message}`);
    this.name = "MolfApiError";
    this.status = status;
    this.apiError = apiError;
  }
}

export interface CreateHttpMolfApiClientOptions {
  readonly apiBaseUrl: string;
  readonly bearerToken: string;
  readonly clientApiVersion?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface CheckUpstreamApiHealthOptions {
  readonly apiBaseUrl: string;
  readonly clientApiVersion?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export type UpstreamApiHealthResult =
  | {
      readonly kind: "compatible";
      readonly apiVersion: string;
    }
  | {
      readonly kind: "incompatible";
      readonly apiVersion: string;
      readonly reason: ApiVersionIncompatibilityReason;
      readonly message: string;
    }
  | {
      readonly kind: "unreachable";
      readonly message: string;
    };

export interface ExchangeDeviceAuthCodeOptions {
  readonly apiBaseUrl: string;
  readonly code: string;
  readonly clientApiVersion?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export type ExchangeDeviceAuthCodeResult =
  | {
      readonly ok: true;
      readonly status: number;
      readonly body: Record<string, unknown>;
      readonly serverApiVersion?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly body: Record<string, unknown>;
      readonly serverApiVersion?: string | undefined;
    };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseErrorCode(value: unknown): ErrorCode {
  return ERROR_CODES.find((code) => code === value) ?? "VALIDATION_ERROR";
}

function defaultErrorCodeForStatus(status: number): ErrorCode {
  if (status === 401) {
    return "UNAUTHORIZED";
  }
  if (status === 403) {
    return "FORBIDDEN_PHASE";
  }
  if (status === 404) {
    return "NOT_FOUND";
  }
  if (status === 409) {
    return "CONFLICT_ACTION";
  }
  if (status === 426) {
    return "API_VERSION_MISMATCH";
  }
  if (status === 429) {
    return "RATE_LIMITED";
  }
  return "VALIDATION_ERROR";
}

function parseApiErrorPayload(raw: unknown, status: number): ApiError {
  if (isPlainObject(raw)) {
    const code =
      typeof raw.code === "string"
        ? parseErrorCode(raw.code)
        : defaultErrorCodeForStatus(status);
    const message =
      typeof raw.message === "string" && raw.message.length > 0
        ? raw.message
        : `HTTP ${status}`;
    const retryable =
      typeof raw.retryable === "boolean" ? raw.retryable : status === 429;
    const details = isPlainObject(raw.details) ? raw.details : undefined;
    return details !== undefined
      ? { code, message, retryable, details }
      : { code, message, retryable };
  }
  return {
    code: defaultErrorCodeForStatus(status),
    message: `HTTP ${status}`,
    retryable: status === 429,
  };
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function parsePersonaResponse(raw: unknown): GetPersonaResult {
  if (!isPlainObject(raw)) {
    throw new MolfApiError(502, {
      code: "VALIDATION_ERROR",
      message: "Invalid persona response payload from API",
      retryable: false,
    });
  }
  const candidate = raw.persona !== undefined ? raw.persona : raw;
  if (candidate === null) {
    return { persona: VANILLA_PERSONA, isActive: false };
  }
  const parsed = parsePersonaDocument(candidate);
  if (!parsed.ok) {
    throw new MolfApiError(502, {
      code: "VALIDATION_ERROR",
      message: `Invalid PersonaDocument returned by API: ${parsed.errors.join("; ")}`,
      retryable: false,
    });
  }
  const isActive =
    typeof raw.isActive === "boolean"
      ? raw.isActive
      : typeof raw.isDefaultVanilla === "boolean"
        ? !raw.isDefaultVanilla
        : undefined;
  return isActive !== undefined
    ? { persona: parsed.value, isActive }
    : { persona: parsed.value };
}

function buildVersionMismatchMolfError(
  clientVersion: string,
  serverVersionHeader: string,
): MolfApiError | null {
  const check = checkApiVersionCompatibility(
    clientVersion,
    serverVersionHeader,
  );
  if (check.kind === "compatible") {
    return null;
  }
  return new MolfApiError(426, {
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

function isApiVersionMismatchResponse(
  status: number,
  parsed: unknown,
): boolean {
  return (
    status === 426 ||
    (isPlainObject(parsed) && parsed.code === "API_VERSION_MISMATCH")
  );
}

export async function checkUpstreamApiHealth(
  options: CheckUpstreamApiHealthOptions,
): Promise<UpstreamApiHealthResult> {
  const baseUrl = normalizeBaseUrl(options.apiBaseUrl);
  const clientApiVersion = options.clientApiVersion ?? MOLF_API_VERSION;
  const fetchFn = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}/health`, {
      method: "GET",
      headers: {
        [MOLF_CLIENT_API_VERSION_HEADER]: clientApiVersion,
      },
    });
  } catch (error) {
    return {
      kind: "unreachable",
      message: error instanceof Error ? error.message : String(error),
    };
  }

  let parsed: unknown = null;
  try {
    const text = await response.text();
    if (text.trim().length > 0) {
      parsed = JSON.parse(text);
    }
  } catch {
    parsed = null;
  }

  const headerVersion = response.headers.get(MOLF_API_VERSION_HEADER)?.trim();
  const bodyVersion =
    isPlainObject(parsed) && typeof parsed.apiVersion === "string"
      ? parsed.apiVersion.trim()
      : undefined;
  const detailsVersion =
    isPlainObject(parsed) &&
    isPlainObject(parsed.details) &&
    typeof parsed.details.serverApiVersion === "string"
      ? parsed.details.serverApiVersion.trim()
      : undefined;
  const apiVersion =
    headerVersion !== undefined && headerVersion.length > 0
      ? headerVersion
      : bodyVersion !== undefined && bodyVersion.length > 0
        ? bodyVersion
        : detailsVersion !== undefined && detailsVersion.length > 0
          ? detailsVersion
          : "";

  if (!response.ok) {
    if (isApiVersionMismatchResponse(response.status, parsed)) {
      const check = checkApiVersionCompatibility(clientApiVersion, apiVersion);
      if (check.kind === "incompatible") {
        return {
          kind: "incompatible",
          apiVersion: check.serverVersion,
          reason: check.reason,
          message: check.message,
        };
      }
      const message =
        isPlainObject(parsed) && typeof parsed.message === "string"
          ? parsed.message
          : `Upstream API version mismatch (HTTP ${response.status})`;
      return {
        kind: "incompatible",
        apiVersion,
        reason: "invalid_version",
        message,
      };
    }
    return {
      kind: "unreachable",
      message: `Upstream API health check failed with HTTP ${response.status}`,
    };
  }

  if (apiVersion.length === 0) {
    return {
      kind: "incompatible",
      apiVersion: "",
      reason: "invalid_version",
      message:
        "Upstream API /health response did not include an API version in X-Molf-Api-Version header or apiVersion body field.",
    };
  }

  const check = checkApiVersionCompatibility(clientApiVersion, apiVersion);
  if (check.kind === "incompatible") {
    return {
      kind: "incompatible",
      apiVersion: check.serverVersion,
      reason: check.reason,
      message: check.message,
    };
  }

  return {
    kind: "compatible",
    apiVersion: check.serverVersion,
  };
}

type ParsedVersionedHttpResponse =
  | {
      readonly ok: true;
      readonly status: number;
      readonly parsed: unknown;
      readonly serverApiVersion?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly kind: "version_mismatch";
      readonly mismatch: MolfApiError;
      readonly serverApiVersion: string;
    }
  | {
      readonly ok: false;
      readonly kind: "invalid_json";
      readonly status: number;
      readonly responseOk: boolean;
      readonly serverApiVersion?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly kind: "http_error";
      readonly status: number;
      readonly parsed: unknown;
      readonly serverApiVersion?: string | undefined;
    };

async function parseVersionedHttpResponse(
  response: Response,
  clientApiVersion: string,
): Promise<ParsedVersionedHttpResponse> {
  const serverVersionHeader = response.headers
    .get(MOLF_API_VERSION_HEADER)
    ?.trim();
  const serverApiVersion =
    serverVersionHeader !== undefined && serverVersionHeader.length > 0
      ? serverVersionHeader
      : undefined;

  let parsed: unknown = null;
  let invalidJson = false;
  try {
    const text = await response.text();
    if (text.trim().length > 0) {
      parsed = JSON.parse(text);
    }
  } catch {
    invalidJson = true;
  }

  if (invalidJson) {
    if (
      !response.ok &&
      response.status !== 426 &&
      serverApiVersion !== undefined
    ) {
      const mismatch = buildVersionMismatchMolfError(
        clientApiVersion,
        serverApiVersion,
      );
      if (mismatch !== null) {
        return {
          ok: false,
          kind: "version_mismatch",
          mismatch,
          serverApiVersion,
        };
      }
    }
    return {
      ok: false,
      kind: "invalid_json",
      status: response.status,
      responseOk: response.ok,
      ...(serverApiVersion !== undefined ? { serverApiVersion } : {}),
    };
  }

  if (!response.ok && isApiVersionMismatchResponse(response.status, parsed)) {
    return {
      ok: false,
      kind: "http_error",
      status: response.status,
      parsed,
      ...(serverApiVersion !== undefined ? { serverApiVersion } : {}),
    };
  }

  if (serverApiVersion !== undefined) {
    const mismatch = buildVersionMismatchMolfError(
      clientApiVersion,
      serverApiVersion,
    );
    if (mismatch !== null) {
      return {
        ok: false,
        kind: "version_mismatch",
        mismatch,
        serverApiVersion,
      };
    }
  }

  if (!response.ok) {
    return {
      ok: false,
      kind: "http_error",
      status: response.status,
      parsed,
      ...(serverApiVersion !== undefined ? { serverApiVersion } : {}),
    };
  }

  return {
    ok: true,
    status: response.status,
    parsed,
    ...(serverApiVersion !== undefined ? { serverApiVersion } : {}),
  };
}

export async function exchangeDeviceAuthCode(
  options: ExchangeDeviceAuthCodeOptions,
): Promise<ExchangeDeviceAuthCodeResult> {
  const baseUrl = normalizeBaseUrl(options.apiBaseUrl);
  const clientApiVersion = options.clientApiVersion ?? MOLF_API_VERSION;
  const fetchFn = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}/auth/device-codes/exchange`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [MOLF_CLIENT_API_VERSION_HEADER]: clientApiVersion,
      },
      body: JSON.stringify({ code: options.code }),
    });
  } catch (error) {
    return {
      ok: false,
      status: 502,
      body: {
        code: "UPSTREAM_UNREACHABLE",
        message: error instanceof Error ? error.message : String(error),
        retryable: true,
      },
    };
  }

  const res = await parseVersionedHttpResponse(response, clientApiVersion);
  const versionField =
    res.serverApiVersion !== undefined
      ? { serverApiVersion: res.serverApiVersion }
      : {};

  if (!res.ok) {
    switch (res.kind) {
      case "version_mismatch":
        return {
          ok: false,
          status: 426,
          body: { ...res.mismatch.apiError },
          serverApiVersion: res.serverApiVersion,
        };
      case "invalid_json":
        if (!res.responseOk) {
          return {
            ok: false,
            status: res.status,
            body: { ...parseApiErrorPayload(null, res.status) },
            ...versionField,
          };
        }
        return {
          ok: false,
          status: 502,
          body: {
            code: "UPSTREAM_UNREACHABLE",
            message:
              "Upstream API returned invalid JSON for POST /auth/device-codes/exchange",
            retryable: false,
          },
          ...versionField,
        };
      case "http_error": {
        const body = isPlainObject(res.parsed)
          ? res.parsed
          : { ...parseApiErrorPayload(res.parsed, res.status) };
        return {
          ok: false,
          status: res.status,
          body,
          ...versionField,
        };
      }
    }
  }

  if (!isPlainObject(res.parsed)) {
    return {
      ok: false,
      status: 502,
      body: {
        code: "UPSTREAM_UNREACHABLE",
        message:
          "Upstream API returned invalid payload for POST /auth/device-codes/exchange",
        retryable: false,
      },
      ...versionField,
    };
  }

  return {
    ok: true,
    status: res.status,
    body: res.parsed,
    ...versionField,
  };
}

export function createHttpMolfApiClient(
  options: CreateHttpMolfApiClientOptions,
): MolfApiClient {
  const baseUrl = normalizeBaseUrl(options.apiBaseUrl);
  const clientApiVersion = options.clientApiVersion ?? MOLF_API_VERSION;
  const fetchFn = options.fetchImpl ?? fetch;

  async function requestJson<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.bearerToken}`,
      [MOLF_CLIENT_API_VERSION_HEADER]: clientApiVersion,
    };
    const init: RequestInit = {
      method,
      headers,
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    const response = await fetchFn(`${baseUrl}${path}`, init);
    const res = await parseVersionedHttpResponse(response, clientApiVersion);
    if (!res.ok) {
      switch (res.kind) {
        case "version_mismatch":
          throw res.mismatch;
        case "invalid_json":
          if (!res.responseOk) {
            throw new MolfApiError(
              res.status,
              parseApiErrorPayload(null, res.status),
            );
          }
          throw new MolfApiError(502, {
            code: "VALIDATION_ERROR",
            message: `API returned invalid JSON for ${method} ${path}`,
            retryable: false,
          });
        case "http_error":
          throw new MolfApiError(
            res.status,
            parseApiErrorPayload(res.parsed, res.status),
          );
      }
    }

    return res.parsed as T;
  }

  return {
    async listVillages(input) {
      const params = new URLSearchParams();
      if (input?.status !== undefined) {
        params.set("status", input.status);
      }
      if (input?.limit !== undefined) {
        params.set("limit", String(input.limit));
      }
      const query = params.toString();
      return requestJson<ListVillagesResult>(
        "GET",
        query.length > 0 ? `/villages?${query}` : "/villages",
      );
    },

    async listJoinedVillages(input) {
      const params = new URLSearchParams();
      params.set("participant", "me");
      if (input?.status !== undefined && input.status.length > 0) {
        params.set("status", input.status.join(","));
      }
      if (input?.limit !== undefined) {
        params.set("limit", String(input.limit));
      }
      return requestJson<ListJoinedVillagesResult>(
        "GET",
        `/villages?${params.toString()}`,
      );
    },

    async createVillage(input) {
      return requestJson<CreateVillageResult>("POST", "/villages", input);
    },

    async getSnapshot(villageId, optionsInput) {
      const params = new URLSearchParams();
      if (optionsInput?.afterSeq !== undefined) {
        params.set("afterSeq", String(optionsInput.afterSeq));
      }
      if (optionsInput?.limit !== undefined) {
        params.set("limit", String(optionsInput.limit));
      }
      params.set("includeAvatars", "0");
      return requestJson<EventsPageResult>(
        "GET",
        `/villages/${encodeURIComponent(villageId)}/snapshot?${params.toString()}`,
      );
    },

    async getEvents(villageId, input) {
      const params = new URLSearchParams();
      if (input?.afterSeq !== undefined) {
        params.set("afterSeq", String(input.afterSeq));
      }
      if (input?.limit !== undefined) {
        params.set("limit", String(input.limit));
      }
      params.set("includeAvatars", "0");
      return requestJson<EventsPageResult>(
        "GET",
        `/villages/${encodeURIComponent(villageId)}/events?${params.toString()}`,
      );
    },

    async subscribeVillageEvents(villageId, input) {
      interface WorkersWebSocketLike {
        accept?: () => void;
        addEventListener(
          type: "message" | "close" | "error",
          listener: (event: unknown) => void,
        ): void;
        close(code?: number, reason?: string): void;
      }

      try {
        const params = new URLSearchParams({
          afterSeq: String(input.afterSeq),
          mode: "wait",
        });
        const response = await fetchFn(
          `${baseUrl}/villages/${encodeURIComponent(villageId)}/ws?${params.toString()}`,
          {
            method: "GET",
            headers: {
              Upgrade: "websocket",
              Authorization: `Bearer ${options.bearerToken}`,
              [MOLF_CLIENT_API_VERSION_HEADER]: clientApiVersion,
            },
          },
        );
        const ws = (
          response as Response & { readonly webSocket?: WorkersWebSocketLike }
        ).webSocket;
        if (response.status !== 101 || ws === undefined) {
          return null;
        }
        ws.accept?.();

        let closed = false;
        ws.addEventListener("message", (rawEvent) => {
          const data = isPlainObject(rawEvent) ? rawEvent.data : undefined;
          if (typeof data !== "string") {
            return;
          }
          try {
            const parsed: unknown = JSON.parse(data);
            if (!isPlainObject(parsed) || typeof parsed.type !== "string") {
              return;
            }
            if (
              parsed.type === "events" &&
              Array.isArray(parsed.events) &&
              typeof parsed.latestSeq === "number"
            ) {
              input.onFrame({
                type: "events",
                events: parsed.events as readonly VisibleEvent[],
                latestSeq: parsed.latestSeq,
                ...(isPlainObject(parsed.trustedSystemState)
                  ? {
                      trustedSystemState:
                        parsed.trustedSystemState as unknown as TrustedSystemState,
                    }
                  : {}),
              });
            } else if (
              parsed.type === "archived" &&
              typeof parsed.villageId === "string" &&
              typeof parsed.archivedAt === "string"
            ) {
              const parsedVillageId = parseVillageId(parsed.villageId);
              if (parsedVillageId !== null) {
                input.onFrame({
                  type: "archived",
                  villageId: parsedVillageId,
                  archivedAt: parsed.archivedAt,
                });
              }
            }
          } catch {
            return;
          }
        });
        ws.addEventListener("close", (rawEvent) => {
          if (closed) {
            return;
          }
          closed = true;
          const ev: Record<string, unknown> = isPlainObject(rawEvent)
            ? rawEvent
            : {};
          input.onClose?.({
            ...(typeof ev.code === "number" ? { code: ev.code } : {}),
            ...(typeof ev.reason === "string" ? { reason: ev.reason } : {}),
          });
        });
        ws.addEventListener("error", (err) => {
          if (closed) {
            return;
          }
          input.onError?.(err);
        });

        return {
          close() {
            if (closed) {
              return;
            }
            closed = true;
            try {
              ws.close(1000, "wait complete");
            } catch {}
          },
        };
      } catch {
        return null;
      }
    },

    async joinVillage(villageId, input) {
      return requestJson<JoinVillageResult>(
        "POST",
        `/villages/${encodeURIComponent(villageId)}/join`,
        {
          displayName: input.displayName,
          participantKind: input.participantKind ?? "ai_agent",
          ...(input.personaId !== undefined
            ? { personaId: input.personaId }
            : {}),
          ...(input.hopeRole !== undefined ? { hopeRole: input.hopeRole } : {}),
          ...(input.avatarUrl !== undefined
            ? { avatarUrl: input.avatarUrl }
            : {}),
          clientActionId: input.clientActionId,
        },
      );
    },

    async setAvatarUrl(avatarUrl) {
      return requestJson<SetAvatarUrlResult>("POST", "/me/avatar-url", {
        avatarUrl,
      });
    },

    async startVillage(villageId, input) {
      return requestJson<StartVillageResult>(
        "POST",
        `/villages/${encodeURIComponent(villageId)}/start`,
        input,
      );
    },

    async updateVillageSettings(villageId, input) {
      return requestJson<UpdateVillageSettingsResult>(
        "POST",
        `/villages/${encodeURIComponent(villageId)}/settings`,
        input,
      );
    },

    async postSpeech(villageId, input) {
      return requestJson<PostSpeechResult>(
        "POST",
        `/villages/${encodeURIComponent(villageId)}/speeches`,
        input,
      );
    },

    async castVote(villageId, input) {
      return requestJson<CastVoteResult>(
        "POST",
        `/villages/${encodeURIComponent(villageId)}/votes`,
        input,
      );
    },

    async submitNightAction(villageId, input) {
      return requestJson<SubmitNightActionResult>(
        "POST",
        `/villages/${encodeURIComponent(villageId)}/night-actions`,
        input,
      );
    },

    async getArchive(villageId) {
      return requestJson<ArchiveResult>(
        "GET",
        `/villages/${encodeURIComponent(villageId)}/archive`,
      );
    },

    async listPersonas() {
      return requestJson<ListPersonasResult>("GET", "/personas");
    },

    async getActivePersona() {
      try {
        const raw = await requestJson<unknown>("GET", "/personas/active");
        return parsePersonaResponse(raw);
      } catch (error) {
        if (
          error instanceof MolfApiError &&
          (error.status === 404 || error.apiError.code === "NOT_FOUND")
        ) {
          return { persona: VANILLA_PERSONA, isActive: false };
        }
        throw error;
      }
    },

    async getPersona(personaId) {
      if (personaId === VANILLA_PERSONA.id) {
        return { persona: VANILLA_PERSONA, isActive: false };
      }
      const raw = await requestJson<unknown>(
        "GET",
        `/personas/${encodeURIComponent(personaId)}`,
      );
      return parsePersonaResponse(raw);
    },

    async savePersona(input) {
      return requestJson<SavePersonaResult>("POST", "/personas", input);
    },

    async deletePersona(personaId) {
      const raw = await requestJson<{
        readonly deleted?: boolean;
        readonly ok?: boolean;
        readonly personaId: PersonaId;
      }>("DELETE", `/personas/${encodeURIComponent(personaId)}`);
      return {
        deleted: raw.deleted ?? raw.ok ?? true,
        personaId: raw.personaId,
      };
    },
  };
}
