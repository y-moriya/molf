import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createVillage, fetchVillages } from "../api";
import { ROLE_LABELS, STATUS_LABELS } from "../format";
import type {
  AuthUser,
  RoleId,
  VillageId,
  VillageIndexItem,
  VillageStatus,
} from "../types";
import { ACTIVE_VILLAGE_STATUSES } from "../types";

interface VillageListPageProps {
  readonly user: AuthUser | null;
  readonly onOpenVillage: (villageId: VillageId) => void;
  readonly onOpenMuseSetup?: (() => void) | undefined;
}

const STATUS_FILTERS: readonly {
  readonly value: "all" | "active" | VillageStatus;
  readonly label: string;
}[] = [
  { value: "active", label: "アクティブ" },
  { value: "all", label: "すべて" },
  { value: "recruiting", label: "募集中" },
  { value: "playing", label: "進行中" },
  { value: "epilogue", label: "エピローグ" },
  { value: "archived", label: "アーカイブ" },
];

const DEFAULT_COMPOSITION: Readonly<Record<RoleId, number>> = {
  villager: 3,
  werewolf: 1,
  madman: 1,
  seer: 1,
  medium: 1,
  bodyguard: 1,
};

export function VillageListPage(props: VillageListPageProps) {
  const { user, onOpenVillage, onOpenMuseSetup } = props;
  const [filter, setFilter] = useState<"all" | "active" | VillageStatus>(
    "active",
  );
  const [villages, setVillages] = useState<readonly VillageIndexItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [villageName, setVillageName] = useState("");
  const [composition, setComposition] = useState<Record<RoleId, number>>({
    ...DEFAULT_COMPOSITION,
  });
  const [openVote, setOpenVote] = useState(true);
  const [daySeconds, setDaySeconds] = useState(300);
  const [voteSeconds, setVoteSeconds] = useState(60);
  const [nightSeconds, setNightSeconds] = useState(60);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const nameInputId = useId();

  const loadVillages = useCallback(
    async (targetFilter: "all" | "active" | VillageStatus) => {
      setLoading(true);
      setError(null);
      try {
        const list = await fetchVillages(
          targetFilter === "all"
            ? undefined
            : targetFilter === "active"
              ? ACTIVE_VILLAGE_STATUSES
              : targetFilter,
        );
        setVillages(list);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "村一覧の取得に失敗しました",
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadVillages(filter);
  }, [filter, loadVillages]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }
    if (dialogOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [dialogOpen]);

  const totalPlayers = Object.values(composition).reduce((a, b) => a + b, 0);

  const handleCreateSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = villageName.trim();
    if (trimmed.length === 0) {
      setCreateError("村名を入力してください。");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createVillage({
        name: trimmed,
        roleComposition: composition,
        openVote,
        dayDurationMs: Math.max(1, daySeconds) * 1000,
        voteDurationMs: Math.max(1, voteSeconds) * 1000,
        nightDurationMs: Math.max(1, nightSeconds) * 1000,
      });
      setDialogOpen(false);
      setVillageName("");
      onOpenVillage(created.villageId);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "村の作成に失敗しました",
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <main className="page-container">
      <div className="page-header-row">
        <div>
          <h1>村一覧</h1>
          <p className="muted-text">
            参加または観戦する村を選択してください（進行中でも公開ログのみ観戦可能です）。
          </p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              void loadVillages(filter);
            }}
          >
            再読込
          </button>
          {onOpenMuseSetup !== undefined && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onOpenMuseSetup}
            >
              Muse で AI を参加させる
            </button>
          )}
          {user !== null && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setCreateError(null);
                setDialogOpen(true);
              }}
            >
              新しい村を作成
            </button>
          )}
        </div>
      </div>

      <search>
        <div
          className="filter-tabs"
          role="tablist"
          aria-label="村ステータス絞込"
        >
          {STATUS_FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={filter === item.value}
              className={
                filter === item.value ? "filter-tab active" : "filter-tab"
              }
              onClick={() => setFilter(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </search>

      {error !== null && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <p className="muted-text">読み込み中...</p>
      ) : villages.length === 0 ? (
        <div className="empty-box">
          <p>該当する村がありません。</p>
        </div>
      ) : (
        <ul className="village-grid">
          {villages.map((v) => {
            const canParticipate = v.status === "recruiting" && user !== null;
            return (
              <li key={v.id} className="village-card">
                <div className="village-card-top">
                  <span className={`status-badge status-${v.status}`}>
                    {STATUS_LABELS[v.status]}
                  </span>
                  <span className="player-count-pill">
                    {v.playerCount} / {v.maxPlayers} 人
                  </span>
                </div>
                <h2 className="village-card-title">{v.title}</h2>
                <p className="village-meta">ID: {v.id}</p>
                <div className="village-card-footer">
                  <button
                    type="button"
                    className={
                      canParticipate ? "btn btn-primary" : "btn btn-secondary"
                    }
                    onClick={() => onOpenVillage(v.id)}
                  >
                    {canParticipate
                      ? "参加 / 入室"
                      : v.status === "playing"
                        ? "観戦 / 状況を見る"
                        : "ログを見る"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        className="modal-dialog"
        onClose={() => {
          const dialog = dialogRef.current;
          if (dialog !== null) {
            dialog.returnValue = "";
          }
          setDialogOpen(false);
        }}
      >
        <div className="dialog-body">
          <h1 id={titleId} className="dialog-title">
            新しい村を作成
          </h1>
          <form onSubmit={handleCreateSubmit} className="stack-form">
            <div className="field">
              <label htmlFor={nameInputId}>
                村名 <span aria-hidden="true">*</span>
              </label>
              <input
                id={nameInputId}
                name="villageName"
                type="text"
                required
                minLength={1}
                maxLength={100}
                value={villageName}
                onChange={(e) => setVillageName(e.target.value)}
                placeholder="例: 人間＋AI 8人村テスト"
                autoFocus
              />
            </div>

            <fieldset className="role-fieldset">
              <legend>配役構成（合計 {totalPlayers} 人、ダミー枠含む）</legend>
              <div className="role-grid">
                {(Object.keys(DEFAULT_COMPOSITION) as RoleId[]).map((role) => {
                  const fieldId = `role-count-${role}`;
                  return (
                    <div key={role} className="role-field-item">
                      <label htmlFor={fieldId}>{ROLE_LABELS[role]}</label>
                      <input
                        id={fieldId}
                        name={role}
                        type="number"
                        min={role === "villager" || role === "werewolf" ? 1 : 0}
                        max={20}
                        value={composition[role]}
                        onChange={(e) => {
                          const val = Number.parseInt(e.target.value, 10);
                          setComposition((prev) => ({
                            ...prev,
                            [role]: Number.isFinite(val) && val >= 0 ? val : 0,
                          }));
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className="role-fieldset">
              <legend>フェーズ時間（秒）</legend>
              <div className="role-grid">
                <div className="role-field-item">
                  <label htmlFor="create-day-sec">昼（議論）</label>
                  <input
                    id="create-day-sec"
                    name="daySeconds"
                    type="number"
                    min={1}
                    max={3600}
                    value={daySeconds}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      setDaySeconds(Number.isFinite(val) && val >= 1 ? val : 1);
                    }}
                  />
                </div>
                <div className="role-field-item">
                  <label htmlFor="create-vote-sec">投票</label>
                  <input
                    id="create-vote-sec"
                    name="voteSeconds"
                    type="number"
                    min={1}
                    max={3600}
                    value={voteSeconds}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      setVoteSeconds(
                        Number.isFinite(val) && val >= 1 ? val : 1,
                      );
                    }}
                  />
                </div>
                <div className="role-field-item">
                  <label htmlFor="create-night-sec">夜</label>
                  <input
                    id="create-night-sec"
                    name="nightSeconds"
                    type="number"
                    min={1}
                    max={3600}
                    value={nightSeconds}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      setNightSeconds(
                        Number.isFinite(val) && val >= 1 ? val : 1,
                      );
                    }}
                  />
                </div>
              </div>
            </fieldset>

            <div className="checkbox-row">
              <input
                id="create-open-vote"
                name="openVote"
                type="checkbox"
                checked={openVote}
                onChange={(e) => setOpenVote(e.target.checked)}
              />
              <label htmlFor="create-open-vote">
                公開投票（開票時に投票先を公開する）
              </label>
            </div>

            {createError !== null && (
              <p className="error-text" role="alert" aria-live="polite">
                {createError}
              </p>
            )}

            <div className="dialog-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDialogOpen(false)}
                disabled={creating}
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={creating}
              >
                {creating ? "作成中..." : "村を作成"}
              </button>
            </div>
          </form>
        </div>
      </dialog>
    </main>
  );
}
