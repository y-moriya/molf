import { describe, expect, it } from "vitest";
import {
  applyCommand,
  type CampId,
  type ClientActionId,
  createVillage,
  type EventSeq,
  initRng,
  nextInt,
  type PlayerId,
  type PlayerState,
  type Principal,
  parseClientActionId,
  parseUserId,
  parseVillageId,
  pickOne,
  projectEventsForViewer,
  projectStateForViewer,
  type RoleId,
  type UserId,
  type Viewer,
  type VillageCommand,
  type VillageState,
} from "./index";

const BASE_NOW_MS = 1_700_000_000_000;
const MAX_SIMULATION_DAYS = 30;

const PATTERN_A_EIGHT_PLAYERS: Readonly<Record<RoleId, number>> = {
  villager: 3,
  werewolf: 1,
  madman: 1,
  seer: 1,
  medium: 1,
  bodyguard: 1,
};

const PATTERN_B_TEN_PLAYERS: Readonly<Record<RoleId, number>> = {
  villager: 4,
  werewolf: 2,
  madman: 1,
  seer: 1,
  medium: 1,
  bodyguard: 1,
};

interface SimulationMatchSummary {
  readonly seed: number;
  readonly winner: CampId;
  readonly dayNumber: number;
  readonly finalSeq: EventSeq;
  readonly eventKinds: readonly string[];
}

function mustVillageId(raw: string) {
  const parsed = parseVillageId(raw);
  if (parsed === null) {
    throw new Error(`Invalid VillageId: ${raw}`);
  }
  return parsed;
}

function mustUserId(raw: string): UserId {
  const parsed = parseUserId(raw);
  if (parsed === null) {
    throw new Error(`Invalid UserId: ${raw}`);
  }
  return parsed;
}

function mustActionId(raw: string): ClientActionId {
  const parsed = parseClientActionId(raw);
  if (parsed === null) {
    throw new Error(`Invalid ClientActionId: ${raw}`);
  }
  return parsed;
}

function makePrincipal(userId: UserId): Principal {
  return { userId, authMethod: "api_token" };
}

function toNonEmpty<T>(items: readonly T[]): readonly [T, ...T[]] | null {
  const first = items[0];
  if (first === undefined) {
    return null;
  }
  return [first, ...items.slice(1)];
}

function mustApply(
  state: VillageState,
  command: VillageCommand,
  nowMs: number,
): VillageState {
  const result = applyCommand(state, command, nowMs);
  if (!result.ok) {
    throw new Error(
      `applyCommand(${command.kind}) failed in phase=${state.phase} day=${state.dayNumber}: ${result.error.code} ${result.error.message}`,
    );
  }
  return result.state;
}

function assertNonWolfPrivacyInvariant(
  state: VillageState,
  rngState: number,
): number {
  if (state.status !== "playing") {
    return rngState;
  }

  const nonWolfAlive = toNonEmpty(
    state.players.filter(
      (p) =>
        p.alive && !p.isDummy && p.role !== "werewolf" && p.userId !== null,
    ),
  );
  if (nonWolfAlive === null) {
    return rngState;
  }

  const [observer, nextRng] = pickOne(rngState, nonWolfAlive);
  if (observer.userId === null) {
    throw new Error("Non-dummy observer must have userId");
  }
  const viewer: Viewer = { kind: "user", userId: observer.userId };

  const visibleEvents = projectEventsForViewer(state.events, viewer, state);
  for (const ev of visibleEvents) {
    if ("visibility" in ev) {
      throw new Error(`Privacy leak: visibility key exposed in seq=${ev.seq}`);
    }
    const kind = ev.payload.kind;
    if (
      kind === "speech_wolf" ||
      kind === "wolf_roster_revealed" ||
      kind === "wolf_attack_selected" ||
      kind === "speech_wolf_howl"
    ) {
      throw new Error(
        `Privacy leak: ${kind} exposed to non-wolf ${observer.playerId}`,
      );
    }
    if (
      ev.payload.kind === "role_assigned" &&
      ev.payload.playerId !== observer.playerId
    ) {
      throw new Error(
        `Privacy leak: other player's role_assigned (${ev.payload.playerId}) exposed to ${observer.playerId}`,
      );
    }
  }

  const projectedState = projectStateForViewer(state, viewer);
  if (projectedState.you.playerId !== observer.playerId) {
    throw new Error(
      `Expected you.playerId=${observer.playerId}, got ${projectedState.you.playerId}`,
    );
  }
  if (projectedState.you.wolfMateIds.length !== 0) {
    throw new Error(
      `Privacy leak: wolfMateIds non-empty for non-wolf ${observer.playerId}`,
    );
  }
  for (const p of projectedState.players) {
    if (p.userId !== null) {
      throw new Error(
        `Privacy leak: userId exposed while playing for ${p.playerId}`,
      );
    }
    // participantKind はアイコン表示のため対戦中も開示する（意図した変更）。
    if (p.playerId !== observer.playerId) {
      if (p.role !== null || p.acted !== null) {
        throw new Error(
          `Privacy leak: role/acted exposed for ${p.playerId} to ${observer.playerId}`,
        );
      }
    }
  }

  return nextRng;
}

