import { ROLE_IDS } from "@molf/engine";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { UpdateVillageSettingsPayload } from "../api";
import {
  formatPhaseBannerTitle,
  formatVillageSettings,
  formatVisibleEvent,
  NIGHT_ACTION_LABELS,
  ROLE_LABELS,
} from "../format";
import { useVillageRoomController } from "../hooks/useVillageRoomController";
import type { AuthUser, RoleId, SpeechChannel, VillageId } from "../types";
import { PhaseCountdown } from "./PhaseTimer";
import { RoomSidebar } from "./RoomSidebar";
import { RunnerNotice } from "./RunnerNotice";
import { SpeechComposer } from "./SpeechComposer";
import { VillageTimeline } from "./VillageTimeline";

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

export function VillageRoomPage(props: VillageRoomPageProps) {
  const { villageId, user, onBackToList } = props;

  const timelineListRef = useRef<HTMLOListElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const forceScrollRef = useRef(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const controller = useVillageRoomController({
    villageId,
    user,
    onBeforeMutation: () => {
      forceScrollRef.current = true;
    },
    onSpeechError: () => {
      forceScrollRef.current = false;
    },
  });
  const {
    state,
    events,
    personaNames,
    loading,
    error,
    wsStatus,
    isArchiveAdmin,
    isCreator,
    guide,
    playerNameMap,
    resolvePlayerVisuals,
    speechChannel,
    setSpeechChannel,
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
  } = controller;

  // Recruiting state
  const [joinName, setJoinName] = useState(user?.displayName ?? "");
  const [hopeRole, setHopeRole] = useState<"" | RoleId>("");

  // Replay mode (post-game full log replay)
  const [replayMode, setReplayMode] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [channelFilter, setChannelFilter] = useState<"all" | SpeechChannel>(
    "all",
  );

  const joinInputId = useId();
  const hopeRoleId = useId();
  const voteSelectId = useId();
  const nightSelectId = useId();

  const joinNameInitializedRef = useRef(user !== null);
  useEffect(() => {
    if (user !== null && !joinNameInitializedRef.current) {
      joinNameInitializedRef.current = true;
      setJoinName((prev) =>
        prev.trim().length === 0 ? user.displayName : prev,
      );
    }
  }, [user]);

  const villageSettings = useMemo(
    () => (state !== null ? formatVillageSettings(state) : null),
    [state],
  );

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

  const formattedEvents = useMemo(
    () => events.map((ev) => formatVisibleEvent(ev, null, playerNameMap)),
    [events, playerNameMap],
  );

  const displayedEvents = useMemo(() => {
    const sliced = replayMode
      ? formattedEvents.slice(0, replayIndex)
      : formattedEvents;
    if (channelFilter === "all") {
      return sliced;
    }
    return sliced.filter(
      (item) => item.category === "speech" && item.channel === channelFilter,
    );
  }, [formattedEvents, replayMode, replayIndex, channelFilter]);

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

  const eventsLengthRef = useRef(events.length);
  eventsLengthRef.current = events.length;
  const replayModeRef = useRef(replayMode);
  replayModeRef.current = replayMode;

  const handleTimelineScroll = useCallback(() => {
    const el = timelineListRef.current;
    if (el === null) {
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom < 64;
    shouldAutoScrollRef.current = atBottom;
    if (atBottom) {
      setShowJumpToLatest(false);
    }
  }, []);

  const jumpToLatest = useCallback(() => {
    const el = timelineListRef.current;
    if (el !== null) {
      el.scrollTop = el.scrollHeight;
    }
    shouldAutoScrollRef.current = true;
    setShowJumpToLatest(false);
  }, []);

  const handleToggleReplayMode = useCallback(() => {
    const total = eventsLengthRef.current;
    if (!replayModeRef.current) {
      setReplayMode(true);
      setReplayIndex(Math.min(1, total));
      setReplayPlaying(false);
    } else {
      setReplayPlaying(false);
      setReplayMode(false);
      setReplayIndex(total);
    }
  }, []);

  const handleReplayFirst = useCallback(() => {
    setReplayPlaying(false);
    setReplayIndex(0);
  }, []);

  const handleReplayPrev = useCallback(() => {
    setReplayPlaying(false);
    setReplayIndex((i) => Math.max(0, i - 1));
  }, []);

  const handleReplayTogglePlay = useCallback(() => {
    setReplayPlaying((p) => !p);
  }, []);

  const handleReplayNext = useCallback(() => {
    setReplayPlaying(false);
    setReplayIndex((i) => Math.min(eventsLengthRef.current, i + 1));
  }, []);

  const handleJoin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await join(joinName, hopeRole === "" ? undefined : hopeRole);
  };

  const handleLeave = () => {
    void leave();
  };

  const handleStart = () => {
    void start();
  };

  const handleUpdateSettings = useCallback(
    (payload: UpdateVillageSettingsPayload) => {
      void updateSettings(payload);
    },
    [updateSettings],
  );

  const handleArchive = () => {
    void archive();
  };

  const handleVoteSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await submitVote();
  };

  const handleNightSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    await submitNight();
  };

  const gameEndedEvent = useMemo(
    () => events.find((e) => e.payload.kind === "game_ended"),
    [events],
  );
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
          <PhaseCountdown phaseEndsAt={state?.phaseEndsAt ?? null} />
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
          <VillageTimeline
            totalEventCount={events.length}
            displayedEvents={displayedEvents}
            loading={loading}
            isEnded={isEnded}
            replayMode={replayMode}
            replayPlaying={replayPlaying}
            replayIndex={replayIndex}
            channelFilter={channelFilter}
            showJumpToLatest={showJumpToLatest}
            timelineListRef={timelineListRef}
            onScroll={handleTimelineScroll}
            onJumpToLatest={jumpToLatest}
            onToggleReplayMode={handleToggleReplayMode}
            onReplayFirst={handleReplayFirst}
            onReplayPrev={handleReplayPrev}
            onReplayTogglePlay={handleReplayTogglePlay}
            onReplayNext={handleReplayNext}
            onChangeChannelFilter={setChannelFilter}
            resolvePlayerVisuals={resolvePlayerVisuals}
          />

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
                        {ROLE_IDS.map((r) => (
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
                <SpeechComposer
                  allowedChannels={guide.allowedChannels}
                  speechChannel={speechChannel}
                  sendingSpeech={sendingSpeech}
                  onChangeChannel={setSpeechChannel}
                  onSubmitSpeech={submitSpeech}
                />
              )}
            </section>
          )}
        </div>

        {/* Right Side Panel: Own role, secret info, players, dailyHistory */}
        <RoomSidebar
          state={state}
          user={user}
          villageSettings={villageSettings}
          isCreator={isCreator}
          busyAction={busyAction}
          personaNames={personaNames}
          playerNameMap={playerNameMap}
          resolvePlayerVisuals={resolvePlayerVisuals}
          onUpdateSettings={handleUpdateSettings}
        />
      </div>
    </main>
  );
}
