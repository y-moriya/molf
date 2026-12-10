import { useEffect, useId, useMemo, useRef, useState } from "react";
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
  CHANNEL_LABELS,
  deriveActionGuide,
  formatPersonaName,
  formatPhaseBannerTitle,
  formatPlayerNameWithId,
  formatRemainingTime,
  formatRoleLabel,
  formatSpeciesLabel,
  formatVillageSettings,
  formatVisibleEvent,
  NIGHT_ACTION_LABELS,
  ROLE_LABELS,
} from "../format";
import { useVillageStream } from "../hooks/useVillageStream";
import {
  ARCHIVE_ADMIN_DISCORD_USER_ID,
  type AuthUser,
  type ParticipantKind,
  type PlayerId,
  type RoleId,
  type SpeechChannel,
  type VillageId,
} from "../types";
import { Avatar } from "./Avatar";
import { RunnerNotice } from "./RunnerNotice";

interface VillageRoomPageProps {
  readonly villageId: VillageId;
  readonly user: AuthUser | null;
  readonly onBackToList: () => void;
}

const WS_STATUS_LABEL: Readonly<
  Record<"connecting" | "connected" | "reconnecting" | "closed", string>
> = {
  connecting: "接続中",
  connected: "リアルタイム接続中",
  reconnecting: "再接続中",
  closed: "アーカイブ/閲覧",
};

const ROLE_EDITOR_ORDER: readonly RoleId[] = [
  "villager",
  "werewolf",
  "seer",
  "medium",
  "bodyguard",
  "madman",
];

interface VillageSettingsEditorProps {
  readonly initialConfig: {
    readonly roleComposition: Readonly<Record<RoleId, number>>;
    readonly dayDurationMs: number;
    readonly voteDurationMs: number;
    readonly nightDurationMs: number;
    readonly openVote: boolean;
  };
  readonly participantCount: number;
  readonly busy: boolean;
  readonly onSave: (payload: UpdateVillageSettingsPayload) => void;
}

