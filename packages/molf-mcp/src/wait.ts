import type {
  PlayerId,
  TrustedSystemState,
  VillageId,
  VisibleEvent,
} from "@molf/engine";
import type { MolfApiClient } from "./api-client";
import {
  type BuiltStructuredContext,
  buildStructuredContextPayload,
  computeNextActionHint,
  type FetchedVisibleEvents,
  fetchAllVisibleEvents,
} from "./context";

export const WAIT_DEFAULTS = {
  maxTimeoutSeconds: 20,
  debounceMs: 800,
  maxWaitMs: 2_000,
  minBatchEvents: 4,
  pollIntervalMs: 350,
  progressIntervalMs: 2_000,
  deadlineLeadSeconds: 25,
} as const;

export const WAKE_ON_CONDITIONS = [
  "phase_change",
  "mention_or_question",
  "vote_start",
  "night_action_required",
  "resolution",
  "game_end",
  "deadline_approaching",
  "speech_batch",
  "day_digest",
  "system_message",
] as const;

export type WakeOnCondition = (typeof WAKE_ON_CONDITIONS)[number];

export interface WaitTimingConfig {
  readonly debounceMs: number;
  readonly maxWaitMs: number;
  readonly minBatchEvents: number;
  readonly pollIntervalMs: number;
  readonly progressIntervalMs: number;
}

export interface WaitProgressUpdate {
  readonly progress: number;
  readonly total: number;
  readonly message: string;
}

export interface WaitForVillageEventsInput {
  readonly apiClient: MolfApiClient;
  readonly villageId: VillageId;
  readonly afterSeq: number;
  readonly timeoutSeconds?: number | undefined;
  readonly maxEvents?: number | undefined;
  readonly wakeOn?: readonly WakeOnCondition[] | undefined;
  readonly deadlineLeadSeconds?: number | undefined;
  readonly batchMaxWaitSeconds?: number | undefined;
  readonly includeState?: boolean | undefined;
  readonly knownStateHash?: string | undefined;
  readonly onProgress?:
    | ((update: WaitProgressUpdate) => void | Promise<void>)
    | undefined;
  readonly sleepImpl?: ((ms: number) => Promise<void>) | undefined;
  readonly nowImpl?: (() => number) | undefined;
  readonly timing?: Partial<WaitTimingConfig> | undefined;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getSpeechSpeakerId(event: VisibleEvent): PlayerId | null {
  switch (event.payload.kind) {
    case "speech_public":
    case "speech_wolf":
    case "speech_grave":
    case "speech_monologue":
      return event.payload.speakerId;
    default:
      return null;
  }
}

function getSpeechContent(event: VisibleEvent): string | null {
  switch (event.payload.kind) {
    case "speech_public":
    case "speech_wolf":
    case "speech_grave":
    case "speech_monologue":
      return event.payload.content;
    default:
      return null;
  }
}

function getSpeechReplyToSeq(event: VisibleEvent): number | undefined {
  switch (event.payload.kind) {
    case "speech_public":
    case "speech_wolf":
    case "speech_grave":
    case "speech_monologue":
      return event.payload.replyToSeq;
    default:
      return undefined;
  }
}

export function isSpeechEvent(event: VisibleEvent): boolean {
  return getSpeechSpeakerId(event) !== null;
}

export function isMentionOrQuestionForViewer(
  event: VisibleEvent,
  viewerPlayerId: PlayerId | null,
  viewerName: string | null,
  events: readonly VisibleEvent[],
): boolean {
  const speakerId = getSpeechSpeakerId(event);
  if (speakerId === null) {
    return false;
  }
  if (viewerPlayerId !== null && speakerId === viewerPlayerId) {
    return false;
  }

  const replyToSeq = getSpeechReplyToSeq(event);
  if (replyToSeq !== undefined && viewerPlayerId !== null) {
    const targetEvent = events.find(
      (candidate) => candidate.seq === replyToSeq,
    );
    if (
      targetEvent !== undefined &&
      getSpeechSpeakerId(targetEvent) === viewerPlayerId
    ) {
      return true;
    }
  }

  const content = getSpeechContent(event);
  if (content === null) {
    return false;
  }
  if (viewerPlayerId !== null && content.includes(viewerPlayerId)) {
    return true;
  }
  if (
    viewerName !== null &&
    viewerName.length >= 2 &&
    content.includes(viewerName)
  ) {
    return true;
  }
  return /[?？]/.test(content);
}

export function isHighPriorityEvent(
  event: VisibleEvent,
  viewerPlayerId: PlayerId | null,
  events: readonly VisibleEvent[],
): boolean {
  switch (event.payload.kind) {
    case "phase_changed":
    case "game_ended":
    case "game_started":
    case "player_executed":
    case "night_victims_revealed":
    case "day_digest":
    case "fortune_result":
    case "medium_result":
      return true;
    default:
      break;
  }

  if (viewerPlayerId === null) {
    return false;
  }

  const replyToSeq = getSpeechReplyToSeq(event);
  if (replyToSeq === undefined) {
    return false;
  }

  const targetEvent = events.find((candidate) => candidate.seq === replyToSeq);
  if (targetEvent === undefined) {
    return false;
  }

  return getSpeechSpeakerId(targetEvent) === viewerPlayerId;
}

function clampTimeoutSeconds(raw: number | undefined): number {
  const value = raw ?? WAIT_DEFAULTS.maxTimeoutSeconds;
  if (!Number.isFinite(value)) {
    return WAIT_DEFAULTS.maxTimeoutSeconds;
  }
  return Math.min(Math.max(value, 1), WAIT_DEFAULTS.maxTimeoutSeconds);
}

function clampMaxEvents(raw: number | undefined): number {
  const value = raw ?? 30;
  if (!Number.isFinite(value)) {
    return 30;
  }
  return Math.min(Math.max(Math.trunc(value), 1), 50);
}

function clampDeadlineLeadMs(raw: number | undefined): number {
  const value = raw ?? WAIT_DEFAULTS.deadlineLeadSeconds;
  if (!Number.isFinite(value)) {
    return WAIT_DEFAULTS.deadlineLeadSeconds * 1_000;
  }
  return Math.min(Math.max(value, 1), 120) * 1_000;
}

async function fetchIncrementalVisibleEvents(
  apiClient: MolfApiClient,
  villageId: VillageId,
  previous: FetchedVisibleEvents,
): Promise<FetchedVisibleEvents> {
  let cursor = previous.latestSeq;
  let latestSeq = previous.latestSeq;
  let trustedSystemState = previous.trustedSystemState;
  const appended: VisibleEvent[] = [];
  let truncated = previous.truncated;

  for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
    const page = await apiClient.getEvents(villageId, {
      afterSeq: cursor,
      limit: 50,
    });
    latestSeq = Math.max(latestSeq, page.latestSeq);
    trustedSystemState = page.trustedSystemState;

    if (page.events.length === 0) {
      break;
    }

    for (const event of page.events) {
      if (event.seq > previous.latestSeq) {
        appended.push(event);
      }
    }

    const lastEvent = page.events[page.events.length - 1];
    if (!page.hasMoreEvents || lastEvent === undefined) {
      break;
    }
    if (lastEvent.seq <= cursor) {
      truncated = true;
      break;
    }
    cursor = lastEvent.seq;
    if (pageIndex === 19) {
      truncated = true;
    }
  }

