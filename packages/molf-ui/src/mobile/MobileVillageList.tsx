import { useCallback, useEffect, useState } from "react";
import { buildDiscordLoginUrl, createVillage, fetchVillages } from "../api";
import { STATUS_LABELS } from "../format";
import type {
  AuthUser,
  VillageId,
  VillageIndexItem,
  VillageStatus,
} from "../types";
import { ACTIVE_VILLAGE_STATUSES } from "../types";
import { ChipGroup, Icon, ListRow, loadJson } from "./MobileVillage";
import "./mobile.css";

export interface MobileVillageListProps {
  readonly user: AuthUser | null;
  readonly onOpenVillage: (villageId: VillageId) => void;
  readonly onOpenTokens?: (() => void) | undefined;
  readonly onOpenMuse?: (() => void) | undefined;
}

type StatusFilter = "all" | "active" | VillageStatus;
const STATUS_FILTERS: readonly { value: StatusFilter; label: string }[] = [
  { value: "active", label: "アクティブ" },
  { value: "all", label: "すべて" },
  { value: "recruiting", label: "募集中" },
  { value: "playing", label: "進行中" },
  { value: "epilogue", label: "エピローグ" },
  { value: "archived", label: "アーカイブ" },
];

export function MobileVillageList(props: MobileVillageListProps) {
  const [filter, setFilter] = useState<StatusFilter>("active");
  const [villages, setVillages] = useState<readonly VillageIndexItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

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
  const autoDark =
    loadJson<{ autoDark?: boolean }>("molf-mobile-settings-v1", {}).autoDark !==
    false;
  const effectiveDark = autoDark ? systemDark : false;

  const load = useCallback(async (target: StatusFilter) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchVillages(
        target === "all"
          ? undefined
          : target === "active"
            ? ACTIVE_VILLAGE_STATUSES
            : target,
      );
      setVillages(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "村一覧の取得に失敗しました");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  const visible = villages.filter(
    (v) => search.trim().length === 0 || v.title.includes(search.trim()),
  );

  const handleCreate = async () => {
    const name = newName.trim();
    if (name.length === 0) {
      setCreateError("村名を入力してください。");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createVillage({
        name,
        roleComposition: {
          villager: 3,
          werewolf: 2,
          madman: 1,
          seer: 1,
          medium: 1,
          bodyguard: 1,
        },
      });
      props.onOpenVillage(created.villageId);
    } catch (e) {
      setCreateError(
        e instanceof Error ? e.message : "村の作成に失敗しました。",
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mv-root" data-theme={effectiveDark ? "dark" : "light"}>
      <div
        className="mv-screen--fade"
        style={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minHeight: 0,
        }}
      >
        <header className="mv-appbar">
          <span className="mv-appbar__title" style={{ paddingLeft: 12 }}>
            村一覧
          </span>
          <button
            type="button"
            className="mv-iconbtn"
            aria-label="村を検索"
            onClick={() => setShowSearch((v) => !v)}
          >
            <Icon name="search" />
          </button>
          <button
            type="button"
            className="mv-iconbtn"
            aria-label="村一覧を再読込"
            onClick={() => {
              void load(filter);
            }}
          >
            <Icon name="refresh" />
          </button>
        </header>
        <div className="mv-fixed-top">
          <ChipGroup
            label="村の状態で絞込"
            value={filter}
            onChange={(v) => setFilter(v)}
            options={STATUS_FILTERS}
          />
          {showSearch && (
            <div className="mv-searchbar" style={{ paddingBottom: 8 }}>
              <div className="mv-field mv-field--no-float">
                <span className="mv-field__icon">
                  <Icon name="search" />
                </span>
                <input
                  className="mv-field__input"
                  type="text"
                  value={search}
                  placeholder="村名で検索…"
                  aria-label="村名で検索"
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>
        <div className="mv-body">
          {loading ? (
            <div className="mv-empty">
              <Icon name="sync" />
              <span>村一覧を読み込んでいます。</span>
            </div>
          ) : error !== null ? (
            <div className="mv-empty">
              <Icon name="error" />
              <span>{error}</span>
              <button
                type="button"
                className="mv-btn"
                style={{ height: 48, marginTop: 8 }}
                onClick={() => {
                  void load(filter);
                }}
              >
                再読込
              </button>
            </div>
          ) : visible.length === 0 ? (
            <div className="mv-empty">
              <Icon name="campaign" />
              <span>
                {search.trim().length > 0
                  ? "検索に一致する村がありません。"
                  : "村がまだありません。下のボタンから新しい村を作成できます。"}
              </span>
            </div>
          ) : (
            <ul className="mv-list" style={{ marginTop: 12 }}>
              {visible.map((v) => (
                <li key={v.id}>
                  <ListRow
                    icon="campaign"
                    iconTertiary
                    title={v.title}
                    sub={`${STATUS_LABELS[v.status]}｜${v.playerCount}/${v.maxPlayers} 人`}
                    trailing="chevron"
                    onClick={() => props.onOpenVillage(v.id)}
                  />
                </li>
              ))}
            </ul>
          )}
          {(props.user !== null || props.onOpenMuse !== undefined) && (
            <ul className="mv-list">
              {props.user !== null && props.onOpenTokens !== undefined && (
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
        <div
          style={{
            flexShrink: 0,
            padding: "8px 16px calc(16px + env(safe-area-inset-bottom))",
            background: "var(--mv-surface)",
          }}
        >
          {props.user !== null ? (
            createOpen ? (
              <div>
                <div
                  style={{ display: "flex", gap: 8, alignItems: "flex-start" }}
                >
                  <div
                    className="mv-field mv-field--no-float"
                    style={{ flex: 1 }}
                  >
                    <span className="mv-field__icon">
                      <Icon name="add_home" />
                    </span>
                    <input
                      className="mv-field__input"
                      type="text"
                      value={newName}
                      placeholder="新しい村の名前…"
                      aria-label="新しい村の名前"
                      maxLength={100}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleCreate();
                        }
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="mv-btn"
                    style={{ height: 56 }}
                    disabled={creating}
                    onClick={() => {
                      void handleCreate();
                    }}
                  >
                    {creating ? "作成中…" : "作成"}
                  </button>
                </div>
                {createError !== null && (
                  <p
                    role="alert"
                    style={{
                      color: "var(--mv-error)",
                      fontSize: 14,
                      lineHeight: "20px",
                      margin: "8px 0 0",
                    }}
                  >
                    {createError}
                  </p>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="mv-btn mv-btn--wide"
                style={{ width: "100%" }}
                onClick={() => setCreateOpen(true)}
              >
                <Icon name="add_home" filled small />
                新しい村を作成
              </button>
            )
          ) : (
            <div>
              <p
                className="mv-helper"
                style={{ padding: "0 0 8px", textAlign: "center" }}
              >
                ログインすると村を作成して参加できます。
              </p>
              <a
                className="mv-btn mv-btn--wide"
                style={{ width: "100%", textDecoration: "none" }}
                href={buildDiscordLoginUrl("/")}
              >
                <Icon name="login" filled small />
                Discordでログイン
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
