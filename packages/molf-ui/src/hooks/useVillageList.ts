import { useCallback, useEffect, useRef, useState } from "react";
import {
  type CreateVillagePayload,
  createVillage,
  fetchVillages,
} from "../api";
import {
  ACTIVE_VILLAGE_STATUSES,
  type RoleId,
  type VillageId,
  type VillageIndexItem,
  type VillageStatus,
} from "../types";
import { DEFAULT_VILLAGE_COMPOSITION } from "../village-helpers";

export type VillageListFilter = "all" | "active" | VillageStatus;

export interface CreateVillageInput {
  readonly name: string;
  readonly roleComposition?: Readonly<Record<RoleId, number>> | undefined;
  readonly openVote?: boolean | undefined;
  readonly dayDurationMs?: number | undefined;
  readonly voteDurationMs?: number | undefined;
  readonly nightDurationMs?: number | undefined;
}

export interface UseVillageListOptions {
  readonly initialFilter?: VillageListFilter | undefined;
}

export function useVillageList(options?: UseVillageListOptions) {
  const [filter, setFilter] = useState<VillageListFilter>(
    options?.initialFilter ?? "active",
  );
  const [villages, setVillages] = useState<readonly VillageIndexItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const loadVillages = useCallback(async (targetFilter: VillageListFilter) => {
    const reqId = requestIdRef.current + 1;
    requestIdRef.current = reqId;
    setLoading(true);
    setError(null);
    try {
      const list = await fetchVillages(
        targetFilter === "all"
          ? undefined
          : targetFilter === "active"
            ? ACTIVE_VILLAGE_STATUSES
            : targetFilter,
      );
      if (requestIdRef.current === reqId) {
        setVillages(list);
      }
    } catch (err) {
      if (requestIdRef.current === reqId) {
        setError(
          err instanceof Error ? err.message : "村一覧の取得に失敗しました",
        );
      }
    } finally {
      if (requestIdRef.current === reqId) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadVillages(filter);
  }, [filter, loadVillages]);

  const reload = useCallback(
    (targetFilter?: VillageListFilter) => loadVillages(targetFilter ?? filter),
    [filter, loadVillages],
  );

  const createNewVillage = useCallback(
    async (
      input: CreateVillageInput,
    ): Promise<{ readonly villageId: VillageId } | null> => {
      const trimmed = input.name.trim();
      if (trimmed.length === 0) {
        setCreateError("村名を入力してください。");
        return null;
      }
      setCreating(true);
      setCreateError(null);
      try {
        const payload: CreateVillagePayload = {
          name: trimmed,
          roleComposition: input.roleComposition ?? {
            ...DEFAULT_VILLAGE_COMPOSITION,
          },
          ...(input.openVote !== undefined ? { openVote: input.openVote } : {}),
          ...(input.dayDurationMs !== undefined
            ? { dayDurationMs: input.dayDurationMs }
            : {}),
          ...(input.voteDurationMs !== undefined
            ? { voteDurationMs: input.voteDurationMs }
            : {}),
          ...(input.nightDurationMs !== undefined
            ? { nightDurationMs: input.nightDurationMs }
            : {}),
        };
        return await createVillage(payload);
      } catch (err) {
        setCreateError(
          err instanceof Error ? err.message : "村の作成に失敗しました",
        );
        return null;
      } finally {
        setCreating(false);
      }
    },
    [],
  );

  return {
    filter,
    setFilter,
    villages,
    loading,
    error,
    reload,
    creating,
    createError,
    setCreateError,
    createNewVillage,
  };
}
