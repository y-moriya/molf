import type {
  ApiTokenMetadata,
  AuthUser,
  CreateApiTokenResponse,
  CreateDeviceAuthCodeResponse,
  DeviceAuthCodeMetadata,
  NightActionKind,
  PlayerId,
  RoleId,
  SpeechChannel,
  SystemBroadcastRecord,
  SystemMessageCreateResult,
  SystemMessageInput,
  SystemMessagePreview,
  VillageArchiveSummary,
  VillageId,
  VillageIndexItem,
  VillageSnapshotResponse,
  VillageStatus,
  VisibleEvent,
} from "./types";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(
    status: number,
    code: string,
    message: string,
    retryable = false,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export function buildDiscordLoginUrl(
  returnToPath: string,
  cacheBust: string | number = "2",
): string {
  return `/api/auth/discord?returnTo=${encodeURIComponent(returnToPath)}&v=${encodeURIComponent(String(cacheBust))}`;
}

export function createClientActionId(prefix = "ui"): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function requestJson<T>(
  path: string,
  init: RequestInit & { readonly signal?: AbortSignal | undefined } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`/api${path}`, {
    ...init,
    headers,
    credentials: "include",
    ...(init.signal !== undefined ? { signal: init.signal } : {}),
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const obj =
      typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    const code = typeof obj.code === "string" ? obj.code : `HTTP_${res.status}`;
    const message =
      typeof obj.message === "string"
        ? obj.message
        : `Request failed (${res.status})`;
    const retryable = obj.retryable === true;
    throw new ApiClientError(res.status, code, message, retryable);
  }

  return parsed as T;
}

export async function fetchMe(): Promise<AuthUser | null> {
  try {
    const res = await requestJson<{ user: AuthUser }>("/me");
    return res.user;
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 401) {
      return null;
    }
    throw error;
  }
}

export async function logout(): Promise<void> {
  await requestJson<{ ok: boolean }>("/auth/logout", {
    method: "POST",
  });
}

export async function fetchTokens(): Promise<readonly ApiTokenMetadata[]> {
  const res = await requestJson<{ tokens: ApiTokenMetadata[] }>("/tokens");
  return res.tokens;
}

