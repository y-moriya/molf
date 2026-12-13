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
  defaultTimeoutSeconds: 20,
  maxTimeoutSeconds: 55,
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
  const value = raw ?? WAIT_DEFAULTS.defaultTimeoutSeconds;
  if (!Number.isFinite(value)) {
    return WAIT_DEFAULTS.defaultTimeoutSeconds;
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
  previous: FetchedVisibleEvents | number,
  maxPages = 20,
): Promise<FetchedVisibleEvents> {
  const afterSeq = typeof previous === "number" ? previous : previous.latestSeq;
  let cursor = afterSeq;
  let latestSeq = afterSeq;
  let trustedSystemState: TrustedSystemState | null =
    typeof previous === "number" ? null : previous.trustedSystemState;
  const baseEvents = typeof previous === "number" ? [] : previous.events;
  const appended: VisibleEvent[] = [];
  let truncated = typeof previous === "number" ? false : previous.truncated;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const page = await apiClient.getEvents(villageId, {
      afterSeq: cursor,
      limit: 500,
    });
    latestSeq = Math.max(latestSeq, page.latestSeq);
    trustedSystemState = page.trustedSystemState;

    if (page.events.length === 0) {
      truncated = typeof previous === "number" ? false : truncated;
      break;
    }

    for (const event of page.events) {
      if (event.seq > afterSeq) {
        appended.push(event);
      }
    }

    const lastEvent = page.events[page.events.length - 1];
    if (!page.hasMoreEvents || lastEvent === undefined) {
      truncated = false;
      break;
    }
    if (lastEvent.seq <= cursor) {
      truncated = true;
      break;
    }
    cursor = lastEvent.seq;
    if (pageIndex === maxPages - 1) {
      truncated = true;
    }
  }

  if (trustedSystemState === null) {
    throw new Error("getEvents did not return trustedSystemState");
  }

  return {
    latestSeq,
    trustedSystemState,
    events: appended.length === 0 ? baseEvents : [...baseEvents, ...appended],
    truncated,
  };
}

function mergeVisibleEvents(
  existing: readonly VisibleEvent[],
  incoming: readonly VisibleEvent[],
  minSeqExclusive: number,
): readonly VisibleEvent[] {
  if (incoming.length === 0) {
    return existing;
  }
  const seen = new Set<number>();
  for (const ev of existing) {
    seen.add(ev.seq);
  }
  const additions: VisibleEvent[] = [];
  for (const ev of incoming) {
    if (ev.seq > minSeqExclusive && !seen.has(ev.seq)) {
      seen.add(ev.seq);
      additions.push(ev);
    }
  }
  if (additions.length === 0) {
    return existing;
  }
  return [...existing, ...additions].sort((a, b) => a.seq - b.seq);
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
  dailySpeechCount?: number,
): boolean {
  if (viewerPlayerId === null) {
    return true;
  }
  if (dailySpeechCount !== undefined) {
    return dailySpeechCount > 0;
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
        !viewerSpokeToday(
          fetched.events,
          viewerId,
          state.dayNumber,
          state.you.dailySpeechCount,
        )))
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

const ADAPTIVE_POLL_BACKOFF_MS = [1_000, 2_000, 4_000, 5_000] as const;

