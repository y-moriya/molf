import { memo, useId, useState } from "react";
import { CHANNEL_LABELS } from "../format";
import type { SpeechChannel } from "../types";

export interface SpeechComposerProps {
  readonly allowedChannels: readonly SpeechChannel[];
  readonly speechChannel: SpeechChannel;
  readonly sendingSpeech: boolean;
  readonly onChangeChannel: (channel: SpeechChannel) => void;
  readonly onSubmitSpeech: (content: string) => Promise<boolean>;
}

export const SpeechComposer = memo(function SpeechComposer(
  props: SpeechComposerProps,
) {
  const {
    allowedChannels,
    speechChannel,
    sendingSpeech,
    onChangeChannel,
    onSubmitSpeech,
  } = props;

  const [draft, setDraft] = useState("");
  const speechInputId = useId();
  const speechChannelId = useId();

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const ok = await onSubmitSpeech(draft);
    if (ok) {
      setDraft("");
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="dock-speech-form"
      aria-label="発言入力"
    >
      <div className="speech-head-row">
        <div className="field-inline">
          <label htmlFor={speechChannelId}>チャンネル</label>
          <select
            id={speechChannelId}
            name="channel"
            value={speechChannel}
            onChange={(e) => onChangeChannel(e.target.value as SpeechChannel)}
          >
            {allowedChannels.map((ch) => (
              <option key={ch} value={ch}>
                {CHANNEL_LABELS[ch]}
              </option>
            ))}
          </select>
        </div>
        <span className="char-counter">{draft.length} / 300 文字</span>
      </div>

      <div className="speech-input-row">
        <div className="field speech-textarea-wrap">
          <label htmlFor={speechInputId}>
            発言内容（Enterで送信・Shift+Enterで改行）
          </label>
          <textarea
            id={speechInputId}
            name="speechContent"
            rows={2}
            maxLength={300}
            required
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                  return;
                }
                e.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder="発言を入力してください..."
          />
        </div>
        <button
          type="submit"
          className="btn btn-primary speech-submit-btn"
          disabled={sendingSpeech}
        >
          {sendingSpeech ? "送信中..." : "発言する"}
        </button>
      </div>
    </form>
  );
});
