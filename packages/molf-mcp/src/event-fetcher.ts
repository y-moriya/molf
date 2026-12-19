import type { TrustedSystemState, VillageId, VisibleEvent } from "@molf/engine";
import type { MolfApiClient } from "./api-client";

export interface FetchedVisibleEvents {
  readonly latestSeq: number;
  readonly trustedSystemState: TrustedSystemState;
  readonly events: readonly VisibleEvent[];
  readonly truncated: boolean;
}

interface FetchVisibleEventsPagedOptions {
  readonly apiClient: MolfApiClient;
  readonly villageId: VillageId;
  readonly afterSeq: number;
  readonly maxPages: number;
  readonly baseEvents: readonly VisibleEvent[];
  readonly initialLatestSeq: number;
  readonly initialTrustedSystemState: TrustedSystemState | null;
  readonly initialTruncated: boolean;
  readonly filterAfterSeq: boolean;
  readonly keepEmptyPageTruncated: boolean;
}

async function fetchVisibleEventsPaged(
  options: FetchVisibleEventsPagedOptions,
): Promise<{
  readonly latestSeq: number;
  readonly trustedSystemState: TrustedSystemState | null;
  readonly events: readonly VisibleEvent[];
  readonly truncated: boolean;
}> {
  const safeMaxPages = Math.max(1, options.maxPages);
  let cursor = options.afterSeq;
  let latestSeq = options.initialLatestSeq;
  let trustedSystemState = options.initialTrustedSystemState;
  const appended: VisibleEvent[] = [];
  let truncated = options.initialTruncated;

  for (let pageIndex = 0; pageIndex < safeMaxPages; pageIndex += 1) {
    const page = await options.apiClient.getEvents(options.villageId, {
      afterSeq: cursor,
      limit: 500,
    });
    latestSeq = Math.max(latestSeq, page.latestSeq);
    trustedSystemState = page.trustedSystemState;

    for (const event of page.events) {
      if (!options.filterAfterSeq || event.seq > options.afterSeq) {
        appended.push(event);
      }
    }

    const lastEvent = page.events[page.events.length - 1];
    const nextCursor =
      typeof page.nextAfterSeq === "number"
        ? page.nextAfterSeq
        : lastEvent?.seq;

    if (!page.hasMoreEvents) {
      truncated =
        page.events.length === 0 && !options.keepEmptyPageTruncated
          ? options.initialTruncated
          : false;
      break;
    }

    const cursorAdvanced = nextCursor !== undefined && nextCursor > cursor;
    if (!cursorAdvanced) {
      truncated = true;
      break;
    }

    cursor = nextCursor;
    if (pageIndex === safeMaxPages - 1) {
      truncated = true;
    }
  }

  return {
    latestSeq,
    trustedSystemState,
    events:
      appended.length === 0
        ? options.baseEvents
        : options.baseEvents.length === 0
          ? appended
          : [...options.baseEvents, ...appended],
    truncated,
  };
}

export async function fetchAllVisibleEvents(
  apiClient: MolfApiClient,
  villageId: VillageId,
  maxPages = 20,
): Promise<FetchedVisibleEvents> {
  const result = await fetchVisibleEventsPaged({
    apiClient,
    villageId,
    afterSeq: 0,
    maxPages,
    baseEvents: [],
    initialLatestSeq: 0,
    initialTrustedSystemState: null,
    initialTruncated: false,
    filterAfterSeq: false,
    keepEmptyPageTruncated: true,
  });

  if (result.trustedSystemState === null) {
    const snapshot = await apiClient.getSnapshot(villageId, {
      afterSeq: 0,
      limit: 50,
    });
    return {
      latestSeq: snapshot.latestSeq,
      trustedSystemState: snapshot.trustedSystemState,
      events:
        result.events.length === 0
          ? snapshot.events
          : [...result.events, ...snapshot.events],
      truncated: result.truncated,
    };
  }

  return {
    latestSeq: result.latestSeq,
    trustedSystemState: result.trustedSystemState,
    events: result.events,
    truncated: result.truncated,
  };
}

export async function fetchIncrementalVisibleEvents(
  apiClient: MolfApiClient,
  villageId: VillageId,
  previous: FetchedVisibleEvents | number,
  maxPages = 20,
): Promise<FetchedVisibleEvents> {
  const isInitial = typeof previous === "number";
  const afterSeq = isInitial ? previous : previous.latestSeq;
  const result = await fetchVisibleEventsPaged({
    apiClient,
    villageId,
    afterSeq,
    maxPages,
    baseEvents: isInitial ? [] : previous.events,
    initialLatestSeq: afterSeq,
    initialTrustedSystemState: isInitial ? null : previous.trustedSystemState,
    initialTruncated: isInitial ? false : previous.truncated,
    filterAfterSeq: true,
    keepEmptyPageTruncated: false,
  });

  if (result.trustedSystemState === null) {
    throw new Error("getEvents did not return trustedSystemState");
  }

  return {
    latestSeq: result.latestSeq,
    trustedSystemState: result.trustedSystemState,
    events: result.events,
    truncated: result.truncated,
  };
}