function runSingleBotMatch(params: {
  readonly label: string;
  readonly matchIndex: number;
  readonly seed: number;
  readonly composition: Readonly<Record<RoleId, number>>;
  readonly botCount: number;
}): SimulationMatchSummary {
  let rng = initRng(params.seed);
  let nowMs = BASE_NOW_MS + params.matchIndex * 10_000_000;
  let actionSeq = 0;

  const nextActionId = (tag: string): ClientActionId => {
    actionSeq += 1;
    return mustActionId(
      `${params.label}_${params.matchIndex}_${tag}_${actionSeq}`,
    );
  };

  const nextChance = (percent: number): boolean => {
    const [roll, next] = nextInt(rng, 100);
    rng = next;
    return roll < percent;
  };

  const creatorUserId = mustUserId(
    `bot_${params.label}_${params.matchIndex}_01`,
  );
  const createRes = createVillage(
    {
      villageId: mustVillageId(`sim_${params.label}_${params.matchIndex}`),
      creatorUserId,
      name: `Sim ${params.label} #${params.matchIndex}`,
      roleComposition: params.composition,
      rngSeed: params.seed,
      openVote: params.matchIndex % 2 === 0,
    },
    nowMs,
  );
  if (!createRes.ok) {
    throw new Error(
      `createVillage failed: ${createRes.error.code} ${createRes.error.message}`,
    );
  }
  let state = createRes.state;

  for (let i = 0; i < params.botCount; i += 1) {
    nowMs += 100;
    const userId =
      i === 0
        ? creatorUserId
        : mustUserId(
            `bot_${params.label}_${params.matchIndex}_${String(i + 1).padStart(2, "0")}`,
          );
    state = mustApply(
      state,
      {
        kind: "join_village",
        clientActionId: nextActionId("join"),
        actor: makePrincipal(userId),
        displayName: `Bot${i + 1}`,
        participantKind: "bot",
      },
      nowMs,
    );
  }

  nowMs += 100;
  state = mustApply(
    state,
    {
      kind: "start_game",
      clientActionId: nextActionId("start"),
      actor: makePrincipal(creatorUserId),
    },
    nowMs,
  );

  let stepCount = 0;
  const maxSteps = MAX_SIMULATION_DAYS * 3 + 5;

  while (state.status === "playing") {
    stepCount += 1;
    if (stepCount > maxSteps || state.dayNumber > MAX_SIMULATION_DAYS) {
      throw new Error(
        `Simulation stalled: match=${params.label}#${params.matchIndex} step=${stepCount} day=${state.dayNumber}`,
      );
    }

    rng = assertNonWolfPrivacyInvariant(state, rng);

    const aliveActors = state.players.filter(
      (p): p is PlayerState & { readonly userId: UserId } =>
        p.alive && !p.isDummy && p.userId !== null,
    );
    const deadActors = state.players.filter(
      (p): p is PlayerState & { readonly userId: UserId } =>
        !p.alive && !p.isDummy && p.userId !== null,
    );

    if (state.phase === "night") {
      for (const actor of aliveActors) {
        if (actor.role === "werewolf" && nextChance(60)) {
          nowMs += 50;
          state = mustApply(
            state,
            {
              kind: "post_speech",
              clientActionId: nextActionId("wolf_say"),
              actor: makePrincipal(actor.userId),
              channel: "wolf",
              content: `狼相談 d${state.dayNumber}`,
            },
            nowMs,
          );
        }

        if (nextChance(30)) {
          nowMs += 50;
          state = mustApply(
            state,
            {
              kind: "post_speech",
              clientActionId: nextActionId("mono"),
              actor: makePrincipal(actor.userId),
              channel: "monologue",
              content: `独り言 d${state.dayNumber}`,
            },
            nowMs,
          );
        }

        if (actor.role === "seer" && nextChance(85)) {
          const targets = toNonEmpty(
            state.players.filter(
              (p) => p.alive && p.playerId !== actor.playerId,
            ),
          );
          if (targets !== null) {
            const [target, nextRng] = pickOne(rng, targets);
            rng = nextRng;
            nowMs += 50;
            state = mustApply(
              state,
              {
                kind: "submit_night_action",
                clientActionId: nextActionId("fortune"),
                actor: makePrincipal(actor.userId),
                actionKind: "fortune",
                targetPlayerId: target.playerId,
              },
              nowMs,
            );
          }
        } else if (
          actor.role === "bodyguard" &&
          state.dayNumber >= 2 &&
          nextChance(85)
        ) {
          const targets = toNonEmpty(
            state.players.filter(
              (p) => p.alive && p.playerId !== actor.playerId,
            ),
          );
          if (targets !== null) {
            const [target, nextRng] = pickOne(rng, targets);
            rng = nextRng;
            nowMs += 50;
            state = mustApply(
              state,
              {
                kind: "submit_night_action",
                clientActionId: nextActionId("guard"),
                actor: makePrincipal(actor.userId),
                actionKind: "guard",
                targetPlayerId: target.playerId,
              },
              nowMs,
            );
          }
        } else if (
          actor.role === "werewolf" &&
          state.dayNumber >= 2 &&
          nextChance(85)
        ) {
          const targets = toNonEmpty(
            state.players.filter((p) => p.alive && p.role !== "werewolf"),
          );
          if (targets !== null) {
            const [target, nextRng] = pickOne(rng, targets);
            rng = nextRng;
            nowMs += 50;
            state = mustApply(
              state,
              {
                kind: "submit_night_action",
                clientActionId: nextActionId("attack"),
                actor: makePrincipal(actor.userId),
                actionKind: "attack",
                targetPlayerId: target.playerId,
              },
              nowMs,
            );
          }
        }
      }

      for (const dead of deadActors) {
        if (nextChance(25)) {
          nowMs += 50;
          state = mustApply(
            state,
            {
              kind: "post_speech",
              clientActionId: nextActionId("grave"),
              actor: makePrincipal(dead.userId),
              channel: "grave",
              content: `霊界発言 d${state.dayNumber}`,
            },
            nowMs,
          );
        }
      }

      rng = assertNonWolfPrivacyInvariant(state, rng);
      nowMs += 60_000;
      state = mustApply(
        state,
        {
          kind: "advance_phase",
          expectedPhase: "night",
          expectedDayNumber: state.dayNumber,
        },
        nowMs,
      );
      continue;
    }

    if (state.phase === "day") {
      for (const actor of aliveActors) {
        if (nextChance(70)) {
          nowMs += 5_500;
          state = mustApply(
            state,
            {
              kind: "post_speech",
              clientActionId: nextActionId("pub"),
              actor: makePrincipal(actor.userId),
              channel: "public",
              content: `議論発言 d${state.dayNumber} by ${actor.displayName}`,
            },
            nowMs,
          );
        }
      }

      for (const dead of deadActors) {
        if (nextChance(20)) {
          nowMs += 50;
          state = mustApply(
            state,
            {
              kind: "post_speech",
              clientActionId: nextActionId("grave_day"),
              actor: makePrincipal(dead.userId),
              channel: "grave",
              content: `昼の霊界発言 d${state.dayNumber}`,
            },
            nowMs,
          );
        }
      }

      rng = assertNonWolfPrivacyInvariant(state, rng);
      nowMs += 300_000;
      state = mustApply(
        state,
        {
          kind: "advance_phase",
          expectedPhase: "day",
          expectedDayNumber: state.dayNumber,
        },
        nowMs,
      );
      continue;
    }

    if (state.phase === "vote") {
      for (const voter of aliveActors) {
        if (!nextChance(85)) {
          continue;
        }
        const candidates = toNonEmpty(
          state.players.filter((p) => p.alive && p.playerId !== voter.playerId),
        );
        if (candidates === null) {
          continue;
        }
        const [firstTarget, nextRng] = pickOne(rng, candidates);
        rng = nextRng;
        let chosenTargetId: PlayerId = firstTarget.playerId;

        nowMs += 100;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: nextActionId("vote"),
            actor: makePrincipal(voter.userId),
            targetPlayerId: chosenTargetId,
          },
          nowMs,
        );

        if (nextChance(10)) {
          const [secondTarget, nextRng2] = pickOne(rng, candidates);
          rng = nextRng2;
          chosenTargetId = secondTarget.playerId;
          nowMs += 100;
          state = mustApply(
            state,
            {
              kind: "cast_vote",
              clientActionId: nextActionId("revote"),
              actor: makePrincipal(voter.userId),
              targetPlayerId: chosenTargetId,
            },
            nowMs,
          );
        }
      }

      rng = assertNonWolfPrivacyInvariant(state, rng);
      nowMs += 60_000;
      state = mustApply(
        state,
        {
          kind: "advance_phase",
          expectedPhase: "vote",
          expectedDayNumber: state.dayNumber,
        },
        nowMs,
      );
      continue;
    }

    throw new Error(`Unexpected playing phase: ${state.phase}`);
  }

  expect(state.status).toBe("epilogue");
  expect(state.dayNumber).toBeLessThanOrEqual(MAX_SIMULATION_DAYS);

  const gameEndedEvents = state.events.filter(
    (e) => e.payload.kind === "game_ended",
  );
  expect(gameEndedEvents).toHaveLength(1);
  const endedEnvelope = gameEndedEvents[0];
  if (
    endedEnvelope === undefined ||
    endedEnvelope.payload.kind !== "game_ended"
  ) {
    throw new Error("Expected game_ended event");
  }

  const lastEvent = state.events.at(-1);
  if (lastEvent === undefined) {
    throw new Error("Expected non-empty events");
  }

  return {
    seed: params.seed,
    winner: endedEnvelope.payload.winner,
    dayNumber: state.dayNumber,
    finalSeq: lastEvent.seq,
    eventKinds: state.events.map((e) => e.payload.kind),
  };
}