export async function createApiToken(
  name: string,
): Promise<CreateApiTokenResponse> {
  return requestJson<CreateApiTokenResponse>("/tokens", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function revokeApiToken(
  tokenId: string,
): Promise<{ ok: boolean; tokenId: string; revokedAt: string }> {
  return requestJson<{ ok: boolean; tokenId: string; revokedAt: string }>(
    `/tokens/${encodeURIComponent(tokenId)}`,
    { method: "DELETE" },
  );
}

export async function fetchDeviceAuthCodes(): Promise<
  readonly DeviceAuthCodeMetadata[]
> {
  const res = await requestJson<{ codes: DeviceAuthCodeMetadata[] }>(
    "/auth/device-codes",
  );
  return res.codes;
}

export async function createDeviceAuthCode(
  tokenName: string,
): Promise<CreateDeviceAuthCodeResponse> {
  return requestJson<CreateDeviceAuthCodeResponse>("/auth/device-codes", {
    method: "POST",
    body: JSON.stringify({ tokenName }),
  });
}

export async function revokeDeviceAuthCode(
  codeId: string,
): Promise<{ ok: boolean; codeId: string; revokedAt: string }> {
  return requestJson<{ ok: boolean; codeId: string; revokedAt: string }>(
    `/auth/device-codes/${encodeURIComponent(codeId)}`,
    { method: "DELETE" },
  );
}

export async function fetchVillages(
  status?: VillageStatus | readonly VillageStatus[],
): Promise<readonly VillageIndexItem[]> {
  const statusParam: string | undefined =
    typeof status === "string" ? status : status?.join(",");
  const qs = statusParam
    ? `?status=${encodeURIComponent(statusParam)}&limit=50`
    : "?limit=50";
  const res = await requestJson<{ villages: VillageIndexItem[] }>(
    `/villages${qs}`,
  );
  return res.villages;
}

export interface CreateVillagePayload {
  readonly name: string;
  readonly roleComposition: Readonly<Record<RoleId, number>>;
  readonly openVote?: boolean | undefined;
  readonly dayDurationMs?: number | undefined;
  readonly voteDurationMs?: number | undefined;
  readonly nightDurationMs?: number | undefined;
}

export async function createVillage(
  payload: CreateVillagePayload,
): Promise<{ villageId: VillageId }> {
  return requestJson<{ villageId: VillageId }>("/villages", {
    method: "POST",
    body: JSON.stringify({
      ...payload,
      clientActionId: createClientActionId("create"),
    }),
  });
}

export async function fetchVillageSnapshot(
  villageId: VillageId,
  afterSeq = 0,
  limit = 50,
  signal?: AbortSignal,
): Promise<VillageSnapshotResponse> {
  return requestJson<VillageSnapshotResponse>(
    `/villages/${encodeURIComponent(villageId)}/snapshot?afterSeq=${afterSeq}&limit=${limit}`,
    signal !== undefined ? { signal } : {},
  );
}

export async function fetchVillageEvents(
  villageId: VillageId,
  afterSeq: number,
  limit = 50,
  signal?: AbortSignal,
): Promise<VillageSnapshotResponse> {
  return requestJson<VillageSnapshotResponse>(
    `/villages/${encodeURIComponent(villageId)}/events?afterSeq=${afterSeq}&limit=${limit}`,
    signal !== undefined ? { signal } : {},
  );
}

export async function fetchAllVillageEvents(
  villageId: VillageId,
  afterSeq = 0,
  options?: {
    readonly stopIfArchived?: boolean | undefined;
    readonly signal?: AbortSignal | undefined;
  },
): Promise<VillageSnapshotResponse> {
  const signal = options?.signal;
  const first =
    afterSeq > 0
      ? await fetchVillageEvents(villageId, afterSeq, 500, signal)
      : await fetchVillageSnapshot(villageId, 0, 500, signal);
  const allEvents: VisibleEvent[] = [...first.events];
  let latestSeq = first.latestSeq;
  let trustedSystemState = first.trustedSystemState;
  let userAvatars: Record<string, string> = { ...(first.userAvatars ?? {}) };
  let personaNames: Record<string, string> = {
    ...(first.personaNames ?? {}),
  };
  if (
    options?.stopIfArchived === true &&
    trustedSystemState.status === "archived"
  ) {
    return {
      latestSeq,
      hasMoreEvents: first.hasMoreEvents,
      trustedSystemState,
      events: allEvents,
      userAvatars,
      personaNames,
    };
  }
  let hasMore = first.hasMoreEvents;
  let cursorSeq =
    typeof first.nextAfterSeq === "number"
      ? first.nextAfterSeq
      : (allEvents[allEvents.length - 1]?.seq ?? afterSeq);

  for (let page = 0; hasMore && page < 100; page += 1) {
    const next = await fetchVillageEvents(villageId, cursorSeq, 500, signal);
    latestSeq = next.latestSeq;
    trustedSystemState = next.trustedSystemState;
    if (next.userAvatars !== undefined) {
      userAvatars = { ...userAvatars, ...next.userAvatars };
    }
    if (next.personaNames !== undefined) {
      personaNames = { ...personaNames, ...next.personaNames };
    }
    if (next.events.length > 0) {
      allEvents.push(...next.events);
    }
    hasMore = next.hasMoreEvents;
    const nextCursor =
      typeof next.nextAfterSeq === "number"
        ? next.nextAfterSeq
        : (next.events[next.events.length - 1]?.seq ?? cursorSeq + 50);
    if (nextCursor <= cursorSeq) {
      break;
    }
    cursorSeq = nextCursor;
  }

  return {
    latestSeq,
    hasMoreEvents: false,
    trustedSystemState,
    events: allEvents,
    userAvatars,
    personaNames,
  };
}

export async function fetchVillageArchive(villageId: VillageId): Promise<{
  summary: VillageArchiveSummary;
  events: readonly VisibleEvent[];
}> {
  return requestJson<{
    summary: VillageArchiveSummary;
    events: readonly VisibleEvent[];
  }>(`/villages/${encodeURIComponent(villageId)}/archive`);
}

export async function joinVillage(
  villageId: VillageId,
  displayName: string,
  hopeRole?: RoleId,
): Promise<VillageSnapshotResponse & { playerId: PlayerId | null }> {
  return requestJson<VillageSnapshotResponse & { playerId: PlayerId | null }>(
    `/villages/${encodeURIComponent(villageId)}/join`,
    {
      method: "POST",
      body: JSON.stringify({
        displayName,
        participantKind: "human",
        ...(hopeRole !== undefined ? { hopeRole } : {}),
        clientActionId: createClientActionId("join"),
      }),
    },
  );
}

export async function leaveVillage(villageId: VillageId): Promise<void> {
  await requestJson<unknown>(
    `/villages/${encodeURIComponent(villageId)}/leave`,
    {
      method: "POST",
      body: JSON.stringify({
        clientActionId: createClientActionId("leave"),
      }),
    },
  );
}

export async function archiveVillage(villageId: VillageId): Promise<void> {
  await requestJson<unknown>(
    `/villages/${encodeURIComponent(villageId)}/archive`,
    {
      method: "POST",
    },
  );
}

export async function startVillage(villageId: VillageId): Promise<void> {
  await requestJson<unknown>(
    `/villages/${encodeURIComponent(villageId)}/start`,
    {
      method: "POST",
      body: JSON.stringify({
        clientActionId: createClientActionId("start"),
      }),
    },
  );
}

export interface UpdateVillageSettingsPayload {
  readonly dayDurationMs?: number | undefined;
  readonly voteDurationMs?: number | undefined;
  readonly nightDurationMs?: number | undefined;
  readonly openVote?: boolean | undefined;
  readonly roleComposition?: Readonly<Record<RoleId, number>> | undefined;
}

export async function updateVillageSettings(
  villageId: VillageId,
  payload: UpdateVillageSettingsPayload,
): Promise<void> {
  await requestJson<unknown>(
    `/villages/${encodeURIComponent(villageId)}/settings`,
    {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        clientActionId: createClientActionId("settings"),
      }),
    },
  );
}

