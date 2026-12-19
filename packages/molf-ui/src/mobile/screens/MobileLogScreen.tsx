import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { UpdateVillageSettingsPayload } from "../../api";
import { MobileLogPhaseTimer } from "../../components/PhaseTimer";
import { RunnerNotice } from "../../components/RunnerNotice";
import type { ActionGuide } from "../../format";
import type { AuthUser, SpeechChannel, TrustedSystemState } from "../../types";
import {
  AppBar,
  ChipGroup,
  Icon,
  ListRow,
  type MobileScreen,
  MobileVillageSettingsEditor,
  NavBar,
  playerLeading,
} from "../MobilePrimitives";
import {
  type LogFilter,
  MOBILE_CHANNEL_LABELS,
  type MobileUiMode,
  type MvMessage,
  type MvParticipant,
} from "../types";

export interface MobileLogScreenProps {
  readonly appBarTitle: string;
  readonly phaseLabel: string;
  readonly isEndedStatus: boolean;
  readonly phaseEndsAtIso: string | null;
  readonly phaseDurationMs: number | null;
  readonly mode: MobileUiMode;
  readonly user: AuthUser | null;
  readonly state: TrustedSystemState | null;
  readonly guide: ActionGuide;
  readonly isVillageCreator: boolean;
  readonly isArchiveAdmin: boolean;
  readonly busyAction: boolean;
  readonly streamLoading: boolean;
  readonly streamError: string | null;
  readonly onRefresh: () => void;
  readonly messagesCount: number;
  readonly filteredMessages: readonly MvMessage[];
  readonly participants: readonly MvParticipant[];
  readonly logFilter: LogFilter;
  readonly onChangeLogFilter: (filter: LogFilter) => void;
  readonly speakerFilterId: string | null;
  readonly onClearSpeakerFilter: () => void;
  readonly dayFilter: number | null;
  readonly onClearDayFilter: () => void;
  readonly searchQuery: string;
  readonly onClearSearchQuery: () => void;
  readonly speechChannel: SpeechChannel;
  readonly onChangeSpeechChannel: (channel: SpeechChannel) => void;
  readonly speechText: string;
  readonly onChangeSpeechText?: ((text: string) => void) | undefined;
  readonly sendingSpeech: boolean;
  readonly onSendSpeech: (content: string) => Promise<boolean>;
  readonly onJoin: (displayName: string) => void;
  readonly onStart: () => void;
  readonly onLeave: () => void;
  readonly onUpdateSettings: (payload: UpdateVillageSettingsPayload) => void;
  readonly onArchive: () => void;
  readonly logChromeHidden: boolean;
  readonly onLogChromeHiddenChange: (hidden: boolean) => void;
  readonly onOpenMenu: () => void;
  readonly onOpenSearch: () => void;
  readonly onOpenParticipants: () => void;
  readonly onNavigate: (screen: MobileScreen) => void;
}

const MobileLogList = memo(function MobileLogList(props: {
  readonly messages: readonly MvMessage[];
}) {
  return (
    <ul className="mv-list">
      {props.messages.map((msg) => (
        <li key={msg.id}>
          <ListRow
            icon={msg.icon}
            tone={msg.kind}
            leading={playerLeading({
              displayName: msg.speakerName ?? "",
              avatarUrl: msg.avatarUrl,
              participantKind: msg.participantKind,
            })}
            iconTertiary={msg.kind === "system"}
            iconMuted={msg.kind === "grave"}
            title={msg.title}
            sub={msg.body}
            fullText
          />
        </li>
      ))}
    </ul>
  );
});

