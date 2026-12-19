import type {
  ApiError,
  EngineResult,
  GamePhase,
  PlayerId,
  PlayerState,
  UserId,
  VillageState,
  VillageStatus,
} from "./types";

export const TOKEN_PREFIX = "molf_tok_";

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isTerminalVillageStatus(status: VillageStatus): boolean {
  return (
    status === "epilogue" || status === "archived" || status === "abandoned"
  );
}

export function errorResult(error: ApiError): EngineResult {
  return { ok: false, error };
}

export function isPositiveSafeInt(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

export function isNonNegativeSafeInt(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function findPlayerByUserId(
  players: readonly PlayerState[],
  userId: UserId,
): PlayerState | null {
  for (const player of players) {
    if (player.userId === userId) {
      return player;
    }
  }
  return null;
}

export function findPlayerById(
  players: readonly PlayerState[],
  playerId: PlayerId,
): PlayerState | null {
  for (const player of players) {
    if (player.playerId === playerId) {
      return player;
    }
  }
  return null;
}

export function assertRecruiting(
  state: VillageState,
  alreadyStartedMessage: string,
  endedMessage = "Village has already ended",
): EngineResult | null {
  if (state.status === "recruiting") {
    return null;
  }
  if (state.status === "playing") {
    return errorResult({
      code: "ALREADY_STARTED",
      message: alreadyStartedMessage,
      retryable: false,
    });
  }
  return errorResult({
    code: "VILLAGE_ENDED",
    message: endedMessage,
    retryable: false,
  });
}

export function assertPlayingPhase(
  state: VillageState,
  expectedPhase: GamePhase,
  phaseErrorMessage: string,
): EngineResult | null {
  if (
    state.status === "epilogue" ||
    state.status === "archived" ||
    state.status === "abandoned"
  ) {
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
  }
  if (state.status !== "playing" || state.phase !== expectedPhase) {
    return errorResult({
      code: "FORBIDDEN_PHASE",
      message: phaseErrorMessage,
      retryable: false,
    });
  }
  return null;
}
