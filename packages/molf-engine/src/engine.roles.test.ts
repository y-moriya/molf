import { describe, expect, it } from "vitest";
import {
  applyCommand,
  createVillage,
  type GameEventEnvelope,
  type NightActionKind,
  type PlayerId,
  type PlayerState,
  type Principal,
  parseClientActionId,
  parseUserId,
  parseVillageId,
  projectEventsForViewer,
  projectStateForViewer,
  type RoleId,
  type SpeciesResult,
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
): {
  readonly state: VillageState;
  readonly emittedEvents: readonly GameEventEnvelope[];
  readonly deduplicated: boolean;
} {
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

interface StartedGame {
  readonly state: VillageState;
  readonly emittedEvents: readonly GameEventEnvelope[];
  readonly creator: Principal;
  readonly dummy: PlayerState;
  readonly participants: readonly {
    readonly principal: Principal;
    readonly player: PlayerState;
  }[];
  readonly actionSeq: { value: number };
}

function nextActionId(counter: { value: number }, prefix: string) {
  counter.value += 1;
  return mustActionId(`${prefix}-${counter.value}`);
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
      villageId: mustVillageId("village-roles-test"),
      creatorUserId: creator.userId,
      name: "役職検証村",
      roleComposition: params.composition,
      rngSeed: params.rngSeed ?? 42,
    },
    BASE_NOW_MS,
  );
  if (!created.ok) {
    throw new Error(
      `createVillage failed: ${created.error.code} ${created.error.message}`,
    );
  }

  let state = created.state;
  const principals: Principal[] = [];

  for (let i = 0; i < params.hopeRoles.length; i += 1) {
    const hopeRole = params.hopeRoles[i];
    if (hopeRole === undefined) {
      continue;
    }
    const principal = i === 0 ? creator : makePrincipal(`user-p-${i + 1}`);
    principals.push(principal);
    const joined = mustApply(
      state,
      {
        kind: "join_village",
        clientActionId: nextActionId(actionSeq, "join"),
        actor: principal,
        displayName: `参加者${i + 1}`,
        participantKind: "human",
        hopeRole,
      },
      BASE_NOW_MS + (i + 1) * 1000,
    );
    state = joined.state;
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
    throw new Error("Dummy player not found");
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
    emittedEvents: started.emittedEvents,
    creator,
    dummy,
    participants,
    actionSeq,
  };
}

function findByRole(
  game: StartedGame,
  role: RoleId,
): { readonly principal: Principal; readonly player: PlayerState } {
  const found = game.participants.find((entry) => entry.player.role === role);
  if (found === undefined) {
    throw new Error(`Player with role ${role} not found`);
  }
  return found;
}

function findAllByRole(
  game: StartedGame,
  role: RoleId,
): readonly { readonly principal: Principal; readonly player: PlayerState }[] {
  return game.participants.filter((entry) => entry.player.role === role);
}

function advancePhase(
  state: VillageState,
  actionSeq: { value: number },
  nowMs: number,
  expectedPhase?: "night" | "day" | "vote",
) {
  return mustApply(
    state,
    {
      kind: "advance_phase",
      clientActionId: nextActionId(actionSeq, "advance"),
      expectedPhase,
    },
    nowMs,
  );
}

function submitNightAction(
  state: VillageState,
  actionSeq: { value: number },
  actor: Principal,
  actionKind: NightActionKind,
  targetPlayerId: PlayerId,
  nowMs: number,
) {
  return mustApply(
    state,
    {
      kind: "submit_night_action",
      clientActionId: nextActionId(actionSeq, actionKind),
      actor,
      actionKind,
      targetPlayerId,
    },
    nowMs,
  );
}

function getLatestStatePlayer(
  state: VillageState,
  playerId: PlayerId,
): PlayerState {
  const found = state.players.find((p) => p.playerId === playerId);
  if (found === undefined) {
    throw new Error(`Player ${playerId} not found in state`);
  }
  return found;
}

