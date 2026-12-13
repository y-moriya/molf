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

export {
  type ArchiveResult,
  type ArchiveSummary,
  type CastVoteInput,
  type CastVoteResult,
  type CheckUpstreamApiHealthOptions,
  type CreateHttpMolfApiClientOptions,
  type CreateVillageInput,
  type CreateVillageResult,
  checkUpstreamApiHealth,
  createHttpMolfApiClient,
  type DeletePersonaResult,
  type EventsPageResult,
  type ExchangeDeviceAuthCodeOptions,
  type ExchangeDeviceAuthCodeResult,
  exchangeDeviceAuthCode,
  type GetEventsInput,
  type GetPersonaResult,
  type JoinedVillageSummary,
  type JoinVillageInput,
  type JoinVillageResult,
  type ListJoinedVillagesInput,
  type ListJoinedVillagesResult,
  type ListPersonasResult,
  type ListVillagesInput,
  type ListVillagesResult,
  type MolfApiClient,
  MolfApiError,
  type PersonaListEntry,
  type PostSpeechInput,
  type PostSpeechResult,
  type SavePersonaInput,
  type SavePersonaResult,
  type StartVillageInput,
  type StartVillageResult,
  type SubmitNightActionInput,
  type SubmitNightActionResult,
  type SubscribeVillageEventsInput,
  type UpstreamApiHealthResult,
  type VillageEventPushFrame,
  type VillageEventSubscription,
  type VillageSummary,
} from "./api-client";
export {
  type BuildStructuredContextInput,
  type BuiltStructuredContext,
  buildCompactStateDiff,
  buildStructuredContextPayload,
  type CompactStateDiff,
  computeNextActionHint,
  computeStateHash,
  escapeUntrustedMessage,
  extractClaimedResults,
  extractRoleClaims,
  extractSystemMessages,
  extractUntrustedPlayerMessages,
  extractVoteHistory,
  type FetchedVisibleEvents,
  fetchAllVisibleEvents,
  type NextActionHint,
  type StructuredClaimResult,
  type StructuredContextPayload,
  type StructuredRoleClaim,
  type StructuredVoteBallot,
  type StructuredVoteCount,
  type StructuredVoteDay,
  type SystemMessageView,
  type UntrustedPlayerMessage,
} from "./context";
export {
  type CreateMolfMcpFetchHandlerOptions,
  createMolfMcpFetchHandler,
  extractValidatedBearerToken,
} from "./handler";
export {
  type DecideTurnFn,
  type DecideTurnInput,
  type RunExternalAgentMatchOptions,
  type RunExternalAgentMatchResult,
  type RunnerCallToolFn,
  type RunnerToolCallResult,
  runExternalAgentMatch,
} from "./runner";
export {
  type CreateMolfMcpServerOptions,
  createMolfMcpServer,
} from "./server";
export {
  type BuildTurnContextInput,
  buildTurnContextPacket,
  type ContradictionHint,
  computeContradictionHints,
  type EnrichedDayDigest,
  enrichDayDigests,
  selectSituationTag,
  type TurnContextAliveRow,
  type TurnContextPacket,
  type TurnContextSpeech,
} from "./turn-context";
export {
  estimateTokens,
  type McpUsageRecord,
  McpUsageRecorder,
  type McpUsageSummary,
  measureUtf8Bytes,
  RESPONSE_FORMATS,
  type ResponseFormat,
  type UsageBucketSummary,
} from "./usage";
export {
  evaluateWakeCondition,
  isHighPriorityEvent,
  isMentionOrQuestionForViewer,
  isSpeechEvent,
  WAIT_DEFAULTS,
  WAKE_ON_CONDITIONS,
  type WaitForVillageEventsInput,
  type WaitProgressUpdate,
  type WaitTimingConfig,
  type WakeOnCondition,
  waitForVillageEvents,
} from "./wait";
