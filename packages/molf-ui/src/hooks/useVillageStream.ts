import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildVillageWsUrl,
  fetchAllVillageEvents,
  fetchVillageArchive,
  fetchVillageSnapshot,
} from "../api";
import type {
  TrustedSystemState,
  VillageId,
  VisibleEvent,
  WsServerMessage,
} from "../types";

export interface UseVillageStreamResult {
  readonly state: TrustedSystemState | null;
  readonly events: readonly VisibleEvent[];
  readonly userAvatars: Readonly<Record<string, string>>;
  readonly personaNames: Readonly<Record<string, string>>;
  readonly latestSeq: number;
  readonly loading: boolean;
  readonly error: string | null;
  readonly wsStatus: "connecting" | "connected" | "reconnecting" | "closed";
  readonly refreshNow: (options?: { readonly full?: boolean }) => Promise<void>;
}

function isStrictlyAscending(events: readonly VisibleEvent[]): boolean {
  for (let i = 1; i < events.length; i += 1) {
    const prev = events[i - 1];
    const curr = events[i];
    if (prev === undefined || curr === undefined || curr.seq <= prev.seq) {
      return false;
    }
  }
  return true;
}

function mergeEventsBySeq(
  existing: readonly VisibleEvent[],
  incoming: readonly VisibleEvent[],
): readonly VisibleEvent[] {
  if (incoming.length === 0) {
    return existing;
  }
  if (existing.length === 0) {
    return isStrictlyAscending(incoming)
      ? [...incoming]
      : [...incoming].sort((a, b) => a.seq - b.seq);
  }
  const lastExistingSeq = existing[existing.length - 1]?.seq ?? -1;
  if (
    incoming[0] !== undefined &&
    incoming[0].seq > lastExistingSeq &&
    isStrictlyAscending(incoming)
  ) {
    return [...existing, ...incoming];
  }
  const map = new Map<number, VisibleEvent>();
  for (const ev of existing) {
    map.set(ev.seq, ev);
  }
  for (const ev of incoming) {
    map.set(ev.seq, ev);
  }
  return Array.from(map.values()).sort((a, b) => a.seq - b.seq);
}

function shallowEqualRecord(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) {
    return false;
  }
  for (const key of keysA) {
    if (a[key] !== b[key]) {
      return false;
    }
  }
  return true;
}