const MobileSpeechComposer = memo(function MobileSpeechComposer(props: {
  readonly allowedChannels: readonly SpeechChannel[];
  readonly speechChannel: SpeechChannel;
  readonly onChangeSpeechChannel: (channel: SpeechChannel) => void;
  readonly speechText: string;
  readonly onChangeSpeechText?: ((text: string) => void) | undefined;
  readonly sendingSpeech: boolean;
  readonly onSendSpeech: (content: string) => Promise<boolean>;
  readonly onFocusInput: () => void;
}) {
  const {
    allowedChannels,
    speechChannel,
    onChangeSpeechChannel,
    speechText,
    onChangeSpeechText,
    sendingSpeech,
    onSendSpeech,
    onFocusInput,
  } = props;

  const speechInputId = useId();
  const [draft, setDraft] = useState(speechText);
  const lastQuotedRef = useRef(speechText);

  useEffect(() => {
    if (speechText !== lastQuotedRef.current) {
      lastQuotedRef.current = speechText;
      setDraft(speechText);
    }
  }, [speechText]);

  const speechKindOptions = useMemo(
    () =>
      allowedChannels.map((ch) => ({
        value: ch,
        label: MOBILE_CHANNEL_LABELS[ch],
      })),
    [allowedChannels],
  );

  const handleSend = async () => {
    const result = await onSendSpeech(draft);
    if (result !== false) {
      setDraft("");
      if (speechText.length > 0) {
        onChangeSpeechText?.("");
      }
    }
  };

  return (
    <>
      <div className="mv-composer__kind">
        <ChipGroup
          label="発言種別"
          value={speechChannel}
          onChange={onChangeSpeechChannel}
          options={speechKindOptions}
        />
        <span className="mv-composer__count">{draft.length}/300</span>
      </div>
      <div className="mv-composer">
        <div
          className={`mv-field${draft.length > 0 ? " mv-field--active" : ""}`}
        >
          <span className="mv-field__icon">
            <Icon name="edit" />
          </span>
          <label className="mv-field__label" htmlFor={speechInputId}>
            発言を入力…
          </label>
          <input
            id={speechInputId}
            className="mv-field__input"
            type="text"
            value={draft}
            maxLength={300}
            autoComplete="off"
            onChange={(e) => setDraft(e.target.value)}
            onFocus={onFocusInput}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                void handleSend();
              }
            }}
          />
        </div>
        <button
          type="button"
          className="mv-iconbtn mv-iconbtn--filled"
          aria-label="発言を送信"
          disabled={sendingSpeech}
          onClick={() => {
            void handleSend();
          }}
        >
          <Icon name="send" filled />
        </button>
      </div>
    </>
  );
});

