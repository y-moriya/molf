import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  archiveVillage,
  castVote,
  createVillage,
  fetchVillages,
  joinVillage,
  leaveVillage,
  postSpeech,
  startVillage,
  submitNightAction,
  type UpdateVillageSettingsPayload,
  updateVillageSettings,
} from "../api";
import { Avatar } from "../components/Avatar";
import { RunnerNotice } from "../components/RunnerNotice";
import {
  deriveActionGuide,
  formatPersonaName,
  formatPhaseBannerTitle,
  formatRemainingTime,
  formatVisibleEvent,
  NIGHT_ACTION_LABELS,
  ROLE_LABELS,
  STATUS_LABELS,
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
  type VillageIndexItem,
} from "../types";
import "./mobile.css";

export type MobileScreen =
  | "log"
  | "participants"
  | "vote"
  | "memo"
  | "menu"
  | "lobby";
type Transition = "slide-in" | "slide-back" | "fade" | "none";
type LogFilter = "all" | "alive" | "monologue" | "system";
type ParticipantFilter = "all" | "alive" | "dead" | "co";
type SpeechKind = "public" | "monologue" | "wolf";
type DialogKind = "rules" | "search" | "roles" | "history" | null;
type MobileUiMode = "recruiting" | "playing" | "ended";

interface MvMessage {
  readonly id: string;
  readonly kind: SpeechKind | "grave" | "system";
  readonly speakerId: string | null;
  readonly speakerName: string | null;
  readonly title: string;
  readonly body: string;
  readonly icon: string;
  readonly avatarUrl: string | null;
  readonly participantKind: ParticipantKind | null;
}
interface MvParticipant {
  readonly id: string;
  readonly name: string;
  readonly alive: boolean;
  readonly sub: string;
  readonly icon: string;
  readonly isSelf: boolean;
  readonly co: string | null;
  readonly speechCount: number;
  readonly avatarUrl: string | null;
  readonly participantKind: ParticipantKind | null;
}
interface Memo {
  readonly id: string;
  readonly title: string;
  readonly sub: string;
  readonly icon: string;
  readonly pinned: boolean;
}
interface MvSettings {
  readonly autoDark: boolean;
  readonly notifications: boolean;
}
export interface MobileVillageProps {
  readonly villageId: VillageId;
  readonly user: AuthUser | null;
  readonly onOpenTokens?: (() => void) | undefined;
  readonly onOpenMuse?: (() => void) | undefined;
  readonly onOpenVillage?: ((villageId: VillageId) => void) | undefined;
}

const SPEECH_KIND_LABEL: Readonly<Record<SpeechKind, string>> = {
  public: "通常発言",
  monologue: "独り言",
  wolf: "囁き",
};

export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
function saveJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable: keep in-memory state only
  }
}
function formatClock(date: Date): string {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}
function timeLabelFromIso(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? formatClock(d) : "";
}
function cleanSpeakerName(stateName: string): string {
  return stateName.replace(/\s*\([^)]*\)\s*$/, "");
}
export function Icon({
  name,
  filled,
  small,
}: {
  name: string;
  filled?: boolean;
  small?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={`msr${filled ? " msr--filled" : ""}${small ? " msr--sm" : ""}`}
    >
      {name}
    </span>
  );
}

export function ChipGroup<T extends string>(props: {
  readonly label: string;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly value: T;
  readonly onChange: (value: T) => void;
}) {
  return (
    <fieldset className="mv-chipgroup">
      <legend className="mv-vh">{props.label}</legend>
      {props.options.map((opt, i) => {
        const selected = opt.value === props.value;
        const pos =
          props.options.length === 1
            ? ""
            : i === 0
              ? " mv-chip--first"
              : i === props.options.length - 1
                ? " mv-chip--last"
                : " mv-chip--middle";
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={selected}
            className={`mv-chip${pos}${selected ? " mv-chip--selected" : ""}`}
            onClick={() => props.onChange(opt.value)}
          >
            {selected && <Icon name="check" small />}
            {opt.label}
          </button>
        );
      })}
    </fieldset>
  );
}

export function playerLeading(props: {
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly participantKind: ParticipantKind | null;
}) {
  const { displayName, avatarUrl, participantKind } = props;
  if (
    avatarUrl !== null ||
    participantKind === "ai_agent" ||
    participantKind === "bot"
  ) {
    return (
      <span className="mv-row__icon mv-row__icon--avatar">
        <Avatar
          displayName={displayName}
          avatarUrl={avatarUrl}
          participantKind={participantKind}
          size="md"
        />
      </span>
    );
  }
  return undefined;
}

export type RowTone = "public" | "monologue" | "wolf" | "grave" | "system";