function mergeRecordShallow(
  prev: Readonly<Record<string, string>>,
  incoming: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  let hasChange = false;
  for (const [key, value] of Object.entries(incoming)) {
    if (prev[key] !== value) {
      hasChange = true;
      break;
    }
  }
  if (!hasChange) {
    return prev;
  }
  const next = { ...prev, ...incoming };
  return shallowEqualRecord(prev, next) ? prev : next;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

export function useVillageStream(
  villageId: VillageId,
  authIdentityKey: string,
  enabled = true,
): UseVillageStreamResult {
  const [state, setState] = useState<TrustedSystemState | null>(null);
  const [events, setEvents] = useState<readonly VisibleEvent[]>([]);
  const [userAvatars, setUserAvatars] = useState<
    Readonly<Record<string, string>>
  >({});
  const [personaNames, setPersonaNames] = useState<
    Readonly<Record<string, string>>
  >({});
  const [latestSeq, setLatestSeq] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<
    "connecting" | "connected" | "reconnecting" | "closed"
  >("connecting");

  const latestSeqRef = useRef(0);
  const archivedDoneRef = useRef(false);
  const archiveRefreshTriggeredRef = useRef(false);
  const epilogueFetchedRef = useRef(false);
  const generationRef = useRef(0);
  latestSeqRef.current = latestSeq;

  const applySnapshotMeta = useCallback(
    (snap: {
      readonly trustedSystemState: TrustedSystemState;
      readonly userAvatars?: Readonly<Record<string, string>> | undefined;
      readonly personaNames?: Readonly<Record<string, string>> | undefined;
      readonly latestSeq: number;
    }) => {
      setState(snap.trustedSystemState);
      if (snap.userAvatars !== undefined) {
        const avatars = snap.userAvatars;
        setUserAvatars((prev) => mergeRecordShallow(prev, avatars));
      }
      if (snap.personaNames !== undefined) {
        const names = snap.personaNames;
        setPersonaNames((prev) => mergeRecordShallow(prev, names));
      }
      setLatestSeq((prev) => Math.max(prev, snap.latestSeq));
      latestSeqRef.current = Math.max(latestSeqRef.current, snap.latestSeq);
    },
    [],
  );

  const refreshNow = useCallback(
    async (options?: {
      readonly full?: boolean;
      readonly signal?: AbortSignal;
    }) => {
      const requestGen = generationRef.current;
      const signal = options?.signal;
      try {
        const afterSeq = options?.full === true ? 0 : latestSeqRef.current;
        const snap = await fetchAllVillageEvents(villageId, afterSeq, {
          stopIfArchived: afterSeq === 0,
          signal,
        });
        if (signal?.aborted || generationRef.current !== requestGen) {
          return;
        }

        applySnapshotMeta(snap);
        setError(null);

        if (afterSeq === 0 && snap.trustedSystemState.status === "archived") {
          archivedDoneRef.current = true;
          archiveRefreshTriggeredRef.current = true;
          epilogueFetchedRef.current = true;
          try {
            const archive = await fetchVillageArchive(villageId);
            if (signal?.aborted || generationRef.current !== requestGen) {
              return;
            }
            setEvents(archive.events);
          } catch {
            if (signal?.aborted || generationRef.current !== requestGen) {
              return;
            }
            setEvents((prev) => mergeEventsBySeq(prev, snap.events));
          }
          return;
        }

        setEvents((prev) => mergeEventsBySeq(prev, snap.events));

        if (snap.trustedSystemState.status === "epilogue") {
          epilogueFetchedRef.current = true;
        }
        if (snap.trustedSystemState.status === "abandoned") {
          archivedDoneRef.current = true;
        }
      } catch (err) {
        if (
          signal?.aborted ||
          isAbortError(err) ||
          generationRef.current !== requestGen
        ) {
          return;
        }
        setError(
          err instanceof Error ? err.message : "村情報の取得に失敗しました",
        );
      } finally {
        if (!signal?.aborted && generationRef.current === requestGen) {
          setLoading(false);
        }
      }
    },
    [villageId, applySnapshotMeta],
  );

  useEffect(() => {
    generationRef.current += 1;
    const effectGen = generationRef.current;
    if (!enabled || authIdentityKey.length === 0) {
      return;
    }
    const abortController = new AbortController();
    let disposed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;
    archivedDoneRef.current = false;
    archiveRefreshTriggeredRef.current = false;
    epilogueFetchedRef.current = false;
    setLoading(true);
    setError(null);
    setEvents([]);
    setUserAvatars({});
    setPersonaNames({});
    setState(null);
    setLatestSeq(0);
    latestSeqRef.current = 0;

    const triggerArchiveRefresh = async () => {
      archivedDoneRef.current = true;
      setWsStatus("closed");
      if (!archiveRefreshTriggeredRef.current) {
        archiveRefreshTriggeredRef.current = true;
        await refreshNow({ full: true, signal: abortController.signal });
      }
    };

    const connectWs = () => {
      if (disposed || archivedDoneRef.current) {
        setWsStatus("closed");
        return;
      }
      setWsStatus((prev) =>
        prev === "connected" || prev === "reconnecting"
          ? "reconnecting"
          : "connecting",
      );
      const url = buildVillageWsUrl(villageId, latestSeqRef.current);
      const ws = new WebSocket(url);
      socket = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        reconnectAttempt = 0;
        setWsStatus("connected");
      };

      ws.onmessage = async (msgEvent) => {
        if (disposed || generationRef.current !== effectGen) {
          return;
        }
        let parsed: WsServerMessage;
        try {
          parsed = JSON.parse(String(msgEvent.data)) as WsServerMessage;
        } catch {
          return;
        }

        if (parsed.type === "archived") {
          await triggerArchiveRefresh();
          return;
        }

        if (parsed.type === "events") {
          const incoming = Array.isArray(parsed.events) ? parsed.events : [];
          if (incoming.length > 0) {
            setEvents((prev) => mergeEventsBySeq(prev, incoming));
          }
          if (parsed.userAvatars !== undefined) {
            const avatars = parsed.userAvatars;
            setUserAvatars((prev) => mergeRecordShallow(prev, avatars));
          }
          if (typeof parsed.latestSeq === "number") {
            const nextSeq = parsed.latestSeq;
            setLatestSeq((prev) => Math.max(prev, nextSeq));
            latestSeqRef.current = Math.max(latestSeqRef.current, nextSeq);
          }
          if (parsed.trustedSystemState !== undefined) {
            setState(parsed.trustedSystemState);
            if (parsed.trustedSystemState.status === "archived") {
              await triggerArchiveRefresh();
            } else if (parsed.trustedSystemState.status === "abandoned") {
              archivedDoneRef.current = true;
              setWsStatus("closed");
              await refreshNow({ full: true, signal: abortController.signal });
            } else if (
              parsed.trustedSystemState.status === "epilogue" &&
              !epilogueFetchedRef.current
            ) {
              epilogueFetchedRef.current = true;
              await refreshNow({ full: true, signal: abortController.signal });
            }
          } else if (incoming.length > 0) {
            try {
              const snap = await fetchVillageSnapshot(
                villageId,
                latestSeqRef.current,
                50,
                abortController.signal,
              );
              if (
                disposed ||
                abortController.signal.aborted ||
                generationRef.current !== effectGen
              ) {
                return;
              }
              applySnapshotMeta(snap);
              if (snap.events.length > 0) {
                setEvents((prev) => mergeEventsBySeq(prev, snap.events));
              }
            } catch {
              // ignore transient snapshot error
            }
          }
        }
      };

      ws.onclose = () => {
        if (disposed || archivedDoneRef.current) {
          setWsStatus("closed");
          return;
        }
        setWsStatus("reconnecting");
        const delayMs = Math.min(1_500 * 2 ** reconnectAttempt, 30_000);
        reconnectAttempt += 1;
        reconnectTimer = window.setTimeout(() => {
          connectWs();
        }, delayMs);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    const reconnectIfDisconnected = () => {
      if (disposed || archivedDoneRef.current) {
        return;
      }
      if (socket === null || socket.readyState === WebSocket.CLOSED) {
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        reconnectAttempt = 0;
        connectWs();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        reconnectIfDisconnected();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", reconnectIfDisconnected);

    void refreshNow({ full: true, signal: abortController.signal }).then(() => {
      if (!disposed && !archivedDoneRef.current) {
        connectWs();
      } else if (!disposed) {
        setWsStatus("closed");
      }
    });

    return () => {
      disposed = true;
      abortController.abort();
      generationRef.current += 1;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", reconnectIfDisconnected);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (socket !== null && socket.readyState <= WebSocket.OPEN) {
        socket.close();
      }
    };
  }, [villageId, authIdentityKey, refreshNow, applySnapshotMeta, enabled]);

  return {
    state,
    events,
    userAvatars,
    personaNames,
    latestSeq,
    loading,
    error,
    wsStatus,
    refreshNow,
  };
}