describe("@molf/engine roles and night resolution", () => {
  describe("Day 1 night (CARD format)", () => {
    const standardComposition = {
      villager: 2,
      werewolf: 1,
      madman: 1,
      seer: 1,
      medium: 1,
      bodyguard: 1,
    } as const;
    const standardHopeRoles: readonly RoleId[] = [
      "villager",
      "werewolf",
      "madman",
      "seer",
      "medium",
      "bodyguard",
    ];

    it("starts in Day 1 night, assigns villager to dummy, and forces dummy attack", () => {
      const game = setupStartedVillage({
        composition: standardComposition,
        hopeRoles: standardHopeRoles,
      });

      expect(game.state.status).toBe("playing");
      expect(game.state.phase).toBe("night");
      expect(game.state.dayNumber).toBe(1);
      expect(game.dummy.role).toBe("villager");
      expect(game.dummy.alive).toBe(true);

      const resolved = advancePhase(
        game.state,
        game.actionSeq,
        BASE_NOW_MS + 80_000,
        "night",
      );

      expect(resolved.state.phase).toBe("day");
      expect(resolved.state.dayNumber).toBe(2);

      const victimReveal = resolved.emittedEvents.find(
        (e) => e.payload.kind === "night_victims_revealed",
      );
      expect(victimReveal?.payload).toEqual({
        kind: "night_victims_revealed",
        victimPlayerIds: [game.dummy.playerId],
      });

      const dummyAfter = getLatestStatePlayer(
        resolved.state,
        game.dummy.playerId,
      );
      expect(dummyAfter.alive).toBe(false);
    });

    it("allows seer fortune on Day 1 night and returns correct species for every role", () => {
      const targetsToCheck: readonly {
        readonly targetRole: RoleId;
        readonly expectedSpecies: SpeciesResult;
      }[] = [
        { targetRole: "werewolf", expectedSpecies: "werewolf" },
        { targetRole: "madman", expectedSpecies: "human" },
        { targetRole: "villager", expectedSpecies: "human" },
        { targetRole: "bodyguard", expectedSpecies: "human" },
        { targetRole: "medium", expectedSpecies: "human" },
      ];

      for (const { targetRole, expectedSpecies } of targetsToCheck) {
        const game = setupStartedVillage({
          composition: standardComposition,
          hopeRoles: standardHopeRoles,
        });
        const seer = findByRole(game, "seer");
        const target = findByRole(game, targetRole);

        const submitted = submitNightAction(
          game.state,
          game.actionSeq,
          seer.principal,
          "fortune",
          target.player.playerId,
          BASE_NOW_MS + 30_000,
        );

        const resolved = advancePhase(
          submitted.state,
          game.actionSeq,
          BASE_NOW_MS + 80_000,
          "night",
        );

        const seerEvents = projectEventsForViewer(
          resolved.emittedEvents,
          { kind: "user", userId: seer.principal.userId },
          resolved.state,
        );
        const fortuneEvent = seerEvents.find(
          (e) => e.payload.kind === "fortune_result",
        );
        expect(fortuneEvent?.payload).toEqual({
          kind: "fortune_result",
          seerPlayerId: seer.player.playerId,
          targetPlayerId: target.player.playerId,
          result: expectedSpecies,
        });

        const seerView = projectStateForViewer(resolved.state, {
          kind: "user",
          userId: seer.principal.userId,
        });
        expect(seerView.privateAbilityHistory).toContainEqual({
          dayNumber: 1,
          kind: "fortune",
          targetPlayerId: target.player.playerId,
          result: expectedSpecies,
        });
      }
    });

    it("rejects bodyguard guard and werewolf attack on Day 1 night with INVALID_TARGET", () => {
      const game = setupStartedVillage({
        composition: standardComposition,
        hopeRoles: standardHopeRoles,
      });
      const bodyguard = findByRole(game, "bodyguard");
      const wolf = findByRole(game, "werewolf");
      const villager = findByRole(game, "villager");

      const guardErr = mustFail(
        game.state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "guard-d1"),
          actor: bodyguard.principal,
          actionKind: "guard",
          targetPlayerId: villager.player.playerId,
        },
        BASE_NOW_MS + 30_000,
      );
      expect(guardErr.code).toBe("INVALID_TARGET");

      const attackVillagerErr = mustFail(
        game.state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "attack-d1"),
          actor: wolf.principal,
          actionKind: "attack",
          targetPlayerId: villager.player.playerId,
        },
        BASE_NOW_MS + 31_000,
      );
      expect(attackVillagerErr.code).toBe("INVALID_TARGET");

      const attackDummyErr = mustFail(
        game.state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "attack-d1-dummy"),
          actor: wolf.principal,
          actionKind: "attack",
          targetPlayerId: game.dummy.playerId,
        },
        BASE_NOW_MS + 32_000,
      );
      expect(attackDummyErr.code).toBe("INVALID_TARGET");
    });
  });

  describe("werewolf attack and majority vote", () => {
    function setupDay2NightMultiWolf(rngSeed = 100) {
      const game = setupStartedVillage({
        composition: {
          villager: 4,
          werewolf: 3,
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
          "werewolf",
          "werewolf",
          "seer",
          "bodyguard",
        ],
        rngSeed,
      });

      let res = advancePhase(
        game.state,
        game.actionSeq,
        BASE_NOW_MS + 80_000,
        "night",
      );
      res = advancePhase(
        res.state,
        game.actionSeq,
        BASE_NOW_MS + 100_000,
        "day",
      );
      const villagers = findAllByRole(game, "villager");
      const targetToExecute = villagers[0];
      if (targetToExecute === undefined) {
        throw new Error("Expected a villager");
      }
      const voters = game.participants.filter(
        (p) => p.player.playerId !== targetToExecute.player.playerId,
      );
      let state = res.state;
      for (let i = 0; i < voters.length; i += 1) {
        const voter = voters[i];
        if (voter === undefined) continue;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "vote"),
            actor: voter.principal,
            targetPlayerId: targetToExecute.player.playerId,
          },
          BASE_NOW_MS + 110_000 + i * 100,
        ).state;
      }
      const nightRes = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 150_000,
        "vote",
      );
      expect(nightRes.state.phase).toBe("night");
      expect(nightRes.state.dayNumber).toBe(2);
      return { game, state: nightRes.state, executedVillager: targetToExecute };
    }

    it("rejects attacking fellow werewolf, self, dead player with INVALID_TARGET and non-wolf attack with FORBIDDEN_ROLE", () => {
      const { game, state, executedVillager } = setupDay2NightMultiWolf();
      const wolves = findAllByRole(game, "werewolf");
      const wolf1 = wolves[0];
      const wolf2 = wolves[1];
      const seer = findByRole(game, "seer");
      const bodyguard = findByRole(game, "bodyguard");
      const aliveVillager = findAllByRole(game, "villager")[1];
      if (
        wolf1 === undefined ||
        wolf2 === undefined ||
        aliveVillager === undefined
      ) {
        throw new Error("Missing expected players");
      }

      const selfErr = mustFail(
        state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "atk-self"),
          actor: wolf1.principal,
          actionKind: "attack",
          targetPlayerId: wolf1.player.playerId,
        },
        BASE_NOW_MS + 160_000,
      );
      expect(selfErr.code).toBe("INVALID_TARGET");

      const mateErr = mustFail(
        state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "atk-mate"),
          actor: wolf1.principal,
          actionKind: "attack",
          targetPlayerId: wolf2.player.playerId,
        },
        BASE_NOW_MS + 161_000,
      );
      expect(mateErr.code).toBe("INVALID_TARGET");

      const deadDummyErr = mustFail(
        state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "atk-dummy"),
          actor: wolf1.principal,
          actionKind: "attack",
          targetPlayerId: game.dummy.playerId,
        },
        BASE_NOW_MS + 162_000,
      );
      expect(deadDummyErr.code).toBe("INVALID_TARGET");

      const deadExecutedErr = mustFail(
        state,
        {
          kind: "submit_night_action",
          clientActionId: nextActionId(game.actionSeq, "atk-exec"),
          actor: wolf1.principal,
          actionKind: "attack",
          targetPlayerId: executedVillager.player.playerId,
        },
        BASE_NOW_MS + 163_000,
      );
      expect(deadExecutedErr.code).toBe("INVALID_TARGET");

      for (const nonWolf of [seer, bodyguard, aliveVillager]) {
        const forbiddenErr = mustFail(
          state,
          {
            kind: "submit_night_action",
            clientActionId: nextActionId(game.actionSeq, "nonwolf-atk"),
            actor: nonWolf.principal,
            actionKind: "attack",
            targetPlayerId: aliveVillager.player.playerId,
          },
          BASE_NOW_MS + 164_000,
        );
        expect(forbiddenErr.code).toBe("FORBIDDEN_ROLE");
      }
    });

    it("resolves werewolf attack by majority (2 vs 1)", () => {
      const { game, state } = setupDay2NightMultiWolf();
      const wolves = findAllByRole(game, "werewolf");
      const wolf1 = wolves[0];
      const wolf2 = wolves[1];
      const wolf3 = wolves[2];
      const seer = findByRole(game, "seer");
      const bodyguard = findByRole(game, "bodyguard");
      const aliveVillager = findAllByRole(game, "villager")[1];
      if (
        wolf1 === undefined ||
        wolf2 === undefined ||
        wolf3 === undefined ||
        aliveVillager === undefined
      ) {
        throw new Error("Missing expected players");
      }

      let cur = submitNightAction(
        state,
        game.actionSeq,
        bodyguard.principal,
        "guard",
        aliveVillager.player.playerId,
        BASE_NOW_MS + 160_000,
      ).state;
      cur = submitNightAction(
        cur,
        game.actionSeq,
        wolf1.principal,
        "attack",
        seer.player.playerId,
        BASE_NOW_MS + 161_000,
      ).state;
      cur = submitNightAction(
        cur,
        game.actionSeq,
        wolf2.principal,
        "attack",
        seer.player.playerId,
        BASE_NOW_MS + 162_000,
      ).state;
      cur = submitNightAction(
        cur,
        game.actionSeq,
        wolf3.principal,
        "attack",
        bodyguard.player.playerId,
        BASE_NOW_MS + 163_000,
      ).state;

      const resolved = advancePhase(
        cur,
        game.actionSeq,
        BASE_NOW_MS + 200_000,
        "night",
      );

      const selected = resolved.emittedEvents.find(
        (e) => e.payload.kind === "wolf_attack_selected",
      );
      expect(selected?.payload).toEqual({
        kind: "wolf_attack_selected",
        selectedByPlayerId: wolf1.player.playerId,
        targetPlayerId: seer.player.playerId,
      });

      const victims = resolved.emittedEvents.find(
        (e) => e.payload.kind === "night_victims_revealed",
      );
      expect(victims?.payload).toEqual({
        kind: "night_victims_revealed",
        victimPlayerIds: [seer.player.playerId],
      });
    });

    it("breaks ties among top attack targets deterministically by seed", () => {
      const pickedTargets = new Set<PlayerId>();

      for (let seed = 1; seed <= 20; seed += 1) {
        const game = setupStartedVillage({
          composition: {
            villager: 3,
            werewolf: 2,
            madman: 0,
            seer: 1,
            medium: 0,
            bodyguard: 1,
          },
          hopeRoles: [
            "villager",
            "villager",
            "werewolf",
            "werewolf",
            "seer",
            "bodyguard",
          ],
          rngSeed: seed,
        });

        let res = advancePhase(
          game.state,
          game.actionSeq,
          BASE_NOW_MS + 80_000,
          "night",
        );
        res = advancePhase(
          res.state,
          game.actionSeq,
          BASE_NOW_MS + 100_000,
          "day",
        );
        const villagers = findAllByRole(game, "villager");
        const v1 = villagers[0];
        const v2 = villagers[1];
        const seer = findByRole(game, "seer");
        const bodyguard = findByRole(game, "bodyguard");
        const wolves = findAllByRole(game, "werewolf");
        const wolf1 = wolves[0];
        const wolf2 = wolves[1];
        if (
          v1 === undefined ||
          v2 === undefined ||
          wolf1 === undefined ||
          wolf2 === undefined
        ) {
          throw new Error("Missing players");
        }

        let state = res.state;
        for (const voter of game.participants.filter(
          (p) => p.player.playerId !== v1.player.playerId,
        )) {
          state = mustApply(
            state,
            {
              kind: "cast_vote",
              clientActionId: nextActionId(game.actionSeq, "v"),
              actor: voter.principal,
              targetPlayerId: v1.player.playerId,
            },
            BASE_NOW_MS + 110_000,
          ).state;
        }
        state = advancePhase(
          state,
          game.actionSeq,
          BASE_NOW_MS + 120_000,
          "vote",
        ).state;

        state = submitNightAction(
          state,
          game.actionSeq,
          bodyguard.principal,
          "guard",
          v2.player.playerId,
          BASE_NOW_MS + 130_000,
        ).state;
        state = submitNightAction(
          state,
          game.actionSeq,
          wolf1.principal,
          "attack",
          seer.player.playerId,
          BASE_NOW_MS + 131_000,
        ).state;
        state = submitNightAction(
          state,
          game.actionSeq,
          wolf2.principal,
          "attack",
          bodyguard.player.playerId,
          BASE_NOW_MS + 132_000,
        ).state;

        const resolved = advancePhase(
          state,
          game.actionSeq,
          BASE_NOW_MS + 180_000,
          "night",
        );
        const attackSelected = resolved.emittedEvents.find(
          (e) => e.payload.kind === "wolf_attack_selected",
        );
        if (
          attackSelected === undefined ||
          attackSelected.payload.kind !== "wolf_attack_selected"
        ) {
          throw new Error("Expected wolf_attack_selected event");
        }
        const chosen = attackSelected.payload.targetPlayerId;
        expect([seer.player.playerId, bodyguard.player.playerId]).toContain(
          chosen,
        );
        expect(chosen).not.toBe(v2.player.playerId);
        pickedTargets.add(chosen);
      }

      expect(pickedTargets.size).toBe(2);
    });

    it("falls back to an alive non-werewolf when no werewolf submits attack", () => {
      const { game, state } = setupDay2NightMultiWolf(77);
      const aliveNonWolfIds = new Set(
        state.players
          .filter((p) => p.alive && p.role !== "werewolf")
          .map((p) => p.playerId),
      );
      const bodyguard = findByRole(game, "bodyguard");
      const seer = findByRole(game, "seer");

      let cur = submitNightAction(
        state,
        game.actionSeq,
        seer.principal,
        "fortune",
        bodyguard.player.playerId,
        BASE_NOW_MS + 160_000,
      ).state;
      cur = submitNightAction(
        cur,
        game.actionSeq,
        bodyguard.principal,
        "guard",
        seer.player.playerId,
        BASE_NOW_MS + 161_000,
      ).state;

      const resolved = advancePhase(
        cur,
        game.actionSeq,
        BASE_NOW_MS + 200_000,
        "night",
      );
      const attackSelected = resolved.emittedEvents.find(
        (e) => e.payload.kind === "wolf_attack_selected",
      );
      if (
        attackSelected === undefined ||
        attackSelected.payload.kind !== "wolf_attack_selected"
      ) {
        throw new Error("Expected wolf_attack_selected");
      }
      expect(aliveNonWolfIds.has(attackSelected.payload.targetPlayerId)).toBe(
        true,
      );
    });
  });

  describe("seer fortune and night resolution order", () => {
    function setup6PlayerDay2Night() {
      const game = setupStartedVillage({
        composition: {
          villager: 2,
          werewolf: 1,
          madman: 1,
          seer: 1,
          medium: 0,
          bodyguard: 1,
        },
        hopeRoles: ["villager", "werewolf", "madman", "seer", "bodyguard"],
        rngSeed: 12,
      });

      const seer = findByRole(game, "seer");
      const madman = findByRole(game, "madman");
      const wolf = findByRole(game, "werewolf");
      const villager = findByRole(game, "villager");
      const bodyguard = findByRole(game, "bodyguard");

      let state = submitNightAction(
        game.state,
        game.actionSeq,
        seer.principal,
        "fortune",
        madman.player.playerId,
        BASE_NOW_MS + 30_000,
      ).state;

      state = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 80_000,
        "night",
      ).state;
      state = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 100_000,
        "day",
      ).state;

      for (const voter of game.participants.filter(
        (p) => p.player.playerId !== villager.player.playerId,
      )) {
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "v"),
            actor: voter.principal,
            targetPlayerId: villager.player.playerId,
          },
          BASE_NOW_MS + 110_000,
        ).state;
      }
      state = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 120_000,
        "vote",
      ).state;

      return { game, state, seer, madman, wolf, bodyguard };
    }

    it("resolves fortune before attack when the fortune target is killed the same night", () => {
      const { game, state, seer, madman, wolf, bodyguard } =
        setup6PlayerDay2Night();

      let cur = submitNightAction(
        state,
        game.actionSeq,
        bodyguard.principal,
        "guard",
        seer.player.playerId,
        BASE_NOW_MS + 130_000,
      ).state;
      cur = submitNightAction(
        cur,
        game.actionSeq,
        seer.principal,
        "fortune",
        madman.player.playerId,
        BASE_NOW_MS + 131_000,
      ).state;
      cur = submitNightAction(
        cur,
        game.actionSeq,
        wolf.principal,
        "attack",
        madman.player.playerId,
        BASE_NOW_MS + 132_000,
      ).state;

      const resolved = advancePhase(
        cur,
        game.actionSeq,
        BASE_NOW_MS + 180_000,
        "night",
      );

      const fortuneIndex = resolved.emittedEvents.findIndex(
        (e) => e.payload.kind === "fortune_result",
      );
      const victimsIndex = resolved.emittedEvents.findIndex(
        (e) => e.payload.kind === "night_victims_revealed",
      );
      expect(fortuneIndex).toBeGreaterThanOrEqual(0);
      expect(victimsIndex).toBeGreaterThan(fortuneIndex);

      const seerEvents = projectEventsForViewer(
        resolved.state.events,
        { kind: "user", userId: seer.principal.userId },
        resolved.state,
      );
      const fortunes = seerEvents.filter(
        (e) => e.payload.kind === "fortune_result",
      );
      expect(fortunes).toHaveLength(2);
      expect(fortunes[1]?.payload).toEqual({
        kind: "fortune_result",
        seerPlayerId: seer.player.playerId,
        targetPlayerId: madman.player.playerId,
        result: "human",
      });

      expect(
        getLatestStatePlayer(resolved.state, madman.player.playerId).alive,
      ).toBe(false);
    });

    it("resolves fortune before attack when the seer is killed the same night, and remains readable by the dead seer", () => {
      const { game, state, seer, wolf, madman, bodyguard } =
        setup6PlayerDay2Night();

      let cur = submitNightAction(
        state,
        game.actionSeq,
        bodyguard.principal,
        "guard",
        madman.player.playerId,
        BASE_NOW_MS + 130_000,
      ).state;
      cur = submitNightAction(
        cur,
        game.actionSeq,
        seer.principal,
        "fortune",
        wolf.player.playerId,
        BASE_NOW_MS + 131_000,
      ).state;
      cur = submitNightAction(
        cur,
        game.actionSeq,
        wolf.principal,
        "attack",
        seer.player.playerId,
        BASE_NOW_MS + 132_000,
      ).state;

      const resolved = advancePhase(
        cur,
        game.actionSeq,
        BASE_NOW_MS + 180_000,
        "night",
      );

      expect(resolved.state.status).toBe("playing");
      expect(
        getLatestStatePlayer(resolved.state, seer.player.playerId).alive,
      ).toBe(false);

      const seerEvents = projectEventsForViewer(
        resolved.state.events,
        { kind: "user", userId: seer.principal.userId },
        resolved.state,
      );
      const day2Fortune = seerEvents.find(
        (e) => e.dayNumber === 2 && e.payload.kind === "fortune_result",
      );
      expect(day2Fortune?.payload).toEqual({
        kind: "fortune_result",
        seerPlayerId: seer.player.playerId,
        targetPlayerId: wolf.player.playerId,
        result: "werewolf",
      });

      const seerState = projectStateForViewer(resolved.state, {
        kind: "user",
        userId: seer.principal.userId,
      });
      expect(seerState.you.alive).toBe(false);
      expect(seerState.privateAbilityHistory).toContainEqual({
        dayNumber: 2,
        kind: "fortune",
        targetPlayerId: wolf.player.playerId,
        result: "werewolf",
      });
    });
  });

  describe("bodyguard protection and consecutive guard", () => {
    it("allows guarding the same target on consecutive nights and prevents death without emitting a GJ event", () => {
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
        rngSeed: 55,
      });

      const seer = findByRole(game, "seer");
      const wolf = findByRole(game, "werewolf");
      const bodyguard = findByRole(game, "bodyguard");
      const villagers = findAllByRole(game, "villager");
      const v1 = villagers[0];
      const v2 = villagers[1];
      if (v1 === undefined || v2 === undefined) {
        throw new Error("Expected 2 villagers");
      }

      let state = advancePhase(
        game.state,
        game.actionSeq,
        BASE_NOW_MS + 80_000,
        "night",
      ).state;
      state = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 100_000,
        "day",
      ).state;
      for (const voter of game.participants.filter(
        (p) => p.player.playerId !== v1.player.playerId,
      )) {
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "v"),
            actor: voter.principal,
            targetPlayerId: v1.player.playerId,
          },
          BASE_NOW_MS + 110_000,
        ).state;
      }
      state = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 120_000,
        "vote",
      ).state;

      state = submitNightAction(
        state,
        game.actionSeq,
        bodyguard.principal,
        "guard",
        seer.player.playerId,
        BASE_NOW_MS + 130_000,
      ).state;
      state = submitNightAction(
        state,
        game.actionSeq,
        wolf.principal,
        "attack",
        seer.player.playerId,
        BASE_NOW_MS + 131_000,
      ).state;

      const day3Morning = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 180_000,
        "night",
      );

      expect(day3Morning.state.phase).toBe("day");
      expect(day3Morning.state.dayNumber).toBe(3);
      expect(
        getLatestStatePlayer(day3Morning.state, seer.player.playerId).alive,
      ).toBe(true);

      const victimsReveal = day3Morning.emittedEvents.find(
        (e) => e.payload.kind === "night_victims_revealed",
      );
      expect(victimsReveal?.payload).toEqual({
        kind: "night_victims_revealed",
        victimPlayerIds: [],
      });

      expect(day3Morning.emittedEvents.map((e) => e.payload.kind)).toEqual([
        "fortune_result",
        "wolf_attack_selected",
        "night_victims_revealed",
        "day_digest",
        "phase_changed",
      ]);

      state = advancePhase(
        day3Morning.state,
        game.actionSeq,
        BASE_NOW_MS + 200_000,
        "day",
      ).state;
      for (const voter of [seer, bodyguard, wolf]) {
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "v3"),
            actor: voter.principal,
            targetPlayerId: v2.player.playerId,
          },
          BASE_NOW_MS + 210_000,
        ).state;
      }
      state = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 220_000,
        "vote",
      ).state;

      state = submitNightAction(
        state,
        game.actionSeq,
        bodyguard.principal,
        "guard",
        seer.player.playerId,
        BASE_NOW_MS + 230_000,
      ).state;
      state = submitNightAction(
        state,
        game.actionSeq,
        wolf.principal,
        "attack",
        seer.player.playerId,
        BASE_NOW_MS + 231_000,
      ).state;

      const day4Morning = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 280_000,
        "night",
      );
      expect(
        getLatestStatePlayer(day4Morning.state, seer.player.playerId).alive,
      ).toBe(true);
      const day4Victims = day4Morning.emittedEvents.find(
        (e) => e.payload.kind === "night_victims_revealed",
      );
      expect(day4Victims?.payload).toEqual({
        kind: "night_victims_revealed",
        victimPlayerIds: [],
      });

      const bodyguardView = projectStateForViewer(day4Morning.state, {
        kind: "user",
        userId: bodyguard.principal.userId,
      });
      expect(bodyguardView.privateAbilityHistory).toEqual([
        { dayNumber: 2, kind: "guard", targetPlayerId: seer.player.playerId },
        { dayNumber: 3, kind: "guard", targetPlayerId: seer.player.playerId },
      ]);
    });
  });

  describe("medium inspection rules", () => {
    it("emits medium_result immediately at vote resolution, ignores night attack victims, and stops after medium is executed", () => {
      const game = setupStartedVillage({
        composition: {
          villager: 3,
          werewolf: 2,
          madman: 1,
          seer: 0,
          medium: 1,
          bodyguard: 0,
        },
        hopeRoles: [
          "villager",
          "villager",
          "werewolf",
          "werewolf",
          "madman",
          "medium",
        ],
        rngSeed: 10,
      });

      const medium = findByRole(game, "medium");
      const madman = findByRole(game, "madman");
      const wolves = findAllByRole(game, "werewolf");
      const wolf1 = wolves[0];
      const wolf2 = wolves[1];
      const villagers = findAllByRole(game, "villager");
      const v1 = villagers[0];
      const v2 = villagers[1];
      if (
        wolf1 === undefined ||
        wolf2 === undefined ||
        v1 === undefined ||
        v2 === undefined
      ) {
        throw new Error("Missing expected players");
      }

      const day2Morning = advancePhase(
        game.state,
        game.actionSeq,
        BASE_NOW_MS + 80_000,
        "night",
      );
      expect(
        day2Morning.emittedEvents.some(
          (e) => e.payload.kind === "medium_result",
        ),
      ).toBe(false);

      let state = advancePhase(
        day2Morning.state,
        game.actionSeq,
        BASE_NOW_MS + 100_000,
        "day",
      ).state;
      for (const voter of game.participants.filter(
        (p) => p.player.playerId !== wolf1.player.playerId,
      )) {
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "v2"),
            actor: voter.principal,
            targetPlayerId: wolf1.player.playerId,
          },
          BASE_NOW_MS + 110_000,
        ).state;
      }
      const vote2Res = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 120_000,
        "vote",
      );
      const mediumVisibleVote2 = projectEventsForViewer(
        vote2Res.emittedEvents,
        { kind: "user", userId: medium.principal.userId },
        vote2Res.state,
      );
      expect(
        mediumVisibleVote2.find((e) => e.payload.kind === "medium_result")
          ?.payload,
      ).toEqual({
        kind: "medium_result",
        mediumPlayerId: medium.player.playerId,
        executedPlayerId: wolf1.player.playerId,
        result: "werewolf",
      });

      state = submitNightAction(
        vote2Res.state,
        game.actionSeq,
        wolf2.principal,
        "attack",
        v1.player.playerId,
        BASE_NOW_MS + 130_000,
      ).state;
      const day3Morning = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 180_000,
        "night",
      );
      expect(
        day3Morning.emittedEvents.some(
          (e) => e.payload.kind === "medium_result",
        ),
      ).toBe(false);

      state = advancePhase(
        day3Morning.state,
        game.actionSeq,
        BASE_NOW_MS + 200_000,
        "day",
      ).state;
      for (const voter of [medium, wolf2, v2]) {
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(game.actionSeq, "v3"),
            actor: voter.principal,
            targetPlayerId: madman.player.playerId,
          },
          BASE_NOW_MS + 210_000,
        ).state;
      }
      const vote3Res = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 220_000,
        "vote",
      );
      const mediumVisibleVote3 = projectEventsForViewer(
        vote3Res.emittedEvents,
        { kind: "user", userId: medium.principal.userId },
        vote3Res.state,
      );
      expect(
        mediumVisibleVote3.find((e) => e.payload.kind === "medium_result")
          ?.payload,
      ).toEqual({
        kind: "medium_result",
        mediumPlayerId: medium.player.playerId,
        executedPlayerId: madman.player.playerId,
        result: "human",
      });
    });

    it("does not issue new medium_result after the medium dies by execution or night attack", () => {
      const gameA = setupStartedVillage({
        composition: {
          villager: 4,
          werewolf: 1,
          madman: 0,
          seer: 0,
          medium: 1,
          bodyguard: 1,
        },
        hopeRoles: [
          "villager",
          "villager",
          "villager",
          "werewolf",
          "medium",
          "bodyguard",
        ],
        rngSeed: 20,
      });

      const mediumA = findByRole(gameA, "medium");
      const wolfA = findByRole(gameA, "werewolf");
      const bodyguardA = findByRole(gameA, "bodyguard");
      const villagersA = findAllByRole(gameA, "villager");
      const vA1 = villagersA[0];
      const vA2 = villagersA[1];
      const vA3 = villagersA[2];
      if (vA1 === undefined || vA2 === undefined || vA3 === undefined) {
        throw new Error("Missing villagers");
      }

      let stateA = advancePhase(
        gameA.state,
        gameA.actionSeq,
        BASE_NOW_MS + 80_000,
        "night",
      ).state;
      stateA = advancePhase(
        stateA,
        gameA.actionSeq,
        BASE_NOW_MS + 100_000,
        "day",
      ).state;
      for (const voter of gameA.participants.filter(
        (p) => p.player.playerId !== mediumA.player.playerId,
      )) {
        stateA = mustApply(
          stateA,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(gameA.actionSeq, "va"),
            actor: voter.principal,
            targetPlayerId: mediumA.player.playerId,
          },
          BASE_NOW_MS + 110_000,
        ).state;
      }
      const voteExecMedium = advancePhase(
        stateA,
        gameA.actionSeq,
        BASE_NOW_MS + 120_000,
        "vote",
      );
      expect(
        voteExecMedium.emittedEvents.some(
          (e) => e.payload.kind === "medium_result",
        ),
      ).toBe(false);

      stateA = submitNightAction(
        voteExecMedium.state,
        gameA.actionSeq,
        bodyguardA.principal,
        "guard",
        vA1.player.playerId,
        BASE_NOW_MS + 130_000,
      ).state;
      stateA = submitNightAction(
        stateA,
        gameA.actionSeq,
        wolfA.principal,
        "attack",
        vA1.player.playerId,
        BASE_NOW_MS + 131_000,
      ).state;
      stateA = advancePhase(
        stateA,
        gameA.actionSeq,
        BASE_NOW_MS + 180_000,
        "night",
      ).state;

      stateA = advancePhase(
        stateA,
        gameA.actionSeq,
        BASE_NOW_MS + 200_000,
        "day",
      ).state;
      for (const voter of [wolfA, bodyguardA, vA1, vA3]) {
        stateA = mustApply(
          stateA,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(gameA.actionSeq, "va3"),
            actor: voter.principal,
            targetPlayerId: vA2.player.playerId,
          },
          BASE_NOW_MS + 210_000,
        ).state;
      }
      const voteAfterMediumDeath = advancePhase(
        stateA,
        gameA.actionSeq,
        BASE_NOW_MS + 220_000,
        "vote",
      );
      expect(voteAfterMediumDeath.state.status).toBe("playing");
      expect(
        voteAfterMediumDeath.emittedEvents.some(
          (e) => e.payload.kind === "medium_result",
        ),
      ).toBe(false);

      const gameB = setupStartedVillage({
        composition: {
          villager: 4,
          werewolf: 1,
          madman: 0,
          seer: 0,
          medium: 1,
          bodyguard: 1,
        },
        hopeRoles: [
          "villager",
          "villager",
          "villager",
          "werewolf",
          "medium",
          "bodyguard",
        ],
        rngSeed: 21,
      });
      const mediumB = findByRole(gameB, "medium");
      const wolfB = findByRole(gameB, "werewolf");
      const bodyguardB = findByRole(gameB, "bodyguard");
      const villagersB = findAllByRole(gameB, "villager");
      const vB1 = villagersB[0];
      const vB2 = villagersB[1];
      const vB3 = villagersB[2];
      if (vB1 === undefined || vB2 === undefined || vB3 === undefined) {
        throw new Error("Missing villagers");
      }

      let stateB = advancePhase(
        gameB.state,
        gameB.actionSeq,
        BASE_NOW_MS + 80_000,
        "night",
      ).state;
      stateB = advancePhase(
        stateB,
        gameB.actionSeq,
        BASE_NOW_MS + 100_000,
        "day",
      ).state;
      for (const voter of gameB.participants.filter(
        (p) => p.player.playerId !== vB1.player.playerId,
      )) {
        stateB = mustApply(
          stateB,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(gameB.actionSeq, "vb"),
            actor: voter.principal,
            targetPlayerId: vB1.player.playerId,
          },
          BASE_NOW_MS + 110_000,
        ).state;
      }
      stateB = advancePhase(
        stateB,
        gameB.actionSeq,
        BASE_NOW_MS + 120_000,
        "vote",
      ).state;

      stateB = submitNightAction(
        stateB,
        gameB.actionSeq,
        bodyguardB.principal,
        "guard",
        vB2.player.playerId,
        BASE_NOW_MS + 130_000,
      ).state;
      stateB = submitNightAction(
        stateB,
        gameB.actionSeq,
        wolfB.principal,
        "attack",
        mediumB.player.playerId,
        BASE_NOW_MS + 131_000,
      ).state;
      stateB = advancePhase(
        stateB,
        gameB.actionSeq,
        BASE_NOW_MS + 180_000,
        "night",
      ).state;
      expect(getLatestStatePlayer(stateB, mediumB.player.playerId).alive).toBe(
        false,
      );

      stateB = advancePhase(
        stateB,
        gameB.actionSeq,
        BASE_NOW_MS + 200_000,
        "day",
      ).state;
      for (const voter of [wolfB, bodyguardB, vB2, vB3].filter(
        (p) => p.player.playerId !== vB2.player.playerId,
      )) {
        stateB = mustApply(
          stateB,
          {
            kind: "cast_vote",
            clientActionId: nextActionId(gameB.actionSeq, "vb3"),
            actor: voter.principal,
            targetPlayerId: vB2.player.playerId,
          },
          BASE_NOW_MS + 210_000,
        ).state;
      }
      const voteAfterAttackDeath = advancePhase(
        stateB,
        gameB.actionSeq,
        BASE_NOW_MS + 220_000,
        "vote",
      );
      expect(voteAfterAttackDeath.state.status).toBe("playing");
      expect(
        voteAfterAttackDeath.emittedEvents.some(
          (e) => e.payload.kind === "medium_result",
        ),
      ).toBe(false);

      const mediumView = projectStateForViewer(voteAfterAttackDeath.state, {
        kind: "user",
        userId: mediumB.principal.userId,
      });
      expect(mediumView.privateAbilityHistory).toEqual([
        {
          dayNumber: 2,
          kind: "medium",
          targetPlayerId: vB1.player.playerId,
          result: "human",
        },
      ]);
    });
  });

  describe("madman and villager behavior", () => {
    it("forbids night actions for madman and villager, isolates madman from wolf roster/chat, and counts madman as human in headcount", () => {
      const game = setupStartedVillage({
        composition: {
          villager: 2,
          werewolf: 1,
          madman: 1,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        },
        hopeRoles: ["villager", "werewolf", "madman"],
        rngSeed: 99,
      });

      const madman = findByRole(game, "madman");
      const villager = findByRole(game, "villager");
      const wolf = findByRole(game, "werewolf");

      const actionKinds: readonly NightActionKind[] = [
        "fortune",
        "guard",
        "attack",
      ];
      for (const actor of [madman, villager]) {
        for (const kind of actionKinds) {
          const err = mustFail(
            game.state,
            {
              kind: "submit_night_action",
              clientActionId: nextActionId(
                game.actionSeq,
                `${actor.player.role}-${kind}`,
              ),
              actor: actor.principal,
              actionKind: kind,
              targetPlayerId: wolf.player.playerId,
            },
            BASE_NOW_MS + 30_000,
          );
          expect(err.code).toBe("FORBIDDEN_ROLE");
        }
      }

      const wolfView = projectStateForViewer(game.state, {
        kind: "user",
        userId: wolf.principal.userId,
      });
      expect(wolfView.you.wolfMateIds).toEqual([]);

      const wolfEvents = projectEventsForViewer(
        game.state.events,
        { kind: "user", userId: wolf.principal.userId },
        game.state,
      );
      const rosterEvent = wolfEvents.find(
        (e) => e.payload.kind === "wolf_roster_revealed",
      );
      expect(rosterEvent?.payload).toEqual({
        kind: "wolf_roster_revealed",
        wolfPlayerIds: [wolf.player.playerId],
      });

      const wolfSpeech = mustApply(
        game.state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(game.actionSeq, "wolf-chat"),
          actor: wolf.principal,
          channel: "wolf",
          content: "人狼専用チャット",
        },
        BASE_NOW_MS + 35_000,
      );

      const madmanWolfChatErr = mustFail(
        wolfSpeech.state,
        {
          kind: "post_speech",
          clientActionId: nextActionId(game.actionSeq, "madman-wolf-chat"),
          actor: madman.principal,
          channel: "wolf",
          content: "ご主人様ですか？",
        },
        BASE_NOW_MS + 36_000,
      );
      expect(madmanWolfChatErr.code).toBe("FORBIDDEN_ROLE");

      const madmanEvents = projectEventsForViewer(
        wolfSpeech.state.events,
        { kind: "user", userId: madman.principal.userId },
        wolfSpeech.state,
      );
      expect(
        madmanEvents.some(
          (e) =>
            e.payload.kind === "wolf_roster_revealed" ||
            e.payload.kind === "speech_wolf",
        ),
      ).toBe(false);

      const day2 = advancePhase(
        wolfSpeech.state,
        game.actionSeq,
        BASE_NOW_MS + 80_000,
        "night",
      );
      expect(day2.state.status).toBe("playing");
      expect(day2.state.phase).toBe("day");

      let state = advancePhase(
        day2.state,
        game.actionSeq,
        BASE_NOW_MS + 100_000,
        "day",
      ).state;
      state = mustApply(
        state,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "vw"),
          actor: wolf.principal,
          targetPlayerId: villager.player.playerId,
        },
        BASE_NOW_MS + 110_000,
      ).state;
      state = mustApply(
        state,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "vm"),
          actor: madman.principal,
          targetPlayerId: villager.player.playerId,
        },
        BASE_NOW_MS + 111_000,
      ).state;
      state = mustApply(
        state,
        {
          kind: "cast_vote",
          clientActionId: nextActionId(game.actionSeq, "vv"),
          actor: villager.principal,
          targetPlayerId: madman.player.playerId,
        },
        BASE_NOW_MS + 112_000,
      ).state;

      const gameEndVote = advancePhase(
        state,
        game.actionSeq,
        BASE_NOW_MS + 120_000,
        "vote",
      );
      expect(gameEndVote.state.status).toBe("epilogue");
      expect(gameEndVote.state.phase).toBe("epilogue");

      const ended = gameEndVote.emittedEvents.find(
        (e) => e.payload.kind === "game_ended",
      );
      if (ended === undefined || ended.payload.kind !== "game_ended") {
        throw new Error("Expected game_ended event");
      }
      expect(ended.payload.winner).toBe("werewolf");
      expect(ended.payload.revealedRoles).toContainEqual({
        playerId: madman.player.playerId,
        role: "madman",
        alive: true,
      });
    });
  });
});