  if (appended.length === 0) {
    return {
      latestSeq,
      trustedSystemState,
      events: previous.events,
      truncated,
    };
  }

  return {
    latestSeq,
    trustedSystemState,
    events: [...previous.events, ...appended],
    truncated,
  };
}

function shouldWakeImmediatelyLegacy(
  newEvents: readonly VisibleEvent[],
  fetched: FetchedVisibleEvents,
  minBatchEvents: number,
): boolean {
  if (newEvents.length === 0) {
    return false;
  }
  if (newEvents.some((event) => event.payload.kind === "system_message")) {
    return true;
  }
  if (newEvents.length >= minBatchEvents) {
    return true;
  }
  const status = fetched.trustedSystemState.status;
  if (
    status === "epilogue" ||
    status === "archived" ||
    status === "abandoned"
  ) {
    return true;
  }
  const viewerPlayerId = fetched.trustedSystemState.you.playerId;
  return newEvents.some((event) =>
    isHighPriorityEvent(event, viewerPlayerId, fetched.events),
  );
}

function viewerSpokeToday(
  events: readonly VisibleEvent[],
  viewerPlayerId: PlayerId | null,
  dayNumber: number,
): boolean {
  if (viewerPlayerId === null) {
    return true;
  }
  return events.some(
    (event) =>
      event.dayNumber === dayNumber &&
      event.phase === "day" &&
      event.payload.kind === "speech_public" &&
      event.payload.speakerId === viewerPlayerId,
  );
}

function getPhaseEndsAtMs(state: TrustedSystemState): number | null {
  if (state.phaseEndsAt === null) {
    return null;
  }
  const parsed = Date.parse(state.phaseEndsAt);
  return Number.isFinite(parsed) ? parsed : null;
}