function runBatchSimulation(params: {
  readonly label: string;
  readonly matchCount: number;
  readonly seedBase: number;
  readonly composition: Readonly<Record<RoleId, number>>;
  readonly botCount: number;
}): {
  readonly villagerWins: number;
  readonly werewolfWins: number;
  readonly maxDayNumber: number;
  readonly summaries: readonly SimulationMatchSummary[];
} {
  let villagerWins = 0;
  let werewolfWins = 0;
  let maxDayNumber = 0;
  const summaries: SimulationMatchSummary[] = [];

  for (let i = 0; i < params.matchCount; i += 1) {
    const summary = runSingleBotMatch({
      label: params.label,
      matchIndex: i,
      seed: params.seedBase + i * 7919,
      composition: params.composition,
      botCount: params.botCount,
    });
    if (summary.winner === "villager") {
      villagerWins += 1;
    } else {
      werewolfWins += 1;
    }
    if (summary.dayNumber > maxDayNumber) {
      maxDayNumber = summary.dayNumber;
    }
    summaries.push(summary);
  }

  return {
    villagerWins,
    werewolfWins,
    maxDayNumber,
    summaries,
  };
}

describe("@molf/engine 400-match random bot simulation", () => {
  it("配役パターン A (8人構成 200試合) と パターン B (10人構成 200試合) の計 400試合が進行不能ゼロで完走し、秘匿漏洩ゼロ・勝率バランス・決定論的リプレイを満たす", () => {
    const patternA = runBatchSimulation({
      label: "8p",
      matchCount: 200,
      seedBase: 100_001,
      composition: PATTERN_A_EIGHT_PLAYERS,
      botCount: 7,
    });

    const patternB = runBatchSimulation({
      label: "10p",
      matchCount: 200,
      seedBase: 500_001,
      composition: PATTERN_B_TEN_PLAYERS,
      botCount: 9,
    });

    const aVillagerRate = patternA.villagerWins / 200;
    const aWolfRate = patternA.werewolfWins / 200;
    const bVillagerRate = patternB.villagerWins / 200;
    const bWolfRate = patternB.werewolfWins / 200;

    const totalVillagerWins = patternA.villagerWins + patternB.villagerWins;
    const totalWolfWins = patternA.werewolfWins + patternB.werewolfWins;
    const totalVillagerRate = totalVillagerWins / 400;
    const totalWolfRate = totalWolfWins / 400;

    console.info(
      `[simulation] 8p(200): villager=${aVillagerRate.toFixed(3)} (${patternA.villagerWins}/200), werewolf=${aWolfRate.toFixed(3)} (${patternA.werewolfWins}/200), maxDay=${patternA.maxDayNumber} | ` +
        `10p(200): villager=${bVillagerRate.toFixed(3)} (${patternB.villagerWins}/200), werewolf=${bWolfRate.toFixed(3)} (${patternB.werewolfWins}/200), maxDay=${patternB.maxDayNumber} | ` +
        `total(400): villager=${totalVillagerRate.toFixed(3)}, werewolf=${totalWolfRate.toFixed(3)}`,
    );

    expect(patternA.summaries).toHaveLength(200);
    expect(patternB.summaries).toHaveLength(200);
    expect(patternA.villagerWins + patternA.werewolfWins).toBe(200);
    expect(patternB.villagerWins + patternB.werewolfWins).toBe(200);

    expect(patternA.maxDayNumber).toBeLessThanOrEqual(MAX_SIMULATION_DAYS);
    expect(patternB.maxDayNumber).toBeLessThanOrEqual(MAX_SIMULATION_DAYS);

    expect(aVillagerRate).toBeGreaterThanOrEqual(0.15);
    expect(aVillagerRate).toBeLessThanOrEqual(0.85);
    expect(aWolfRate).toBeGreaterThanOrEqual(0.15);
    expect(aWolfRate).toBeLessThanOrEqual(0.85);

    expect(bVillagerRate).toBeGreaterThanOrEqual(0.15);
    expect(bVillagerRate).toBeLessThanOrEqual(0.85);
    expect(bWolfRate).toBeGreaterThanOrEqual(0.15);
    expect(bWolfRate).toBeLessThanOrEqual(0.85);

    expect(totalVillagerRate).toBeGreaterThanOrEqual(0.15);
    expect(totalVillagerRate).toBeLessThanOrEqual(0.85);
    expect(totalWolfRate).toBeGreaterThanOrEqual(0.15);
    expect(totalWolfRate).toBeLessThanOrEqual(0.85);

    const replaySampleA = patternA.summaries[0];
    const replaySampleB = patternB.summaries[0];
    if (replaySampleA === undefined || replaySampleB === undefined) {
      throw new Error("Expected replay samples");
    }

    const replayA = runSingleBotMatch({
      label: "8p",
      matchIndex: 0,
      seed: replaySampleA.seed,
      composition: PATTERN_A_EIGHT_PLAYERS,
      botCount: 7,
    });
    expect(replayA.winner).toBe(replaySampleA.winner);
    expect(replayA.dayNumber).toBe(replaySampleA.dayNumber);
    expect(replayA.finalSeq).toBe(replaySampleA.finalSeq);
    expect(replayA.eventKinds).toEqual(replaySampleA.eventKinds);

    const replayB = runSingleBotMatch({
      label: "10p",
      matchIndex: 0,
      seed: replaySampleB.seed,
      composition: PATTERN_B_TEN_PLAYERS,
      botCount: 9,
    });
    expect(replayB.winner).toBe(replaySampleB.winner);
    expect(replayB.dayNumber).toBe(replaySampleB.dayNumber);
    expect(replayB.finalSeq).toBe(replaySampleB.finalSeq);
    expect(replayB.eventKinds).toEqual(replaySampleB.eventKinds);
  }, 30_000);
});
