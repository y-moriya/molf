import { useMemo, useState } from "react";
import { formatEventClock, NIGHT_ACTION_LABELS } from "../../format";
import type { TrustedSystemState, VillageId } from "../../types";
import {
  AppBar,
  Icon,
  ListRow,
  loadJson,
  type MobileScreen,
  NavBar,
  saveJson,
} from "../MobilePrimitives";
import type { Memo, MobileUiMode, MvParticipant } from "../types";

export interface MobileMemoScreenProps {
  readonly villageId: VillageId;
  readonly state: TrustedSystemState | null;
  readonly participants: readonly MvParticipant[];
  readonly mode: MobileUiMode;
  readonly onOpenMenu: () => void;
  readonly onNavigate: (screen: MobileScreen) => void;
  readonly onNotify: (message: string) => void;
  readonly onQuoteMemo: (quote: string) => void;
}

export function MobileMemoScreen(props: MobileMemoScreenProps) {
  const {
    villageId,
    state,
    participants,
    mode,
    onOpenMenu,
    onNavigate,
    onNotify,
    onQuoteMemo,
  } = props;

  const memoStoreKey = `molf-mobile-memos-${villageId}`;
  const [userMemos, setUserMemos] = useState<readonly Memo[]>(() =>
    loadJson<readonly Memo[]>(memoStoreKey, []),
  );
  const [memoTab, setMemoTab] = useState<"free" | "co">("free");
  const [memoText, setMemoText] = useState("");
  const [selectedMemoId, setSelectedMemoId] = useState<string | null>(null);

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

  const abilityMemos: readonly Memo[] = useMemo(
    () =>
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
        : [],
    [state, participants],
  );

  const visibleMemos: readonly Memo[] = useMemo(() => {
    if (memoTab === "free") {
      return [...userMemos, ...pinnedMemos];
    }
    const pinnedIds = new Set(pinnedMemos.map((p) => p.id));
    return [
      ...pinnedMemos,
      ...abilityMemos.filter((a) => !pinnedIds.has(a.id)),
    ];
  }, [memoTab, userMemos, pinnedMemos, abilityMemos]);

  const addMemo = () => {
    const text = memoText.trim();
    if (text.length === 0) {
      onNotify("メモの内容を入力してください。");
      return;
    }
    const memo: Memo = {
      id: `memo-${Date.now()}`,
      title: text,
      sub: formatEventClock(new Date()),
      icon: "edit_note",
      pinned: false,
    };
    setUserMemos((prev) => {
      const next = [memo, ...prev];
      saveJson(memoStoreKey, next);
      return next;
    });
    setMemoText("");
    onNotify("推理メモを端末に保存しました。");
  };

  const deleteMemo = (id: string) => {
    setUserMemos((prev) => {
      const next = prev.filter((m) => m.id !== id);
      saveJson(memoStoreKey, next);
      return next;
    });
    if (selectedMemoId === id) setSelectedMemoId(null);
    onNotify("メモを削除しました。");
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
      onNotify("引用するメモがありません。メモを選んでください。");
      return;
    }
    onQuoteMemo(quote.slice(0, 300));
  };

  return (
    <>
      <AppBar
        title="推理メモ"
        leftLabel="村メニューを開く"
        onLeft={onOpenMenu}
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
        onNavigate={onNavigate}
        voteDisabled={mode === "recruiting"}
      />
    </>
  );
}
