import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ROLE_LABELS } from "../format";
import {
  MOBILE_SETTINGS_KEY,
  useSystemDarkMode,
} from "../hooks/useSystemDarkMode";
import { useVillageRoomController } from "../hooks/useVillageRoomController";
import type { AuthUser, PlayerId, VillageId } from "../types";
import { Icon, loadJson, saveJson } from "./MobilePrimitives";
import {
  buildMobileMessages,
  buildMobileParticipants,
  countParticipantStats,
  deriveMobilePhaseMeta,
  deriveMobileUiMode,
  filterMobileMessages,
  formatMobileRulesSummary,
} from "./mobile-selectors";
import { MobileDialogs } from "./screens/MobileDialogs";
import { MobileLobbyScreen } from "./screens/MobileLobbyScreen";
import { MobileLogScreen } from "./screens/MobileLogScreen";
import { MobileMemoScreen } from "./screens/MobileMemoScreen";
import { MobileMenuScreen } from "./screens/MobileMenuScreen";
import { MobileParticipantsScreen } from "./screens/MobileParticipantsScreen";
import { MobileVoteScreen } from "./screens/MobileVoteScreen";
import {
  type DialogKind,
  type LogFilter,
  MOBILE_CHANNEL_LABELS,
  type MvSettings,
} from "./types";
import { useMobileNavigation } from "./useMobileNavigation";
import "./mobile.css";

export type { MobileScreen } from "./MobilePrimitives";

export interface MobileVillageProps {
  readonly villageId: VillageId;
  readonly user: AuthUser | null;
  readonly onOpenTokens?: (() => void) | undefined;
  readonly onOpenMuse?: (() => void) | undefined;
  readonly onOpenVillage?: ((villageId: VillageId) => void) | undefined;
}

const DEFAULT_SETTINGS: MvSettings = {
  autoDark: true,
  notifications: false,
};

