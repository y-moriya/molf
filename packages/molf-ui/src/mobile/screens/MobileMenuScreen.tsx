import type { VillageId } from "../../types";
import { AppBar, ListRow } from "../MobilePrimitives";

export interface MobileMenuScreenProps {
  readonly villageId: VillageId;
  readonly villageTitle: string;
  readonly summaryText: string;
  readonly notificationsEnabled: boolean;
  readonly onToggleNotifications: (on: boolean) => void;
  readonly onOpenRules: () => void;
  readonly onOpenLobby: () => void;
  readonly onBack: () => void;
}

export function MobileMenuScreen(props: MobileMenuScreenProps) {
  const {
    villageId,
    villageTitle,
    summaryText,
    notificationsEnabled,
    onToggleNotifications,
    onOpenRules,
    onOpenLobby,
    onBack,
  } = props;

  return (
    <>
      <AppBar
        title="村メニュー"
        leftIcon="arrow_back"
        leftLabel="前の画面に戻る"
        onLeft={onBack}
      />
      <div className="mv-body">
        <div className="mv-card mv-card--primary">
          <div className="mv-card__head">{villageTitle}</div>
          <div className="mv-village-id">{villageId}</div>
          <div className="mv-card__body">{summaryText}</div>
        </div>
        <ul className="mv-list" style={{ marginTop: 8 }}>
          <li>
            <ListRow
              icon="gavel"
              title="村のルール・役職構成"
              sub="レギュレーション、禁止事項、役職一覧"
              trailing="chevron"
              onClick={onOpenRules}
            />
          </li>
          <li>
            <ListRow
              icon="notifications"
              title="更新通知を受け取る"
              sub="参加中の村の開始時にプッシュ通知"
              trailing="switch"
              switchOn={notificationsEnabled}
              switchLabel="更新通知を受け取る"
              onSwitchChange={onToggleNotifications}
            />
          </li>
          <li>
            <ListRow
              icon="logout"
              title="ロビーへ戻る"
              sub="村一覧画面へ移動する"
              onClick={onOpenLobby}
            />
          </li>
        </ul>
      </div>
    </>
  );
}
