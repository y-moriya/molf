import { useCallback, useState } from "react";
import type { UpdateVillageSettingsPayload } from "../api";
import type { RoleId } from "../types";
import { validateVillageSettings } from "../village-helpers";

export interface VillageSettingsConfig {
  readonly roleComposition: Readonly<Record<RoleId, number>>;
  readonly dayDurationMs: number;
  readonly voteDurationMs: number;
  readonly nightDurationMs: number;
  readonly openVote: boolean;
}

export interface UseVillageSettingsFormParams {
  readonly initialConfig: VillageSettingsConfig;
  readonly participantCount: number;
  readonly onSave: (payload: UpdateVillageSettingsPayload) => void;
}

export function useVillageSettingsForm(params: UseVillageSettingsFormParams) {
  const { initialConfig, participantCount, onSave } = params;

  const [daySec, setDaySec] = useState(() =>
    Math.round(initialConfig.dayDurationMs / 1000),
  );
  const [voteSec, setVoteSec] = useState(() =>
    Math.round(initialConfig.voteDurationMs / 1000),
  );
  const [nightSec, setNightSec] = useState(() =>
    Math.round(initialConfig.nightDurationMs / 1000),
  );
  const [openVote, setOpenVote] = useState(initialConfig.openVote);
  const [composition, setComposition] = useState<
    Readonly<Record<RoleId, number>>
  >(() => ({ ...initialConfig.roleComposition }));

  const setRoleCount = useCallback((role: RoleId, count: number) => {
    setComposition((prev) => ({
      ...prev,
      [role]: count,
    }));
  }, []);

  const { totalSeats, warning } = validateVillageSettings({
    daySec,
    voteSec,
    nightSec,
    composition,
    participantCount,
  });

  const submitSave = useCallback(() => {
    onSave({
      dayDurationMs: Math.round(daySec) * 1000,
      voteDurationMs: Math.round(voteSec) * 1000,
      nightDurationMs: Math.round(nightSec) * 1000,
      openVote,
      roleComposition: composition,
    });
  }, [daySec, voteSec, nightSec, openVote, composition, onSave]);

  return {
    daySec,
    setDaySec,
    voteSec,
    setVoteSec,
    nightSec,
    setNightSec,
    openVote,
    setOpenVote,
    composition,
    setRoleCount,
    totalSeats,
    warning,
    submitSave,
  };
}