function computeBatchWaitDurationMs(params: {
  readonly wakeOnSet: ReadonlySet<WakeOnCondition> | null;
  readonly newEventsCount: number;
  readonly newSpeechesCount: number;
  readonly firstNewEventAt: number | null;
  readonly lastNewEventAt: number | null;
  readonly firstNewSpeechAt: number | null;
  readonly lastNewSpeechAt: number | null;
  readonly currentNow: number;
  readonly timing: WaitTimingConfig;
  readonly state: TrustedSystemState | null;
  readonly deadlineLeadMs: number;
  readonly batchMaxWaitSeconds: number | undefined;
}): number | null {
  const {
    wakeOnSet,
    newEventsCount,
    newSpeechesCount,
    firstNewEventAt,
    lastNewEventAt,
    firstNewSpeechAt,
    lastNewSpeechAt,
    currentNow,
    timing,
    state,
    deadlineLeadMs,
    batchMaxWaitSeconds,
  } = params;

  if (wakeOnSet === null) {
    if (
      newEventsCount > 0 &&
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
      return Math.min(remainingDebounce, remainingMaxWait);
    }
    return null;
  }

  let waitMs: number | null = null;
  const phaseEndsAtMs = state !== null ? getPhaseEndsAtMs(state) : null;
  const remainingPhaseMs =
    phaseEndsAtMs !== null ? phaseEndsAtMs - currentNow : null;

  if (
    wakeOnSet.has("deadline_approaching") &&
    state !== null &&
    state.status === "playing" &&
    remainingPhaseMs !== null &&
    remainingPhaseMs > deadlineLeadMs
  ) {
    waitMs = remainingPhaseMs - deadlineLeadMs;
  }

  if (
    wakeOnSet.has("speech_batch") &&
    newSpeechesCount > 0 &&
    firstNewSpeechAt !== null &&
    lastNewSpeechAt !== null
  ) {
    const configuredMaxWaitMs =
      batchMaxWaitSeconds !== undefined
        ? Math.max(500, batchMaxWaitSeconds * 1_000)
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
    const speechWait = Math.min(remainingDebounce, remainingMaxWait);
    waitMs = waitMs !== null ? Math.min(waitMs, speechWait) : speechWait;
  }

  return waitMs;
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
  const useAdaptiveBackoff =
    input.timing?.pollIntervalMs === undefined && input.sleepImpl === undefined;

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

  let fetched: FetchedVisibleEvents | null = null;
  let newEvents: VisibleEvent[] = [];
  let newSpeeches: VisibleEvent[] = [];

  let firstNewEventAt: number | null = null;
  let lastNewEventAt: number | null = null;
  let prevNewCount = 0;

  let firstNewSpeechAt: number | null = null;
  let lastNewSpeechAt: number | null = null;
  let prevSpeechCount = 0;

  let matchedWakeReason: WakeOnCondition | null = null;

  const applyFetchedSnapshot = (
    nextFetched: FetchedVisibleEvents,
  ): FetchedVisibleEvents => {
    fetched = nextFetched;
    newEvents = nextFetched.events.filter((e) => e.seq > input.afterSeq);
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
    return nextFetched;
  };

  const evaluateCurrentWake = (currentNow: number): boolean => {
    if (fetched === null) {
      return false;
    }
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
      return matchedWakeReason !== null;
    }
    if (
      shouldWakeImmediatelyLegacy(newEvents, fetched, timing.minBatchEvents)
    ) {
      return true;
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
        return true;
      }
    }
    return false;
  };

  let wsClosed = false;
  let wsArchived = false;
  let pendingNotify: (() => void) | null = null;
  let hasQueuedSignal = false;
  const signalWake = (): void => {
    if (pendingNotify !== null) {
      const resolve = pendingNotify;
      pendingNotify = null;
      resolve();
    } else {
      hasQueuedSignal = true;
    }
  };
  const waitForPushOrTimeout = async (ms: number): Promise<void> => {
    if (hasQueuedSignal) {
      hasQueuedSignal = false;
      return;
    }
    if (input.sleepImpl !== undefined) {
      let resolved = false;
      await Promise.race([
        new Promise<void>((resolve) => {
          pendingNotify = () => {
            if (!resolved) {
              resolved = true;
              resolve();
            }
          };
        }),
        sleep(ms).then(() => {
          if (!resolved) {
            resolved = true;
            pendingNotify = null;
          }
        }),
      ]);
      return;
    }
    await new Promise<void>((resolve) => {
      let timerId: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        pendingNotify = null;
        resolve();
      };
      pendingNotify = finish;
      timerId = setTimeout(finish, ms);
    });
  };

  let subscription: Awaited<
    ReturnType<NonNullable<MolfApiClient["subscribeVillageEvents"]>>
  > = null;
  if (input.apiClient.subscribeVillageEvents !== undefined) {
    subscription = await input.apiClient.subscribeVillageEvents(
      input.villageId,
      {
        afterSeq: input.afterSeq,
        onFrame: (frame) => {
          if (frame.type === "archived") {
            wsArchived = true;
            signalWake();
            return;
          }
          const prevEvents = fetched?.events ?? [];
          const prevLatestSeq = fetched?.latestSeq ?? input.afterSeq;
          const nextState =
            frame.trustedSystemState ?? fetched?.trustedSystemState;
          if (nextState === undefined) {
            return;
          }
          const mergedEvents = mergeVisibleEvents(
            prevEvents,
            frame.events,
            input.afterSeq,
          );
          fetched = applyFetchedSnapshot({
            latestSeq: Math.max(prevLatestSeq, frame.latestSeq),
            trustedSystemState: nextState,
            events: mergedEvents,
            truncated: fetched?.truncated ?? false,
          });
          signalWake();
        },
        onClose: () => {
          wsClosed = true;
          signalWake();
        },
        onError: () => {
          wsClosed = true;
          signalWake();
        },
      },
    );
  }

  try {
    if (subscription !== null) {
      while (!wsClosed) {
        if (wsArchived) {
          wsArchived = false;
          fetched = applyFetchedSnapshot(
            await fetchIncrementalVisibleEvents(
              input.apiClient,
              input.villageId,
              input.afterSeq,
            ),
          );
        }
        const currentNow = now();
        if (evaluateCurrentWake(currentNow)) {
          break;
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
        let sleepDuration = Math.max(1, deadline - currentNow);
        const batchWait = computeBatchWaitDurationMs({
          wakeOnSet,
          newEventsCount: newEvents.length,
          newSpeechesCount: newSpeeches.length,
          firstNewEventAt,
          lastNewEventAt,
          firstNewSpeechAt,
          lastNewSpeechAt,
          currentNow,
          timing,
          state: fetched?.trustedSystemState ?? null,
          deadlineLeadMs,
          batchMaxWaitSeconds: input.batchMaxWaitSeconds,
        });
        if (batchWait !== null) {
          sleepDuration = Math.min(sleepDuration, batchWait);
        }
        if (input.onProgress !== undefined) {
          const remainingProgress = Math.max(
            1,
            timing.progressIntervalMs - (currentNow - lastProgressAt),
          );
          sleepDuration = Math.min(sleepDuration, remainingProgress);
        }
        await waitForPushOrTimeout(sleepDuration);
      }
    }
  } finally {
    if (subscription !== null) {
      subscription.close();
    }
  }

  if (wsArchived) {
    wsArchived = false;
    fetched = applyFetchedSnapshot(
      await fetchIncrementalVisibleEvents(
        input.apiClient,
        input.villageId,
        input.afterSeq,
      ),
    );
    evaluateCurrentWake(now());
  }

  if (
    (subscription === null || wsClosed) &&
    matchedWakeReason === null &&
    (wakeOnSet !== null || !evaluateCurrentWake(now())) &&
    now() < deadline
  ) {
    if (fetched === null) {
      fetched = applyFetchedSnapshot(
        await fetchIncrementalVisibleEvents(
          input.apiClient,
          input.villageId,
          input.afterSeq,
        ),
      );
    }

    let idlePolls = 0;
    while (true) {
      const currentNow = now();
      if (evaluateCurrentWake(currentNow)) {
        break;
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

      const pollDelay = useAdaptiveBackoff
        ? (ADAPTIVE_POLL_BACKOFF_MS[
            Math.min(idlePolls, ADAPTIVE_POLL_BACKOFF_MS.length - 1)
          ] ?? 5_000)
        : timing.pollIntervalMs;
      let sleepDuration = Math.min(
        pollDelay,
        Math.max(1, deadline - currentNow),
      );
      const batchWait = computeBatchWaitDurationMs({
        wakeOnSet,
        newEventsCount: newEvents.length,
        newSpeechesCount: newSpeeches.length,
        firstNewEventAt,
        lastNewEventAt,
        firstNewSpeechAt,
        lastNewSpeechAt,
        currentNow,
        timing,
        state: fetched?.trustedSystemState ?? null,
        deadlineLeadMs,
        batchMaxWaitSeconds: input.batchMaxWaitSeconds,
      });
      if (batchWait !== null) {
        sleepDuration = Math.min(sleepDuration, batchWait);
      }
      if (input.onProgress !== undefined) {
        const remainingProgress = Math.max(
          1,
          timing.progressIntervalMs - (currentNow - lastProgressAt),
        );
        sleepDuration = Math.min(sleepDuration, remainingProgress);
      }

      await sleep(sleepDuration);

      const beforeSeq = fetched?.latestSeq ?? input.afterSeq;
      fetched = applyFetchedSnapshot(
        await fetchIncrementalVisibleEvents(
          input.apiClient,
          input.villageId,
          fetched ?? input.afterSeq,
        ),
      );
      const afterPollSeq = fetched?.latestSeq ?? beforeSeq;
      idlePolls = afterPollSeq > beforeSeq ? 0 : idlePolls + 1;
    }
  }

  if (fetched === null) {
    fetched = applyFetchedSnapshot(
      await fetchIncrementalVisibleEvents(
        input.apiClient,
        input.villageId,
        input.afterSeq,
      ),
    );
  }
  const finalFetched = fetched;
  const waitedMs = Math.max(0, now() - startTime);
  const woke =
    wakeOnSet !== null ? matchedWakeReason !== null : newEvents.length > 0;
  const fullHistoryFetched =
    woke && includeState && input.afterSeq > 0
      ? await fetchAllVisibleEvents(input.apiClient, input.villageId)
      : null;
  const allEventsForPayload = fullHistoryFetched?.events ?? finalFetched.events;
  const trustedStateForPayload =
    fullHistoryFetched?.trustedSystemState ?? finalFetched.trustedSystemState;

  if (wakeOnSet !== null) {
    const returnedEvents = woke ? newEvents.slice(0, maxEvents) : [];
    const timedOut = !woke;
    const hasMoreEvents = woke ? newEvents.length > maxEvents : false;

    return buildStructuredContextPayload({
      trustedSystemState: trustedStateForPayload,
      allEvents: allEventsForPayload,
      recentEvents: returnedEvents,
      latestSeq: woke ? finalFetched.latestSeq : input.afterSeq,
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
    trustedSystemState: trustedStateForPayload,
    allEvents: allEventsForPayload,
    recentEvents: sliced,
    latestSeq: finalFetched.latestSeq,
    hasMoreEvents,
    timedOut,
    shouldContinueWaiting: timedOut,
    waitedMs,
    includeState,
    knownStateHash: input.knownStateHash,
  });
}