export function MobileLogScreen(props: MobileLogScreenProps) {
  const {
    appBarTitle,
    phaseLabel,
    isEndedStatus,
    phaseEndsAtIso,
    phaseDurationMs,
    mode,
    user,
    state,
    guide,
    isVillageCreator,
    isArchiveAdmin,
    busyAction,
    streamLoading,
    streamError,
    onRefresh,
    messagesCount,
    filteredMessages,
    participants,
    logFilter,
    onChangeLogFilter,
    speakerFilterId,
    onClearSpeakerFilter,
    dayFilter,
    onClearDayFilter,
    searchQuery,
    onClearSearchQuery,
    speechChannel,
    onChangeSpeechChannel,
    speechText,
    onChangeSpeechText,
    sendingSpeech,
    onSendSpeech,
    onJoin,
    onStart,
    onLeave,
    onUpdateSettings,
    onArchive,
    logChromeHidden,
    onLogChromeHiddenChange,
    onOpenMenu,
    onOpenSearch,
    onOpenParticipants,
    onNavigate,
  } = props;

  const [joinName, setJoinName] = useState(() => user?.displayName ?? "");
  const joinInputId = useId();
  const joinNameInitializedRef = useRef(user !== null);

  useEffect(() => {
    if (user !== null && !joinNameInitializedRef.current) {
      joinNameInitializedRef.current = true;
      setJoinName((prev) =>
        prev.trim().length === 0 ? user.displayName : prev,
      );
    }
  }, [user]);

  const listRef = useRef<HTMLDivElement>(null);
  const logChromeAnchorRef = useRef(0);
  const userScrolledRef = useRef(false);
  const programmaticTopRef = useRef<number | null>(null);
  const suppressChromeUntilRef = useRef(0);
  const gestureSinceSuppressRef = useRef(false);

  const revealLogChrome = useCallback(() => {
    onLogChromeHiddenChange(false);
  }, [onLogChromeHiddenChange]);

  const markUserScroll = useCallback(() => {
    userScrolledRef.current = true;
    gestureSinceSuppressRef.current = true;
  }, []);

  const handleLogScroll = useCallback(() => {
    const el = listRef.current;
    if (el === null) return;
    const top = el.scrollTop;
    // chromeを隠すとログコンテナが伸び、最下部付近ではscrollTopが
    // トランジション中（250ms）に段階的にクランプされる。
    // 隠した直後はジェスチャのないscrollイベントで切り替えない（揺れ防止）
    if (
      performance.now() < suppressChromeUntilRef.current &&
      !gestureSinceSuppressRef.current
    ) {
      logChromeAnchorRef.current = top;
      return;
    }
    gestureSinceSuppressRef.current = false;
    if (
      programmaticTopRef.current !== null &&
      top === programmaticTopRef.current
    ) {
      programmaticTopRef.current = null;
      logChromeAnchorRef.current = top;
      return;
    }
    // ユーザーが一度もスクロールしていない間の自動スクロールでも切り替えない
    if (!userScrolledRef.current) {
      logChromeAnchorRef.current = top;
      return;
    }
    if (top <= 80) {
      onLogChromeHiddenChange(false);
      logChromeAnchorRef.current = top;
      return;
    }
    if (top > logChromeAnchorRef.current + 48) {
      onLogChromeHiddenChange(true);
      suppressChromeUntilRef.current = performance.now() + 350;
      gestureSinceSuppressRef.current = false;
      logChromeAnchorRef.current = top;
    } else if (top < logChromeAnchorRef.current - 24) {
      onLogChromeHiddenChange(false);
      logChromeAnchorRef.current = top;
    }
  }, [onLogChromeHiddenChange]);

  useEffect(() => {
    return () => {
      onLogChromeHiddenChange(false);
    };
  }, [onLogChromeHiddenChange]);

  useEffect(() => {
    const el = listRef.current;
    if (el === null || messagesCount === 0) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (userScrolledRef.current && distanceFromBottom >= 64) {
      return;
    }
    el.scrollTop = el.scrollHeight;
    programmaticTopRef.current = el.scrollTop;
    logChromeAnchorRef.current = el.scrollTop;
    const timer = window.setTimeout(() => {
      programmaticTopRef.current = null;
    }, 200);
    return () => window.clearTimeout(timer);
  }, [messagesCount]);

  const showSpeechComposer = guide.allowedChannels.length > 0;
  const config = state?.config ?? null;
  const configKey = useMemo(
    () => (config !== null ? JSON.stringify(config) : ""),
    [config],
  );

  return (
    <>
      <AppBar
        title={appBarTitle}
        leftLabel="村メニューを開く"
        onLeft={onOpenMenu}
        extraRightIcons={[
          {
            icon: "search",
            label: "ログを検索",
            onClick: onOpenSearch,
          },
        ]}
        chromeHidden={logChromeHidden}
        rightIcon="group"
        rightLabel="参加者一覧を開く"
        onRight={onOpenParticipants}
      />
      <div className="mv-fixed-top">
        <MobileLogPhaseTimer
          phaseLabel={phaseLabel}
          isEndedStatus={isEndedStatus}
          phaseEndsAt={phaseEndsAtIso}
          phaseDurationMs={phaseDurationMs}
        />
        <ChipGroup
          label="発言フィルター"
          value={logFilter}
          onChange={onChangeLogFilter}
          options={[
            { value: "all", label: "すべて" },
            { value: "alive", label: "生存者" },
            { value: "monologue", label: "独り言" },
            { value: "system", label: "システム" },
          ]}
        />
        {speakerFilterId !== null && (
          <div className="mv-banner">
            <span>
              {participants.find((p) => p.id === speakerFilterId)?.name ??
                speakerFilterId}
              の発言抽出（{filteredMessages.length}件）
            </span>
            <button
              type="button"
              className="mv-iconbtn"
              aria-label="発言抽出を解除"
              style={{ width: 36, height: 36 }}
              onClick={onClearSpeakerFilter}
            >
              <Icon name="close" small />
            </button>
          </div>
        )}
        {dayFilter !== null && (
          <div className="mv-banner">
            <span>
              {dayFilter}日目のログ（{filteredMessages.length}件）
            </span>
            <button
              type="button"
              className="mv-iconbtn"
              aria-label="日付フィルターを解除"
              style={{ width: 36, height: 36 }}
              onClick={onClearDayFilter}
            >
              <Icon name="close" small />
            </button>
          </div>
        )}
        {searchQuery.trim().length > 0 && (
          <div className="mv-banner">
            <span>
              検索：「{searchQuery.trim()}」（{filteredMessages.length}件）
            </span>
            <button
              type="button"
              className="mv-iconbtn"
              aria-label="検索フィルターを解除"
              style={{ width: 36, height: 36 }}
              onClick={onClearSearchQuery}
            >
              <Icon name="close" small />
            </button>
          </div>
        )}
        {streamError !== null && (
          <div className="mv-banner">
            <span>{streamError}</span>
            <button type="button" className="mv-textbtn" onClick={onRefresh}>
              再読込
            </button>
          </div>
        )}
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: tap-to-reveal is a pointer enhancement; keyboard users reveal chrome by scrolling, which fires the scroll handler */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: tap-to-reveal is a pointer enhancement; keyboard users reveal chrome by scrolling, which fires the scroll handler */}
      <div
        className="mv-body"
        ref={listRef}
        onScroll={handleLogScroll}
        onClick={revealLogChrome}
        onTouchStart={markUserScroll}
        onTouchMove={markUserScroll}
        onWheel={markUserScroll}
      >
        {streamLoading && messagesCount === 0 ? (
          <div className="mv-empty">
            <Icon name="sync" />
            <span>村のログを読み込んでいます。</span>
          </div>
        ) : filteredMessages.length === 0 ? (
          <div className="mv-empty">
            <Icon name="forum" />
            <span>
              表示する発言がありません。フィルターを変更してください。
            </span>
          </div>
        ) : (
          <MobileLogList messages={filteredMessages} />
        )}
      </div>
      {mode === "recruiting" && (
        <div className="mv-card mv-card--secondary">
          {user === null ? (
            <div className="mv-card__body">
              参加するにはログインしてください。ログインすると表示名を設定してこの村へ参加できます。
            </div>
          ) : guide.canJoin ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onJoin(joinName);
              }}
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div className="mv-card__body">{guide.headline}</div>
              <div className="mv-field mv-field--no-float">
                <span className="mv-field__icon">
                  <Icon name="person" />
                </span>
                <input
                  id={joinInputId}
                  className="mv-field__input"
                  type="text"
                  value={joinName}
                  maxLength={64}
                  autoComplete="off"
                  aria-label="村内での表示名"
                  placeholder="村内での表示名"
                  onChange={(e) => setJoinName(e.target.value)}
                />
              </div>
              <button type="submit" className="mv-btn" disabled={busyAction}>
                {busyAction ? "送信中..." : "参加する"}
              </button>
            </form>
          ) : guide.canLeave || guide.canStart ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="mv-card__body">
                参加済みです。他のプレイヤーの参加を待っています。
                {`参加者 ${state?.players.length ?? 0} 名（定員到達後に開始可能）`}
                {state !== null &&
                  state.you.playerId !== null &&
                  state.players.find((p) => p.playerId === state.you.playerId)
                    ?.participantKind !== "human" && <RunnerNotice />}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {guide.canStart && (
                  <button
                    type="button"
                    className="mv-btn"
                    disabled={busyAction}
                    onClick={onStart}
                  >
                    ゲームを開始する
                  </button>
                )}
                {guide.canLeave && (
                  <button
                    type="button"
                    className="mv-btn"
                    disabled={busyAction}
                    onClick={onLeave}
                  >
                    退出する
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="mv-card__body">{guide.headline}</div>
          )}
        </div>
      )}
      {mode === "recruiting" && state !== null && isVillageCreator && (
        <div className="mv-card mv-card--secondary">
          <div className="mv-card__head">村の設定を変更</div>
          <MobileVillageSettingsEditor
            key={configKey}
            initialConfig={state.config}
            participantCount={state.players.length}
            busy={busyAction}
            onSave={onUpdateSettings}
          />
        </div>
      )}
      {showSpeechComposer && (
        <MobileSpeechComposer
          allowedChannels={guide.allowedChannels}
          speechChannel={speechChannel}
          onChangeSpeechChannel={onChangeSpeechChannel}
          speechText={speechText}
          onChangeSpeechText={onChangeSpeechText}
          sendingSpeech={sendingSpeech}
          onSendSpeech={onSendSpeech}
          onFocusInput={revealLogChrome}
        />
      )}
      {isArchiveAdmin &&
        state !== null &&
        state.status !== "archived" &&
        state.status !== "abandoned" && (
          <div className="mv-archive-row">
            <button
              type="button"
              className="mv-btn mv-btn--secondary"
              disabled={busyAction}
              onClick={onArchive}
            >
              この村をアーカイブ
            </button>
          </div>
        )}
      <NavBar
        current="log"
        onNavigate={onNavigate}
        voteDisabled={mode === "recruiting"}
        chromeHidden={logChromeHidden}
      />
    </>
  );
}