export function MobileVillage(props: MobileVillageProps) {
  const { villageId, user, onOpenTokens, onOpenMuse, onOpenVillage } = props;

  const [settings, setSettings] = useState<MvSettings>(() =>
    loadJson<MvSettings>(MOBILE_SETTINGS_KEY, DEFAULT_SETTINGS),
  );
  const updateSettings = (patch: Partial<MvSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveJson(MOBILE_SETTINGS_KEY, next);
      return next;
    });
  };
  const effectiveDark = useSystemDarkMode(settings.autoDark);

  const [snackbar, setSnackbar] = useState<string | null>(null);
  const snackTimer = useRef<number | null>(null);
  const showSnackbar = useCallback((msg: string) => {
    setSnackbar(msg);
    if (snackTimer.current !== null) window.clearTimeout(snackTimer.current);
    snackTimer.current = window.setTimeout(() => setSnackbar(null), 3200);
  }, []);

  const voteStoreKey = `molf-mobile-vote-${villageId}`;
  const [initialVoteTarget] = useState<string>(() =>
    loadJson<string>(voteStoreKey, ""),
  );
  const handleVoteSuccess = useCallback(
    (targetId: PlayerId) => saveJson(voteStoreKey, targetId),
    [voteStoreKey],
  );

  const controller = useVillageRoomController({
    villageId,
    user,
    initialVoteTarget,
    channelLabels: MOBILE_CHANNEL_LABELS,
    onNotify: showSnackbar,
    onVoteSuccess: handleVoteSuccess,
  });

  const {
    state,
    events,
    personaNames,
    players,
    selfPlayerId,
    playerNameMap,
    resolvePlayerVisuals,
  } = controller;
  const mode = deriveMobileUiMode(state);
  const { screen, screenClass, navigate, goBack, navTo, openMenu } =
    useMobileNavigation(mode);

  const [dialog, setDialog] = useState<DialogKind>(null);
  const [logChromeHidden, setLogChromeHidden] = useState(false);
  const [logFilter, setLogFilter] = useState<LogFilter>("all");
  const [speakerFilterId, setSpeakerFilterId] = useState<string | null>(null);
  const [dayFilter, setDayFilter] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const phaseMeta = useMemo(
    () => deriveMobilePhaseMeta(state, events, villageId),
    [state, events, villageId],
  );
  const {
    phaseEndsAtIso,
    phaseDurationMs,
    dayNumber,
    phaseShort,
    createdEvent,
    villageTitle,
    isEndedStatus,
    phaseLabel,
    logAppBarTitle,
  } = phaseMeta;

  const prevStatusRef = useRef<string | null>(null);
  useEffect(() => {
    const status = state?.status ?? null;
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;
    if (prev !== "recruiting" || status !== "playing") return;
    if (!settings.notifications || state?.you.playerId == null) return;
    try {
      if (
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        new Notification("霧の村", {
          body: `「${villageTitle}」が開始しました。`,
        });
      }
    } catch {
      // notification unavailable
    }
  }, [state, settings.notifications, villageTitle]);

  const appBarTitle =
    screen === "log"
      ? logAppBarTitle
      : screen === "participants"
        ? ""
        : screen === "vote"
          ? "投票・能力行使"
          : screen === "memo"
            ? "推理メモ"
            : screen === "menu"
              ? "村メニュー"
              : "村一覧（ロビー）";

  const messages = useMemo(
    () =>
      buildMobileMessages({
        players,
        events,
        playerNameMap,
        resolvePlayerVisuals,
        selfPlayerId,
      }),
    [players, events, playerNameMap, resolvePlayerVisuals, selfPlayerId],
  );

  const participants = useMemo(
    () =>
      buildMobileParticipants({
        state,
        events,
        personaNames,
        resolvePlayerVisuals,
      }),
    [state, events, personaNames, resolvePlayerVisuals],
  );

  const { aliveCount, deadCount, coCount } = useMemo(
    () => countParticipantStats(participants),
    [participants],
  );

  const filteredMessages = useMemo(
    () =>
      filterMobileMessages({
        messages,
        participants,
        logFilter,
        speakerFilterId,
        dayFilter,
        searchQuery,
      }),
    [
      messages,
      participants,
      logFilter,
      speakerFilterId,
      dayFilter,
      searchQuery,
    ],
  );

  const voteOptions = useMemo(
    () =>
      controller.aliveVoteTargets.map((p) => ({
        id: p.playerId,
        name: p.displayName,
      })),
    [controller.aliveVoteTargets],
  );
  const nightOptions = useMemo(
    () =>
      controller.nightActionTargets.map((p) => ({
        id: p.playerId,
        name: p.displayName,
      })),
    [controller.nightActionTargets],
  );

  const selfAlive = state === null ? false : (state.you.alive ?? false);
  const selfRoleLabel =
    state?.you.role != null ? ROLE_LABELS[state.you.role] : "非公開";
  const rulesSummary = formatMobileRulesSummary({
    state,
    createdEvent,
    participantCount: participants.length,
  });

  const toggleNotifications = (on: boolean) => {
    updateSettings({ notifications: on });
    if (on) {
      try {
        if (
          typeof Notification !== "undefined" &&
          Notification.permission === "default"
        ) {
          void Notification.requestPermission();
        }
      } catch {
        // permission request unavailable
      }
      showSnackbar(
        "更新通知を受け取ります。参加中の村が開始したらお知らせします。",
      );
    } else {
      showSnackbar("更新通知をオフにしました。");
    }
  };

  return (
    <div
      className={`mv-root${screen === "log" && logChromeHidden ? " mv-root--chrome-hidden" : ""}`}
      data-theme={effectiveDark ? "dark" : "light"}
      data-screen={screen}
    >
      <div
        key={screen}
        className={screenClass}
        style={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minHeight: 0,
        }}
      >
        {screen === "log" && (
          <MobileLogScreen
            appBarTitle={appBarTitle}
            phaseLabel={phaseLabel}
            isEndedStatus={isEndedStatus}
            phaseEndsAtIso={phaseEndsAtIso}
            phaseDurationMs={phaseDurationMs}
            mode={mode}
            user={user}
            state={state}
            guide={controller.guide}
            isVillageCreator={controller.isCreator}
            isArchiveAdmin={controller.isArchiveAdmin}
            busyAction={controller.busyAction}
            streamLoading={controller.loading}
            streamError={controller.error}
            onRefresh={() => void controller.refreshNow()}
            messagesCount={messages.length}
            filteredMessages={filteredMessages}
            participants={participants}
            logFilter={logFilter}
            onChangeLogFilter={setLogFilter}
            speakerFilterId={speakerFilterId}
            onClearSpeakerFilter={() => setSpeakerFilterId(null)}
            dayFilter={dayFilter}
            onClearDayFilter={() => setDayFilter(null)}
            searchQuery={searchQuery}
            onClearSearchQuery={() => setSearchQuery("")}
            speechChannel={controller.speechChannel}
            onChangeSpeechChannel={controller.setSpeechChannel}
            speechText={controller.speechContent}
            onChangeSpeechText={controller.setSpeechContent}
            sendingSpeech={controller.sendingSpeech}
            onSendSpeech={() => void controller.submitSpeech()}
            onJoin={(name) => void controller.join(name)}
            onStart={() => void controller.start()}
            onLeave={() => void controller.leave()}
            onUpdateSettings={(payload) =>
              void controller.updateSettings(payload)
            }
            onArchive={() => void controller.archive()}
            logChromeHidden={logChromeHidden}
            onLogChromeHiddenChange={setLogChromeHidden}
            onOpenMenu={openMenu}
            onOpenSearch={() => setDialog("search")}
            onOpenParticipants={() => navigate("participants", "slide-in")}
            onNavigate={navTo}
          />
        )}
        {screen === "participants" && (
          <MobileParticipantsScreen
            participants={participants}
            aliveCount={aliveCount}
            deadCount={deadCount}
            coCount={coCount}
            mode={mode}
            onOpenMenu={openMenu}
            onNavigate={navTo}
            onSelectSpeaker={(speakerId) => {
              setSpeakerFilterId(
                speakerFilterId === speakerId ? null : speakerId,
              );
              navigate("log", "slide-in");
            }}
          />
        )}
        {screen === "vote" && (
          <MobileVoteScreen
            appBarTitle={appBarTitle}
            state={state}
            guide={controller.guide}
            mode={mode}
            dayNumber={dayNumber}
            phaseShort={phaseShort}
            selfRoleLabel={selfRoleLabel}
            selfAlive={selfAlive}
            phaseEndsAtIso={phaseEndsAtIso}
            phaseDurationMs={phaseDurationMs}
            participants={participants}
            voteOptions={voteOptions}
            voteTargetId={controller.selectedVoteTarget}
            onSelectVoteTarget={controller.setSelectedVoteTarget}
            onVote={() => void controller.submitVote()}
            nightKind={controller.guide.nightActionKind}
            nightOptions={nightOptions}
            nightTargetId={controller.selectedNightTarget}
            onSelectNightTarget={controller.setSelectedNightTarget}
            onNight={() => void controller.submitNight()}
            busyAction={controller.busyAction}
            onOpenMenu={openMenu}
            onNavigate={navTo}
            onOpenDialog={setDialog}
          />
        )}
        {screen === "memo" && (
          <MobileMemoScreen
            villageId={villageId}
            state={state}
            participants={participants}
            mode={mode}
            onOpenMenu={openMenu}
            onNavigate={navTo}
            onNotify={showSnackbar}
            onQuoteMemo={(quote) => {
              controller.setSpeechContent(quote);
              setSpeakerFilterId(null);
              navigate("log", "slide-in");
              showSnackbar("メモを発言欄に引用しました。");
            }}
          />
        )}
        {screen === "menu" && (
          <MobileMenuScreen
            villageId={villageId}
            villageTitle={villageTitle}
            summaryText={`${rulesSummary}｜${dayNumber}日目・${phaseShort}`}
            notificationsEnabled={settings.notifications}
            onToggleNotifications={toggleNotifications}
            onOpenRules={() => setDialog("rules")}
            onOpenLobby={() => navigate("lobby", "slide-in")}
            onBack={goBack}
          />
        )}
        {screen === "lobby" && (
          <MobileLobbyScreen
            user={user}
            onBack={goBack}
            onOpenVillage={onOpenVillage}
            onOpenTokens={onOpenTokens}
            onOpenMuse={onOpenMuse}
            onNotify={showSnackbar}
          />
        )}
      </div>
      <MobileDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        rulesSummary={rulesSummary}
        selfRoleLabel={selfRoleLabel}
        selfAlive={selfAlive}
        state={state}
        participants={participants}
        messages={messages}
        onApplySearch={({ query, speakerId, day }) => {
          setSearchQuery(query);
          setSpeakerFilterId(speakerId);
          setDayFilter(day);
          setDialog(null);
          navigate("log", "fade");
        }}
      />
      {snackbar !== null && (
        <div
          className="mv-snackbar"
          role="status"
          aria-live="polite"
          style={{
            bottom:
              screen === "log" ? 196 : screen === "memo" ? 164 : undefined,
          }}
        >
          <span>{snackbar}</span>
          <button
            type="button"
            className="mv-iconbtn"
            aria-label="通知を閉じる"
            style={{ width: 32, height: 32, color: "inherit" }}
            onClick={() => setSnackbar(null)}
          >
            <Icon name="close" small />
          </button>
        </div>
      )}
    </div>
  );
}
