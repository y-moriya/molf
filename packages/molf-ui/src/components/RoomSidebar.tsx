import { memo, useMemo } from "react";
import type { UpdateVillageSettingsPayload } from "../api";
import {
  formatPersonaName,
  formatPlayerNameWithId,
  formatRoleLabel,
  formatSpeciesLabel,
  PARTICIPANT_KIND_LABELS,
  ROLE_LABELS,
  type VillageSettingsView,
} from "../format";
import type {
  AuthUser,
  ParticipantKind,
  PlayerId,
  TrustedSystemState,
} from "../types";
import { Avatar } from "./Avatar";
import { VillageSettingsEditor } from "./VillageSettingsEditor";

export interface RoomSidebarProps {
  readonly state: TrustedSystemState | null;
  readonly user: AuthUser | null;
  readonly villageSettings: VillageSettingsView | null;
  readonly isCreator: boolean;
  readonly busyAction: boolean;
  readonly personaNames: Readonly<Record<string, string>>;
  readonly playerNameMap: ReadonlyMap<PlayerId, string>;
  readonly resolvePlayerVisuals: (playerId: PlayerId | undefined) => {
    readonly avatarUrl: string | null;
    readonly participantKind: ParticipantKind | null;
  };
  readonly onUpdateSettings: (payload: UpdateVillageSettingsPayload) => void;
}

