import { describe, expect, it } from "vitest";
import {
  applyCommand,
  areAllAlivePlayersVoted,
  createVillage,
  DEFAULT_VILLAGE_CONFIG_VALUES,
  evaluateWinner,
  type GameEventEnvelope,
  type PlayerId,
  type PlayerState,
  type Principal,
  parseClientActionId,
  parsePlayerId,
  parseUserId,
  parseVillageId,
  type RoleId,
  type UserId,
  type VillageCommand,
  type VillageId,
  type VillageState,
} from "./index";

const BASE_NOW_MS = 1_700_000_000_000;

function mustVillageId(raw: string): VillageId {
  const id = parseVillageId(raw);
  if (id === null) {
    throw new Error(`Invalid villageId: ${raw}`);
  }
  return id;
}

function mustUserId(raw: string): UserId {
  const id = parseUserId(raw);
  if (id === null) {
    throw new Error(`Invalid userId: ${raw}`);
  }
  return id;
}

function mustPlayerId(raw: string): PlayerId {
  const id = parsePlayerId(raw);
  if (id === null) {
    throw new Error(`Invalid playerId: ${raw}`);
  }
  return id;
}

function mustActionId(raw: string) {
  const id = parseClientActionId(raw);
  if (id === null) {
    throw new Error(`Invalid clientActionId: ${raw}`);
  }
  return id;
}

function makePrincipal(rawUserId: string): Principal {
  return {
    userId: mustUserId(rawUserId),
    authMethod: "api_token",
  };
}

function mustApply(
  state: VillageState,
  command: VillageCommand,
  nowMs: number,
) {
  const result = applyCommand(state, command, nowMs);
  if (!result.ok) {
    throw new Error(
      `Expected command ${command.kind} to succeed, got ${result.error.code}: ${result.error.message}`,
    );
  }
  return result;
}

function mustFail(state: VillageState, command: VillageCommand, nowMs: number) {
  const result = applyCommand(state, command, nowMs);
  if (result.ok) {
    throw new Error(`Expected command ${command.kind} to fail`);
  }
  return result.error;
}

function nextActionId(counter: { value: number }, prefix: string) {
  counter.value += 1;
  return mustActionId(`${prefix}-${counter.value}`);
}

interface StartedGame {
  readonly state: VillageState;
  readonly creator: Principal;
  readonly dummy: PlayerState;
  readonly participants: readonly {
    readonly principal: Principal;
    readonly player: PlayerState;
  }[];
  readonly actionSeq: { value: number };
}

function setupStartedVillage(params: {
  readonly composition: Readonly<Record<RoleId, number>>;
  readonly hopeRoles: readonly RoleId[];
  readonly rngSeed?: number;
}): StartedGame {
  const actionSeq = { value: 0 };
  const creator = makePrincipal("user-creator");
  const created = createVillage(
    {
      villageId: mustVillageId("village-rules-test"),
      creatorUserId: creator.userId,
      name: "ルール検証村",
      roleComposition: params.composition,
      rngSeed: params.rngSeed ?? 42,
    },
    BASE_NOW_MS,
  );
  if (!created.ok) {
    throw new Error(`createVillage failed: ${created.error.message}`);
  }

  let state = created.state;
  const principals: Principal[] = [];
  for (let i = 0; i < params.hopeRoles.length; i += 1) {
    const hopeRole = params.hopeRoles[i];
    if (hopeRole === undefined) continue;
    const principal = i === 0 ? creator : makePrincipal(`user-p-${i + 1}`);
    principals.push(principal);
    state = mustApply(
      state,
      {
        kind: "join_village",
        clientActionId: nextActionId(actionSeq, "join"),
        actor: principal,
        displayName: `プレイヤー${i + 1}`,
        participantKind: "human",
        hopeRole,
      },
      BASE_NOW_MS + (i + 1) * 1000,
    ).state;
  }

  const started = mustApply(
    state,
    {
      kind: "start_game",
      clientActionId: nextActionId(actionSeq, "start"),
      actor: creator,
    },
    BASE_NOW_MS + 20_000,
  );

  const dummy = started.state.players.find((p) => p.isDummy);
  if (dummy === undefined) {
    throw new Error("Dummy player missing");
  }

  const participants = principals.map((principal) => {
    const player = started.state.players.find(
      (p) => p.userId === principal.userId,
    );
    if (player === undefined) {
      throw new Error(`Player not found for ${principal.userId}`);
    }
    return { principal, player };
  });

  return {
    state: started.state,
    creator,
    dummy,
    participants,
    actionSeq,
  };
}

function findByRole(game: StartedGame, role: RoleId) {
  const found = game.participants.find((entry) => entry.player.role === role);
  if (found === undefined) {
    throw new Error(`Role ${role} not found`);
  }
  return found;
}

function findAllByRole(game: StartedGame, role: RoleId) {
  return game.participants.filter((entry) => entry.player.role === role);
}