function VillageSettingsEditor(props: VillageSettingsEditorProps) {
  const { initialConfig, participantCount, busy, onSave } = props;
  const [daySec, setDaySec] = useState(
    Math.round(initialConfig.dayDurationMs / 1000),
  );
  const [voteSec, setVoteSec] = useState(
    Math.round(initialConfig.voteDurationMs / 1000),
  );
  const [nightSec, setNightSec] = useState(
    Math.round(initialConfig.nightDurationMs / 1000),
  );
  const [openVote, setOpenVote] = useState(initialConfig.openVote);
  const [composition, setComposition] = useState<
    Readonly<Record<RoleId, number>>
  >({ ...initialConfig.roleComposition });

  const totalSeats = ROLE_EDITOR_ORDER.reduce(
    (sum, role) => sum + (composition[role] ?? 0),
    0,
  );
  const warning = (() => {
    if (!(daySec >= 1) || !(voteSec >= 1) || !(nightSec >= 1)) {
      return "時間は1秒以上で入力してください。";
    }
    if (composition.werewolf < 1) {
      return "人狼は1人以上必要です。";
    }
    if (composition.villager < 1) {
      return "村人は1人以上必要です。";
    }
    if (totalSeats < 2 * composition.werewolf + 2) {
      return `合計は人狼の2倍+2（${2 * composition.werewolf + 2}名）以上必要です。`;
    }
    if (totalSeats < participantCount) {
      return `現在の参加者（${participantCount}名）より少ない配役には設定できません。`;
    }
    return null;
  })();

  return (
    <div className="village-settings-editor">
      <div className="field">
        <label htmlFor="vse-day">昼（議論）の時間（秒）</label>
        <input
          id="vse-day"
          type="number"
          min={1}
          value={daySec}
          onChange={(e) => setDaySec(Number(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor="vse-vote">投票の時間（秒）</label>
        <input
          id="vse-vote"
          type="number"
          min={1}
          value={voteSec}
          onChange={(e) => setVoteSec(Number(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor="vse-night">夜の時間（秒）</label>
        <input
          id="vse-night"
          type="number"
          min={1}
          value={nightSec}
          onChange={(e) => setNightSec(Number(e.target.value))}
        />
      </div>
      <label className="field field--inline">
        <input
          type="checkbox"
          checked={openVote}
          onChange={(e) => setOpenVote(e.target.checked)}
        />
        <span>投票を公開する</span>
      </label>
      <h3 className="village-settings__subhead">
        配役構成（合計 {totalSeats}名）
      </h3>
      <div className="village-settings-editor__roles">
        {ROLE_EDITOR_ORDER.map((role) => (
          <div className="field" key={role}>
            <label htmlFor={`vse-role-${role}`}>{ROLE_LABELS[role]}</label>
            <input
              id={`vse-role-${role}`}
              type="number"
              min={0}
              value={composition[role] ?? 0}
              onChange={(e) =>
                setComposition((prev) => ({
                  ...prev,
                  [role]: Number(e.target.value),
                }))
              }
            />
          </div>
        ))}
      </div>
      {warning !== null && (
        <p className="field-warning" role="alert">
          {warning}
        </p>
      )}
      <div className="button-row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || warning !== null}
          onClick={() =>
            onSave({
              dayDurationMs: Math.round(daySec) * 1000,
              voteDurationMs: Math.round(voteSec) * 1000,
              nightDurationMs: Math.round(nightSec) * 1000,
              openVote,
              roleComposition: composition,
            })
          }
        >
          設定を変更する
        </button>
      </div>
    </div>
  );
}

export function VillageRoomPage(props: VillageRoomPageProps) {
  const { villageId, user, onBackToList } = props;
  const {
    state,
    events,
    userAvatars,
    personaNames,
    loading,
    error,
    wsStatus,
    refreshNow,
  } = useVillageStream(villageId, user?.userId ?? "guest");

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Recruiting state
  const [joinName, setJoinName] = useState(user?.displayName ?? "");
  const [hopeRole, setHopeRole] = useState<"" | RoleId>("");
  const [busyAction, setBusyAction] = useState(false);

  // Speech state
  const [speechChannel, setSpeechChannel] = useState<SpeechChannel>("public");
  const [speechContent, setSpeechContent] = useState("");
  const [sendingSpeech, setSendingSpeech] = useState(false);

  // Vote / Night action state
  const [selectedVoteTarget, setSelectedVoteTarget] = useState<string>("");
  const [selectedNightTarget, setSelectedNightTarget] = useState<string>("");

  // Replay mode (post-game full log replay)
  const [replayMode, setReplayMode] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [channelFilter, setChannelFilter] = useState<"all" | SpeechChannel>(
    "all",
  );

  // Scroll tracking inside timeline container
  const timelineListRef = useRef<HTMLOListElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const forceScrollRef = useRef(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const lastPhaseKeyRef = useRef<string>("");

  const joinInputId = useId();
  const hopeRoleId = useId();
  const speechInputId = useId();
  const speechChannelId = useId();
  const voteSelectId = useId();
  const nightSelectId = useId();

  useEffect(() => {
    if (user !== null && joinName.trim().length === 0) {
      setJoinName(user.displayName);
    }
  }, [user, joinName]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const guide = useMemo(
    () =>
      deriveActionGuide(
        state,
        user !== null,
        user?.discordUserId === ARCHIVE_ADMIN_DISCORD_USER_ID,
      ),
    [state, user],
  );

  const villageSettings = useMemo(
    () => (state !== null ? formatVillageSettings(state) : null),
    [state],
  );

  // Reset speech channel whenever the phase/day/status transitions (e.g., night -> day resets to public)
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

  const isEnded = state?.status === "epilogue" || state?.status === "archived";

  useEffect(() => {
    if (!replayMode) {
      setReplayIndex(events.length);
    }
  }, [events.length, replayMode]);

  useEffect(() => {
    if (!replayMode || !replayPlaying) {
      return;
    }
    if (replayIndex >= events.length) {
      setReplayPlaying(false);
      return;
    }
    const id = window.setTimeout(() => {
      setReplayIndex((prev) => Math.min(events.length, prev + 1));
    }, 450);
    return () => window.clearTimeout(id);
  }, [replayMode, replayPlaying, replayIndex, events.length]);

  const displayedEvents = useMemo(() => {
    const sliced = replayMode ? events.slice(0, replayIndex) : events;
    const formatted = sliced.map((ev) => formatVisibleEvent(ev, state));
    if (channelFilter === "all") {
      return formatted;
    }
    return formatted.filter(
      (item) => item.category === "speech" && item.channel === channelFilter,
    );
  }, [events, replayMode, replayIndex, state, channelFilter]);

  useEffect(() => {
    const el = timelineListRef.current;
    if (el === null || replayMode || displayedEvents.length === 0) {
      return;
    }
    if (forceScrollRef.current || shouldAutoScrollRef.current) {
      el.scrollTop = el.scrollHeight;
      forceScrollRef.current = false;
      shouldAutoScrollRef.current = true;
      setShowJumpToLatest(false);
    } else {
      setShowJumpToLatest(true);
    }
  }, [displayedEvents.length, replayMode]);

  const handleTimelineScroll = () => {
    const el = timelineListRef.current;
    if (el === null) {
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom < 64;
    shouldAutoScrollRef.current = atBottom;
    if (atBottom && showJumpToLatest) {
      setShowJumpToLatest(false);
    }
  };

  const jumpToLatest = () => {
    const el = timelineListRef.current;
    if (el !== null) {
      el.scrollTop = el.scrollHeight;
    }
    shouldAutoScrollRef.current = true;
    setShowJumpToLatest(false);
  };

  const resolvePlayerVisuals = (
    playerId: PlayerId | undefined,
  ): {
    readonly avatarUrl: string | null;
    readonly participantKind: ParticipantKind | null;
  } => {
    if (state === null || playerId === undefined) {
      return { avatarUrl: null, participantKind: null };
    }
    const player = state.players.find((p) => p.playerId === playerId);
    if (player === undefined) {
      return { avatarUrl: null, participantKind: null };
    }
    const isSelf = player.playerId === state.you.playerId;
    const disclosedUserAvatar =
      userAvatars[player.playerId] ??
      (player.userId !== null ? (userAvatars[player.userId] ?? null) : null);
    const avatarUrl =
      disclosedUserAvatar ?? (isSelf ? (user?.avatarUrl ?? null) : null);
    const participantKind =
      player.participantKind !== null ? player.participantKind : null;
    return { avatarUrl, participantKind };
  };

  const aliveVoteTargets = useMemo(() => {
    if (state === null) {
      return [];
    }
    return state.players.filter(
      (p) => p.alive && p.playerId !== state.you.playerId,
    );
  }, [state]);

  const nightActionTargets = useMemo(() => {
    if (state === null || guide.nightActionKind === null) {
      return [];
    }
    const wolfMates = new Set(state.you.wolfMateIds);
    return state.players.filter((p) => {
      if (!p.alive || p.playerId === state.you.playerId) {
        return false;
      }
      if (guide.nightActionKind === "attack" && wolfMates.has(p.playerId)) {
        return false;
      }
      return true;
    });
  }, [state, guide.nightActionKind]);

  useEffect(() => {
    if (
      aliveVoteTargets.length > 0 &&
      !aliveVoteTargets.some((p) => p.playerId === selectedVoteTarget)
    ) {
      setSelectedVoteTarget(aliveVoteTargets[0]?.playerId ?? "");
    }
  }, [aliveVoteTargets, selectedVoteTarget]);

  useEffect(() => {
    if (
      nightActionTargets.length > 0 &&
      !nightActionTargets.some((p) => p.playerId === selectedNightTarget)
    ) {
      setSelectedNightTarget(nightActionTargets[0]?.playerId ?? "");
    }
  }, [nightActionTargets, selectedNightTarget]);

  const handleJoin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = joinName.trim();
    if (trimmed.length === 0) {
      setActionError("参加時の表示名を入力してください。");
      return;
    }
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await joinVillage(
        villageId,
        trimmed,
        hopeRole === "" ? undefined : hopeRole,
      );
      setActionSuccess("村へ参加しました。");
      await refreshNow();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "参加に失敗しました");
    } finally {
      setBusyAction(false);
    }
  };

  const handleLeave = async () => {
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await leaveVillage(villageId);
      setActionSuccess("村から退出しました。");
      await refreshNow();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "退出に失敗しました");
    } finally {
      setBusyAction(false);
    }
  };

  const handleStart = async () => {
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await startVillage(villageId);
      setActionSuccess("ゲームを開始しました。");
      await refreshNow();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "開始に失敗しました（定員を確認してください）",
      );
    } finally {
      setBusyAction(false);
    }
  };

  const isCreator = user !== null && state?.creatorUserId === user.userId;

  const handleUpdateSettings = async (
    payload: UpdateVillageSettingsPayload,
  ) => {
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await updateVillageSettings(villageId, payload);
      setActionSuccess("村の設定を変更しました。");
      await refreshNow();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "設定の変更に失敗しました",
      );
    } finally {
      setBusyAction(false);
    }
  };

  const isArchiveAdmin = user?.discordUserId === ARCHIVE_ADMIN_DISCORD_USER_ID;

  const handleArchive = async () => {
    if (
      !window.confirm(
        "この村をアーカイブしますか？アーカイブ後は読み取り専用になります。",
      )
    ) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await archiveVillage(villageId);
      setActionSuccess("村をアーカイブしました。");
      await refreshNow();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "アーカイブに失敗しました",
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleSpeechSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = speechContent.trim();
    if (trimmed.length === 0) {
      setActionError("発言内容を入力してください。");
      return;
    }
    setSendingSpeech(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      forceScrollRef.current = true;
      await postSpeech(villageId, speechChannel, trimmed);
      setSpeechContent("");
      setActionSuccess(`${CHANNEL_LABELS[speechChannel]}を送信しました。`);
    } catch (err) {
      forceScrollRef.current = false;
      setActionError(
        err instanceof Error ? err.message : "発言の送信に失敗しました",
      );
    } finally {
      setSendingSpeech(false);
    }
  };

  const handleVoteSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (selectedVoteTarget.length === 0) {
      setActionError("投票先を選択してください。");
      return;
    }
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      forceScrollRef.current = true;
      await castVote(villageId, selectedVoteTarget as PlayerId);
      setActionSuccess("投票を送信しました。");
      await refreshNow();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "投票の送信に失敗しました",
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleNightSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (guide.nightActionKind === null || selectedNightTarget.length === 0) {
      setActionError("対象プレイヤーを選択してください。");
      return;
    }
    setBusyAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      forceScrollRef.current = true;
      await submitNightAction(
        villageId,
        guide.nightActionKind,
        selectedNightTarget as PlayerId,
      );
      setActionSuccess(
        `${NIGHT_ACTION_LABELS[guide.nightActionKind]}を送信しました。`,
      );
      await refreshNow();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "夜行動の送信に失敗しました",
      );
    } finally {
      setBusyAction(false);
    }
  };

  const gameEndedEvent = events.find((e) => e.payload.kind === "game_ended");
  const hasDockContent =
    guide.canJoin ||
    (state?.status === "recruiting" && (guide.canStart || guide.canLeave)) ||
    (guide.canVote && aliveVoteTargets.length > 0) ||
    (guide.nightActionKind !== null && nightActionTargets.length > 0) ||
    guide.allowedChannels.length > 0;

  return (
    <main className="room-container">
      <div className="room-topbar">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onBackToList}
        >
          ← 村一覧へ戻る
        </button>
        <span className="village-id-badge">{villageId}</span>
        <span className={`ws-badge ws-${wsStatus}`}>
          {WS_STATUS_LABEL[wsStatus]}
        </span>
        {isArchiveAdmin &&
          state !== null &&
          state.status !== "archived" &&
          state.status !== "abandoned" && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={busyAction}
              onClick={handleArchive}
            >
              アーカイブ
            </button>
          )}
      </div>

      <section
        className={`phase-banner urgency-${guide.urgency}`}
        aria-label="現在のフェーズと次の行動"
      >
        <div className="phase-banner-main">
          <div className="phase-title-row">
            <span className="action-badge">{guide.badge}</span>
            <h1 className="phase-title">
              {state !== null ? formatPhaseBannerTitle(state) : "読み込み中..."}
            </h1>
          </div>
          <p className="action-headline">{guide.headline}</p>
        </div>
        <div className="phase-timer-box">
          <span className="timer-label">残り時間</span>
          <span className="timer-value">
            {formatRemainingTime(state?.phaseEndsAt ?? null, nowMs)}
          </span>
        </div>
      </section>

      {error !== null && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {actionError !== null && (
        <p className="error-banner" role="alert" aria-live="polite">
          {actionError}
        </p>
      )}
      {actionSuccess !== null && (
        <p className="success-banner" role="status" aria-live="polite">
          {actionSuccess}
        </p>
      )}

      {isEnded &&
        gameEndedEvent !== undefined &&
        gameEndedEvent.payload.kind === "game_ended" && (
          <section className="result-banner" aria-label="決着結果">
            <strong>
              決着：
              {gameEndedEvent.payload.winner === "werewolf"
                ? "人狼陣営"
                : "村人陣営"}
              の勝利
            </strong>
            <span>{gameEndedEvent.payload.reason}</span>
          </section>
        )}

      <div className="room-layout">
        <div className="room-main-col">
          {/* Event Timeline */}
          <section
            className="panel-card timeline-panel"
            aria-label="ゲームログ"
          >
            <div className="timeline-header">
              <h2>発言・イベントログ（{events.length}件）</h2>
              <div className="timeline-controls">
                {showJumpToLatest && !replayMode && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={jumpToLatest}
                  >
                    最新へスクロール
                  </button>
                )}
                {isEnded && (
                  <button
                    type="button"
                    className={
                      replayMode
                        ? "btn btn-primary btn-sm"
                        : "btn btn-secondary btn-sm"
                    }
                    onClick={() => {
                      if (!replayMode) {
                        setReplayMode(true);
                        setReplayIndex(Math.min(1, events.length));
                        setReplayPlaying(false);
                      } else {
                        setReplayPlaying(false);
                        setReplayMode(false);
                        setReplayIndex(events.length);
                      }
                    }}
                  >
                    {replayMode ? "通常表示へ戻る" : "全ログ再生（リプレイ）"}
                  </button>
                )}
              </div>
            </div>

            {isEnded && (
              <div className="replay-toolbar">
                {replayMode && (
                  <div className="replay-step-controls">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setReplayPlaying(false);
                        setReplayIndex(0);
                      }}
                    >
                      最初へ
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setReplayPlaying(false);
                        setReplayIndex((i) => Math.max(0, i - 1));
                      }}
                    >
                      1件戻る
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setReplayPlaying((p) => !p)}
                    >
                      {replayPlaying ? "一時停止" : "自動再生"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setReplayPlaying(false);
                        setReplayIndex((i) => Math.min(events.length, i + 1));
                      }}
                    >
                      1件進む
                    </button>
                    <span className="replay-counter">
                      {replayIndex} / {events.length}
                    </span>
                  </div>
                )}

                <div className="channel-filter-row">
                  <button
                    type="button"
                    className={
                      channelFilter === "all"
                        ? "filter-chip active"
                        : "filter-chip"
                    }
                    onClick={() => setChannelFilter("all")}
                  >
                    すべて表示
                  </button>
                  {(
                    ["public", "wolf", "grave", "monologue"] as SpeechChannel[]
                  ).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      className={
                        channelFilter === ch
                          ? "filter-chip active"
                          : "filter-chip"
                      }
                      onClick={() => setChannelFilter(ch)}
                    >
                      {CHANNEL_LABELS[ch]}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {loading ? (
              <p className="muted-text">ログを読み込み中...</p>
            ) : displayedEvents.length === 0 ? (
              <p className="muted-text">表示できるイベントはまだありません。</p>
            ) : (
              <ol
                ref={timelineListRef}
                className="timeline-list"
                onScroll={handleTimelineScroll}
              >
                {displayedEvents.map((item) => {
                  const visuals = resolvePlayerVisuals(item.speakerId);
                  const voteCaptionId = `vote-cap-${item.seq}`;
                  return (
                    <li
                      key={item.seq}
                      className={
                        (item.category === "speech"
                          ? `log-item log-speech channel-${item.channel ?? "public"}`
                          : item.category === "secret"
                            ? "log-item log-secret"
                            : "log-item log-system") +
                        (item.systemMessage === true ? " log-operator" : "")
                      }
                    >
                      <div className="log-item-head">
                        {item.speakerId !== undefined && (
                          <Avatar
                            displayName={item.speakerName ?? item.speakerId}
                            avatarUrl={visuals.avatarUrl}
                            participantKind={visuals.participantKind}
                            seedKey={item.speakerId}
                            size="sm"
                          />
                        )}
                        <span className="log-seq">#{item.seq}</span>
                        <span className="log-title">{item.title}</span>
                        <span className="log-day">Day {item.dayNumber}</span>
                      </div>

                      {item.voteTable !== undefined ? (
                        <section
                          aria-labelledby={voteCaptionId}
                          className="table-wrapper vote-table-wrapper"
                        >
                          <table className="vote-table">
                            <caption
                              id={voteCaptionId}
                              className="vote-caption"
                            >
                              Day {item.voteTable.dayNumber} 開票結果（計{" "}
                              {item.voteTable.totalVotes} 票
                              {item.voteTable.openVote
                                ? "・公開投票"
                                : "・無記名"}
                              ）
                            </caption>
                            <thead>
                              <tr>
                                <th scope="col">対象</th>
                                <th scope="col">得票数</th>
                                {item.voteTable.openVote && (
                                  <th scope="col">投票者</th>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {item.voteTable.rows.map((row) => (
                                <tr
                                  key={row.targetId}
                                  className={
                                    row.isTop ? "vote-row-top" : undefined
                                  }
                                >
                                  <th scope="row">{row.targetLabel}</th>
                                  <td>{row.count}票</td>
                                  {item.voteTable?.openVote && (
                                    <td>
                                      {row.voters.length > 0
                                        ? row.voters.join("、")
                                        : "なし"}
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </section>
                      ) : (
                        <p className="log-body">{item.body}</p>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {/* Integrated Action Dock (Action selection + Speech composer side by side / together) */}
          {hasDockContent && (
            <section className="panel-card action-dock" aria-label="操作ドック">
              {guide.canJoin && (
                <section className="dock-block" aria-label="村へ参加">
                  <h2>この村へ参加する</h2>
                  <form onSubmit={handleJoin} className="inline-form">
                    <div className="field">
                      <label htmlFor={joinInputId}>
                        村内での表示名 <span aria-hidden="true">*</span>
                      </label>
                      <input
                        id={joinInputId}
                        name="displayName"
                        type="text"
                        required
                        maxLength={64}
                        value={joinName}
                        onChange={(e) => setJoinName(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor={hopeRoleId}>希望役職（任意）</label>
                      <select
                        id={hopeRoleId}
                        name="hopeRole"
                        value={hopeRole}
                        onChange={(e) =>
                          setHopeRole(e.target.value as "" | RoleId)
                        }
                      >
                        <option value="">指定なし</option>
                        {(Object.keys(ROLE_LABELS) as RoleId[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={busyAction}
                    >
                      {busyAction ? "送信中..." : "参加する"}
                    </button>
                  </form>
                </section>
              )}

              {state?.status === "recruiting" &&
                state.you.playerId !== null &&
                state.players.find((p) => p.playerId === state.you.playerId)
                  ?.participantKind !== "human" && <RunnerNotice />}

              {state?.status === "recruiting" &&
                (guide.canStart || guide.canLeave) && (
                  <div className="dock-block recruiting-controls">
                    <span>
                      参加者 {state.players.length} / 定員{" "}
                      {villageSettings?.capacity ?? "?"}
                      名（定員到達後に開始可能）
                    </span>
                    <div className="button-row">
                      {guide.canStart && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={busyAction}
                          onClick={() => {
                            void handleStart();
                          }}
                        >
                          ゲームを開始する
                        </button>
                      )}
                      {guide.canLeave && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={busyAction}
                          onClick={() => {
                            void handleLeave();
                          }}
                        >
                          退出する
                        </button>
                      )}
                    </div>
                  </div>
                )}

              {(guide.canVote && aliveVoteTargets.length > 0) ||
              (guide.nightActionKind !== null &&
                nightActionTargets.length > 0) ? (
                <div className="dock-action-row">
                  {guide.canVote && aliveVoteTargets.length > 0 && (
                    <section
                      className="dock-action-card action-highlight"
                      aria-label="投票フォーム"
                    >
                      <form onSubmit={handleVoteSubmit} className="inline-form">
                        <div className="field">
                          <label htmlFor={voteSelectId}>処刑先の投票</label>
                          <select
                            id={voteSelectId}
                            name="voteTarget"
                            value={selectedVoteTarget}
                            onChange={(e) =>
                              setSelectedVoteTarget(e.target.value)
                            }
                          >
                            {aliveVoteTargets.map((target) => (
                              <option
                                key={target.playerId}
                                value={target.playerId}
                              >
                                {target.displayName} ({target.playerId})
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="submit"
                          className="btn btn-primary"
                          disabled={busyAction}
                        >
                          {guide.alreadyVoted
                            ? "投票先を変更する"
                            : "この相手に投票する"}
                        </button>
                      </form>
                    </section>
                  )}

                  {guide.nightActionKind !== null &&
                    nightActionTargets.length > 0 && (
                      <section
                        className="dock-action-card action-highlight"
                        aria-label="夜行動フォーム"
                      >
                        <form
                          onSubmit={handleNightSubmit}
                          className="inline-form"
                        >
                          <div className="field">
                            <label htmlFor={nightSelectId}>
                              {NIGHT_ACTION_LABELS[guide.nightActionKind]}
                            </label>
                            <select
                              id={nightSelectId}
                              name="nightTarget"
                              value={selectedNightTarget}
                              onChange={(e) =>
                                setSelectedNightTarget(e.target.value)
                              }
                            >
                              {nightActionTargets.map((target) => (
                                <option
                                  key={target.playerId}
                                  value={target.playerId}
                                >
                                  {target.displayName} ({target.playerId})
                                </option>
                              ))}
                            </select>
                          </div>
                          <button
                            type="submit"
                            className="btn btn-primary"
                            disabled={busyAction}
                          >
                            {guide.alreadyActedNight
                              ? "行動を更新する"
                              : "実行を送信する"}
                          </button>
                        </form>
                      </section>
                    )}
                </div>
              ) : null}

              {guide.allowedChannels.length > 0 && (
                <form
                  onSubmit={handleSpeechSubmit}
                  className="dock-speech-form"
                  aria-label="発言入力"
                >
                  <div className="speech-head-row">
                    <div className="field-inline">
                      <label htmlFor={speechChannelId}>チャンネル</label>
                      <select
                        id={speechChannelId}
                        name="channel"
                        value={speechChannel}
                        onChange={(e) =>
                          setSpeechChannel(e.target.value as SpeechChannel)
                        }
                      >
                        {guide.allowedChannels.map((ch) => (
                          <option key={ch} value={ch}>
                            {CHANNEL_LABELS[ch]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <span className="char-counter">
                      {speechContent.length} / 300 文字
                    </span>
                  </div>

                  <div className="speech-input-row">
                    <div className="field speech-textarea-wrap">
                      <label htmlFor={speechInputId}>
                        発言内容（Enterで送信・Shift+Enterで改行）
                      </label>
                      <textarea
                        id={speechInputId}
                        name="speechContent"
                        rows={2}
                        maxLength={300}
                        required
                        value={speechContent}
                        onChange={(e) => setSpeechContent(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            if (
                              e.nativeEvent.isComposing ||
                              e.keyCode === 229
                            ) {
                              return;
                            }
                            e.currentTarget.form?.requestSubmit();
                          }
                        }}
                        placeholder="発言を入力してください..."
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn btn-primary speech-submit-btn"
                      disabled={sendingSpeech}
                    >
                      {sendingSpeech ? "送信中..." : "発言する"}
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}
        </div>

        {/* Right Side Panel: Own role, secret info, players, dailyHistory */}
        <aside className="room-side-col">
          {state !== null && state.you.playerId !== null && (
            <section
              className="panel-card secret-card"
              aria-label="あなたの情報"
            >
              <div className="secret-card-header">
                <Avatar
                  displayName={
                    state.players.find((p) => p.playerId === state.you.playerId)
                      ?.displayName ?? state.you.playerId
                  }
                  avatarUrl={user?.avatarUrl}
                  seedKey={state.you.playerId}
                  size="sm"
                />
                <h2>あなたの役職・秘匿情報</h2>
              </div>
              <dl className="kv-list">
                <div>
                  <dt>プレイヤーID</dt>
                  <dd>
                    {state.you.playerId}（
                    {state.you.alive === true
                      ? "生存"
                      : state.you.alive === false
                        ? "死亡"
                        : "未開始"}
                    ）
                  </dd>
                </div>
                <div>
                  <dt>役職</dt>
                  <dd className="role-strong">
                    {formatRoleLabel(state.you.role)}
                  </dd>
                </div>
                {state.you.wolfMateIds.length > 0 && (
                  <div>
                    <dt>人狼の仲間</dt>
                    <dd>
                      {state.you.wolfMateIds
                        .map((id) => formatPlayerNameWithId(state, id))
                        .join("、")}
                    </dd>
                  </div>
                )}
              </dl>

              {state.privateAbilityHistory.length > 0 && (
                <div className="ability-box">
                  <h3>能力履歴（本人限定）</h3>
                  <ul className="compact-list">
                    {state.privateAbilityHistory.map((ab) => (
                      <li
                        key={`${ab.dayNumber}-${ab.kind}-${ab.targetPlayerId}`}
                      >
                        Day {ab.dayNumber} {ab.kind}:{" "}
                        {formatPlayerNameWithId(state, ab.targetPlayerId)}
                        {ab.result !== undefined
                          ? ` → ${formatSpeciesLabel(ab.result)}`
                          : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {state !== null && (
            <section className="panel-card" aria-label="村の設定">
              <h2>村の設定</h2>
              <dl className="village-settings">
                <div>
                  <dt>定員（ダミー枠含む）</dt>
                  <dd>
                    {villageSettings?.capacity ?? 0}名（参加中{" "}
                    {state.players.length}名）
                  </dd>
                </div>
                <div>
                  <dt>昼（議論）の時間</dt>
                  <dd>{villageSettings?.dayLabel ?? ""}</dd>
                </div>
                <div>
                  <dt>夜の時間</dt>
                  <dd>{villageSettings?.nightLabel ?? ""}</dd>
                </div>
                <div>
                  <dt>投票の時間</dt>
                  <dd>{villageSettings?.voteLabel ?? ""}</dd>
                </div>
                <div>
                  <dt>投票の公開</dt>
                  <dd>{villageSettings?.openVoteLabel ?? ""}</dd>
                </div>
              </dl>
              <h3 className="village-settings__subhead">配役構成</h3>
              <ul className="village-settings__roles">
                {(villageSettings?.composition ?? []).map((row) => (
                  <li key={row.role}>
                    <span>{row.label}</span>
                    <span>{row.count}名</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {state !== null && state.status === "recruiting" && isCreator && (
            <section className="panel-card" aria-label="村の設定を変更">
              <h2>村の設定を変更</h2>
              <VillageSettingsEditor
                key={JSON.stringify(state.config)}
                initialConfig={state.config}
                participantCount={state.players.length}
                busy={busyAction}
                onSave={(payload) => {
                  void handleUpdateSettings(payload);
                }}
              />
            </section>
          )}

          {state !== null && (
            <section className="panel-card" aria-label="参加者一覧">
              <h2>参加者（{state.players.length}名）</h2>
              <ul className="player-list">
                {state.players.map((p) => {
                  const isYou = p.playerId === state.you.playerId;
                  const visuals = resolvePlayerVisuals(p.playerId);
                  const personaLabel = formatPersonaName(p, personaNames);
                  return (
                    <li
                      key={p.playerId}
                      className={
                        p.alive
                          ? "player-row player-alive"
                          : "player-row player-dead"
                      }
                    >
                      <div className="player-row-identity">
                        <Avatar
                          displayName={p.displayName}
                          avatarUrl={visuals.avatarUrl}
                          participantKind={visuals.participantKind}
                          seedKey={p.playerId}
                          size="sm"
                        />
                        <div className="player-row-main">
                          <span className="player-name">
                            {p.displayName}
                            {isYou ? "（あなた）" : ""}
                          </span>
                          <span className="player-id-sub">{p.playerId}</span>
                        </div>
                      </div>
                      <div className="player-row-meta">
                        <span
                          className={
                            p.alive ? "life-tag alive" : "life-tag dead"
                          }
                        >
                          {p.alive ? "生存" : "死亡"}
                        </span>
                        {p.role !== null && (
                          <span className="role-tag">
                            {ROLE_LABELS[p.role]}
                          </span>
                        )}
                        {p.participantKind !== null && (
                          <span className="kind-tag">{p.participantKind}</span>
                        )}
                        {personaLabel !== null && (
                          <span className="persona-tag">
                            人格: {personaLabel}
                          </span>
                        )}
                        {p.voted === true && (
                          <span className="done-tag">投票済</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {state !== null && state.dailyHistory.length > 0 && (
            <section className="panel-card" aria-label="日次履歴">
              <h2>日次結果</h2>
              <ul className="compact-list">
                {state.dailyHistory.map((d) => (
                  <li key={d.dayNumber}>
                    Day {d.dayNumber}: 処刑{" "}
                    {d.executedPlayerId !== null
                      ? formatPlayerNameWithId(state, d.executedPlayerId)
                      : "なし"}{" "}
                    / 犠牲{" "}
                    {d.victimPlayerIds.length > 0
                      ? d.victimPlayerIds
                          .map((id) => formatPlayerNameWithId(state, id))
                          .join("、")
                      : "なし"}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}
