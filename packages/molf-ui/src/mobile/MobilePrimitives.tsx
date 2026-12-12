import { type ReactNode, useState } from "react";
import type { UpdateVillageSettingsPayload } from "../api";
import { Avatar } from "../components/Avatar";
import { ROLE_LABELS } from "../format";
import type { ParticipantKind, RoleId } from "../types";
import { ROLE_EDITOR_ORDER, validateVillageSettings } from "../village-helpers";

export type MobileScreen =
  | "log"
  | "participants"
  | "vote"
  | "memo"
  | "menu"
  | "lobby";

export type RowTone = "public" | "monologue" | "wolf" | "grave" | "system";

export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable: keep in-memory state only
  }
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

export function ListRow(props: {
  readonly icon: string;
  readonly leading?: ReactNode;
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
      <span
        aria-hidden="true"
        className={`mv-switch${props.switchOn ? " mv-switch--on" : ""}`}
      >
        <span className="mv-switch__knob" />
      </span>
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
      <button
        type="button"
        role="switch"
        aria-checked={props.switchOn === true}
        aria-label={props.switchLabel ?? props.title}
        className={cls}
        onClick={() => props.onSwitchChange?.(!(props.switchOn === true))}
      >
        {body}
      </button>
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

export function AppBar(props: {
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

export function NavBar(props: {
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

export interface MobileVillageSettingsEditorProps {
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

export function MobileVillageSettingsEditor(
  props: MobileVillageSettingsEditorProps,
) {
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

  const { totalSeats, warning } = validateVillageSettings({
    daySec,
    voteSec,
    nightSec,
    composition,
    participantCount,
  });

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
