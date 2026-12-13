import { type ReactNode, useEffect, useState } from "react";
import type { TrustedSystemState } from "../../types";
import { Icon, ListRow } from "../MobilePrimitives";
import type { DialogKind, MvMessage, MvParticipant } from "../types";

export interface MobileDialogsProps {
  readonly dialog: DialogKind;
  readonly onClose: () => void;
  readonly rulesSummary: string;
  readonly selfRoleLabel: string;
  readonly selfAlive: boolean;
  readonly state: TrustedSystemState | null;
  readonly participants: readonly MvParticipant[];
  readonly messages: readonly MvMessage[];
  readonly onApplySearch: (filters: {
    readonly query: string;
    readonly speakerId: string | null;
    readonly day: number | null;
  }) => void;
}

export function MobileDialogs(props: MobileDialogsProps) {
  const {
    dialog,
    onClose,
    rulesSummary,
    selfRoleLabel,
    selfAlive,
    state,
    participants,
    messages,
    onApplySearch,
  } = props;

  const [searchKeyword, setSearchKeyword] = useState("");
  const [searchSpeakerId, setSearchSpeakerId] = useState<string>("");
  const [searchDay, setSearchDay] = useState("");

  useEffect(() => {
    if (dialog === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, onClose]);

  if (dialog === null) return null;

  const shell = (title: string, body: ReactNode) => (
    <div className="mv-dialog-overlay">
      <button
        type="button"
        className="mv-dialog-backdrop"
        aria-label="ダイアログを閉じる"
        onClick={onClose}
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
          <button type="button" className="mv-textbtn" onClick={onClose}>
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
        <p>{rulesSummary}</p>
        <p>
          昼は議論して処刑投票先をセットします。夜は占い・護衛・襲撃などの能力を行使します。
        </p>
        <p>
          発言は1件300文字までです。独り言と囁きは他の参加者に公開されません。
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

  const parsedDay = /^\d+$/.test(searchDay.trim())
    ? Number(searchDay.trim())
    : null;
  const nextDayFilter = parsedDay !== null && parsedDay >= 1 ? parsedDay : null;
  const matchCount = messages.filter((m) => {
    if (nextDayFilter !== null && m.dayNumber !== nextDayFilter) return false;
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
        {nextDayFilter !== null
          ? `｜${nextDayFilter}日目のログへジャンプします`
          : ""}
      </p>
      <div className="mv-dialog__actions" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="mv-btn"
          style={{ height: 48 }}
          onClick={() =>
            onApplySearch({
              query: searchKeyword.trim(),
              speakerId: searchSpeakerId.length > 0 ? searchSpeakerId : null,
              day: nextDayFilter,
            })
          }
        >
          ログを開く
        </button>
      </div>
    </div>,
  );
}