export const RoomSidebar = memo(function RoomSidebar(props: RoomSidebarProps) {
  const {
    state,
    user,
    villageSettings,
    isCreator,
    busyAction,
    personaNames,
    playerNameMap,
    resolvePlayerVisuals,
    onUpdateSettings,
  } = props;

  const config = state?.config ?? null;
  const configKey = useMemo(
    () => (config !== null ? JSON.stringify(config) : ""),
    [config],
  );

  return (
    <aside className="room-side-col">
      {state !== null && state.you.playerId !== null && (
        <section className="panel-card secret-card" aria-label="あなたの情報">
          <div className="secret-card-header">
            <Avatar
              displayName={
                state.players.find((p) => p.playerId === state.you.playerId)
                  ?.displayName ?? state.you.playerId
              }
              avatarUrl={user?.avatarUrl}
              seedKey={state.you.playerId}
              size="sm"
            />
            <h2>あなたの役職・秘匿情報</h2>
          </div>
          <dl className="kv-list">
            <div>
              <dt>プレイヤーID</dt>
              <dd>
                {state.you.playerId}（
                {state.you.alive === true
                  ? "生存"
                  : state.you.alive === false
                    ? "死亡"
                    : "未開始"}
                ）
              </dd>
            </div>
            <div>
              <dt>役職</dt>
              <dd className="role-strong">{formatRoleLabel(state.you.role)}</dd>
            </div>
            {state.you.wolfMateIds.length > 0 && (
              <div>
                <dt>人狼の仲間</dt>
                <dd>
                  {state.you.wolfMateIds
                    .map((id) =>
                      formatPlayerNameWithId(state, id, playerNameMap),
                    )
                    .join("、")}
                </dd>
              </div>
            )}
          </dl>

          {state.privateAbilityHistory.length > 0 && (
            <div className="ability-box">
              <h3>能力履歴（本人限定）</h3>
              <ul className="compact-list">
                {state.privateAbilityHistory.map((ab) => (
                  <li key={`${ab.dayNumber}-${ab.kind}-${ab.targetPlayerId}`}>
                    Day {ab.dayNumber} {ab.kind}:{" "}
                    {formatPlayerNameWithId(
                      state,
                      ab.targetPlayerId,
                      playerNameMap,
                    )}
                    {ab.result !== undefined
                      ? ` → ${formatSpeciesLabel(ab.result)}`
                      : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {state !== null && (
        <section className="panel-card" aria-label="村の設定">
          <h2>村の設定</h2>
          <dl className="village-settings">
            <div>
              <dt>定員（ダミー枠含む）</dt>
              <dd>
                {villageSettings?.capacity ?? 0}名（参加中{" "}
                {state.players.length}名）
              </dd>
            </div>
            <div>
              <dt>昼（議論）の時間</dt>
              <dd>{villageSettings?.dayLabel ?? ""}</dd>
            </div>
            <div>
              <dt>夜の時間</dt>
              <dd>{villageSettings?.nightLabel ?? ""}</dd>
            </div>
            <div>
              <dt>投票の時間</dt>
              <dd>{villageSettings?.voteLabel ?? ""}</dd>
            </div>
            <div>
              <dt>投票の公開</dt>
              <dd>{villageSettings?.openVoteLabel ?? ""}</dd>
            </div>
          </dl>
          <h3 className="village-settings__subhead">配役構成</h3>
          <ul className="village-settings__roles">
            {(villageSettings?.composition ?? []).map((row) => (
              <li key={row.role}>
                <span>{row.label}</span>
                <span>{row.count}名</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {state !== null && state.status === "recruiting" && isCreator && (
        <section className="panel-card" aria-label="村の設定を変更">
          <h2>村の設定を変更</h2>
          <VillageSettingsEditor
            key={configKey}
            initialConfig={state.config}
            participantCount={state.players.length}
            busy={busyAction}
            onSave={onUpdateSettings}
          />
        </section>
      )}

      {state !== null && (
        <section className="panel-card" aria-label="参加者一覧">
          <h2>参加者（{state.players.length}名）</h2>
          <ul className="player-list">
            {state.players.map((p) => {
              const isYou = p.playerId === state.you.playerId;
              const visuals = resolvePlayerVisuals(p.playerId);
              const personaLabel = formatPersonaName(
                state.status,
                p,
                personaNames,
              );
              return (
                <li
                  key={p.playerId}
                  className={
                    p.alive
                      ? "player-row player-alive"
                      : "player-row player-dead"
                  }
                >
                  <div className="player-row-identity">
                    <Avatar
                      displayName={p.displayName}
                      avatarUrl={visuals.avatarUrl}
                      participantKind={visuals.participantKind}
                      seedKey={p.playerId}
                      size="sm"
                    />
                    <div className="player-row-main">
                      <span className="player-name">
                        {p.displayName}
                        {isYou ? "（あなた）" : ""}
                      </span>
                      <span className="player-id-sub">{p.playerId}</span>
                    </div>
                  </div>
                  <div className="player-row-meta">
                    <span
                      className={p.alive ? "life-tag alive" : "life-tag dead"}
                    >
                      {p.alive ? "生存" : "死亡"}
                    </span>
                    {p.role !== null && (
                      <span className="role-tag">{ROLE_LABELS[p.role]}</span>
                    )}
                    {p.participantKind !== null && (
                      <span className="kind-tag">
                        {PARTICIPANT_KIND_LABELS[p.participantKind]}
                      </span>
                    )}
                    {personaLabel !== null && (
                      <span className="persona-tag">人格: {personaLabel}</span>
                    )}
                    {p.voted === true && (
                      <span className="done-tag">投票済</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {state !== null && state.dailyHistory.length > 0 && (
        <section className="panel-card" aria-label="日次履歴">
          <h2>日次結果</h2>
          <ul className="compact-list">
            {state.dailyHistory.map((d) => (
              <li key={d.dayNumber}>
                Day {d.dayNumber}: 処刑{" "}
                {d.executedPlayerId !== null
                  ? formatPlayerNameWithId(
                      state,
                      d.executedPlayerId,
                      playerNameMap,
                    )
                  : "なし"}{" "}
                / 犠牲{" "}
                {d.victimPlayerIds.length > 0
                  ? d.victimPlayerIds
                      .map((id) =>
                        formatPlayerNameWithId(state, id, playerNameMap),
                      )
                      .join("、")
                  : "なし"}
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
});
