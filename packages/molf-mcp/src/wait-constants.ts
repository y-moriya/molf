export const WAIT_DEFAULTS = {
  defaultTimeoutSeconds: 20,
  maxTimeoutSeconds: 55,
  debounceMs: 800,
  maxWaitMs: 2_000,
  minBatchEvents: 4,
  pollIntervalMs: 350,
  progressIntervalMs: 2_000,
  deadlineLeadSeconds: 25,
} as const;

export const WAKE_ON_CONDITIONS = [
  "phase_change",
  "mention_or_question",
  "vote_start",
  "night_action_required",
  "resolution",
  "game_end",
  "deadline_approaching",
  "speech_batch",
  "day_digest",
  "system_message",
] as const;

export type WakeOnCondition = (typeof WAKE_ON_CONDITIONS)[number];

export interface WaitTimingConfig {
  readonly debounceMs: number;
  readonly maxWaitMs: number;
  readonly minBatchEvents: number;
  readonly pollIntervalMs: number;
  readonly progressIntervalMs: number;
  readonly adaptiveBackoff?: boolean | undefined;
}
