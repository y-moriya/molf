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

function mergeEventsBySeq(
  existing: readonly VisibleEvent[],
  incoming: readonly VisibleEvent[],
): readonly VisibleEvent[] {
  if (incoming.length === 0) {
    return existing;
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
  const epilogueFetchedRef = useRef(false);
  latestSeqRef.current = latestSeq;

  const refreshNow = useCallback(
    async (options?: { readonly full?: boolean }) => {
      try {
        const afterSeq = options?.full === true ? 0 : latestSeqRef.current;
        const snap = await fetchAllVillageEvents(villageId, afterSeq);
        setState(snap.trustedSystemState);
        setEvents((prev) => mergeEventsBySeq(prev, snap.events));
        if (snap.userAvatars !== undefined) {
          setUserAvatars((prev) => ({ ...prev, ...snap.userAvatars }));
        }
        if (snap.personaNames !== undefined) {
          setPersonaNames((prev) => ({ ...prev, ...snap.personaNames }));
        }
        setLatestSeq((prev) => Math.max(prev, snap.latestSeq));
        latestSeqRef.current = Math.max(latestSeqRef.current, snap.latestSeq);
        setError(null);

        if (snap.trustedSystemState.status === "epilogue") {
          epilogueFetchedRef.current = true;
        }
        if (
          snap.trustedSystemState.status === "archived" ||
          snap.trustedSystemState.status === "abandoned"
        ) {
          archivedDoneRef.current = true;
          if (snap.trustedSystemState.status === "archived") {
            epilogueFetchedRef.current = true;
            try {
              const archive = await fetchVillageArchive(villageId);
              setEvents(archive.events);
            } catch {}
          }
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "村情報の取得に失敗しました",
        );
      } finally {
        setLoading(false);
      }
    },
    [villageId],
  );

  useEffect(() => {
    if (!enabled || authIdentityKey.length === 0) {
      return;
    }
    let disposed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;
    archivedDoneRef.current = false;
    epilogueFetchedRef.current = false;
    setLoading(true);
    setError(null);
    setEvents([]);
    setUserAvatars({});
    setPersonaNames({});
    setState(null);
    setLatestSeq(0);
    latestSeqRef.current = 0;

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
        if (disposed) {
          return;
        }
        let parsed: WsServerMessage;
        try {
          parsed = JSON.parse(String(msgEvent.data)) as WsServerMessage;
        } catch {
          return;
        }

        if (parsed.type === "archived") {
          archivedDoneRef.current = true;
          setWsStatus("closed");
          await refreshNow({ full: true });
          return;
        }

        if (parsed.type === "events") {
          const incoming = Array.isArray(parsed.events) ? parsed.events : [];
          if (incoming.length > 0) {
            setEvents((prev) => mergeEventsBySeq(prev, incoming));
          }
          if (parsed.userAvatars !== undefined) {
            const avatars = parsed.userAvatars;
            setUserAvatars((prev) => ({ ...prev, ...avatars }));
          }
          if (typeof parsed.latestSeq === "number") {
            const nextSeq = parsed.latestSeq;
            setLatestSeq((prev) => Math.max(prev, nextSeq));
            latestSeqRef.current = Math.max(latestSeqRef.current, nextSeq);
          }
          if (parsed.trustedSystemState !== undefined) {
            setState(parsed.trustedSystemState);
            if (
              parsed.trustedSystemState.status === "archived" ||
              parsed.trustedSystemState.status === "abandoned"
            ) {
              archivedDoneRef.current = true;
              await refreshNow({ full: true });
            } else if (
              parsed.trustedSystemState.status === "epilogue" &&
              !epilogueFetchedRef.current
            ) {
              epilogueFetchedRef.current = true;
              await refreshNow({ full: true });
            }
          } else if (incoming.length > 0) {
            try {
              const snap = await fetchVillageSnapshot(
                villageId,
                latestSeqRef.current,
                50,
              );
              setState(snap.trustedSystemState);
              if (snap.userAvatars !== undefined) {
                setUserAvatars((prev) => ({ ...prev, ...snap.userAvatars }));
              }
              if (snap.personaNames !== undefined) {
                setPersonaNames((prev) => ({ ...prev, ...snap.personaNames }));
              }
              if (snap.events.length > 0) {
                setEvents((prev) => mergeEventsBySeq(prev, snap.events));
              }
              setLatestSeq((prev) => Math.max(prev, snap.latestSeq));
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

    void refreshNow({ full: true }).then(() => {
      if (!disposed && !archivedDoneRef.current) {
        connectWs();
      } else {
        setWsStatus("closed");
      }
    });

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (socket !== null && socket.readyState <= WebSocket.OPEN) {
        socket.close();
      }
    };
  }, [villageId, authIdentityKey, refreshNow, enabled]);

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
