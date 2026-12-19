import { parsePlayerId } from "@molf/engine";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  archiveVillage,
  castVote,
  joinVillage,
  leaveVillage,
  postSpeech,
  startVillage,
  submitNightAction,
  type UpdateVillageSettingsPayload,
  updateVillageSettings,
} from "../api";
import {
  buildPlayerNameMap,
  CHANNEL_LABELS,
  deriveActionGuide,
  NIGHT_ACTION_LABELS,
} from "../format";
import {
  type AuthUser,
  isArchiveAdminUser,
  type PlayerId,
  type RoleId,
  type SpeechChannel,
  type VillageId,
} from "../types";
import {
  buildPlayerVisualsMap,
  getPlayerVisuals,
  selectNightActionTargets,
  selectVoteTargets,
} from "../village-helpers";
import { useVillageStream } from "./useVillageStream";

export interface UseVillageRoomControllerOptions {
  readonly villageId: VillageId;
  readonly user: AuthUser | null;
  readonly initialVoteTarget?: string | undefined;
  readonly channelLabels?: Readonly<Record<SpeechChannel, string>> | undefined;
  readonly onNotify?:
    | ((message: string, kind: "success" | "error") => void)
    | undefined;
  readonly onVoteSuccess?: ((targetId: PlayerId) => void) | undefined;
  readonly onBeforeMutation?:
    | ((kind: "speech" | "vote" | "night") => void)
    | undefined;
  readonly onSpeechError?: (() => void) | undefined;
}

