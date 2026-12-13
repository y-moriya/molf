import { useEffect, useState } from "react";
import { formatRemainingTime, NIGHT_ACTION_LABELS } from "../format";
import type { NightActionKind } from "../types";

export function usePhaseNowMs(phaseEndsAt: string | null): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const endsMs = phaseEndsAt !== null ? Date.parse(phaseEndsAt) : Number.NaN;

  useEffect(() => {
    if (!Number.isFinite(endsMs)) {
      return;
    }
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [endsMs]);

  return nowMs;
}

function computeProgressFromEndsMs(
  endsMs: number,
  totalDurationMs: number | null,
  nowMs: number,
): number {
  if (!Number.isFinite(endsMs)) {
    return 0;
  }
  const remainMs = Math.max(0, endsMs - nowMs);
  if (remainMs === 0) {
    return 0;
  }
  if (
    totalDurationMs === null ||
    !Number.isFinite(totalDurationMs) ||
    totalDurationMs <= 0
  ) {
    return 1;
  }
  return Math.max(0, Math.min(1, remainMs / totalDurationMs));
}

export function computePhaseProgress(
  phaseEndsAt: string | null,
  totalDurationMs: number | null,
  nowMs: number,
): number {
  if (phaseEndsAt === null) {
    return 0;
  }
  return computeProgressFromEndsMs(
    Date.parse(phaseEndsAt),
    totalDurationMs,
    nowMs,
  );
}

function getTimerState(
  phaseEndsAt: string | null,
  phaseDurationMs: number | null,
  nowMs: number,
) {
  const endsMs = phaseEndsAt !== null ? Date.parse(phaseEndsAt) : Number.NaN;
  const remainingSec = Number.isFinite(endsMs)
    ? Math.max(0, Math.ceil((endsMs - nowMs) / 1000))
    : null;
  return {
    remainingLabel: formatRemainingTime(phaseEndsAt, nowMs),
    isWarn: remainingSec !== null && remainingSec < 60,
    progressRatio: computeProgressFromEndsMs(endsMs, phaseDurationMs, nowMs),
  };
}

function PhaseProgressBar(props: {
  readonly progressRatio: number;
  readonly isWarn: boolean;
  readonly ariaLabel: string;
}) {
  return (
    <div
      className="mv-progress"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(props.progressRatio * 100)}
      aria-label={props.ariaLabel}
    >
      <div
        className={`mv-progress__fill${props.isWarn ? " mv-progress__fill--warn" : ""}`}
        style={{ width: `${props.progressRatio * 100}%` }}
      />
    </div>
  );
}

export function PhaseCountdown(props: { readonly phaseEndsAt: string | null }) {
  const nowMs = usePhaseNowMs(props.phaseEndsAt);
  return (
    <span className="timer-value">
      {formatRemainingTime(props.phaseEndsAt, nowMs)}
    </span>
  );
}

export function MobileLogPhaseTimer(props: {
  readonly phaseLabel: string;
  readonly isEndedStatus: boolean;
  readonly phaseEndsAt: string | null;
  readonly phaseDurationMs: number | null;
}) {
  const nowMs = usePhaseNowMs(props.phaseEndsAt);
  const { remainingLabel, isWarn, progressRatio } = getTimerState(
    props.phaseEndsAt,
    props.phaseDurationMs,
    nowMs,
  );
  return (
    <>
      <div
        className={`mv-countdown${isWarn ? " mv-countdown--warn" : ""}`}
        role="timer"
      >
        {props.isEndedStatus
          ? props.phaseLabel
          : `${props.phaseLabel} 残り ${remainingLabel}`}
      </div>
      <PhaseProgressBar
        progressRatio={progressRatio}
        isWarn={isWarn}
        ariaLabel="フェーズ残り時間"
      />
    </>
  );
}

export function MobileDeadlineCard(props: {
  readonly nightKind: NightActionKind | null;
  readonly dayNumber: number;
  readonly phaseShort: string;
  readonly selfRoleLabel: string;
  readonly selfAlive: boolean;
  readonly phaseEndsAt: string | null;
  readonly phaseDurationMs: number | null;
}) {
  const nowMs = usePhaseNowMs(props.phaseEndsAt);
  const { remainingLabel, isWarn, progressRatio } = getTimerState(
    props.phaseEndsAt,
    props.phaseDurationMs,
    nowMs,
  );
  const nightActionLabel =
    props.nightKind !== null ? NIGHT_ACTION_LABELS[props.nightKind] : null;
  return (
    <>
      <div className="mv-card mv-card--secondary">
        <div className={`mv-card__head${isWarn ? " mv-card__head--warn" : ""}`}>
          {nightActionLabel !== null
            ? `夜の行動締切まで ${remainingLabel}（${props.dayNumber}日目・夜）`
            : `投票締切まで ${remainingLabel}（${props.dayNumber}日目・${props.phaseShort}）`}
        </div>
        <div className="mv-card__body">
          {nightActionLabel !== null
            ? `あなたの役職：${props.selfRoleLabel}${props.selfAlive ? "（生存中）" : ""}。締切までに${nightActionLabel}先をセットしてください。`
            : `あなたの役職：${props.selfRoleLabel}${props.selfAlive ? "（生存中）" : ""}。締切までに処刑投票先をセットしてください。`}
        </div>
      </div>
      <div style={{ height: 12 }} />
      <PhaseProgressBar
        progressRatio={progressRatio}
        isWarn={isWarn}
        ariaLabel="締切までの残り時間"
      />
    </>
  );
}