export function evaluateWakeCondition(params: {
  readonly wakeOnSet: ReadonlySet<WakeOnCondition>;
  readonly newEvents: readonly VisibleEvent[];
  readonly fetched: FetchedVisibleEvents;
  readonly currentNowMs: number;
  readonly deadlineLeadMs: number;
  readonly firstNewSpeechAtMs: number | null;
  readonly lastNewSpeechAtMs: number | null;
  readonly timing: WaitTimingConfig;
  readonly batchMaxWaitSeconds?: number | undefined;
}): WakeOnCondition | null {
  const {
    wakeOnSet,
    newEvents,
    fetched,
    currentNowMs,
    deadlineLeadMs,
    firstNewSpeechAtMs,
    lastNewSpeechAtMs,
    timing,
    batchMaxWaitSeconds,
  } = params;
  const state = fetched.trustedSystemState;
  const viewerId = state.you.playerId;
  const viewerName =
    viewerId !== null
      ? (state.players.find((p) => p.playerId === viewerId)?.displayName ??
        null)
      : null;
  const nextActionHint = computeNextActionHint(state, fetched.events);

  // 運営のシステムメッセージは wakeOn の指定によらず即時ウェイクする。
  if (newEvents.some((event) => event.payload.kind === "system_message")) {
    return "system_message";
  }

  if (
    wakeOnSet.has("game_end") &&
    (state.status === "epilogue" ||
      state.status === "archived" ||
      state.status === "abandoned" ||
      newEvents.some((e) => e.payload.kind === "game_ended"))
  ) {
    return "game_end";
  }

  if (
    wakeOnSet.has("vote_start") &&
    (newEvents.some(
      (e) => e.payload.kind === "phase_changed" && e.payload.toPhase === "vote",
    ) ||
      (state.status === "playing" &&
        state.phase === "vote" &&
        nextActionHint.actionRequired))
  ) {
    return "vote_start";
  }

  if (
    wakeOnSet.has("night_action_required") &&
    state.status === "playing" &&
    state.phase === "night" &&
    nextActionHint.actionRequired &&
    nextActionHint.suggestedTool === "submit_night_action"
  ) {
    return "night_action_required";
  }

  if (
    wakeOnSet.has("phase_change") &&
    newEvents.some(
      (e) =>
        e.payload.kind === "phase_changed" || e.payload.kind === "game_started",
    )
  ) {
    return "phase_change";
  }

  if (
    wakeOnSet.has("day_digest") &&
    newEvents.some((e) => e.payload.kind === "day_digest")
  ) {
    return "day_digest";
  }

  if (
    wakeOnSet.has("resolution") &&
    newEvents.some(
      (e) =>
        e.payload.kind === "player_executed" ||
        e.payload.kind === "player_sudden_death" ||
        e.payload.kind === "night_victims_revealed" ||
        e.payload.kind === "fortune_result" ||
        e.payload.kind === "medium_result",
    )
  ) {
    return "resolution";
  }

  if (
    wakeOnSet.has("mention_or_question") &&
    newEvents.some((e) =>
      isMentionOrQuestionForViewer(e, viewerId, viewerName, fetched.events),
    )
  ) {
    return "mention_or_question";
  }

  const phaseEndsAtMs = getPhaseEndsAtMs(state);
  const remainingMs =
    phaseEndsAtMs !== null ? phaseEndsAtMs - currentNowMs : null;

  if (
    wakeOnSet.has("deadline_approaching") &&
    state.status === "playing" &&
    remainingMs !== null &&
    remainingMs > 0 &&
    remainingMs <= deadlineLeadMs &&
    (nextActionHint.actionRequired ||
      (state.phase === "day" &&
        state.you.alive === true &&
        !viewerSpokeToday(fetched.events, viewerId, state.dayNumber)))
  ) {
    return "deadline_approaching";
  }

  if (wakeOnSet.has("speech_batch")) {
    const newSpeeches = newEvents.filter(isSpeechEvent);
    if (newSpeeches.length >= timing.minBatchEvents) {
      return "speech_batch";
    }
    if (
      newSpeeches.length > 0 &&
      firstNewSpeechAtMs !== null &&
      lastNewSpeechAtMs !== null
    ) {
      const configuredMaxWaitMs =
        batchMaxWaitSeconds !== undefined
          ? Math.max(500, batchMaxWaitSeconds * 1_000)
          : Math.max(timing.maxWaitMs, 4_000);
      const dynamicMaxWaitMs =
        remainingMs !== null
          ? Math.min(
              configuredMaxWaitMs,
              Math.max(400, remainingMs - deadlineLeadMs),
            )
          : configuredMaxWaitMs;

      if (
        currentNowMs - lastNewSpeechAtMs >= timing.debounceMs ||
        currentNowMs - firstNewSpeechAtMs >= dynamicMaxWaitMs ||
        (remainingMs !== null && remainingMs <= deadlineLeadMs)
      ) {
        return "speech_batch";
      }
    }
  }

  return null;
}