export function useVillageRoomController(
  options: UseVillageRoomControllerOptions,
) {
  const {
    villageId,
    user,
    initialVoteTarget = "",
    channelLabels = CHANNEL_LABELS,
    onNotify,
    onVoteSuccess,
    onBeforeMutation,
    onSpeechError,
  } = options;

  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const onVoteSuccessRef = useRef(onVoteSuccess);
  onVoteSuccessRef.current = onVoteSuccess;
  const onBeforeMutationRef = useRef(onBeforeMutation);
  onBeforeMutationRef.current = onBeforeMutation;
  const onSpeechErrorRef = useRef(onSpeechError);
  onSpeechErrorRef.current = onSpeechError;
  const channelLabelsRef = useRef(channelLabels);
  channelLabelsRef.current = channelLabels;

  const stream = useVillageStream(villageId, user?.userId ?? "guest");
  const { state, events, userAvatars, refreshNow } = stream;

  const isArchiveAdmin = isArchiveAdminUser(user);
  const isCreator = user !== null && state?.creatorUserId === user.userId;

  const guide = useMemo(
    () => deriveActionGuide(state, user !== null, isArchiveAdmin),
    [state, user, isArchiveAdmin],
  );

  const players = state?.players ?? null;
  const selfPlayerId = state?.you.playerId ?? null;
  const selfAvatarUrl = user?.avatarUrl ?? null;

  const playersRef = useRef(players);
  playersRef.current = players;
  const playerNameSignature =
    players === null
      ? ""
      : players
          .map(
            (p) =>
              `${p.playerId.length}:${p.playerId}:${p.displayName.length}:${p.displayName}`,
          )
          .join("|");
  const playerNameMapRef = useRef<{
    sig: string;
    map: ReadonlyMap<PlayerId, string>;
  }>({ sig: "", map: new Map() });
  if (playerNameMapRef.current.sig !== playerNameSignature) {
    playerNameMapRef.current = {
      sig: playerNameSignature,
      map: buildPlayerNameMap(players),
    };
  }
  const playerNameMap = playerNameMapRef.current.map;

  const playerVisualsMap = useMemo(
    () =>
      buildPlayerVisualsMap(players, selfPlayerId, userAvatars, selfAvatarUrl),
    [players, selfPlayerId, userAvatars, selfAvatarUrl],
  );

  const resolvePlayerVisuals = useCallback(
    (playerId: PlayerId | undefined) =>
      getPlayerVisuals(playerVisualsMap, playerId),
    [playerVisualsMap],
  );

  const [speechChannel, setSpeechChannel] = useState<SpeechChannel>("public");
  const [speechContent, setSpeechContent] = useState("");
  const speechContentRef = useRef(speechContent);
  speechContentRef.current = speechContent;
  const [sendingSpeech, setSendingSpeech] = useState(false);

  const [selectedVoteTarget, setSelectedVoteTarget] =
    useState<string>(initialVoteTarget);
  const [selectedNightTarget, setSelectedNightTarget] = useState<string>("");

  const [busyAction, setBusyAction] = useState(false);
  const busyRef = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const lastPhaseKeyRef = useRef<string>("");

  const phaseKey = `${state?.status ?? ""}:${state?.dayNumber ?? 0}:${state?.phase ?? ""}`;
  useEffect(() => {
    const defaultChannel = guide.allowedChannels[0];
    if (defaultChannel === undefined) {
      return;
    }
    if (phaseKey !== lastPhaseKeyRef.current) {
      lastPhaseKeyRef.current = phaseKey;
      setSpeechChannel(defaultChannel);
      return;
    }
    if (!guide.allowedChannels.includes(speechChannel)) {
      setSpeechChannel(defaultChannel);
    }
  }, [phaseKey, guide.allowedChannels, speechChannel]);

  const aliveVoteTargets = useMemo(() => selectVoteTargets(state), [state]);
  const nightActionTargets = useMemo(
    () => selectNightActionTargets(state, guide.nightActionKind),
    [state, guide.nightActionKind],
  );

  useEffect(() => {
    if (
      aliveVoteTargets.length > 0 &&
      !aliveVoteTargets.some((p) => p.playerId === selectedVoteTarget)
    ) {
      setSelectedVoteTarget(aliveVoteTargets[0]?.playerId ?? "");
    }
  }, [aliveVoteTargets, selectedVoteTarget]);

  useEffect(() => {
    if (nightActionTargets.length === 0) {
      if (selectedNightTarget !== "") {
        setSelectedNightTarget("");
      }
      return;
    }
    if (!nightActionTargets.some((p) => p.playerId === selectedNightTarget)) {
      setSelectedNightTarget(nightActionTargets[0]?.playerId ?? "");
    }
  }, [nightActionTargets, selectedNightTarget]);

  const notifySuccess = useCallback((msg: string) => {
    setActionError(null);
    setActionSuccess(msg);
    onNotifyRef.current?.(msg, "success");
  }, []);

  const notifyError = useCallback((msg: string) => {
    setActionSuccess(null);
    setActionError(msg);
    onNotifyRef.current?.(msg, "error");
  }, []);

  const runBusyMutation = useCallback(
    async (
      action: () => Promise<void>,
      successMessage: string,
      fallbackError: string,
    ): Promise<boolean> => {
      if (busyRef.current) {
        return false;
      }
      busyRef.current = true;
      setBusyAction(true);
      setActionError(null);
      setActionSuccess(null);
      try {
        await action();
        notifySuccess(successMessage);
        return true;
      } catch (err) {
        notifyError(err instanceof Error ? err.message : fallbackError);
        return false;
      } finally {
        busyRef.current = false;
        setBusyAction(false);
      }
    },
    [notifySuccess, notifyError],
  );

  const join = useCallback(
    async (displayName: string, hopeRole?: RoleId): Promise<boolean> => {
      const trimmed = displayName.trim();
      if (trimmed.length === 0) {
        notifyError("参加時の表示名を入力してください。");
        return false;
      }
      return runBusyMutation(
        async () => {
          await joinVillage(villageId, trimmed, hopeRole);
          await refreshNow();
        },
        "村へ参加しました。",
        "参加に失敗しました",
      );
    },
    [villageId, refreshNow, runBusyMutation, notifyError],
  );

  const leave = useCallback(
    () =>
      runBusyMutation(
        async () => {
          await leaveVillage(villageId);
          await refreshNow();
        },
        "村から退出しました。",
        "退出に失敗しました",
      ),
    [villageId, refreshNow, runBusyMutation],
  );

  const start = useCallback(
    () =>
      runBusyMutation(
        async () => {
          await startVillage(villageId);
          await refreshNow();
        },
        "ゲームを開始しました。",
        "開始に失敗しました（定員を確認してください）",
      ),
    [villageId, refreshNow, runBusyMutation],
  );

  const updateSettings = useCallback(
    (payload: UpdateVillageSettingsPayload) =>
      runBusyMutation(
        async () => {
          await updateVillageSettings(villageId, payload);
          await refreshNow();
        },
        "村の設定を変更しました。",
        "設定の変更に失敗しました",
      ),
    [villageId, refreshNow, runBusyMutation],
  );

  const archive = useCallback(async (): Promise<boolean> => {
    if (
      !window.confirm(
        "この村をアーカイブしますか？アーカイブ後は読み取り専用になります。",
      )
    ) {
      return false;
    }
    return runBusyMutation(
      async () => {
        await archiveVillage(villageId);
        await refreshNow({ full: true });
      },
      "村をアーカイブしました。",
      "アーカイブに失敗しました",
    );
  }, [villageId, refreshNow, runBusyMutation]);

  const submitSpeech = useCallback(
    async (overrideContent?: string): Promise<boolean> => {
      const content =
        overrideContent !== undefined
          ? overrideContent
          : speechContentRef.current;
      const trimmed = content.trim();
      if (trimmed.length === 0) {
        notifyError("発言内容を入力してください。");
        return false;
      }
      if (trimmed.length > 300) {
        notifyError("発言は300文字までです。");
        return false;
      }
      setSendingSpeech(true);
      setActionError(null);
      setActionSuccess(null);
      try {
        onBeforeMutationRef.current?.("speech");
        await postSpeech(villageId, speechChannel, trimmed);
        if (overrideContent === undefined) {
          setSpeechContent("");
        }
        await refreshNow();
        notifySuccess(
          `${channelLabelsRef.current[speechChannel]}を送信しました。`,
        );
        return true;
      } catch (err) {
        onSpeechErrorRef.current?.();
        notifyError(
          err instanceof Error ? err.message : "発言の送信に失敗しました",
        );
        return false;
      } finally {
        setSendingSpeech(false);
      }
    },
    [villageId, speechChannel, refreshNow, notifySuccess, notifyError],
  );

  const submitVote = useCallback(async (): Promise<boolean> => {
    const targetPlayer = aliveVoteTargets.find(
      (p) => p.playerId === selectedVoteTarget,
    );
    const targetId =
      targetPlayer?.playerId ?? parsePlayerId(selectedVoteTarget);
    if (targetId === null) {
      notifyError("投票先を選択してください。");
      return false;
    }
    const targetName = targetPlayer?.displayName ?? "";
    return runBusyMutation(
      async () => {
        onBeforeMutationRef.current?.("vote");
        await castVote(villageId, targetId);
        onVoteSuccessRef.current?.(targetId);
        await refreshNow();
      },
      `投票をセットしました：${targetName}`,
      "投票の送信に失敗しました",
    );
  }, [
    selectedVoteTarget,
    aliveVoteTargets,
    villageId,
    refreshNow,
    runBusyMutation,
    notifyError,
  ]);

  const submitNight = useCallback(async (): Promise<boolean> => {
    const actionKind = guide.nightActionKind;
    const targetPlayer = nightActionTargets.find(
      (p) => p.playerId === selectedNightTarget,
    );
    const targetId =
      targetPlayer?.playerId ?? parsePlayerId(selectedNightTarget);
    if (actionKind === null || targetId === null) {
      notifyError("対象プレイヤーを選択してください。");
      return false;
    }
    const targetName = targetPlayer?.displayName ?? "";
    return runBusyMutation(
      async () => {
        onBeforeMutationRef.current?.("night");
        await submitNightAction(villageId, actionKind, targetId);
        await refreshNow();
      },
      `${NIGHT_ACTION_LABELS[actionKind]}をセットしました：${targetName}`,
      "夜行動の送信に失敗しました",
    );
  }, [
    guide.nightActionKind,
    selectedNightTarget,
    nightActionTargets,
    villageId,
    refreshNow,
    runBusyMutation,
    notifyError,
  ]);

  return {
    ...stream,
    state,
    events,
    isArchiveAdmin,
    isCreator,
    guide,
    players,
    selfPlayerId,
    playerNameMap,
    playerVisualsMap,
    resolvePlayerVisuals,
    speechChannel,
    setSpeechChannel,
    speechContent,
    setSpeechContent,
    sendingSpeech,
    aliveVoteTargets,
    selectedVoteTarget,
    setSelectedVoteTarget,
    nightActionTargets,
    selectedNightTarget,
    setSelectedNightTarget,
    busyAction,
    actionError,
    actionSuccess,
    join,
    leave,
    start,
    updateSettings,
    archive,
    submitSpeech,
    submitVote,
    submitNight,
  };
}