describe("@molf/engine rules, voting, limits, idempotency, and seed reproducibility", () => {
  describe("phase cycle and fixed night duration", () => {
    it("cycles through recruiting -> Day 1 night -> Day 2 day -> Day 2 vote -> Day 2 night -> Day 3 day", () => {
      const actionSeq = { value: 0 };
      const creator = makePrincipal("creator");
      const created = createVillage(
        {
          villageId: mustVillageId("v-cycle"),
          creatorUserId: creator.userId,
          name: "フェーズ循環村",
          roleComposition: {
            villager: 4,
            werewolf: 1,
            madman: 0,
            seer: 1,
            medium: 0,
            bodyguard: 1,
          },
          rngSeed: 1,
        },
        BASE_NOW_MS,
      );
      if (!created.ok) throw new Error(created.error.message);

      expect(created.state.status).toBe("recruiting");
      expect(created.state.phase).toBe("recruiting");
      expect(created.state.dayNumber).toBe(0);

      const game = setupStartedVillage({
        composition: {
          villager: 4,
          werewolf: 1,
          madman: 0,
          seer: 1,
          medium: 0,
          bodyguard: 1,
        },
        hopeRoles: [
          "villager",
          "villager",
          "villager",
          "werewolf",
          "seer",
          "bodyguard",
        ],
        rngSeed: 7,
      });

      expect(game.state.status).toBe("playing");
      expect(game.state.phase).toBe("night");
      expect(game.state.dayNumber).toBe(1);

      const day2 = mustApply(
        game.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(actionSeq, "adv"),
          expectedPhase: "night",
          expectedDayNumber: 1,
        },
        BASE_NOW_MS + 80_000,
      );
      expect(day2.state.phase).toBe("day");
      expect(day2.state.dayNumber).toBe(2);

      const vote2 = mustApply(
        day2.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(actionSeq, "adv"),
          expectedPhase: "day",
          expectedDayNumber: 2,
        },
        BASE_NOW_MS + 380_000,
      );
      expect(vote2.state.phase).toBe("vote");
      expect(vote2.state.dayNumber).toBe(2);

      const villagers = findAllByRole(game, "villager");
      const targetV1 = villagers[0];
      if (targetV1 === undefined) throw new Error("Missing villager");
      let s = vote2.state;
      for (const voter of game.participants.filter(
        (p) => p.player.playerId !== targetV1.player.playerId,
      )) {
        s = mustApply(
          s,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(actionSeq, "v"),
            actor: voter.principal,
            targetPlayerId: targetV1.player.playerId,
          },
          BASE_NOW_MS + 390_000,
        ).state;
      }

      const night2 = mustApply(
        s,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(actionSeq, "adv"),
          expectedPhase: "vote",
          expectedDayNumber: 2,
        },
        BASE_NOW_MS + 440_000,
      );
      expect(night2.state.phase).toBe("night");
      expect(night2.state.dayNumber).toBe(2);

      const seer = findByRole(game, "seer");
      const bodyguard = findByRole(game, "bodyguard");
      s = mustApply(
        night2.state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(actionSeq, "guard"),
          actor: bodyguard.principal,
          actionKind: "guard",
          targetPlayerId: seer.player.playerId,
        },
        BASE_NOW_MS + 450_000,
      ).state;

      const day3 = mustApply(
        s,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(actionSeq, "adv"),
          expectedPhase: "night",
          expectedDayNumber: 2,
        },
        BASE_NOW_MS + 500_000,
      );
      expect(day3.state.phase).toBe("day");
      expect(day3.state.dayNumber).toBe(3);
    });

    it("rejects mismatched expectedPhase/expectedDayNumber and keeps night open even after all night actors submit", () => {
      const game = setupStartedVillage({
        composition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 1,
          medium: 0,
          bodyguard: 1,
        },
        hopeRoles: ["villager", "villager", "werewolf", "seer", "bodyguard"],
        rngSeed: 12,
      });

      const seer = findByRole(game, "seer");
      const wolf = findByRole(game, "werewolf");
      const bodyguard = findByRole(game, "bodyguard");
      const villagers = findAllByRole(game, "villager");
      const v1 = villagers[0];
      const v2 = villagers[1];
      if (v1 === undefined || v2 === undefined)
        throw new Error("Missing villagers");

      const badPhase = mustFail(
        game.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "bad-phase"),
          expectedPhase: "day",
        },
        BASE_NOW_MS + 30_000,
      );
      expect(badPhase.code).toBe("CONFLICT_ACTION");

      const badDay = mustFail(
        game.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "bad-day"),
          expectedPhase: "night",
          expectedDayNumber: 2,
        },
        BASE_NOW_MS + 31_000,
      );
      expect(badDay.code).toBe("CONFLICT_ACTION");

      const seerSubmitted = mustApply(
        game.state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "seer-d1"),
          actor: seer.principal,
          actionKind: "fortune",
          targetPlayerId: wolf.player.playerId,
        },
        BASE_NOW_MS + 32_000,
      ).state;
      expect(seerSubmitted.phase).toBe("night");
      expect(seerSubmitted.dayNumber).toBe(1);

      let s = mustApply(
        seerSubmitted,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv"),
        },
        BASE_NOW_MS + 80_000,
      ).state;
      s = mustApply(
        s,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv"),
        },
        BASE_NOW_MS + 100_000,
      ).state;
      for (const voter of game.participants.filter(
        (p) => p.player.playerId !== v1.player.playerId,
      )) {
        s = mustApply(
          s,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "v"),
            actor: voter.principal,
            targetPlayerId: v1.player.playerId,
          },
          BASE_NOW_MS + 110_000,
        ).state;
      }
      s = mustApply(
        s,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv"),
        },
        BASE_NOW_MS + 120_000,
      ).state;

      s = mustApply(
        s,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "s2"),
          actor: seer.principal,
          actionKind: "fortune",
          targetPlayerId: v2.player.playerId,
        },
        BASE_NOW_MS + 130_000,
      ).state;
      s = mustApply(
        s,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "b2"),
          actor: bodyguard.principal,
          actionKind: "guard",
          targetPlayerId: seer.player.playerId,
        },
        BASE_NOW_MS + 131_000,
      ).state;
      s = mustApply(
        s,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "w2"),
          actor: wolf.principal,
          actionKind: "attack",
          targetPlayerId: v2.player.playerId,
        },
        BASE_NOW_MS + 132_000,
      ).state;

      expect(s.phase).toBe("night");
      expect(s.dayNumber).toBe(2);
    });
  });

  describe("voting rules and tie-breaking", () => {
    function setupDay2Vote(rngSeed = 33) {
      const game = setupStartedVillage({
        composition: {
          villager: 4,
          werewolf: 1,
          madman: 0,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        },
        hopeRoles: ["villager", "villager", "villager", "werewolf"],
        rngSeed,
      });

      const day2 = mustApply(
        game.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv"),
        },
        BASE_NOW_MS + 80_000,
      );
      const vote2 = mustApply(
        day2.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv"),
        },
        BASE_NOW_MS + 100_000,
      );
      return { game, state: vote2.state };
    }

    it("allows changing vote target before deadline and rejects voting for self or dead player", () => {
      const { game, state } = setupDay2Vote();
      const villagers = findAllByRole(game, "villager");
      const v1 = villagers[0];
      const v2 = villagers[1];
      const v3 = villagers[2];
      const wolf = findByRole(game, "werewolf");
      if (v1 === undefined || v2 === undefined || v3 === undefined) {
        throw new Error("Missing villagers");
      }

      const selfErr = mustFail(
        state,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "self-vote"),
          actor: v1.principal,
          targetPlayerId: v1.player.playerId,
        },
        BASE_NOW_MS + 110_000,
      );
      expect(selfErr.code).toBe("INVALID_TARGET");

      const deadErr = mustFail(
        state,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "dead-vote"),
          actor: v1.principal,
          targetPlayerId: game.dummy.playerId,
        },
        BASE_NOW_MS + 111_000,
      );
      expect(deadErr.code).toBe("INVALID_TARGET");

      let s = mustApply(
        state,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "v1-first"),
          actor: v1.principal,
          targetPlayerId: v2.player.playerId,
        },
        BASE_NOW_MS + 112_000,
      ).state;
      s = mustApply(
        s,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "v1-change"),
          actor: v1.principal,
          targetPlayerId: v3.player.playerId,
        },
        BASE_NOW_MS + 113_000,
      ).state;

      expect(areAllAlivePlayersVoted(s)).toBe(false);

      for (const voter of [v2, v3, wolf]) {
        const target =
          voter.player.playerId === v3.player.playerId
            ? v2.player.playerId
            : v3.player.playerId;
        s = mustApply(
          s,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "v-rest"),
            actor: voter.principal,
            targetPlayerId: target,
          },
          BASE_NOW_MS + 114_000,
        ).state;
      }

      expect(areAllAlivePlayersVoted(s)).toBe(true);

      const resolved = mustApply(
        s,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv-vote"),
        },
        BASE_NOW_MS + 160_000,
      );

      const tallied = resolved.emittedEvents.find(
        (e) => e.payload.kind === "vote_tallied",
      );
      if (tallied === undefined || tallied.payload.kind !== "vote_tallied") {
        throw new Error("Expected vote_tallied");
      }
      expect(tallied.payload.ballots).toContainEqual({
        voterPlayerId: v1.player.playerId,
        targetPlayerId: v3.player.playerId,
      });
      expect(tallied.payload.counts).toEqual([
        { targetPlayerId: v2.player.playerId, count: 1 },
        { targetPlayerId: v3.player.playerId, count: 3 },
      ]);
      const executed = resolved.emittedEvents.find(
        (e) => e.payload.kind === "player_executed",
      );
      expect(executed?.payload).toEqual({
        kind: "player_executed",
        playerId: v3.player.playerId,
      });

      const resolvedNight = mustApply(
        resolved.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv-night-2"),
        },
        BASE_NOW_MS + 220_000,
      );
      const dayDigest = resolvedNight.emittedEvents.find(
        (e) => e.payload.kind === "day_digest",
      );
      if (dayDigest === undefined || dayDigest.payload.kind !== "day_digest") {
        throw new Error("Expected day_digest");
      }
      expect(dayDigest.payload.dayNumber).toBe(2);
      expect(dayDigest.payload.executedPlayerId).toBe(v3.player.playerId);
      expect(dayDigest.payload.voteCounts).toEqual([
        { targetPlayerId: v2.player.playerId, count: 1 },
        { targetPlayerId: v3.player.playerId, count: 3 },
      ]);
      expect(dayDigest.payload.voteBallots.length).toBe(4);
      expect(dayDigest.payload.alivePlayerIds).not.toContain(
        v3.player.playerId,
      );
    });

    it("applies random vote fallback for non-voters without sudden death even with 0 speeches", () => {
      const { game, state } = setupDay2Vote(88);
      expect(areAllAlivePlayersVoted(state)).toBe(false);

      const resolved = mustApply(
        state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv-fallback"),
        },
        BASE_NOW_MS + 160_000,
      );

      expect(
        resolved.emittedEvents.some(
          (e) => e.payload.kind === "player_sudden_death",
        ),
      ).toBe(false);

      const tallied = resolved.emittedEvents.find(
        (e) => e.payload.kind === "vote_tallied",
      );
      if (tallied === undefined || tallied.payload.kind !== "vote_tallied") {
        throw new Error("Expected vote_tallied");
      }
      expect(tallied.payload.ballots).toHaveLength(4);
      for (const ballot of tallied.payload.ballots) {
        expect(ballot.voterPlayerId).not.toBe(ballot.targetPlayerId);
        expect(ballot.targetPlayerId).not.toBe(game.dummy.playerId);
      }

      const executed = resolved.emittedEvents.find(
        (e) => e.payload.kind === "player_executed",
      );
      expect(executed).toBeDefined();
    });

    it("resolves tied votes immediately without runoff by picking randomly among top candidates", () => {
      const chosenIds = new Set<PlayerId>();

      for (let seed = 1; seed <= 20; seed += 1) {
        const { game, state } = setupDay2Vote(seed);
        const villagers = findAllByRole(game, "villager");
        const v1 = villagers[0];
        const v2 = villagers[1];
        const v3 = villagers[2];
        const wolf = findByRole(game, "werewolf");
        if (v1 === undefined || v2 === undefined || v3 === undefined) {
          throw new Error("Missing villagers");
        }

        let s = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "t1"),
            actor: v1.principal,
            targetPlayerId: v2.player.playerId,
          },
          BASE_NOW_MS + 110_000,
        ).state;
        s = mustApply(
          s,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "t2"),
            actor: v2.principal,
            targetPlayerId: v1.player.playerId,
          },
          BASE_NOW_MS + 111_000,
        ).state;
        s = mustApply(
          s,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "t3"),
            actor: v3.principal,
            targetPlayerId: v1.player.playerId,
          },
          BASE_NOW_MS + 112_000,
        ).state;
        s = mustApply(
          s,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "t4"),
            actor: wolf.principal,
            targetPlayerId: v2.player.playerId,
          },
          BASE_NOW_MS + 113_000,
        ).state;

        const resolved = mustApply(
          s,
          {
            kind: "advance_phase",
            clientActionId: nextActionId(game.actionSeq, "adv-tie"),
          },
          BASE_NOW_MS + 160_000,
        );

        const executed = resolved.emittedEvents.find(
          (e) => e.payload.kind === "player_executed",
        );
        if (
          executed === undefined ||
          executed.payload.kind !== "player_executed"
        ) {
          throw new Error("Expected player_executed");
        }
        expect([v1.player.playerId, v2.player.playerId]).toContain(
          executed.payload.playerId,
        );
        expect(executed.payload.playerId).not.toBe(v3.player.playerId);
        expect(executed.payload.playerId).not.toBe(wolf.player.playerId);
        chosenIds.add(executed.payload.playerId);
      }

      expect(chosenIds.size).toBe(2);
    });
  });

  describe("win condition boundaries", () => {
    it("transitions to epilogue with villager win when the last werewolf is executed", () => {
      const game = setupStartedVillage({
        composition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        },
        hopeRoles: ["villager", "villager", "werewolf"],
      });

      const wolf = findByRole(game, "werewolf");
      const villagers = findAllByRole(game, "villager");
      const v1 = villagers[0];
      const v2 = villagers[1];
      if (v1 === undefined || v2 === undefined)
        throw new Error("Missing villagers");

      let s = mustApply(
        game.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv"),
        },
        BASE_NOW_MS + 80_000,
      ).state;
      s = mustApply(
        s,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv"),
        },
        BASE_NOW_MS + 100_000,
      ).state;

      s = mustApply(
        s,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "v1"),
          actor: v1.principal,
          targetPlayerId: wolf.player.playerId,
        },
        BASE_NOW_MS + 110_000,
      ).state;
      s = mustApply(
        s,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "v2"),
          actor: v2.principal,
          targetPlayerId: wolf.player.playerId,
        },
        BASE_NOW_MS + 111_000,
      ).state;
      s = mustApply(
        s,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "vw"),
          actor: wolf.principal,
          targetPlayerId: v1.player.playerId,
        },
        BASE_NOW_MS + 112_000,
      ).state;

      const resolved = mustApply(
        s,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv-end"),
        },
        BASE_NOW_MS + 150_000,
      );

      expect(resolved.state.status).toBe("epilogue");
      expect(resolved.state.phase).toBe("epilogue");
      const ended = resolved.emittedEvents.find(
        (e) => e.payload.kind === "game_ended",
      );
      if (ended === undefined || ended.payload.kind !== "game_ended") {
        throw new Error("Expected game_ended");
      }
      expect(ended.payload.winner).toBe("villager");
    });

    it("transitions to epilogue with werewolf win when wolves === humans (1 vs 1 and 2 vs 1 villager + 1 madman), while wolves === 1 vs humans === 2 continues", () => {
      const basePlayers: readonly PlayerState[] = [
        {
          playerId: mustPlayerId("p_01"),
          userId: mustUserId("u1"),
          personaId: null,
          displayName: "Wolf",
          participantKind: "human",
          isDummy: false,
          alive: true,
          role: "werewolf",
          hopeRole: null,
          dailySpeechCount: 0,
          lastSpeechAtMs: null,
        },
        {
          playerId: mustPlayerId("p_02"),
          userId: mustUserId("u2"),
          personaId: null,
          displayName: "Villager",
          participantKind: "human",
          isDummy: false,
          alive: true,
          role: "villager",
          hopeRole: null,
          dailySpeechCount: 0,
          lastSpeechAtMs: null,
        },
        {
          playerId: mustPlayerId("p_03"),
          userId: mustUserId("u3"),
          personaId: null,
          displayName: "Madman",
          participantKind: "human",
          isDummy: false,
          alive: true,
          role: "madman",
          hopeRole: null,
          dailySpeechCount: 0,
          lastSpeechAtMs: null,
        },
      ];
      expect(evaluateWinner(basePlayers)).toBeNull();

      const game1 = setupStartedVillage({
        composition: {
          villager: 3,
          werewolf: 1,
          madman: 1,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        },
        hopeRoles: ["villager", "villager", "werewolf", "madman"],
      });
      const wolf1 = findByRole(game1, "werewolf");
      const madman1 = findByRole(game1, "madman");
      const villagers1 = findAllByRole(game1, "villager");
      const g1v1 = villagers1[0];
      const g1v2 = villagers1[1];
      if (g1v1 === undefined || g1v2 === undefined) throw new Error("Missing");

      let s1 = mustApply(
        game1.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game1.actionSeq, "a"),
        },
        BASE_NOW_MS + 80_000,
      ).state;
      s1 = mustApply(
        s1,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game1.actionSeq, "a"),
        },
        BASE_NOW_MS + 100_000,
      ).state;
      for (const voter of [wolf1, madman1, g1v2]) {
        s1 = mustApply(
          s1,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game1.actionSeq, "v"),
            actor: voter.principal,
            targetPlayerId: g1v1.player.playerId,
          },
          BASE_NOW_MS + 110_000,
        ).state;
      }
      s1 = mustApply(
        s1,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game1.actionSeq, "v"),
          actor: g1v1.principal,
          targetPlayerId: g1v2.player.playerId,
        },
        BASE_NOW_MS + 111_000,
      ).state;

      const night2 = mustApply(
        s1,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game1.actionSeq, "a"),
        },
        BASE_NOW_MS + 120_000,
      );
      expect(night2.state.status).toBe("playing");
      expect(night2.state.phase).toBe("night");

      const attacked = mustApply(
        night2.state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game1.actionSeq, "atk"),
          actor: wolf1.principal,
          actionKind: "attack",
          targetPlayerId: g1v2.player.playerId,
        },
        BASE_NOW_MS + 130_000,
      ).state;
      const endRes1 = mustApply(
        attacked,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game1.actionSeq, "a"),
        },
        BASE_NOW_MS + 180_000,
      );
      expect(endRes1.state.status).toBe("epilogue");
      expect(
        endRes1.emittedEvents.find((e) => e.payload.kind === "game_ended")
          ?.payload,
      ).toMatchObject({
        kind: "game_ended",
        winner: "werewolf",
      });

      const game3 = setupStartedVillage({
        composition: {
          villager: 4,
          werewolf: 2,
          madman: 1,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        },
        hopeRoles: [
          "villager",
          "villager",
          "villager",
          "werewolf",
          "werewolf",
          "madman",
        ],
      });
      const w3 = findAllByRole(game3, "werewolf");
      const w3a = w3[0];
      const w3b = w3[1];
      const mad3 = findByRole(game3, "madman");
      const vils3 = findAllByRole(game3, "villager");
      const g3v1 = vils3[0];
      const g3v2 = vils3[1];
      const g3v3 = vils3[2];
      if (
        w3a === undefined ||
        w3b === undefined ||
        g3v1 === undefined ||
        g3v2 === undefined ||
        g3v3 === undefined
      ) {
        throw new Error("Missing");
      }

      let s3 = mustApply(
        game3.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game3.actionSeq, "a"),
        },
        BASE_NOW_MS + 80_000,
      ).state;
      s3 = mustApply(
        s3,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game3.actionSeq, "a"),
        },
        BASE_NOW_MS + 100_000,
      ).state;
      for (const voter of game3.participants.filter(
        (p) => p.player.playerId !== g3v1.player.playerId,
      )) {
        s3 = mustApply(
          s3,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game3.actionSeq, "v"),
            actor: voter.principal,
            targetPlayerId: g3v1.player.playerId,
          },
          BASE_NOW_MS + 110_000,
        ).state;
      }
      s3 = mustApply(
        s3,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game3.actionSeq, "a"),
        },
        BASE_NOW_MS + 120_000,
      ).state;
      expect(s3.status).toBe("playing");

      s3 = mustApply(
        s3,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game3.actionSeq, "atk1"),
          actor: w3a.principal,
          actionKind: "attack",
          targetPlayerId: g3v2.player.playerId,
        },
        BASE_NOW_MS + 130_000,
      ).state;
      s3 = mustApply(
        s3,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game3.actionSeq, "atk2"),
          actor: w3b.principal,
          actionKind: "attack",
          targetPlayerId: g3v2.player.playerId,
        },
        BASE_NOW_MS + 131_000,
      ).state;

      const endRes3 = mustApply(
        s3,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game3.actionSeq, "a"),
        },
        BASE_NOW_MS + 180_000,
      );
      expect(endRes3.state.status).toBe("epilogue");
      const ended3 = endRes3.emittedEvents.find(
        (e) => e.payload.kind === "game_ended",
      );
      if (ended3 === undefined || ended3.payload.kind !== "game_ended") {
        throw new Error("Expected game_ended");
      }
      expect(ended3.payload.winner).toBe("werewolf");
      expect(ended3.payload.revealedRoles).toContainEqual({
        playerId: mad3.player.playerId,
        role: "madman",
        alive: true,
      });
    });
  });

  describe("day public speech limits", () => {
    it("enforces 5s cooldown, 1..300 char length, and 30 daily speech limit with daily reset", () => {
      const game = setupStartedVillage({
        composition: {
          villager: 4,
          werewolf: 1,
          madman: 0,
          seer: 0,
          medium: 0,
          bodyguard: 1,
        },
        hopeRoles: [
          "villager",
          "villager",
          "villager",
          "werewolf",
          "bodyguard",
        ],
      });

      const villagers = findAllByRole(game, "villager");
      const speaker = villagers[0];
      const v2 = villagers[1];
      const v3 = villagers[2];
      const wolf = findByRole(game, "werewolf");
      const bodyguard = findByRole(game, "bodyguard");
      if (speaker === undefined || v2 === undefined || v3 === undefined) {
        throw new Error("Missing villagers");
      }

      let state = mustApply(
        game.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv"),
        },
        BASE_NOW_MS + 80_000,
      ).state;

      for (const invalidContent of ["", "   ", "あ".repeat(301)]) {
        const err = mustFail(
          state,
          {
            kind: "post_speech",
            clientActionId: nextActionId(game.actionSeq, "invalid-len"),
            actor: speaker.principal,
            channel: "public",
            content: invalidContent,
          },
          BASE_NOW_MS + 90_000,
        );
        expect(err.code).toBe("VALIDATION_ERROR");
      }

      let currentMs = BASE_NOW_MS + 100_000;
      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(game.actionSeq, "speech-1"),
          actor: speaker.principal,
          channel: "public",
          content: "あ".repeat(DEFAULT_VILLAGE_CONFIG_VALUES.maxSpeechLength),
        },
        currentMs,
      ).state;

      const cooldownErr = mustFail(
        state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(game.actionSeq, "cooldown"),
          actor: speaker.principal,
          channel: "public",
          content: "早すぎる発言",
        },
        currentMs + DEFAULT_VILLAGE_CONFIG_VALUES.speechCooldownMs - 1,
      );
      expect(cooldownErr.code).toBe("RATE_LIMITED");

      currentMs += DEFAULT_VILLAGE_CONFIG_VALUES.speechCooldownMs;
      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(game.actionSeq, "speech-2"),
          actor: speaker.principal,
          channel: "public",
          content: "2回目",
        },
        currentMs,
      ).state;

      for (
        let count = 3;
        count <= DEFAULT_VILLAGE_CONFIG_VALUES.maxDailySpeeches;
        count += 1
      ) {
        currentMs += DEFAULT_VILLAGE_CONFIG_VALUES.speechCooldownMs;
        state = mustApply(
          state,
          {
            kind: "post_speech",
            clientActionId: nextActionId(game.actionSeq, `speech-${count}`),
            actor: speaker.principal,
            channel: "public",
            content: `発言#${count}`,
          },
          currentMs,
        ).state;
      }

      currentMs += DEFAULT_VILLAGE_CONFIG_VALUES.speechCooldownMs;
      const dailyLimitErr = mustFail(
        state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(game.actionSeq, "speech-31"),
          actor: speaker.principal,
          channel: "public",
          content: "31回目",
        },
        currentMs,
      );
      expect(dailyLimitErr.code).toBe("RATE_LIMITED");

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(game.actionSeq, "v2-speech"),
          actor: v2.principal,
          channel: "public",
          content: "別プレイヤーは発言できる",
        },
        currentMs + 1_000,
      ).state;

      state = mustApply(
        state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv-v"),
        },
        currentMs + 10_000,
      ).state;
      for (const voter of game.participants.filter(
        (p) => p.player.playerId !== v3.player.playerId,
      )) {
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "vote"),
            actor: voter.principal,
            targetPlayerId: v3.player.playerId,
          },
          currentMs + 15_000,
        ).state;
      }
      state = mustApply(
        state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv-n"),
        },
        currentMs + 20_000,
      ).state;
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "guard"),
          actor: bodyguard.principal,
          actionKind: "guard",
          targetPlayerId: speaker.player.playerId,
        },
        currentMs + 25_000,
      ).state;
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "atk"),
          actor: wolf.principal,
          actionKind: "attack",
          targetPlayerId: speaker.player.playerId,
        },
        currentMs + 26_000,
      ).state;

      const day3 = mustApply(
        state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv-d3"),
        },
        currentMs + 80_000,
      );
      expect(day3.state.phase).toBe("day");
      expect(day3.state.dayNumber).toBe(3);

      const day3Speech = mustApply(
        day3.state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(game.actionSeq, "d3-speech"),
          actor: speaker.principal,
          channel: "public",
          content: "3日目の最初の発言",
        },
        currentMs + 81_000,
      );
      expect(day3Speech.emittedEvents[0]?.payload).toEqual({
        kind: "speech_public",
        speakerId: speaker.player.playerId,
        content: "3日目の最初の発言",
      });
    });
  });

  describe("speech while recruiting and in epilogue", () => {
    function recruitingState() {
      const actionSeq = { value: 0 };
      const creator = makePrincipal("user-recruit-creator");
      const created = createVillage(
        {
          villageId: mustVillageId("village-recruit-speech"),
          creatorUserId: creator.userId,
          name: "募集中発言村",
          roleComposition: {
            villager: 3,
            werewolf: 1,
            madman: 0,
            seer: 0,
            medium: 0,
            bodyguard: 0,
          },
          rngSeed: 7,
        },
        BASE_NOW_MS,
      );
      if (!created.ok) {
        throw new Error(`createVillage failed: ${created.error.message}`);
      }
      const joined = mustApply(
        created.state,
        {
          kind: "join_village",
          clientActionId: nextActionId(actionSeq, "join"),
          actor: creator,
          displayName: "主催者",
          participantKind: "human",
          hopeRole: "villager",
        },
        BASE_NOW_MS + 1_000,
      );
      return { state: joined.state, creator, actionSeq };
    }

    it("allows participants to post public speech while recruiting", () => {
      const { state, creator, actionSeq } = recruitingState();
      const result = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(actionSeq, "recruit-speech"),
          actor: creator,
          channel: "public",
          content: "まだ始まってないけどよろしく！",
        },
        BASE_NOW_MS + 2_000,
      );
      expect(result.emittedEvents[0]?.payload).toMatchObject({
        kind: "speech_public",
        content: "まだ始まってないけどよろしく！",
      });
    });

    it("still rejects monologue and spectators while recruiting", () => {
      const { state, creator, actionSeq } = recruitingState();
      const monologue = mustFail(
        state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(actionSeq, "recruit-mono"),
          actor: creator,
          channel: "monologue",
          content: "独り言メモ",
        },
        BASE_NOW_MS + 2_000,
      );
      expect(monologue.code).toBe("FORBIDDEN_PHASE");

      const spectator = mustFail(
        state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(actionSeq, "recruit-spec"),
          actor: makePrincipal("user-outsider"),
          channel: "public",
          content: "観戦者です",
        },
        BASE_NOW_MS + 3_000,
      );
      expect(spectator.code).toBe("FORBIDDEN_ROLE");
    });

    it("allows dead participants to post public speech in epilogue", () => {
      const game = setupStartedVillage({
        composition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        },
        hopeRoles: ["villager", "villager", "werewolf"],
      });
      const dead = game.participants[0];
      if (dead === undefined) {
        throw new Error("Missing participant");
      }
      const epilogueState: VillageState = {
        ...game.state,
        status: "epilogue",
        phase: "epilogue",
        players: game.state.players.map((p) =>
          p.playerId === dead.player.playerId ? { ...p, alive: false } : p,
        ),
      };
      const result = mustApply(
        epilogueState,
        {
          kind: "post_speech",
          clientActionId: nextActionId(game.actionSeq, "epi-speech"),
          actor: dead.principal,
          channel: "public",
          content: "お疲れさまでした！",
        },
        BASE_NOW_MS + 90_000,
      );
      expect(result.emittedEvents[0]?.payload).toMatchObject({
        kind: "speech_public",
        content: "お疲れさまでした！",
      });
    });
  });

  describe("update village settings while recruiting", () => {
    const composition: Record<RoleId, number> = {
      villager: 4,
      werewolf: 2,
      madman: 1,
      seer: 1,
      medium: 0,
      bodyguard: 0,
    };

    function setupRecruiting(playerCount: number) {
      const actionSeq = { value: 0 };
      const creator = makePrincipal("user-creator");
      const created = createVillage(
        {
          villageId: mustVillageId("village-settings-test"),
          creatorUserId: creator.userId,
          name: "設定変更テスト村",
          roleComposition: composition,
          rngSeed: 7,
        },
        BASE_NOW_MS,
      );
      if (!created.ok) {
        throw new Error(`createVillage failed: ${created.error.message}`);
      }
      let state = created.state;
      for (let i = 0; i < playerCount; i += 1) {
        const principal = i === 0 ? creator : makePrincipal(`user-s-${i + 1}`);
        state = mustApply(
          state,
          {
            kind: "join_village",
            clientActionId: nextActionId(actionSeq, "join"),
            actor: principal,
            displayName: `参加者${i + 1}`,
            participantKind: "human",
          },
          BASE_NOW_MS + 1000 + i,
        ).state;
      }
      return { state, creator, actionSeq };
    }

    it("lets the creator change durations, open vote, and composition", () => {
      const { state, creator, actionSeq } = setupRecruiting(2);
      const newComposition: Record<RoleId, number> = {
        villager: 3,
        werewolf: 2,
        madman: 0,
        seer: 1,
        medium: 1,
        bodyguard: 1,
      };
      const result = mustApply(
        state,
        {
          kind: "update_village_settings",
          clientActionId: nextActionId(actionSeq, "settings"),
          actor: creator,
          dayDurationMs: 240_000,
          voteDurationMs: 30_000,
          nightDurationMs: 45_000,
          openVote: false,
          roleComposition: newComposition,
        },
        BASE_NOW_MS + 5000,
      );
      expect(result.state.config.dayDurationMs).toBe(240_000);
      expect(result.state.config.voteDurationMs).toBe(30_000);
      expect(result.state.config.nightDurationMs).toBe(45_000);
      expect(result.state.config.openVote).toBe(false);
      expect(result.state.config.roleComposition).toEqual(newComposition);
      expect(result.emittedEvents).toHaveLength(1);
      expect(result.emittedEvents[0]?.payload.kind).toBe(
        "village_settings_updated",
      );
    });

    it("keeps unspecified fields when only one setting changes", () => {
      const { state, creator, actionSeq } = setupRecruiting(1);
      const result = mustApply(
        state,
        {
          kind: "update_village_settings",
          clientActionId: nextActionId(actionSeq, "settings"),
          actor: creator,
          openVote: false,
        },
        BASE_NOW_MS + 5000,
      );
      expect(result.state.config.openVote).toBe(false);
      expect(result.state.config.dayDurationMs).toBe(
        state.config.dayDurationMs,
      );
      expect(result.state.config.roleComposition).toEqual(composition);
    });

    it("rejects changes from non-creator users", () => {
      const { state, actionSeq } = setupRecruiting(2);
      const error = mustFail(
        state,
        {
          kind: "update_village_settings",
          clientActionId: nextActionId(actionSeq, "settings"),
          actor: makePrincipal("user-s-2"),
          openVote: false,
        },
        BASE_NOW_MS + 5000,
      );
      expect(error.code).toBe("FORBIDDEN_ROLE");
    });

    it("lets an admin-flagged actor start the game, rejects non-creator without the flag", () => {
      const { state, actionSeq } = setupRecruiting(7);
      const outsider = makePrincipal("user-outsider");
      const forbidden = mustFail(
        state,
        {
          kind: "start_game",
          clientActionId: nextActionId(actionSeq, "start"),
          actor: outsider,
        },
        BASE_NOW_MS + 5000,
      );
      expect(forbidden.code).toBe("FORBIDDEN_ROLE");

      const started = mustApply(
        state,
        {
          kind: "start_game",
          clientActionId: nextActionId(actionSeq, "start"),
          actor: outsider,
          startedByAdmin: true,
        },
        BASE_NOW_MS + 6000,
      );
      expect(started.state.status).toBe("playing");
    });

    it("rejects a composition smaller than the current participant count", () => {
      const { state, creator, actionSeq } = setupRecruiting(5);
      const error = mustFail(
        state,
        {
          kind: "update_village_settings",
          clientActionId: nextActionId(actionSeq, "settings"),
          actor: creator,
          roleComposition: {
            villager: 2,
            werewolf: 1,
            madman: 0,
            seer: 1,
            medium: 0,
            bodyguard: 0,
          },
        },
        BASE_NOW_MS + 5000,
      );
      expect(error.code).toBe("VALIDATION_ERROR");
      expect(error.message).toContain(
        "cannot be less than current participants",
      );
    });

    it("rejects changes after the game has started", () => {
      // ダミー枠を含めて8席なので、実参加者は7人で満員になる
      const { state, creator, actionSeq } = setupRecruiting(7);
      const started = mustApply(
        state,
        {
          kind: "start_game",
          clientActionId: nextActionId(actionSeq, "start"),
          actor: creator,
        },
        BASE_NOW_MS + 9000,
      ).state;
      const error = mustFail(
        started,
        {
          kind: "update_village_settings",
          clientActionId: nextActionId(actionSeq, "settings"),
          actor: creator,
          openVote: false,
        },
        BASE_NOW_MS + 10000,
      );
      expect(error.code).toBe("ALREADY_STARTED");
    });
  });

  describe("ClientActionId idempotency and deterministic seed reproducibility", () => {
    it("deduplicates identical retried commands, rejects conflicting parameters, and isolates cache by actor", () => {
      const game = setupStartedVillage({
        composition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        },
        hopeRoles: ["villager", "villager", "werewolf"],
      });

      const villagers = findAllByRole(game, "villager");
      const v1 = villagers[0];
      const v2 = villagers[1];
      const wolf = findByRole(game, "werewolf");
      if (v1 === undefined || v2 === undefined) throw new Error("Missing");

      const day2 = mustApply(
        game.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv"),
        },
        BASE_NOW_MS + 80_000,
      ).state;

      const sharedActionId = mustActionId("idempotent-speech-key");
      const firstSpeech = mustApply(
        day2,
        {
          kind: "post_speech",
          clientActionId: sharedActionId,
          actor: v1.principal,
          channel: "public",
          content: "最初の発言",
        },
        BASE_NOW_MS + 90_000,
      );
      expect(firstSpeech.deduplicated).toBe(false);

      const retrySpeech = mustApply(
        firstSpeech.state,
        {
          kind: "post_speech",
          clientActionId: sharedActionId,
          actor: v1.principal,
          channel: "public",
          content: "最初の発言",
        },
        BASE_NOW_MS + 90_500,
      );
      expect(retrySpeech.deduplicated).toBe(true);
      expect(retrySpeech.state).toBe(firstSpeech.state);
      expect(retrySpeech.emittedEvents).toEqual(firstSpeech.emittedEvents);

      const conflictSpeech = mustFail(
        firstSpeech.state,
        {
          kind: "post_speech",
          clientActionId: sharedActionId,
          actor: v1.principal,
          channel: "public",
          content: "改変された発言",
        },
        BASE_NOW_MS + 91_000,
      );
      expect(conflictSpeech.code).toBe("CONFLICT_ACTION");

      const otherActorSameKey = mustApply(
        firstSpeech.state,
        {
          kind: "post_speech",
          clientActionId: sharedActionId,
          actor: v2.principal,
          channel: "public",
          content: "別プレイヤーの発言",
        },
        BASE_NOW_MS + 92_000,
      );
      expect(otherActorSameKey.deduplicated).toBe(false);

      const votePhase = mustApply(
        otherActorSameKey.state,
        {
          kind: "advance_phase",
          clientActionId: nextActionId(game.actionSeq, "adv-v"),
        },
        BASE_NOW_MS + 100_000,
      ).state;

      const voteActionId = mustActionId("idempotent-vote-key");
      const firstVote = mustApply(
        votePhase,
        {
          kind: "cast_vote",
          clientActionId: voteActionId,
          actor: v1.principal,
          targetPlayerId: wolf.player.playerId,
        },
        BASE_NOW_MS + 110_000,
      );
      expect(firstVote.deduplicated).toBe(false);

      const retryVote = mustApply(
        firstVote.state,
        {
          kind: "cast_vote",
          clientActionId: voteActionId,
          actor: v1.principal,
          targetPlayerId: wolf.player.playerId,
        },
        BASE_NOW_MS + 110_500,
      );
      expect(retryVote.deduplicated).toBe(true);
      expect(retryVote.emittedEvents).toEqual(firstVote.emittedEvents);

      const conflictVote = mustFail(
        firstVote.state,
        {
          kind: "cast_vote",
          clientActionId: voteActionId,
          actor: v1.principal,
          targetPlayerId: v2.player.playerId,
        },
        BASE_NOW_MS + 111_000,
      );
      expect(conflictVote.code).toBe("CONFLICT_ACTION");
    });

    it("produces byte-identical event streams and final states for identical rngSeed, commands, and timestamps", () => {
      function runDeterministicGame(rngSeed: number): {
        readonly state: VillageState;
        readonly allEvents: readonly GameEventEnvelope[];
      } {
        const creator = makePrincipal("u1");
        const p2 = makePrincipal("u2");
        const p3 = makePrincipal("u3");
        const p4 = makePrincipal("u4");
        const p5 = makePrincipal("u5");

        const created = createVillage(
          {
            villageId: mustVillageId("seed-repro-village"),
            creatorUserId: creator.userId,
            name: "再現性検証村",
            roleComposition: {
              villager: 2,
              werewolf: 1,
              madman: 1,
              seer: 1,
              medium: 1,
              bodyguard: 0,
            },
            rngSeed,
          },
          BASE_NOW_MS,
        );
        if (!created.ok) throw new Error(created.error.message);

        let state = created.state;
        const actors = [creator, p2, p3, p4, p5];
        for (let i = 0; i < actors.length; i += 1) {
          const actor = actors[i];
          if (actor === undefined) continue;
          state = mustApply(
            state,
            {
              kind: "join_village",
              clientActionId: mustActionId(`join-${i}`),
              actor,
              displayName: `Player-${i}`,
              participantKind: i % 2 === 1 ? "bot" : "human",
            },
            BASE_NOW_MS + (i + 1) * 1_000,
          ).state;
        }

        state = mustApply(
          state,
          {
            kind: "start_game",
            clientActionId: mustActionId("start"),
            actor: creator,
          },
          BASE_NOW_MS + 10_000,
        ).state;

        state = mustApply(
          state,
          {
            kind: "advance_phase",
            clientActionId: mustActionId("adv-d2"),
          },
          BASE_NOW_MS + 70_000,
        ).state;

        const aliveSpeaker = actors.find((a) => {
          const p = state.players.find((pl) => pl.userId === a.userId);
          return p?.alive === true;
        });
        if (aliveSpeaker !== undefined) {
          state = mustApply(
            state,
            {
              kind: "post_speech",
              clientActionId: mustActionId("speech-d2"),
              actor: aliveSpeaker,
              channel: "public",
              content: "初日の結果を共有しましょう",
            },
            BASE_NOW_MS + 80_000,
          ).state;
        }

        state = mustApply(
          state,
          {
            kind: "advance_phase",
            clientActionId: mustActionId("adv-v2"),
          },
          BASE_NOW_MS + 200_000,
        ).state;
        state = mustApply(
          state,
          {
            kind: "advance_phase",
            clientActionId: mustActionId("adv-n2"),
          },
          BASE_NOW_MS + 260_000,
        ).state;
        if (state.status === "playing") {
          state = mustApply(
            state,
            {
              kind: "advance_phase",
              clientActionId: mustActionId("adv-d3"),
            },
            BASE_NOW_MS + 320_000,
          ).state;
        }

        return { state, allEvents: state.events };
      }

      const runA = runDeterministicGame(123456);
      const runB = runDeterministicGame(123456);

      expect(runA.allEvents).toEqual(runB.allEvents);
      expect(runA.state).toEqual(runB.state);
    });
  });
});