export async function postSpeech(
  villageId: VillageId,
  channel: SpeechChannel,
  content: string,
  replyToSeq?: number,
): Promise<{ seq: number | null }> {
  return requestJson<{ seq: number | null }>(
    `/villages/${encodeURIComponent(villageId)}/speeches`,
    {
      method: "POST",
      body: JSON.stringify({
        channel,
        content,
        ...(replyToSeq !== undefined ? { replyToSeq } : {}),
        clientActionId: createClientActionId("speech"),
      }),
    },
  );
}

export async function castVote(
  villageId: VillageId,
  targetPlayerId: PlayerId,
): Promise<{ seq: number | null }> {
  return requestJson<{ seq: number | null }>(
    `/villages/${encodeURIComponent(villageId)}/votes`,
    {
      method: "POST",
      body: JSON.stringify({
        targetPlayerId,
        clientActionId: createClientActionId("vote"),
      }),
    },
  );
}

export async function submitNightAction(
  villageId: VillageId,
  actionKind: NightActionKind,
  targetPlayerId: PlayerId,
): Promise<{ seq: number | null }> {
  return requestJson<{ seq: number | null }>(
    `/villages/${encodeURIComponent(villageId)}/night-actions`,
    {
      method: "POST",
      body: JSON.stringify({
        actionKind,
        targetPlayerId,
        clientActionId: createClientActionId("night"),
      }),
    },
  );
}

export async function previewSystemMessage(
  input: SystemMessageInput,
): Promise<SystemMessagePreview> {
  return requestJson<SystemMessagePreview>("/admin/system-messages/preview", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function createSystemMessage(
  input: SystemMessageInput,
): Promise<SystemMessageCreateResult> {
  return requestJson<SystemMessageCreateResult>("/admin/system-messages", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function listSystemMessages(): Promise<
  readonly SystemBroadcastRecord[]
> {
  const res = await requestJson<{ broadcasts: SystemBroadcastRecord[] }>(
    "/admin/system-messages",
  );
  return res.broadcasts ?? [];
}

export function buildVillageWsUrl(
  villageId: VillageId,
  afterSeq: number,
): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/villages/${encodeURIComponent(villageId)}/ws?afterSeq=${afterSeq}`;
}