export function ListRow(props: {
  readonly icon: string;
  readonly leading?: React.ReactNode;
  readonly tone?: RowTone | undefined;
  readonly iconMuted?: boolean | undefined;
  readonly iconTertiary?: boolean | undefined;
  readonly title: string;
  readonly sub: string;
  readonly trailing?: "chevron" | "switch" | "none" | undefined;
  readonly switchOn?: boolean | undefined;
  readonly switchLabel?: string | undefined;
  readonly selected?: boolean | undefined;
  readonly dead?: boolean | undefined;
  readonly fullText?: boolean | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly onSwitchChange?: ((on: boolean) => void) | undefined;
}) {
  const trailing =
    props.trailing === "switch" ? (
      <button
        type="button"
        role="switch"
        aria-checked={props.switchOn === true}
        aria-label={props.switchLabel ?? props.title}
        className={`mv-switch${props.switchOn ? " mv-switch--on" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          props.onSwitchChange?.(!(props.switchOn === true));
        }}
      >
        <span className="mv-switch__knob" />
      </button>
    ) : props.trailing === "chevron" ? (
      <span className="mv-row__trailing">
        <Icon name="chevron_right" />
      </span>
    ) : null;
  const body = (
    <>
      {props.leading ?? (
        <span
          className={`mv-row__icon${props.iconMuted ? " mv-row__icon--muted" : props.iconTertiary ? " mv-row__icon--tertiary" : ""}`}
        >
          <Icon name={props.icon} />
        </span>
      )}
      <span className="mv-row__text">
        <span className="mv-row__title">{props.title}</span>
        <span
          className={`mv-row__sub${props.fullText ? " mv-row__sub--full-text" : ""}`}
        >
          {props.sub}
        </span>
      </span>
      {trailing}
    </>
  );
  const cls = `mv-row${props.selected ? " mv-row--selected" : ""}${props.dead ? " mv-row--dead" : ""}${props.tone !== undefined ? ` mv-row--tone-${props.tone}` : ""}`;
  if (props.onClick === undefined && props.trailing !== "switch") {
    return <div className={cls}>{body}</div>;
  }
  if (props.trailing === "switch") {
    return (
      /* biome-ignore lint/a11y/noStaticElementInteractions: the nested switch button is the keyboard-operable control; the row click is a pointer enhancement */
      /* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users operate the nested switch button directly */
      <div className={cls} onClick={() => props.onClick?.()}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={cls}
      onClick={() => props.onClick?.()}
      aria-pressed={props.selected === true ? true : undefined}
    >
      {body}
    </button>
  );
}

function AppBar(props: {
  readonly title: string;
  readonly leftIcon?: string | undefined;
  readonly leftLabel: string;
  readonly onLeft: () => void;
  readonly rightIcon?: string | undefined;
  readonly rightLabel?: string | undefined;
  readonly onRight?: (() => void) | undefined;
  readonly extraRightIcons?:
    | readonly {
        readonly icon: string;
        readonly label: string;
        readonly onClick: () => void;
      }[]
    | undefined;
  readonly chromeHidden?: boolean | undefined;
}) {
  return (
    <header className="mv-appbar" inert={props.chromeHidden === true}>
      <button
        type="button"
        className="mv-iconbtn"
        aria-label={props.leftLabel}
        onClick={props.onLeft}
      >
        <Icon name={props.leftIcon ?? "menu"} />
      </button>
      <span className="mv-appbar__title">{props.title}</span>
      {props.extraRightIcons?.map((item) => (
        <button
          key={item.label}
          type="button"
          className="mv-iconbtn"
          aria-label={item.label}
          onClick={item.onClick}
        >
          <Icon name={item.icon} />
        </button>
      ))}
      {props.rightIcon !== undefined && (
        <button
          type="button"
          className="mv-iconbtn"
          aria-label={props.rightLabel ?? props.rightIcon}
          onClick={() => props.onRight?.()}
        >
          <Icon name={props.rightIcon} />
        </button>
      )}
    </header>
  );
}

const NAV_ITEMS: readonly {
  screen: MobileScreen;
  label: string;
  icon: string;
}[] = [
  { screen: "log", label: "ログ", icon: "forum" },
  { screen: "participants", label: "参加者", icon: "group" },
  { screen: "vote", label: "投票・能力", icon: "how_to_vote" },
  { screen: "memo", label: "メモ", icon: "edit_note" },
];
function NavBar(props: {
  current: MobileScreen;
  onNavigate: (s: MobileScreen) => void;
  voteDisabled?: boolean | undefined;
  chromeHidden?: boolean | undefined;
}) {
  return (
    <nav
      className="mv-navbar"
      aria-label="村ナビゲーション"
      inert={props.chromeHidden === true}
    >
      {NAV_ITEMS.map((item) => {
        const selected = props.current === item.screen;
        const voteDisabled =
          item.screen === "vote" && props.voteDisabled === true;
        return (
          <button
            key={item.screen}
            type="button"
            disabled={voteDisabled || undefined}
            aria-disabled={voteDisabled ? true : undefined}
            title={
              voteDisabled ? "参加募集中のため投票は利用できません" : undefined
            }
            className={`mv-navitem${selected ? " mv-navitem--selected" : ""}${voteDisabled ? " mv-navitem--disabled" : ""}`}
            aria-current={selected ? "page" : undefined}
            onClick={() => {
              if (!voteDisabled) props.onNavigate(item.screen);
            }}
          >
            <span className="mv-navitem__indicator">
              <Icon name={item.icon} filled={selected} />
            </span>
            <span className="mv-navitem__label">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

const SETTINGS_KEY = "molf-mobile-settings-v1";
const DEFAULT_SETTINGS: MvSettings = {
  autoDark: true,
  notifications: false,
};

const ROLE_EDITOR_ORDER: readonly RoleId[] = [
  "villager",
  "werewolf",
  "seer",
  "medium",
  "bodyguard",
  "madman",
];

interface MobileVillageSettingsEditorProps {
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

function MobileVillageSettingsEditor(props: MobileVillageSettingsEditorProps) {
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

  const durationField = (
    label: string,
    value: number,
    onChange: (next: number) => void,
  ) => (
    <div className="mv-field mv-field--no-float">
      <span className="mv-field__icon">
        <Icon name="schedule" />
      </span>
      <input
        className="mv-field__input"
        type="number"
        min={1}
        value={value}
        aria-label={label}
        placeholder={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {durationField("昼（議論）の時間（秒）", daySec, setDaySec)}
      {durationField("投票の時間（秒）", voteSec, setVoteSec)}
      {durationField("夜の時間（秒）", nightSec, setNightSec)}
      <label
        className="mv-card__body"
        style={{ display: "flex", gap: 8, alignItems: "center" }}
      >
        <input
          type="checkbox"
          checked={openVote}
          aria-label="投票を公開する"
          onChange={(e) => setOpenVote(e.target.checked)}
        />
        投票を公開する
      </label>
      <div className="mv-card__body">配役構成（合計 {totalSeats}名）</div>
      {ROLE_EDITOR_ORDER.map((role) => (
        <div className="mv-field mv-field--no-float" key={role}>
          <span className="mv-field__icon">
            <Icon name="person" />
          </span>
          <input
            className="mv-field__input"
            type="number"
            min={0}
            value={composition[role] ?? 0}
            aria-label={ROLE_LABELS[role]}
            placeholder={ROLE_LABELS[role]}
            onChange={(e) =>
              setComposition((prev) => ({
                ...prev,
                [role]: Number(e.target.value),
              }))
            }
          />
        </div>
      ))}
      {warning !== null && (
        <div className="mv-card__body" role="alert">
          {warning}
        </div>
      )}
      <button
        type="button"
        className="mv-btn"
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
  );
}

export function MobileVillage(props: MobileVillageProps) {
  const villageId = props.villageId;
  const stream = useVillageStream(villageId, props.user?.userId ?? "guest");
  const state = stream.state;
  const guide = useMemo(
    () =>
      deriveActionGuide(
        state,
        props.user !== null,
        props.user?.discordUserId === ARCHIVE_ADMIN_DISCORD_USER_ID,
      ),
    [state, props.user],
  );
  const mode: MobileUiMode =
    state === null
      ? "playing"
      : state.status === "recruiting"
        ? "recruiting"
        : state.status === "epilogue" ||
            state.status === "archived" ||
            state.status === "abandoned"
          ? "ended"
          : "playing";

  const isArchiveAdmin =
    props.user?.discordUserId === ARCHIVE_ADMIN_DISCORD_USER_ID;
  const isVillageCreator =
    props.user !== null && state?.creatorUserId === props.user.userId;
  const [archiving, setArchiving] = useState(false);
  const handleArchiveMobile = async () => {
    if (
      !window.confirm(
        "この村をアーカイブしますか？アーカイブ後は読み取り専用になります。",
      )
    ) {
      return;
    }
    setArchiving(true);
    try {
      await archiveVillage(villageId);
      showSnackbar("村をアーカイブしました。");
      window.location.reload();
    } catch (err) {
      showSnackbar(
        err instanceof Error ? err.message : "アーカイブに失敗しました",
      );
      setArchiving(false);
    }
  };

  const showSpeechComposer =
    mode === "playing" ||
    state?.status === "epilogue" ||
    (mode === "recruiting" && (guide.canLeave || guide.canStart));
  const speechKindOptions =
    mode === "playing"
      ? [
          { value: "public" as const, label: "通常発言" },
          { value: "monologue" as const, label: "独り言" },
          { value: "wolf" as const, label: "囁き" },
        ]
      : [{ value: "public" as const, label: "通常発言" }];

  const [settings, setSettings] = useState<MvSettings>(() =>
    loadJson<MvSettings>(SETTINGS_KEY, DEFAULT_SETTINGS),
  );
  const updateSettings = (patch: Partial<MvSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveJson(SETTINGS_KEY, next);
      return next;
    });
  };

  const [screen, setScreen] = useState<MobileScreen>("log");
  const [transition, setTransition] = useState<Transition>("none");
  const screenRef = useRef<MobileScreen>("log");
  const screenStackRef = useRef<readonly MobileScreen[]>(["log"]);
  const suppressPopRef = useRef(false);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [snackbar, setSnackbar] = useState<string | null>(null);
  const snackTimer = useRef<number | null>(null);
  const showSnackbar = (msg: string) => {
    setSnackbar(msg);
    if (snackTimer.current !== null) window.clearTimeout(snackTimer.current);
    snackTimer.current = window.setTimeout(() => setSnackbar(null), 3200);
  };

  const navigate = (to: MobileScreen, mode: Transition) => {
    if (to === screenRef.current && mode !== "slide-back") {
      setTransition(mode);
      return;
    }
    if (to !== screenRef.current) {
      screenStackRef.current = [...screenStackRef.current, to];
    }
    screenRef.current = to;
    setScreen(to);
    setTransition(mode);
    try {
      window.history.pushState({ mvScreen: to }, "");
    } catch {
      // history unavailable in some test envs
    }
  };
  const goBack = () => {
    const stack = screenStackRef.current;
    const target: MobileScreen =
      stack.length > 1 ? (stack[stack.length - 2] ?? "log") : "log";
    screenStackRef.current = stack.length > 1 ? stack.slice(0, -1) : ["log"];
    screenRef.current = target;
    setScreen(target);
    setTransition("slide-back");
    try {
      window.history.replaceState({ mvScreen: target }, "");
      if (window.history.length > 1) {
        suppressPopRef.current = true;
        window.history.back();
      }
    } catch {
      // history unavailable: internal stack already moved
    }
  };
  useEffect(() => {
    const onPop = () => {
      if (suppressPopRef.current) {
        suppressPopRef.current = false;
        return;
      }
      const s = (window.history.state as { mvScreen?: MobileScreen } | null)
        ?.mvScreen;
      const prevScreen = screenRef.current;
      const target: MobileScreen = s ?? "log";
      if (target !== prevScreen) {
        const stack = screenStackRef.current;
        if (stack[stack.length - 1] === prevScreen && stack.length > 1) {
          screenStackRef.current = stack.slice(0, -1);
        }
        screenRef.current = target;
        setScreen(target);
        setTransition("slide-back");
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    try {
      window.history.replaceState({ mvScreen: "log" }, "");
    } catch {
      // ignore
    }
  }, []);

  const navTo = (s: MobileScreen) => {
    if (s === "vote" && mode === "recruiting") return;
    navigate(s, "fade");
  };
  const openMenu = () => navigate("menu", "slide-in");

  // Theme: follow system while autoDark is on
  const [systemDark, setSystemDark] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const effectiveDark = settings.autoDark ? systemDark : false;

  // Clock (1s countdown)
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const phaseEndsAtIso = state !== null ? state.phaseEndsAt : null;
  const realRemaining = formatRemainingTime(phaseEndsAtIso, nowMs);
  const remainingSec =
    phaseEndsAtIso !== null && Number.isFinite(Date.parse(phaseEndsAtIso))
      ? Math.max(0, Math.ceil((Date.parse(phaseEndsAtIso) - nowMs) / 1000))
      : null;
  const remainingLabel = realRemaining;
  const isWarn = remainingSec !== null && remainingSec < 60;
  const phaseStartRef = useRef<{ key: string; start: number }>({
    key: "",
    start: 0,
  });
  const progressRatio = (() => {
    if (remainingSec === null || phaseEndsAtIso === null) return 0;
    if (phaseStartRef.current.key !== phaseEndsAtIso) {
      phaseStartRef.current = { key: phaseEndsAtIso, start: nowMs };
    }
    const total = Math.max(
      1,
      Date.parse(phaseEndsAtIso) - phaseStartRef.current.start,
    );
    const remainMs = Math.max(0, Date.parse(phaseEndsAtIso) - nowMs);
    return Math.min(1, remainMs / total);
  })();
  const dayNumber = state?.dayNumber ?? 2;
  const phaseShort =
    state?.status === "epilogue"
      ? "エピローグ"
      : state?.status === "archived"
        ? "アーカイブ"
        : state?.status === "abandoned"
          ? "廃村"
          : state?.phase === "night"
            ? "夜"
            : state?.phase === "vote"
              ? "投票"
              : state?.status === "recruiting"
                ? "募集"
                : "昼";
  const createdEvent = stream.events.find(
    (e) => e.payload.kind === "village_created",
  );
  const villageTitle =
    createdEvent !== undefined &&
    createdEvent.payload.kind === "village_created"
      ? createdEvent.payload.name
      : (state?.villageId ?? villageId);
  const liveComposition = state?.config.roleComposition;
  const liveCapacity =
    liveComposition !== undefined
      ? Object.values(liveComposition).reduce((sum, count) => sum + count, 0)
      : null;

  // Notify when a village the user participates in starts
  const prevStatusRef = useRef<string | null>(null);
  useEffect(() => {
    const status = state?.status ?? null;
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;
    if (prev !== "recruiting" || status !== "playing") return;
    const you = state?.you;
    if (!settings.notifications || you == null || you.playerId == null) {
      return;
    }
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
      ? state !== null && state.status !== "playing"
        ? `${formatPhaseBannerTitle(state)}｜${villageTitle}`
        : `${dayNumber}日目・${phaseShort}｜${villageTitle}`
      : screen === "participants"
        ? ""
        : screen === "vote"
          ? "投票・能力行使"
          : screen === "memo"
            ? "推理メモ"
            : screen === "menu"
              ? "村メニュー"
              : "村一覧（ロビー）";
  const isEndedStatus =
    state?.status === "epilogue" ||
    state?.status === "archived" ||
    state?.status === "abandoned";
  const phaseLabel =
    state !== null && isEndedStatus
      ? formatPhaseBannerTitle(state)
      : state?.phase === "night"
        ? "夜の行動"
        : state?.phase === "vote"
          ? "投票受付中"
          : state?.status === "recruiting"
            ? "参加者募集中"
            : "昼の議論";

  const resolvePlayerVisual = useCallback(
    (
      playerId: string | null,
    ): {
      readonly avatarUrl: string | null;
      readonly participantKind: ParticipantKind | null;
    } => {
      if (state === null || playerId === null) {
        return { avatarUrl: null, participantKind: null };
      }
      const player = state.players.find((p) => p.playerId === playerId);
      if (player === undefined) {
        return { avatarUrl: null, participantKind: null };
      }
      const isSelf = player.playerId === state.you.playerId;
      const disclosed =
        stream.userAvatars[player.playerId] ??
        (player.userId !== null ? stream.userAvatars[player.userId] : null) ??
        null;
      const avatarUrl =
        disclosed ?? (isSelf ? (props.user?.avatarUrl ?? null) : null);
      return { avatarUrl, participantKind: player.participantKind ?? null };
    },
    [state, stream.userAvatars, props.user],
  );

  // Messages
  const messages: readonly MvMessage[] = useMemo(() => {
    if (state === null) return [];
    return stream.events.flatMap((ev): readonly MvMessage[] => {
      const item = formatVisibleEvent(ev, state);
      if (item.category === "secret") return [];
      const time = timeLabelFromIso(ev.occurredAt);
      if (item.category === "speech") {
        const name = cleanSpeakerName(item.speakerName ?? "");
        const suffix =
          item.channel === "monologue"
            ? "・独り言"
            : item.channel === "wolf"
              ? "・囁き"
              : item.channel === "grave"
                ? "・霊界"
                : "";
        const visual = resolvePlayerVisual(item.speakerId ?? null);
        return [
          {
            id: `seq-${item.seq}`,
            kind: (item.channel ?? "public") as MvMessage["kind"],
            speakerId: item.speakerId ?? null,
            speakerName: name,
            avatarUrl: visual.avatarUrl,
            participantKind: visual.participantKind,
            title: `${name}${suffix}（${time}）`,
            body: item.body,
            icon:
              item.speakerId !== null && item.speakerId === state.you.playerId
                ? "face"
                : "person",
          } satisfies MvMessage,
        ];
      }
      return [
        {
          id: `seq-${item.seq}`,
          kind: "system" as const,
          speakerId: null,
          speakerName: null,
          avatarUrl: null,
          participantKind: null,
          title: time ? `${item.title}（${time}）` : item.title,
          body: item.body,
          icon: "campaign",
        } satisfies MvMessage,
      ];
    });
  }, [state, stream.events, resolvePlayerVisual]);

  const selfAlive = state === null ? false : (state.you.alive ?? false);
  const selfRoleLabel =
    state?.you.role !== null && state?.you.role !== undefined
      ? ROLE_LABELS[state.you.role]
      : "非公開";

  const participants: readonly MvParticipant[] = useMemo(() => {
    if (state === null) return [];
    const counts = new Map<string, number>();
    const coById = new Map<string, string>();
    for (const ev of stream.events) {
      const p = ev.payload;
      if (
        p.kind === "speech_public" ||
        p.kind === "speech_monologue" ||
        p.kind === "speech_wolf" ||
        p.kind === "speech_grave"
      ) {
        counts.set(p.speakerId, (counts.get(p.speakerId) ?? 0) + 1);
        const m = p.content.match(
          /(占い師|霊能者|狩人|人狼|狂人|村人)\s*CO|COします|占い師CO|霊能者CO/,
        );
        if (m !== null && !coById.has(p.speakerId)) {
          coById.set(p.speakerId, `${m[1] ?? "役職"}CO`);
        }
      }
    }
    return state.players.map((pl) => {
      const isSelf = pl.playerId === state.you.playerId;
      const co = coById.get(pl.playerId) ?? null;
      const count = counts.get(pl.playerId) ?? 0;
      const roleLabel =
        pl.role !== null
          ? ROLE_LABELS[pl.role]
          : (co ?? (pl.alive ? "未CO" : ""));
      const personaLabel = formatPersonaName(pl, stream.personaNames);
      const sub = `${
        pl.alive
          ? `生存・${isSelf && pl.role !== null ? ROLE_LABELS[pl.role] : roleLabel}｜発言 ${count}`
          : `死亡｜発言 ${count}`
      }${personaLabel !== null ? `｜人格: ${personaLabel}` : ""}`;
      const disclosed =
        stream.userAvatars[pl.playerId] ??
        (pl.userId !== null ? stream.userAvatars[pl.userId] : null) ??
        null;
      return {
        id: pl.playerId,
        name: pl.displayName,
        alive: pl.alive,
        sub,
        icon: !pl.alive ? "person_off" : isSelf ? "face" : "person",
        isSelf,
        co,
        speechCount: count,
        avatarUrl:
          disclosed ?? (isSelf ? (props.user?.avatarUrl ?? null) : null),
        participantKind: pl.participantKind ?? null,
      } satisfies MvParticipant;
    });
  }, [
    state,
    stream.events,
    stream.userAvatars,
    stream.personaNames,
    props.user,
  ]);

  const aliveCount = participants.filter((p) => p.alive).length;
  const deadCount = participants.length - aliveCount;
  const coCount = participants.filter((p) => p.co !== null).length;

  // Log / composer state
  const [logFilter, setLogFilter] = useState<LogFilter>("all");
  const [participantFilter, setParticipantFilter] =
    useState<ParticipantFilter>("all");
  const [speakerFilterId, setSpeakerFilterId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [participantSearch, setParticipantSearch] = useState("");
  const [showParticipantSearch, setShowParticipantSearch] = useState(false);
  const [speechKind, setSpeechKind] = useState<SpeechKind>("public");
  const [speechText, setSpeechText] = useState("");
  const [sending, setSending] = useState(false);
  const [joinName, setJoinName] = useState(() => props.user?.displayName ?? "");
  const joinInputId = useId();
  useEffect(() => {
    if (props.user !== null && joinName.trim().length === 0) {
      setJoinName(props.user.displayName);
    }
  }, [props.user, joinName]);
  const speechInputId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [logChromeHidden, setLogChromeHidden] = useState(false);
  const logChromeAnchorRef = useRef(0);
  const userScrolledRef = useRef(false);
  const programmaticTopRef = useRef<number | null>(null);
  const suppressChromeUntilRef = useRef(0);
  const gestureSinceSuppressRef = useRef(false);
  const revealLogChrome = useCallback(() => {
    setLogChromeHidden(false);
  }, []);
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
      setLogChromeHidden(false);
      logChromeAnchorRef.current = top;
      return;
    }
    if (top > logChromeAnchorRef.current + 48) {
      setLogChromeHidden(true);
      suppressChromeUntilRef.current = performance.now() + 350;
      gestureSinceSuppressRef.current = false;
      logChromeAnchorRef.current = top;
    } else if (top < logChromeAnchorRef.current - 24) {
      setLogChromeHidden(false);
      logChromeAnchorRef.current = top;
    }
  }, []);
  useEffect(() => {
    if (screen !== "log") {
      setLogChromeHidden(false);
      logChromeAnchorRef.current = 0;
      userScrolledRef.current = false;
    }
  }, [screen]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll trigger deps only; the effect reads refs
  useEffect(() => {
    const el = listRef.current;
    if (el === null) return;
    el.scrollTop = el.scrollHeight;
    programmaticTopRef.current = el.scrollTop;
    logChromeAnchorRef.current = el.scrollTop;
    const timer = window.setTimeout(() => {
      programmaticTopRef.current = null;
    }, 200);
    return () => window.clearTimeout(timer);
  }, [messages.length, screen]);

  const filteredMessages = useMemo(() => {
    const aliveIds = new Set(
      participants.filter((p) => p.alive).map((p) => p.id),
    );
    return messages.filter((msg) => {
      if (speakerFilterId !== null && msg.speakerId !== speakerFilterId)
        return false;
      if (searchQuery.trim().length > 0) {
        const q = searchQuery.trim();
        if (!msg.body.includes(q) && !msg.title.includes(q)) return false;
      }
      if (logFilter === "system") return msg.kind === "system";
      if (logFilter === "monologue") return msg.kind === "monologue";
      if (logFilter === "alive")
        return (
          msg.kind === "public" &&
          (msg.speakerId === null || aliveIds.has(msg.speakerId))
        );
      return true;
    });
  }, [messages, logFilter, speakerFilterId, searchQuery, participants]);

  // Vote / night-action state
  const voteOptions: readonly { id: string; name: string }[] = useMemo(() => {
    if (state === null) return [];
    return state.players
      .filter((p) => p.alive && p.playerId !== state.you.playerId)
      .map((p) => ({ id: p.playerId, name: p.displayName }));
  }, [state]);
  const voteStoreKey = `molf-mobile-vote-${villageId}`;
  const [voteTargetId, setVoteTargetId] = useState<string>(() =>
    loadJson<string>(voteStoreKey, ""),
  );
  const [voteMenuOpen, setVoteMenuOpen] = useState(false);
  const [nightTargetId, setNightTargetId] = useState<string>("");
  const [nightMenuOpen, setNightMenuOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const recruitingBusyRef = useRef(false);
  useEffect(() => {
    if (voteOptions.length === 0) return;
    if (!voteOptions.some((o) => o.id === voteTargetId)) {
      const fallback = voteOptions[0];
      if (fallback !== undefined) setVoteTargetId(fallback.id);
    }
  }, [voteOptions, voteTargetId]);
  useEffect(() => {
    if (voteOptions.length > 0 && nightTargetId.length === 0) {
      setNightTargetId(voteOptions[0]?.id ?? "");
    }
  }, [voteOptions, nightTargetId]);
  const nightKind = guide.nightActionKind;
  const currentVoteName =
    voteOptions.find((o) => o.id === voteTargetId)?.name ?? "未選択";

  // Memo state
  const memoStoreKey = `molf-mobile-memos-${villageId}`;
  const [userMemos, setUserMemos] = useState<readonly Memo[]>(() =>
    loadJson<readonly Memo[]>(memoStoreKey, []),
  );
  const pinnedMemos: readonly Memo[] = useMemo(() => {
    const fromCo = participants
      .filter((p) => p.co !== null)
      .map((p) => ({
        id: `co-${p.id}`,
        title: `${p.co}：${p.name}`,
        sub: p.sub,
        icon: p.co?.includes("占") ? "auto_awesome" : "visibility",
        pinned: true,
      }));
    const flag = participants
      .filter((p) => p.alive && !p.isSelf && p.co === null)
      .slice(0, 1)
      .map((p) => ({
        id: `flag-${p.id}`,
        title: `要注目：${p.name}`,
        sub: "発言少なめ・投票先を精査",
        icon: "flag",
        pinned: true,
      }));
    return [...fromCo, ...flag];
  }, [participants]);
  const [memoTab, setMemoTab] = useState<"free" | "co">("free");
  const [memoText, setMemoText] = useState("");
  const [selectedMemoId, setSelectedMemoId] = useState<string | null>(null);
  const addMemo = () => {
    const text = memoText.trim();
    if (text.length === 0) {
      showSnackbar("メモの内容を入力してください。");
      return;
    }
    const memo: Memo = {
      id: `memo-${Date.now()}`,
      title: text,
      sub: formatClock(new Date()),
      icon: "edit_note",
      pinned: false,
    };
    setUserMemos((prev) => {
      const next = [memo, ...prev];
      saveJson(memoStoreKey, next);
      return next;
    });
    setMemoText("");
    showSnackbar("推理メモを端末に保存しました。");
  };
  const deleteMemo = (id: string) => {
    setUserMemos((prev) => {
      const next = prev.filter((m) => m.id !== id);
      saveJson(memoStoreKey, next);
      return next;
    });
    if (selectedMemoId === id) setSelectedMemoId(null);
    showSnackbar("メモを削除しました。");
  };

  // Lobby (real villages)
  const [lobbyVillages, setLobbyVillages] = useState<
    readonly VillageIndexItem[]
  >([]);
  const [lobbyLoading, setLobbyLoading] = useState(false);
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [newVillageName, setNewVillageName] = useState("");
  useEffect(() => {
    if (screen !== "lobby") return;
    let active = true;
    setLobbyLoading(true);
    fetchVillages()
      .then((list) => {
        if (active) setLobbyVillages(list);
      })
      .catch((e: unknown) => {
        if (active)
          setLobbyError(
            e instanceof Error ? e.message : "村一覧の取得に失敗しました",
          );
      })
      .finally(() => {
        if (active) setLobbyLoading(false);
      });
    return () => {
      active = false;
    };
  }, [screen]);

  // Handlers
  const handleSendSpeech = async () => {
    const text = speechText.trim();
    if (text.length === 0) {
      showSnackbar("発言内容を入力してください。");
      return;
    }
    if (text.length > 200) {
      showSnackbar("発言は200文字までです。");
      return;
    }
    setSending(true);
    try {
      const channel: SpeechChannel =
        mode !== "playing"
          ? "public"
          : speechKind === "public"
            ? selfAlive
              ? "public"
              : "grave"
            : speechKind;
      await postSpeech(villageId, channel, text);
      setSpeechText("");
      await stream.refreshNow();
      showSnackbar(`${SPEECH_KIND_LABEL[speechKind]}を送信しました。`);
    } catch (e) {
      showSnackbar(
        e instanceof Error ? e.message : "発言の送信に失敗しました。",
      );
    } finally {
      setSending(false);
    }
  };

  const handleVote = async () => {
    if (voteTargetId.length === 0) return;
    setBusyAction(true);
    try {
      await castVote(villageId, voteTargetId as PlayerId);
      saveJson(voteStoreKey, voteTargetId);
      await stream.refreshNow();
      showSnackbar(`投票をセットしました：${currentVoteName}`);
    } catch (e) {
      showSnackbar(
        e instanceof Error ? e.message : "投票の送信に失敗しました。",
      );
    } finally {
      setBusyAction(false);
    }
  };
  const handleNight = async () => {
    if (nightKind === null) return;
    if (nightTargetId.length === 0) {
      showSnackbar("対象プレイヤーを選択してください。");
      return;
    }
    setBusyAction(true);
    try {
      await submitNightAction(villageId, nightKind, nightTargetId as PlayerId);
      await stream.refreshNow();
      const targetName =
        voteOptions.find((o) => o.id === nightTargetId)?.name ?? "";
      showSnackbar(
        `${NIGHT_ACTION_LABELS[nightKind]}をセットしました：${targetName}`,
      );
    } catch (e) {
      showSnackbar(
        e instanceof Error ? e.message : "夜の行動の送信に失敗しました。",
      );
    } finally {
      setBusyAction(false);
    }
  };

  const runRecruitingAction = async (
    action: () => Promise<unknown>,
    successMessage: string,
    fallbackMessage: string,
  ) => {
    if (recruitingBusyRef.current) return;
    recruitingBusyRef.current = true;
    setBusyAction(true);
    try {
      await action();
      await stream.refreshNow();
      showSnackbar(successMessage);
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : fallbackMessage);
    } finally {
      recruitingBusyRef.current = false;
      setBusyAction(false);
    }
  };
  const handleJoinVillage = async () => {
    const trimmedName = joinName.trim();
    if (trimmedName.length === 0) {
      showSnackbar("参加時の表示名を入力してください。");
      return;
    }
    await runRecruitingAction(
      () => joinVillage(villageId, trimmedName),
      "村へ参加しました。",
      "参加に失敗しました。",
    );
  };
  const handleStartVillage = async () => {
    await runRecruitingAction(
      () => startVillage(villageId),
      "ゲームを開始しました。",
      "開始に失敗しました（定員を確認してください）。",
    );
  };
  const handleLeaveVillage = async () => {
    await runRecruitingAction(
      () => leaveVillage(villageId),
      "村から退出しました。",
      "退出に失敗しました。",
    );
  };
  const handleUpdateVillageSettings = async (
    payload: UpdateVillageSettingsPayload,
  ) => {
    await runRecruitingAction(
      () => updateVillageSettings(villageId, payload),
      "村の設定を変更しました。",
      "設定の変更に失敗しました。",
    );
  };

  const openSpeakerLog = (speakerId: string) => {
    setSpeakerFilterId(speakerFilterId === speakerId ? null : speakerId);
    navigate("log", "slide-in");
  };
  const handleQuoteMemo = () => {
    const all = [...userMemos, ...pinnedMemos];
    const selected = all.find((m) => m.id === selectedMemoId);
    const quote =
      memoText.trim().length > 0
        ? memoText.trim()
        : selected !== undefined
          ? `${selected.title}（${selected.sub}）`
          : userMemos[0] !== undefined
            ? userMemos[0].title
            : pinnedMemos.map((m) => `${m.title}：${m.sub}`).join("\n");
    if (quote.trim().length === 0) {
      showSnackbar("引用するメモがありません。メモを選んでください。");
      return;
    }
    setSpeechText(quote.slice(0, 200));
    setSpeakerFilterId(null);
    navigate("log", "slide-in");
    showSnackbar("メモを発言欄に引用しました。");
  };

  // Dialog-local search state
  const [searchKeyword, setSearchKeyword] = useState("");
  const [searchSpeakerId, setSearchSpeakerId] = useState<string>("");
  const [searchDay, setSearchDay] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDialog(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const screenClass =
    transition === "slide-in"
      ? "mv-screen--slide-in"
      : transition === "slide-back"
        ? "mv-screen--slide-back"
        : transition === "fade"
          ? "mv-screen--fade"
          : "";

  const renderLog = () => (
    <>
      <AppBar
        title={appBarTitle}
        leftLabel="村メニューを開く"
        onLeft={openMenu}
        extraRightIcons={[
          {
            icon: "search",
            label: "ログを検索",
            onClick: () => setDialog("search"),
          },
        ]}
        chromeHidden={logChromeHidden}
        rightIcon="group"
        rightLabel="参加者一覧を開く"
        onRight={() => navigate("participants", "slide-in")}
      />
      <div className="mv-fixed-top">
        <div
          className={`mv-countdown${isWarn ? " mv-countdown--warn" : ""}`}
          role="timer"
        >
          {isEndedStatus ? phaseLabel : `${phaseLabel} 残り ${remainingLabel}`}
        </div>
        <div
          className="mv-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progressRatio * 100)}
          aria-label="フェーズ残り時間"
        >
          <div
            className={`mv-progress__fill${isWarn ? " mv-progress__fill--warn" : ""}`}
            style={{
              width: `${Math.max(0, Math.min(1, progressRatio)) * 100}%`,
            }}
          />
        </div>
        <ChipGroup
          label="発言フィルター"
          value={logFilter}
          onChange={(v) => setLogFilter(v)}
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
              onClick={() => setSpeakerFilterId(null)}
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
              onClick={() => setSearchQuery("")}
            >
              <Icon name="close" small />
            </button>
          </div>
        )}
        {stream.error !== null && (
          <div className="mv-banner">
            <span>{stream.error}</span>
            <button
              type="button"
              className="mv-textbtn"
              onClick={() => {
                void stream.refreshNow();
              }}
            >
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
        {stream.loading && messages.length === 0 ? (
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
          <ul className="mv-list">
            {filteredMessages.map((msg) => (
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
        )}
      </div>
      {mode === "recruiting" && (
        <div className="mv-card mv-card--secondary">
          {props.user === null ? (
            <div className="mv-card__body">
              参加するにはログインしてください。ログインすると表示名を設定してこの村へ参加できます。
            </div>
          ) : guide.canJoin ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleJoinVillage();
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
              <button
                type="submit"
                className="mv-btn"
                disabled={busyAction}
                onClick={() => {
                  void handleJoinVillage();
                }}
              >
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
                    onClick={() => {
                      void handleStartVillage();
                    }}
                  >
                    ゲームを開始する
                  </button>
                )}
                {guide.canLeave && (
                  <button
                    type="button"
                    className="mv-btn"
                    disabled={busyAction}
                    onClick={() => {
                      void handleLeaveVillage();
                    }}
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
            key={JSON.stringify(state.config)}
            initialConfig={state.config}
            participantCount={state.players.length}
            busy={busyAction}
            onSave={(payload) => {
              void handleUpdateVillageSettings(payload);
            }}
          />
        </div>
      )}
      {showSpeechComposer && (
        <>
          <div className="mv-composer__kind">
            <ChipGroup
              label="発言種別"
              value={speechKind}
              onChange={(v) => setSpeechKind(v)}
              options={speechKindOptions}
            />
            <span className="mv-composer__count">{speechText.length}/200</span>
          </div>
          <div className="mv-composer">
            <div
              className={`mv-field${speechText.length > 0 ? " mv-field--active" : ""}`}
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
                value={speechText}
                maxLength={200}
                autoComplete="off"
                onChange={(e) => setSpeechText(e.target.value)}
                onFocus={revealLogChrome}
                onKeyDown={(e) => {
                  const ne = e.nativeEvent as KeyboardEvent;
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !ne.isComposing &&
                    (ne as unknown as { keyCode?: number }).keyCode !== 229
                  ) {
                    e.preventDefault();
                    void handleSendSpeech();
                  }
                }}
              />
            </div>
            <button
              type="button"
              className="mv-iconbtn mv-iconbtn--filled"
              aria-label="発言を送信"
              disabled={sending}
              onClick={() => {
                void handleSendSpeech();
              }}
            >
              <Icon name="send" filled />
            </button>
          </div>
        </>
      )}
      {isArchiveAdmin &&
        state !== null &&
        state.status !== "archived" &&
        state.status !== "abandoned" && (
          <div className="mv-archive-row">
            <button
              type="button"
              className="mv-btn mv-btn--secondary"
              disabled={archiving}
              onClick={() => {
                void handleArchiveMobile();
              }}
            >
              この村をアーカイブ
            </button>
          </div>
        )}
      <NavBar
        current="log"
        onNavigate={navTo}
        voteDisabled={mode === "recruiting"}
        chromeHidden={logChromeHidden}
      />
    </>
  );

  const filteredParticipants = participants.filter((p) => {
    if (
      participantSearch.trim().length > 0 &&
      !p.name.includes(participantSearch.trim())
    )
      return false;
    if (participantFilter === "alive") return p.alive;
    if (participantFilter === "dead") return !p.alive;
    if (participantFilter === "co") return p.co !== null;
    return true;
  });

  const renderParticipants = () => (
    <>
      <AppBar
        title={`参加者一覧（生存 ${aliveCount}/${participants.length}）`}
        leftLabel="村メニューを開く"
        onLeft={openMenu}
        rightIcon="search"
        rightLabel="参加者を検索"
        onRight={() => setShowParticipantSearch((v) => !v)}
      />
      <div className="mv-fixed-top">
        <ChipGroup
          label="参加者フィルター"
          value={participantFilter}
          onChange={(v) => setParticipantFilter(v)}
          options={[
            { value: "all", label: `全員 ${participants.length}` },
            { value: "alive", label: `生存 ${aliveCount}` },
            { value: "dead", label: `死亡 ${deadCount}` },
            { value: "co", label: `COあり ${coCount}` },
          ]}
        />
        {showParticipantSearch && (
          <div className="mv-searchbar">
            <div className="mv-field mv-field--no-float">
              <span className="mv-field__icon">
                <Icon name="search" />
              </span>
              <input
                className="mv-field__input"
                type="text"
                value={participantSearch}
                placeholder="名前で検索…"
                aria-label="参加者名で検索"
                onChange={(e) => setParticipantSearch(e.target.value)}
              />
            </div>
          </div>
        )}
      </div>
      <div className="mv-body">
        {participants.length === 0 ? (
          <div className="mv-empty">
            <Icon name="group" />
            <span>参加者情報を読み込んでいます。</span>
          </div>
        ) : filteredParticipants.length === 0 ? (
          <div className="mv-empty">
            <Icon name="person_search" />
            <span>該当する参加者がいません。</span>
          </div>
        ) : (
          <ul className="mv-list">
            {filteredParticipants.map((p) => (
              <li key={p.id}>
                <ListRow
                  icon={p.icon}
                  leading={playerLeading({
                    displayName: p.name,
                    avatarUrl: p.avatarUrl,
                    participantKind: p.participantKind,
                  })}
                  iconMuted={!p.alive}
                  dead={!p.alive}
                  title={p.isSelf ? `${p.name}（あなた）` : p.name}
                  sub={p.sub}
                  trailing={!p.isSelf && p.alive ? "chevron" : "none"}
                  onClick={() => openSpeakerLog(p.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <NavBar
        current="participants"
        onNavigate={navTo}
        voteDisabled={mode === "recruiting"}
      />
    </>
  );

  const renderDropdown = (cfg: {
    readonly label: string;
    readonly icon: string;
    readonly valueName: string;
    readonly options: readonly { id: string; name: string }[];
    readonly open: boolean;
    readonly onToggle: () => void;
    readonly onSelect: (id: string) => void;
    readonly helper: string;
  }) => (
    <div>
      <div className="mv-dropdown">
        <button
          type="button"
          className="mv-field"
          aria-haspopup="listbox"
          aria-expanded={cfg.open}
          aria-label={cfg.label}
          onClick={cfg.onToggle}
        >
          <span className="mv-field__icon">
            <Icon name={cfg.icon} />
          </span>
          <span className="mv-dropdown__value">{cfg.valueName}</span>
          <span className="mv-field__icon">
            <Icon name={cfg.open ? "arrow_drop_up" : "arrow_drop_down"} />
          </span>
        </button>
        <span
          className="mv-field__label"
          style={{ left: 44, top: 0 }}
          aria-hidden="true"
        >
          {cfg.label}
        </span>
        {cfg.open && (
          <div className="mv-menu" role="listbox" aria-label={cfg.label}>
            {cfg.options.map((o) => (
              <button
                key={o.id}
                type="button"
                role="option"
                aria-selected={o.name === cfg.valueName}
                className={`mv-menu__item${o.name === cfg.valueName ? " mv-menu__item--selected" : ""}`}
                onClick={() => cfg.onSelect(o.id)}
              >
                {o.name === cfg.valueName ? (
                  <Icon name="check" small />
                ) : (
                  <span style={{ width: 18 }} />
                )}
                {o.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="mv-helper" style={{ paddingLeft: 44 }}>
        {cfg.helper}
      </p>
    </div>
  );

  const renderVote = () => {
    const isNight = nightKind !== null;
    const nightTargetName =
      voteOptions.find((o) => o.id === nightTargetId)?.name ?? "未選択";
    const selfPlayerEntry =
      state === null
        ? undefined
        : state.players.find((p) => p.playerId === state.you.playerId);
    const voteUnavailable =
      !guide.canVote &&
      (guide.urgency !== "action" ||
        state?.you.alive === false ||
        selfPlayerEntry === undefined ||
        selfPlayerEntry.alive === false);
    return (
      <>
        <AppBar
          title={appBarTitle}
          leftLabel="村メニューを開く"
          onLeft={openMenu}
        />
        <div className="mv-body">
          {mode === "ended" ? (
            <div className="mv-card mv-card--secondary">
              <div className="mv-card__head">{guide.badge}</div>
              <div className="mv-card__body">{guide.headline}</div>
            </div>
          ) : (
            <>
              <div className="mv-card mv-card--secondary">
                <div
                  className={`mv-card__head${isWarn ? " mv-card__head--warn" : ""}`}
                >
                  {isNight
                    ? `夜の行動締切まで ${remainingLabel}（${dayNumber}日目・夜）`
                    : `投票締切まで ${remainingLabel}（${dayNumber}日目・${phaseShort}）`}
                </div>
                <div className="mv-card__body">
                  {isNight
                    ? `あなたの役職：${selfRoleLabel}${selfAlive ? "（生存中）" : ""}。締切までに${NIGHT_ACTION_LABELS[nightKind]}先をセットしてください。`
                    : `あなたの役職：${selfRoleLabel}${selfAlive ? "（生存中）" : ""}。締切までに処刑投票先をセットしてください。`}
                </div>
              </div>
              <div style={{ height: 12 }} />
              <div
                className="mv-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progressRatio * 100)}
                aria-label="締切までの残り時間"
              >
                <div
                  className={`mv-progress__fill${isWarn ? " mv-progress__fill--warn" : ""}`}
                  style={{
                    width: `${Math.max(0, Math.min(1, progressRatio)) * 100}%`,
                  }}
                />
              </div>
              {isNight ? (
                <>
                  {renderDropdown({
                    label: `${NIGHT_ACTION_LABELS[nightKind]}先`,
                    icon:
                      nightKind === "fortune"
                        ? "auto_awesome"
                        : nightKind === "guard"
                          ? "shield"
                          : "how_to_vote",
                    valueName: nightTargetName,
                    options: voteOptions,
                    open: nightMenuOpen,
                    onToggle: () => setNightMenuOpen((v) => !v),
                    onSelect: (id) => {
                      setNightTargetId(id);
                      setNightMenuOpen(false);
                    },
                    helper: "更新時刻まで何度でも変更できます",
                  })}
                  <div className="mv-btn-row" style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="mv-btn mv-btn--wide"
                      disabled={busyAction}
                      onClick={() => {
                        void handleNight();
                      }}
                    >
                      <Icon name="check_circle" filled small />
                      {NIGHT_ACTION_LABELS[nightKind]}をセットする
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {renderDropdown({
                    label: "処刑投票の対象",
                    icon: "how_to_vote",
                    valueName: currentVoteName,
                    options: voteOptions,
                    open: voteMenuOpen,
                    onToggle: () => setVoteMenuOpen((v) => !v),
                    onSelect: (id) => {
                      setVoteTargetId(id);
                      setVoteMenuOpen(false);
                    },
                    helper: "更新時刻まで何度でも変更できます",
                  })}
                  <div className="mv-btn-row" style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="mv-btn mv-btn--wide"
                      disabled={busyAction || voteUnavailable}
                      onClick={() => {
                        void handleVote();
                      }}
                    >
                      <Icon name="check_circle" filled small />
                      投票をセットする
                    </button>
                  </div>
                  {voteUnavailable && (
                    <p
                      className="mv-helper"
                      style={{ textAlign: "center", paddingLeft: 16 }}
                    >
                      投票は利用できません。
                    </p>
                  )}
                  {currentVoteName !== "未選択" && (
                    <p
                      className="mv-helper"
                      style={{ textAlign: "center", paddingLeft: 16 }}
                    >
                      現在の投票先：{currentVoteName}
                    </p>
                  )}
                </>
              )}
            </>
          )}
          <div className="mv-divider" />
          <ul className="mv-list">
            <li>
              <ListRow
                icon="history"
                title="過去の投票履歴"
                sub={
                  state !== null && state.dailyHistory.length > 0
                    ? state.dailyHistory
                        .map(
                          (h) =>
                            `${h.dayNumber}日目：${h.executedPlayerId !== null ? (participants.find((p) => p.id === h.executedPlayerId)?.name ?? "処刑") : "処刑なし"}`,
                        )
                        .join("｜")
                    : "投票履歴はありません"
                }
                onClick={() => setDialog("history")}
              />
            </li>
            <li>
              <ListRow
                icon="menu_book"
                title="役職の能力と勝利条件"
                sub="村人陣営：すべての人狼を処刑すると勝利"
                trailing="chevron"
                onClick={() => setDialog("roles")}
              />
            </li>
          </ul>
        </div>
        <NavBar
          current="vote"
          onNavigate={navTo}
          voteDisabled={mode === "recruiting"}
        />
      </>
    );
  };

  const renderMemo = () => {
    const abilityMemos: readonly Memo[] =
      state !== null
        ? state.privateAbilityHistory.map((h, i) => ({
            id: `ability-${i}`,
            title: `${h.kind === "medium" ? "霊能結果" : NIGHT_ACTION_LABELS[h.kind]}：${participants.find((p) => p.id === h.targetPlayerId)?.name ?? h.targetPlayerId}`,
            sub:
              h.result !== undefined
                ? `${h.dayNumber}日目：${h.result === "werewolf" ? "●（黒）" : "○（白）"}`
                : `${h.dayNumber}日目`,
            icon: h.kind === "guard" ? "shield" : "auto_awesome",
            pinned: true,
          }))
        : [];
    const visibleMemos: readonly Memo[] =
      memoTab === "free"
        ? [...userMemos, ...pinnedMemos]
        : [
            ...pinnedMemos,
            ...abilityMemos.filter(
              (a) => !pinnedMemos.some((p) => p.id === a.id),
            ),
          ];
    return (
      <>
        <AppBar
          title="推理メモ"
          leftLabel="村メニューを開く"
          onLeft={openMenu}
        />
        <div className="mv-tabs" role="tablist" aria-label="メモの種類">
          {(
            [
              { value: "free", label: "フリーメモ" },
              { value: "co", label: "CO・結果整理" },
            ] as const
          ).map((t) => {
            const selected = memoTab === t.value;
            return (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`mv-tab${selected ? " mv-tab--selected" : ""}`}
                onClick={() => setMemoTab(t.value)}
              >
                {t.label}
                {selected && <span className="mv-tab__indicator" />}
              </button>
            );
          })}
        </div>
        <div className="mv-body">
          <div
            style={{
              padding: "12px 16px 0",
              display: "flex",
              gap: 8,
              alignItems: "flex-start",
            }}
          >
            <div
              className={`mv-field${memoText.length > 0 ? " mv-field--active" : ""}`}
              style={{ flex: 1 }}
            >
              <span className="mv-field__icon">
                <Icon name="edit_note" />
              </span>
              <label className="mv-field__label" htmlFor="mv-memo-input">
                推理メモを記録…
              </label>
              <input
                id="mv-memo-input"
                className="mv-field__input"
                type="text"
                value={memoText}
                autoComplete="off"
                onChange={(e) => setMemoText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addMemo();
                  }
                }}
              />
            </div>
            <button
              type="button"
              className="mv-iconbtn mv-iconbtn--filled"
              aria-label="メモを保存"
              onClick={addMemo}
            >
              <Icon name="add" filled />
            </button>
          </div>
          <p className="mv-helper">端末に自動保存（他の参加者には非公開）</p>
          {visibleMemos.length === 0 ? (
            <div className="mv-empty">
              <Icon name="edit_note" />
              <span>
                {memoTab === "free"
                  ? "メモはまだありません。上の欄から推理メモを記録できます。"
                  : "CO・結果はまだありません。発言ログのCOから整理できます。"}
              </span>
            </div>
          ) : (
            <ul className="mv-list">
              {visibleMemos.map((m) => (
                <li key={m.id} style={{ position: "relative" }}>
                  <ListRow
                    icon={m.icon}
                    title={m.title}
                    sub={m.sub}
                    selected={selectedMemoId === m.id}
                    onClick={() =>
                      setSelectedMemoId(selectedMemoId === m.id ? null : m.id)
                    }
                  />
                  {!m.pinned && (
                    <button
                      type="button"
                      className="mv-iconbtn"
                      aria-label={`メモ「${m.title}」を削除`}
                      style={{
                        position: "absolute",
                        right: 8,
                        top: "50%",
                        transform: "translateY(-50%)",
                        width: 40,
                        height: 40,
                      }}
                      onClick={() => deleteMemo(m.id)}
                    >
                      <Icon name="delete" small />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="mv-helper" style={{ paddingBottom: 16 }}>
            メモをタップして選択し、「発言に引用」でチャット発言欄へ貼り付けられます。
          </p>
        </div>
        <div className="mv-fab-zone">
          <button type="button" className="mv-fab" onClick={handleQuoteMemo}>
            <Icon name="content_paste" filled />
            発言に引用
          </button>
        </div>
        <NavBar
          current="memo"
          onNavigate={navTo}
          voteDisabled={mode === "recruiting"}
        />
      </>
    );
  };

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

  const renderMenu = () => (
    <>
      <AppBar
        title="村メニュー"
        leftIcon="arrow_back"
        leftLabel="前の画面に戻る"
        onLeft={goBack}
      />
      <div className="mv-body">
        <div className="mv-card mv-card--primary">
          <div className="mv-card__head">{villageTitle}</div>
          <div className="mv-village-id">{villageId}</div>
          <div className="mv-card__body">
            {liveComposition !== undefined && liveCapacity !== null
              ? `${liveCapacity}人村・配役（狼${liveComposition.werewolf} 占${liveComposition.seer} 霊${liveComposition.medium} 狩${liveComposition.bodyguard} 狂${liveComposition.madman} 村${liveComposition.villager}）｜${dayNumber}日目・${phaseShort}`
              : createdEvent !== undefined &&
                  createdEvent.payload.kind === "village_created"
                ? `${createdEvent.payload.maxPlayers}人村・配役（狼${createdEvent.payload.roleComposition.werewolf} 占${createdEvent.payload.roleComposition.seer} 霊${createdEvent.payload.roleComposition.medium} 狩${createdEvent.payload.roleComposition.bodyguard} 狂${createdEvent.payload.roleComposition.madman} 村${createdEvent.payload.roleComposition.villager}）｜${dayNumber}日目・${phaseShort}`
                : `${participants.length}人村｜${dayNumber}日目・${phaseShort}`}
          </div>
        </div>
        <ul className="mv-list" style={{ marginTop: 8 }}>
          <li>
            <ListRow
              icon="gavel"
              title="村のルール・役職構成"
              sub="レギュレーション、禁止事項、役職一覧"
              trailing="chevron"
              onClick={() => setDialog("rules")}
            />
          </li>
          <li>
            <ListRow
              icon="notifications"
              title="更新通知を受け取る"
              sub="参加中の村の開始時にプッシュ通知"
              trailing="switch"
              switchOn={settings.notifications}
              switchLabel="更新通知を受け取る"
              onSwitchChange={toggleNotifications}
              onClick={() => toggleNotifications(!settings.notifications)}
            />
          </li>
          <li>
            <ListRow
              icon="logout"
              title="ロビーへ戻る"
              sub="村一覧画面へ移動する"
              onClick={() => navigate("lobby", "slide-in")}
            />
          </li>
        </ul>
      </div>
    </>
  );

  const renderLobby = () => (
    <>
      <AppBar
        title="村一覧（ロビー）"
        leftIcon="arrow_back"
        leftLabel="村に戻る"
        onLeft={goBack}
      />
      <div className="mv-body">
        {props.user !== null && (
          <div style={{ padding: "12px 16px 0", display: "flex", gap: 8 }}>
            <div className="mv-field mv-field--no-float" style={{ flex: 1 }}>
              <span className="mv-field__icon">
                <Icon name="add_home" />
              </span>
              <input
                className="mv-field__input"
                type="text"
                value={newVillageName}
                placeholder="新しい村の名前…"
                aria-label="新しい村の名前"
                onChange={(e) => setNewVillageName(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="mv-btn"
              style={{ height: 56 }}
              disabled={busyAction || newVillageName.trim().length === 0}
              onClick={async () => {
                setBusyAction(true);
                try {
                  const created = await createVillage({
                    name: newVillageName.trim(),
                    roleComposition: {
                      villager: 3,
                      werewolf: 2,
                      madman: 1,
                      seer: 1,
                      medium: 1,
                      bodyguard: 1,
                    },
                  });
                  props.onOpenVillage?.(created.villageId);
                } catch (e) {
                  showSnackbar(
                    e instanceof Error ? e.message : "村の作成に失敗しました。",
                  );
                } finally {
                  setBusyAction(false);
                }
              }}
            >
              作成
            </button>
          </div>
        )}
        {lobbyLoading ? (
          <div className="mv-empty">
            <Icon name="sync" />
            <span>村一覧を読み込んでいます。</span>
          </div>
        ) : lobbyError !== null ? (
          <div className="mv-empty">
            <Icon name="error" />
            <span>{lobbyError}</span>
          </div>
        ) : lobbyVillages.length === 0 ? (
          <div className="mv-empty">
            <Icon name="campaign" />
            <span>村がまだありません。上の欄から新しい村を作成できます。</span>
          </div>
        ) : (
          <ul className="mv-list" style={{ marginTop: 12 }}>
            {lobbyVillages.map((v) => (
              <li key={v.id}>
                <ListRow
                  icon="campaign"
                  iconTertiary
                  title={v.title}
                  sub={`${STATUS_LABELS[v.status]}｜${v.playerCount}/${v.maxPlayers} 人`}
                  trailing="chevron"
                  onClick={() => props.onOpenVillage?.(v.id)}
                />
              </li>
            ))}
          </ul>
        )}
        {(props.onOpenTokens !== undefined ||
          props.onOpenMuse !== undefined) && (
          <ul className="mv-list">
            {props.onOpenTokens !== undefined && (
              <li>
                <ListRow
                  icon="key"
                  title="APIトークン管理"
                  sub="AIエージェント用のトークンを管理する"
                  trailing="chevron"
                  onClick={() => props.onOpenTokens?.()}
                />
              </li>
            )}
            {props.onOpenMuse !== undefined && (
              <li>
                <ListRow
                  icon="smart_toy"
                  title="Museかんたん導入"
                  sub="AIを村に参加させる手順を確認する"
                  trailing="chevron"
                  onClick={() => props.onOpenMuse?.()}
                />
              </li>
            )}
          </ul>
        )}
      </div>
    </>
  );

  const renderDialog = () => {
    if (dialog === null) return null;
    const close = () => setDialog(null);
    const shell = (title: string, body: React.ReactNode) => (
      <div className="mv-dialog-overlay">
        <button
          type="button"
          className="mv-dialog-backdrop"
          aria-label="ダイアログを閉じる"
          onClick={close}
        />
        <div
          className="mv-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <h2 className="mv-dialog__title">{title}</h2>
          {body}
          <div className="mv-dialog__actions">
            <button type="button" className="mv-textbtn" onClick={close}>
              閉じる
            </button>
          </div>
        </div>
      </div>
    );
    if (dialog === "rules") {
      return shell(
        "村のルール・役職構成",
        <div className="mv-dialog__body">
          <p>
            {liveComposition !== undefined && liveCapacity !== null
              ? `${liveCapacity}人村・配役（狼${liveComposition.werewolf} 占${liveComposition.seer} 霊${liveComposition.medium} 狩${liveComposition.bodyguard} 狂${liveComposition.madman} 村${liveComposition.villager}）`
              : createdEvent !== undefined &&
                  createdEvent.payload.kind === "village_created"
                ? `${createdEvent.payload.maxPlayers}人村・配役（狼${createdEvent.payload.roleComposition.werewolf} 占${createdEvent.payload.roleComposition.seer} 霊${createdEvent.payload.roleComposition.medium} 狩${createdEvent.payload.roleComposition.bodyguard} 狂${createdEvent.payload.roleComposition.madman} 村${createdEvent.payload.roleComposition.villager}）`
                : `${participants.length}人村`}
          </p>
          <p>
            昼は議論して処刑投票先をセットします。夜は占い・護衛・襲撃などの能力を行使します。
          </p>
          <p>
            発言は1件200文字までです。独り言と囁きは他の参加者に公開されません。
          </p>
          <p style={{ marginTop: 12 }}>
            村人：すべての人狼を処刑すると勝利。人狼：村人と人狼が同数になると勝利。狂人：人狼陣営として勝利を目指します。
          </p>
        </div>,
      );
    }
    if (dialog === "roles") {
      return shell(
        "役職の能力と勝利条件",
        <div className="mv-dialog__body">
          <ul className="mv-list" style={{ padding: 0 }}>
            <li>
              <ListRow
                icon="group"
                title="村人"
                sub="能力なし｜村人陣営：すべての人狼を処刑すると勝利"
              />
            </li>
            <li>
              <ListRow
                icon="pets"
                title="人狼"
                sub="夜に襲撃先を選ぶ（1日目はダミー襲撃）｜人狼陣営：同数で勝利"
              />
            </li>
            <li>
              <ListRow
                icon="auto_awesome"
                title="占い師"
                sub="夜に1人の正体を占う"
              />
            </li>
            <li>
              <ListRow
                icon="visibility"
                title="霊能者"
                sub="処刑された人の正体を知る"
              />
            </li>
            <li>
              <ListRow
                icon="shield"
                title="狩人"
                sub="夜に1人を襲撃から守る（2日目以降）"
              />
            </li>
            <li>
              <ListRow
                icon="theater_comedy"
                title="狂人"
                sub="人狼陣営として惑わす"
              />
            </li>
          </ul>
          <p style={{ marginTop: 12 }}>
            あなたの役職：{selfRoleLabel}
            {selfAlive ? "（生存中）" : ""}
          </p>
        </div>,
      );
    }
    if (dialog === "history") {
      return shell(
        "過去の投票履歴",
        <div className="mv-dialog__body">
          {state !== null && state.dailyHistory.length > 0 ? (
            state.dailyHistory.map((h) => (
              <p key={h.dayNumber}>
                {h.dayNumber}日目：処刑{" "}
                {h.executedPlayerId !== null
                  ? (participants.find((p) => p.id === h.executedPlayerId)
                      ?.name ?? h.executedPlayerId)
                  : "なし"}
                {h.victimPlayerIds.length > 0
                  ? `｜夜の犠牲者 ${h.victimPlayerIds.map((id) => participants.find((p) => p.id === id)?.name ?? id).join("・")}`
                  : ""}
              </p>
            ))
          ) : (
            <p>投票履歴はありません。</p>
          )}
        </div>,
      );
    }
    // search
    const matchCount = messages.filter((m) => {
      if (
        searchKeyword.trim().length > 0 &&
        !m.body.includes(searchKeyword.trim()) &&
        !m.title.includes(searchKeyword.trim())
      )
        return false;
      if (searchSpeakerId.length > 0 && m.speakerId !== searchSpeakerId)
        return false;
      return true;
    }).length;
    return shell(
      "ログ検索・日付ジャンプ",
      <div>
        <div className="mv-field mv-field--no-float" style={{ marginTop: 4 }}>
          <span className="mv-field__icon">
            <Icon name="search" />
          </span>
          <input
            className="mv-field__input"
            type="text"
            value={searchKeyword}
            placeholder="キーワード…"
            aria-label="ログ検索キーワード"
            onChange={(e) => setSearchKeyword(e.target.value)}
          />
        </div>
        <div className="mv-field mv-field--no-float" style={{ marginTop: 12 }}>
          <span className="mv-field__icon">
            <Icon name="person" />
          </span>
          <select
            aria-label="発言者で絞込"
            value={searchSpeakerId}
            onChange={(e) => setSearchSpeakerId(e.target.value)}
            style={{
              flex: 1,
              border: 0,
              outline: "none",
              background: "transparent",
              color: "var(--mv-on-surface)",
              font: "inherit",
              fontSize: 16,
            }}
          >
            <option value="">すべての発言者</option>
            {participants.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="mv-field mv-field--no-float" style={{ marginTop: 12 }}>
          <span className="mv-field__icon">
            <Icon name="calendar_month" />
          </span>
          <input
            className="mv-field__input"
            type="number"
            min={1}
            value={searchDay}
            placeholder="日数（例：2）"
            aria-label="日付でジャンプ"
            onChange={(e) => setSearchDay(e.target.value)}
          />
        </div>
        <p className="mv-dialog__body" style={{ marginTop: 12 }}>
          一致する発言 {matchCount}件
          {searchDay.trim().length > 0
            ? `｜${searchDay}日目のログへジャンプします`
            : ""}
        </p>
        <div className="mv-dialog__actions" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="mv-btn"
            style={{ height: 48 }}
            onClick={() => {
              setSearchQuery(searchKeyword.trim());
              setSpeakerFilterId(
                searchSpeakerId.length > 0 ? searchSpeakerId : null,
              );
              setDialog(null);
              navigate("log", "fade");
            }}
          >
            ログを開く
          </button>
        </div>
      </div>,
    );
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
        {screen === "log" && renderLog()}
        {screen === "participants" && renderParticipants()}
        {screen === "vote" && renderVote()}
        {screen === "memo" && renderMemo()}
        {screen === "menu" && renderMenu()}
        {screen === "lobby" && renderLobby()}
      </div>
      {renderDialog()}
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
