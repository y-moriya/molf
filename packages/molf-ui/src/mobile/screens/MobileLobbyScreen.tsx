import { useState } from "react";
import { STATUS_LABELS } from "../../format";
import { useVillageList } from "../../hooks/useVillageList";
import type { AuthUser, VillageId } from "../../types";
import { AppBar, Icon, ListRow } from "../MobilePrimitives";

export interface MobileLobbyScreenProps {
  readonly user: AuthUser | null;
  readonly onBack: () => void;
  readonly onOpenVillage?: ((villageId: VillageId) => void) | undefined;
  readonly onOpenTokens?: (() => void) | undefined;
  readonly onOpenMuse?: (() => void) | undefined;
  readonly onNotify: (message: string) => void;
}

export function MobileLobbyScreen(props: MobileLobbyScreenProps) {
  const { user, onBack, onOpenVillage, onOpenTokens, onOpenMuse, onNotify } =
    props;

  const { villages, loading, error, creating, createNewVillage } =
    useVillageList({ initialFilter: "all" });
  const [newVillageName, setNewVillageName] = useState("");

  const handleCreate = async () => {
    const created = await createNewVillage({ name: newVillageName });
    if (created !== null) {
      onOpenVillage?.(created.villageId);
    } else if (newVillageName.trim().length > 0) {
      onNotify("村の作成に失敗しました。");
    }
  };

  return (
    <>
      <AppBar
        title="村一覧（ロビー）"
        leftIcon="arrow_back"
        leftLabel="村に戻る"
        onLeft={onBack}
      />
      <div className="mv-body">
        {user !== null && (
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
              disabled={creating || newVillageName.trim().length === 0}
              onClick={() => {
                void handleCreate();
              }}
            >
              作成
            </button>
          </div>
        )}
        {loading ? (
          <div className="mv-empty">
            <Icon name="sync" />
            <span>村一覧を読み込んでいます。</span>
          </div>
        ) : error !== null ? (
          <div className="mv-empty">
            <Icon name="error" />
            <span>{error}</span>
          </div>
        ) : villages.length === 0 ? (
          <div className="mv-empty">
            <Icon name="campaign" />
            <span>村がまだありません。上の欄から新しい村を作成できます。</span>
          </div>
        ) : (
          <ul className="mv-list" style={{ marginTop: 12 }}>
            {villages.map((v) => (
              <li key={v.id}>
                <ListRow
                  icon="campaign"
                  iconTertiary
                  title={v.title}
                  sub={`${STATUS_LABELS[v.status]}｜${v.playerCount}/${v.maxPlayers} 人`}
                  trailing="chevron"
                  onClick={() => onOpenVillage?.(v.id)}
                />
              </li>
            ))}
          </ul>
        )}
        {(onOpenTokens !== undefined || onOpenMuse !== undefined) && (
          <ul className="mv-list">
            {onOpenTokens !== undefined && (
              <li>
                <ListRow
                  icon="key"
                  title="APIトークン管理"
                  sub="AIエージェント用のトークンを管理する"
                  trailing="chevron"
                  onClick={() => onOpenTokens?.()}
                />
              </li>
            )}
            {onOpenMuse !== undefined && (
              <li>
                <ListRow
                  icon="smart_toy"
                  title="Museかんたん導入"
                  sub="AIを村に参加させる手順を確認する"
                  trailing="chevron"
                  onClick={() => onOpenMuse?.()}
                />
              </li>
            )}
          </ul>
        )}
      </div>
    </>
  );
}
