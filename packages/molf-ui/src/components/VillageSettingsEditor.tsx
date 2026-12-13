import type { UpdateVillageSettingsPayload } from "../api";
import { ROLE_LABELS } from "../format";
import {
  useVillageSettingsForm,
  type VillageSettingsConfig,
} from "../hooks/useVillageSettingsForm";
import { ROLE_EDITOR_ORDER } from "../village-helpers";

interface VillageSettingsEditorProps {
  readonly initialConfig: VillageSettingsConfig;
  readonly participantCount: number;
  readonly busy: boolean;
  readonly onSave: (payload: UpdateVillageSettingsPayload) => void;
}

export function VillageSettingsEditor(props: VillageSettingsEditorProps) {
  const { initialConfig, participantCount, busy, onSave } = props;
  const {
    daySec,
    setDaySec,
    voteSec,
    setVoteSec,
    nightSec,
    setNightSec,
    openVote,
    setOpenVote,
    composition,
    setRoleCount,
    totalSeats,
    warning,
    submitSave,
  } = useVillageSettingsForm({
    initialConfig,
    participantCount,
    onSave,
  });

  return (
    <div className="village-settings-editor">
      <div className="field">
        <label htmlFor="vse-day">昼（議論）の時間（秒）</label>
        <input
          id="vse-day"
          type="number"
          min={1}
          value={daySec}
          onChange={(e) => setDaySec(Number(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor="vse-vote">投票の時間（秒）</label>
        <input
          id="vse-vote"
          type="number"
          min={1}
          value={voteSec}
          onChange={(e) => setVoteSec(Number(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor="vse-night">夜の時間（秒）</label>
        <input
          id="vse-night"
          type="number"
          min={1}
          value={nightSec}
          onChange={(e) => setNightSec(Number(e.target.value))}
        />
      </div>
      <label className="field field--inline">
        <input
          type="checkbox"
          checked={openVote}
          onChange={(e) => setOpenVote(e.target.checked)}
        />
        <span>投票を公開する</span>
      </label>
      <h3 className="village-settings__subhead">
        配役構成（合計 {totalSeats}名）
      </h3>
      <div className="village-settings-editor__roles">
        {ROLE_EDITOR_ORDER.map((role) => (
          <div className="field" key={role}>
            <label htmlFor={`vse-role-${role}`}>{ROLE_LABELS[role]}</label>
            <input
              id={`vse-role-${role}`}
              type="number"
              min={0}
              value={composition[role] ?? 0}
              onChange={(e) => setRoleCount(role, Number(e.target.value))}
            />
          </div>
        ))}
      </div>
      {warning !== null && (
        <p className="field-warning" role="alert">
          {warning}
        </p>
      )}
      <div className="button-row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || warning !== null}
          onClick={submitSave}
        >
          設定を変更する
        </button>
      </div>
    </div>
  );
}
