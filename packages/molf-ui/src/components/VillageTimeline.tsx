import { memo, type RefObject } from "react";
import {
  CHANNEL_LABELS,
  formatEventTime,
  type RenderedEventItem,
} from "../format";
import type { ParticipantKind, PlayerId, SpeechChannel } from "../types";
import { Avatar } from "./Avatar";

interface VillageTimelineProps {
  readonly totalEventCount: number;
  readonly displayedEvents: readonly RenderedEventItem[];
  readonly loading: boolean;
  readonly isEnded: boolean;
  readonly replayMode: boolean;
  readonly replayPlaying: boolean;
  readonly replayIndex: number;
  readonly channelFilter: "all" | SpeechChannel;
  readonly showJumpToLatest: boolean;
  readonly timelineListRef: RefObject<HTMLOListElement | null>;
  readonly onScroll: () => void;
  readonly onJumpToLatest: () => void;
  readonly onToggleReplayMode: () => void;
  readonly onReplayFirst: () => void;
  readonly onReplayPrev: () => void;
  readonly onReplayTogglePlay: () => void;
  readonly onReplayNext: () => void;
  readonly onChangeChannelFilter: (filter: "all" | SpeechChannel) => void;
  readonly resolvePlayerVisuals: (playerId: PlayerId | undefined) => {
    readonly avatarUrl: string | null;
    readonly participantKind: ParticipantKind | null;
  };
}

export const VillageTimeline = memo(function VillageTimeline(
  props: VillageTimelineProps,
) {
  const {
    totalEventCount,
    displayedEvents,
    loading,
    isEnded,
    replayMode,
    replayPlaying,
    replayIndex,
    channelFilter,
    showJumpToLatest,
    timelineListRef,
    onScroll,
    onJumpToLatest,
    onToggleReplayMode,
    onReplayFirst,
    onReplayPrev,
    onReplayTogglePlay,
    onReplayNext,
    onChangeChannelFilter,
    resolvePlayerVisuals,
  } = props;

  return (
    <section className="panel-card timeline-panel" aria-label="ゲームログ">
      <div className="timeline-header">
        <h2>発言・イベントログ（{totalEventCount}件）</h2>
        <div className="timeline-controls">
          {showJumpToLatest && !replayMode && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onJumpToLatest}
            >
              最新へスクロール
            </button>
          )}
          {isEnded && (
            <button
              type="button"
              className={
                replayMode
                  ? "btn btn-primary btn-sm"
                  : "btn btn-secondary btn-sm"
              }
              onClick={onToggleReplayMode}
            >
              {replayMode ? "通常表示へ戻る" : "全ログ再生（リプレイ）"}
            </button>
          )}
        </div>
      </div>

      {isEnded && (
        <div className="replay-toolbar">
          {replayMode && (
            <div className="replay-step-controls">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onReplayFirst}
              >
                最初へ
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onReplayPrev}
              >
                1件戻る
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onReplayTogglePlay}
              >
                {replayPlaying ? "一時停止" : "自動再生"}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onReplayNext}
              >
                1件進む
              </button>
              <span className="replay-counter">
                {replayIndex} / {totalEventCount}
              </span>
            </div>
          )}

          <div className="channel-filter-row">
            <button
              type="button"
              className={
                channelFilter === "all" ? "filter-chip active" : "filter-chip"
              }
              onClick={() => onChangeChannelFilter("all")}
            >
              すべて表示
            </button>
            {(["public", "wolf", "grave", "monologue"] as SpeechChannel[]).map(
              (ch) => (
                <button
                  key={ch}
                  type="button"
                  className={
                    channelFilter === ch ? "filter-chip active" : "filter-chip"
                  }
                  onClick={() => onChangeChannelFilter(ch)}
                >
                  {CHANNEL_LABELS[ch]}
                </button>
              ),
            )}
          </div>
        </div>
      )}

      {loading ? (
        <p className="muted-text">ログを読み込み中...</p>
      ) : displayedEvents.length === 0 ? (
        <p className="muted-text">表示できるイベントはまだありません。</p>
      ) : (
        <ol ref={timelineListRef} className="timeline-list" onScroll={onScroll}>
          {displayedEvents.map((item) => {
            const visuals = resolvePlayerVisuals(item.speakerId);
            const voteCaptionId = `vote-cap-${item.seq}`;
            const timeLabel = formatEventTime(item.occurredAt);
            return (
              <li
                key={item.seq}
                className={
                  (item.category === "speech"
                    ? `log-item log-speech channel-${item.channel ?? "public"}`
                    : item.category === "secret"
                      ? "log-item log-secret"
                      : "log-item log-system") +
                  (item.systemMessage === true ? " log-operator" : "")
                }
              >
                <div className="log-item-head">
                  {item.speakerId !== undefined && (
                    <Avatar
                      displayName={item.speakerName ?? item.speakerId}
                      avatarUrl={visuals.avatarUrl}
                      participantKind={visuals.participantKind}
                      seedKey={item.speakerId}
                      size="sm"
                    />
                  )}
                  <span className="log-seq">#{item.seq}</span>
                  <span className="log-title">{item.title}</span>
                  <span className="log-meta">
                    <span className="log-day">Day {item.dayNumber}</span>
                    {timeLabel.length > 0 && (
                      <time className="log-time" dateTime={item.occurredAt}>
                        {timeLabel}
                      </time>
                    )}
                  </span>
                </div>

                {item.voteTable !== undefined ? (
                  <section
                    aria-labelledby={voteCaptionId}
                    className="table-wrapper vote-table-wrapper"
                  >
                    <table className="vote-table">
                      <caption id={voteCaptionId} className="vote-caption">
                        Day {item.voteTable.dayNumber} 開票結果（計{" "}
                        {item.voteTable.totalVotes} 票
                        {item.voteTable.openVote ? "・公開投票" : "・無記名"}）
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">対象</th>
                          <th scope="col">得票数</th>
                          {item.voteTable.openVote && (
                            <th scope="col">投票者</th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {item.voteTable.rows.map((row) => (
                          <tr
                            key={row.targetId}
                            className={row.isTop ? "vote-row-top" : undefined}
                          >
                            <th scope="row">{row.targetLabel}</th>
                            <td>{row.count}票</td>
                            {item.voteTable?.openVote && (
                              <td>
                                {row.voters.length > 0
                                  ? row.voters.join("、")
                                  : "なし"}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                ) : (
                  <p className="log-body">{item.body}</p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
});
