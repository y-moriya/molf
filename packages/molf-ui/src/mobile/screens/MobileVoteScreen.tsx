import { useState } from "react";
import { MobileDeadlineCard } from "../../components/PhaseTimer";
import { type ActionGuide, NIGHT_ACTION_LABELS } from "../../format";
import type { NightActionKind, TrustedSystemState } from "../../types";
import {
  AppBar,
  Icon,
  ListRow,
  type MobileScreen,
  NavBar,
} from "../MobilePrimitives";
import type { DialogKind, MobileUiMode, MvParticipant } from "../types";

interface TargetOption {
  readonly id: string;
  readonly name: string;
}

function Dropdown(cfg: {
  readonly label: string;
  readonly icon: string;
  readonly valueId: string;
  readonly valueName: string;
  readonly options: readonly TargetOption[];
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onSelect: (id: string) => void;
  readonly helper: string;
}) {
  return (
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
            {cfg.options.map((o) => {
              const selected = o.id === cfg.valueId;
              return (
                <button
                  key={o.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`mv-menu__item${selected ? " mv-menu__item--selected" : ""}`}
                  onClick={() => cfg.onSelect(o.id)}
                >
                  {selected ? (
                    <Icon name="check" small />
                  ) : (
                    <span style={{ width: 18 }} />
                  )}
                  {o.name}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <p className="mv-helper" style={{ paddingLeft: 44 }}>
        {cfg.helper}
      </p>
    </div>
  );
}

export interface MobileVoteScreenProps {
  readonly appBarTitle: string;
  readonly state: TrustedSystemState | null;
  readonly guide: ActionGuide;
  readonly mode: MobileUiMode;
  readonly dayNumber: number;
  readonly phaseShort: string;
  readonly selfRoleLabel: string;
  readonly selfAlive: boolean;
  readonly phaseEndsAtIso: string | null;
  readonly phaseDurationMs: number | null;
  readonly participants: readonly MvParticipant[];
  readonly voteOptions: readonly TargetOption[];
  readonly voteTargetId: string;
  readonly onSelectVoteTarget: (id: string) => void;
  readonly onVote: () => void;
  readonly nightKind: NightActionKind | null;
  readonly nightOptions: readonly TargetOption[];
  readonly nightTargetId: string;
  readonly onSelectNightTarget: (id: string) => void;
  readonly onNight: () => void;
  readonly busyAction: boolean;
  readonly onOpenMenu: () => void;
  readonly onNavigate: (screen: MobileScreen) => void;
  readonly onOpenDialog: (dialog: Exclude<DialogKind, null>) => void;
}

export function MobileVoteScreen(props: MobileVoteScreenProps) {
  const {
    appBarTitle,
    state,
    guide,
    mode,
    dayNumber,
    phaseShort,
    selfRoleLabel,
    selfAlive,
    phaseEndsAtIso,
    phaseDurationMs,
    participants,
    voteOptions,
    voteTargetId,
    onSelectVoteTarget,
    onVote,
    nightKind,
    nightOptions,
    nightTargetId,
    onSelectNightTarget,
    onNight,
    busyAction,
    onOpenMenu,
    onNavigate,
    onOpenDialog,
  } = props;

  const [voteMenuOpen, setVoteMenuOpen] = useState(false);
  const [nightMenuOpen, setNightMenuOpen] = useState(false);

  const isNight = nightKind !== null;
  const currentVoteName =
    voteOptions.find((o) => o.id === voteTargetId)?.name ?? "未選択";
  const nightTargetName =
    nightOptions.find((o) => o.id === nightTargetId)?.name ?? "未選択";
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
        onLeft={onOpenMenu}
      />
      <div className="mv-body">
        {mode === "ended" ? (
          <div className="mv-card mv-card--secondary">
            <div className="mv-card__head">{guide.badge}</div>
            <div className="mv-card__body">{guide.headline}</div>
          </div>
        ) : (
          <>
            <MobileDeadlineCard
              nightKind={nightKind}
              dayNumber={dayNumber}
              phaseShort={phaseShort}
              selfRoleLabel={selfRoleLabel}
              selfAlive={selfAlive}
              phaseEndsAt={phaseEndsAtIso}
              phaseDurationMs={phaseDurationMs}
            />
            {isNight ? (
              <>
                <Dropdown
                  label={`${NIGHT_ACTION_LABELS[nightKind]}先`}
                  icon={
                    nightKind === "fortune"
                      ? "auto_awesome"
                      : nightKind === "guard"
                        ? "shield"
                        : "how_to_vote"
                  }
                  valueId={nightTargetId}
                  valueName={nightTargetName}
                  options={nightOptions}
                  open={nightMenuOpen}
                  onToggle={() => setNightMenuOpen((v) => !v)}
                  onSelect={(id) => {
                    onSelectNightTarget(id);
                    setNightMenuOpen(false);
                  }}
                  helper="更新時刻まで何度でも変更できます"
                />
                <div className="mv-btn-row" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="mv-btn mv-btn--wide"
                    disabled={busyAction || nightOptions.length === 0}
                    onClick={onNight}
                  >
                    <Icon name="check_circle" filled small />
                    {NIGHT_ACTION_LABELS[nightKind]}をセットする
                  </button>
                </div>
              </>
            ) : (
              <>
                <Dropdown
                  label="処刑投票の対象"
                  icon="how_to_vote"
                  valueId={voteTargetId}
                  valueName={currentVoteName}
                  options={voteOptions}
                  open={voteMenuOpen}
                  onToggle={() => setVoteMenuOpen((v) => !v)}
                  onSelect={(id) => {
                    onSelectVoteTarget(id);
                    setVoteMenuOpen(false);
                  }}
                  helper="更新時刻まで何度でも変更できます"
                />
                <div className="mv-btn-row" style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="mv-btn mv-btn--wide"
                    disabled={busyAction || voteUnavailable}
                    onClick={onVote}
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
              onClick={() => onOpenDialog("history")}
            />
          </li>
          <li>
            <ListRow
              icon="menu_book"
              title="役職の能力と勝利条件"
              sub="村人陣営：すべての人狼を処刑すると勝利"
              trailing="chevron"
              onClick={() => onOpenDialog("roles")}
            />
          </li>
        </ul>
      </div>
      <NavBar
        current="vote"
        onNavigate={onNavigate}
        voteDisabled={mode === "recruiting"}
      />
    </>
  );
}