export async function waitForVillageEvents(
  input: WaitForVillageEventsInput,
): Promise<BuiltStructuredContext> {
  const timeoutSeconds = clampTimeoutSeconds(input.timeoutSeconds);
  const timeoutMs = timeoutSeconds * 1000;
  const maxEvents = clampMaxEvents(input.maxEvents);
  const deadlineLeadMs = clampDeadlineLeadMs(input.deadlineLeadSeconds);
  const wakeOnSet =
    input.wakeOn !== undefined ? new Set<WakeOnCondition>(input.wakeOn) : null;
  const includeState = input.includeState ?? wakeOnSet === null;
  const sleep = input.sleepImpl ?? defaultSleep;
  const now = input.nowImpl ?? Date.now;

  const timing: WaitTimingConfig = {
    debounceMs: input.timing?.debounceMs ?? WAIT_DEFAULTS.debounceMs,
    maxWaitMs: input.timing?.maxWaitMs ?? WAIT_DEFAULTS.maxWaitMs,
    minBatchEvents:
      input.timing?.minBatchEvents ?? WAIT_DEFAULTS.minBatchEvents,
    pollIntervalMs:
      input.timing?.pollIntervalMs ?? WAIT_DEFAULTS.pollIntervalMs,
    progressIntervalMs:
      input.timing?.progressIntervalMs ?? WAIT_DEFAULTS.progressIntervalMs,
  };

  const startTime = now();
  const deadline = startTime + timeoutMs;
  let lastProgressAt = startTime;

  let fetched = await fetchAllVisibleEvents(input.apiClient, input.villageId);
  let newEvents = fetched.events.filter((event) => event.seq > input.afterSeq);

  let firstNewEventAt: number | null = newEvents.length > 0 ? now() : null;
  let lastNewEventAt: number | null = firstNewEventAt;
  let prevNewCount = newEvents.length;

  let newSpeeches = newEvents.filter(isSpeechEvent);
  let firstNewSpeechAt: number | null =
    newSpeeches.length > 0 ? firstNewEventAt : null;
  let lastNewSpeechAt: number | null = firstNewSpeechAt;
  let prevSpeechCount = newSpeeches.length;

  let matchedWakeReason: WakeOnCondition | null = null;

  while (true) {
    const currentNow = now();

    if (wakeOnSet !== null) {
      matchedWakeReason = evaluateWakeCondition({
        wakeOnSet,
        newEvents,
        fetched,
        currentNowMs: currentNow,
        deadlineLeadMs,
        firstNewSpeechAtMs: firstNewSpeechAt,
        lastNewSpeechAtMs: lastNewSpeechAt,
        timing,
        batchMaxWaitSeconds: input.batchMaxWaitSeconds,
      });
      if (matchedWakeReason !== null) {
        break;
      }
    } else {
      if (
        shouldWakeImmediatelyLegacy(newEvents, fetched, timing.minBatchEvents)
      ) {
        break;
      }
      if (
        newEvents.length > 0 &&
        firstNewEventAt !== null &&
        lastNewEventAt !== null
      ) {
        const debounceElapsed = currentNow - lastNewEventAt;
        const batchElapsed = currentNow - firstNewEventAt;
        if (
          debounceElapsed >= timing.debounceMs ||
          batchElapsed >= timing.maxWaitMs
        ) {
          break;
        }
      }
    }

    if (currentNow >= deadline) {
      break;
    }

    if (
      input.onProgress !== undefined &&
      currentNow - lastProgressAt >= timing.progressIntervalMs
    ) {
      lastProgressAt = currentNow;
      await input.onProgress({
        progress: Math.min(currentNow - startTime, timeoutMs),
        total: timeoutMs,
        message: `Waiting for events in ${input.villageId} (afterSeq=${input.afterSeq})`,
      });
    }

    let sleepDuration = Math.min(
      timing.pollIntervalMs,
      Math.max(1, deadline - currentNow),
    );

    if (wakeOnSet === null) {
      if (
        newEvents.length > 0 &&
        firstNewEventAt !== null &&
        lastNewEventAt !== null
      ) {
        const remainingDebounce = Math.max(
          1,
          timing.debounceMs - (currentNow - lastNewEventAt),
        );
        const remainingMaxWait = Math.max(
          1,
          timing.maxWaitMs - (currentNow - firstNewEventAt),
        );
        sleepDuration = Math.min(
          sleepDuration,
          remainingDebounce,
          remainingMaxWait,
        );
      } else if (input.onProgress !== undefined) {
        const remainingProgress = Math.max(
          1,
          timing.progressIntervalMs - (currentNow - lastProgressAt),
        );
        sleepDuration = Math.min(sleepDuration, remainingProgress);
      }
    } else {
      if (
        wakeOnSet.has("speech_batch") &&
        newSpeeches.length > 0 &&
        firstNewSpeechAt !== null &&
        lastNewSpeechAt !== null
      ) {
        const phaseEndsAtMs = getPhaseEndsAtMs(fetched.trustedSystemState);
        const remainingPhaseMs =
          phaseEndsAtMs !== null ? phaseEndsAtMs - currentNow : null;
        const configuredMaxWaitMs =
          input.batchMaxWaitSeconds !== undefined
            ? Math.max(500, input.batchMaxWaitSeconds * 1_000)
            : Math.max(timing.maxWaitMs, 4_000);
        const dynamicMaxWaitMs =
          remainingPhaseMs !== null
            ? Math.min(
                configuredMaxWaitMs,
                Math.max(400, remainingPhaseMs - deadlineLeadMs),
              )
            : configuredMaxWaitMs;
        const remainingDebounce = Math.max(
          1,
          timing.debounceMs - (currentNow - lastNewSpeechAt),
        );
        const remainingMaxWait = Math.max(
          1,
          dynamicMaxWaitMs - (currentNow - firstNewSpeechAt),
        );
        sleepDuration = Math.min(
          sleepDuration,
          remainingDebounce,
          remainingMaxWait,
        );
      }
      if (input.onProgress !== undefined) {
        const remainingProgress = Math.max(
          1,
          timing.progressIntervalMs - (currentNow - lastProgressAt),
        );
        sleepDuration = Math.min(sleepDuration, remainingProgress);
      }
    }

    await sleep(sleepDuration);

    fetched = await fetchIncrementalVisibleEvents(
      input.apiClient,
      input.villageId,
      fetched,
    );
    newEvents = fetched.events.filter((event) => event.seq > input.afterSeq);
    newSpeeches = newEvents.filter(isSpeechEvent);

    const observedAt = now();
    if (newEvents.length > prevNewCount) {
      if (firstNewEventAt === null) {
        firstNewEventAt = observedAt;
      }
      lastNewEventAt = observedAt;
      prevNewCount = newEvents.length;
    }
    if (newSpeeches.length > prevSpeechCount) {
      if (firstNewSpeechAt === null) {
        firstNewSpeechAt = observedAt;
      }
      lastNewSpeechAt = observedAt;
      prevSpeechCount = newSpeeches.length;
    }
  }

  const waitedMs = Math.max(0, now() - startTime);

  if (wakeOnSet !== null) {
    const woke = matchedWakeReason !== null;
    const returnedEvents = woke ? newEvents.slice(0, maxEvents) : [];
    const timedOut = !woke;
    const hasMoreEvents = woke ? newEvents.length > maxEvents : false;

    return buildStructuredContextPayload({
      trustedSystemState: fetched.trustedSystemState,
      allEvents: fetched.events,
      recentEvents: returnedEvents,
      latestSeq: woke ? fetched.latestSeq : input.afterSeq,
      hasMoreEvents,
      timedOut,
      shouldContinueWaiting: timedOut,
      waitedMs,
      wakeReason: matchedWakeReason,
      bufferedEventCount: timedOut ? newEvents.length : 0,
      includeState,
      knownStateHash: input.knownStateHash,
    });
  }

  const timedOut = newEvents.length === 0;
  const sliced = newEvents.slice(0, maxEvents);
  const hasMoreEvents = newEvents.length > maxEvents;

  return buildStructuredContextPayload({
    trustedSystemState: fetched.trustedSystemState,
    allEvents: fetched.events,
    recentEvents: sliced,
    latestSeq: fetched.latestSeq,
    hasMoreEvents,
    timedOut,
    shouldContinueWaiting: timedOut,
    waitedMs,
    includeState,
    knownStateHash: input.knownStateHash,
  });
}
