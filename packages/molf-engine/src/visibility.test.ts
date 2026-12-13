import { describe, expect, it } from "vitest";
import {
  applyCommand,
  type ClientActionId,
  type CreateVillageInput,
  createVillage,
  type EventSeq,
  type GameEvent,
  type JoinableParticipantKind,
  PARTICIPANT_KINDS,
  type PlayerId,
  type PlayerState,
  type Principal,
  parseClientActionId,
  parseEventSeq,
  parsePersonaId,
  parseUserId,
  parseVillageId,
  projectEventsForViewer,
  projectStateForViewer,
  type RoleId,
  type UserId,
  type Viewer,
  type VillageCommand,
  type VillageId,
  type VillageState,
  type VisibleEvent,
} from "./index";

const BASE_NOW_MS = 1_700_000_000_000;

function mustVillageId(raw: string): VillageId {
  const parsed = parseVillageId(raw);
  if (parsed === null) {
    throw new Error(`Invalid VillageId in test: ${raw}`);
  }
  return parsed;
}

function mustUserId(raw: string): UserId {
  const parsed = parseUserId(raw);
  if (parsed === null) {
    throw new Error(`Invalid UserId in test: ${raw}`);
  }
  return parsed;
}

function mustActionId(raw: string): ClientActionId {
  const parsed = parseClientActionId(raw);
  if (parsed === null) {
    throw new Error(`Invalid ClientActionId in test: ${raw}`);
  }
  return parsed;
}

function mustPersonaId(raw: string) {
  const parsed = parsePersonaId(raw);
  if (parsed === null) {
    throw new Error(`Invalid PersonaId in test: ${raw}`);
  }
  return parsed;
}

function mustEventSeq(raw: number): EventSeq {
  const parsed = parseEventSeq(raw);
  if (parsed === null) {
    throw new Error(`Invalid EventSeq in test: ${raw}`);
  }
  return parsed;
}

function makePrincipal(userId: UserId): Principal {
  return { userId, authMethod: "api_token" };
}

class TestClock {
  private currentMs: number;
  private actionCounter = 0;

  constructor(startMs = BASE_NOW_MS) {
    this.currentMs = startMs;
  }

  now(): number {
    return this.currentMs;
  }

  advance(ms: number): number {
    this.currentMs += ms;
    return this.currentMs;
  }

  nextActionId(prefix = "act"): ClientActionId {
    this.actionCounter += 1;
    return mustActionId(`${prefix}_${this.actionCounter}`);
  }
}

function mustCreateVillage(
  input: CreateVillageInput,
  nowMs: number,
): VillageState {
  const result = createVillage(input, nowMs);
  if (!result.ok) {
    throw new Error(
      `createVillage failed: ${result.error.code} ${result.error.message}`,
    );
  }
  return result.state;
}

function mustApply(
  state: VillageState,
  command: VillageCommand,
  nowMs: number,
): VillageState {
  const result = applyCommand(state, command, nowMs);
  if (!result.ok) {
    throw new Error(
      `applyCommand(${command.kind}) failed: ${result.error.code} ${result.error.message}`,
    );
  }
  return result.state;
}

function findPlayerByRole(
  state: VillageState,
  role: RoleId,
  skipDummy = true,
): PlayerState {
  for (const player of state.players) {
    if (skipDummy && player.isDummy) {
      continue;
    }
    if (player.role === role) {
      return player;
    }
  }
  throw new Error(`Player with role ${role} not found`);
}

function findPlayersByRole(
  state: VillageState,
  role: RoleId,
  skipDummy = true,
): readonly PlayerState[] {
  return state.players.filter(
    (p) => p.role === role && (!skipDummy || !p.isDummy),
  );
}

function mustUserIdOf(player: PlayerState): UserId {
  if (player.userId === null) {
    throw new Error(`Player ${player.playerId} has null userId`);
  }
  return player.userId;
}

function findProjectedPlayer(
  projected: ReturnType<typeof projectStateForViewer>,
  playerId: PlayerId,
) {
  const found = projected.players.find((p) => p.playerId === playerId);
  if (found === undefined) {
    throw new Error(`Projected player ${playerId} not found`);
  }
  return found;
}

function assertNoVisibilityProperty(events: readonly VisibleEvent[]): void {
  for (const ev of events) {
    expect("visibility" in ev).toBe(false);
    expect(Object.hasOwn(ev, "visibility")).toBe(false);
  }
}

const TEN_PLAYER_COMPOSITION: Readonly<Record<RoleId, number>> = {
  villager: 4,
  werewolf: 2,
  madman: 1,
  seer: 1,
  medium: 1,
  bodyguard: 1,
};

const EIGHT_PLAYER_COMPOSITION: Readonly<Record<RoleId, number>> = {
  villager: 3,
  werewolf: 1,
  madman: 1,
  seer: 1,
  medium: 1,
  bodyguard: 1,
};

interface ParticipantSpec {
  readonly userId: UserId;
  readonly displayName: string;
  readonly hopeRole: RoleId;
  readonly participantKind: JoinableParticipantKind;
  readonly personaId?: ReturnType<typeof mustPersonaId> | undefined;
}

function setupStartedVillage(params: {
  readonly villageIdRaw: string;
  readonly composition: Readonly<Record<RoleId, number>>;
  readonly hopeRoles: readonly {
    readonly hopeRole: RoleId;
    readonly participantKind: JoinableParticipantKind;
    readonly personaId?: ReturnType<typeof mustPersonaId> | undefined;
  }[];
  readonly openVote: boolean;
  readonly clock: TestClock;
  readonly rngSeed?: number;
}): {
  readonly state: VillageState;
  readonly participants: readonly ParticipantSpec[];
  readonly creatorUserId: UserId;
} {
  const firstSpec = params.hopeRoles[0];
  if (firstSpec === undefined) {
    throw new Error("hopeRoles must not be empty");
  }
  const creatorUserId = mustUserId(`user_${params.villageIdRaw}_01`);
  let state = mustCreateVillage(
    {
      villageId: mustVillageId(params.villageIdRaw),
      creatorUserId,
      name: `Test Village ${params.villageIdRaw}`,
      roleComposition: params.composition,
      rngSeed: params.rngSeed ?? 42,
      openVote: params.openVote,
    },
    params.clock.now(),
  );

  const participants: ParticipantSpec[] = [];
  for (let i = 0; i < params.hopeRoles.length; i += 1) {
    const spec = params.hopeRoles[i];
    if (spec === undefined) {
      continue;
    }
    const userId =
      i === 0
        ? creatorUserId
        : mustUserId(
            `user_${params.villageIdRaw}_${String(i + 1).padStart(2, "0")}`,
          );
    const displayName = `Player${i + 1}`;
    participants.push({
      userId,
      displayName,
      hopeRole: spec.hopeRole,
      participantKind: spec.participantKind,
      personaId: spec.personaId,
    });
    state = mustApply(
      state,
      {
        kind: "join_village",
        clientActionId: params.clock.nextActionId("join"),
        actor: makePrincipal(userId),
        displayName,
        participantKind: spec.participantKind,
        hopeRole: spec.hopeRole,
        ...(spec.personaId !== undefined ? { personaId: spec.personaId } : {}),
      },
      params.clock.advance(100),
    );
  }

  state = mustApply(
    state,
    {
      kind: "start_game",
      clientActionId: params.clock.nextActionId("start"),
      actor: makePrincipal(creatorUserId),
    },
    params.clock.advance(100),
  );

  return { state, participants, creatorUserId };
}

function isVisibleEventKind<K extends GameEvent["kind"]>(
  ev: VisibleEvent,
  kind: K,
): ev is VisibleEvent & {
  readonly payload: Extract<VisibleEvent["payload"], { readonly kind: K }>;
} {
  return ev.payload.kind === kind;
}

function eventsOfKind<K extends GameEvent["kind"]>(
  events: readonly VisibleEvent[],
  kind: K,
): readonly (VisibleEvent & {
  readonly payload: Extract<VisibleEvent["payload"], { readonly kind: K }>;
})[] {
  const matched: (VisibleEvent & {
    readonly payload: Extract<VisibleEvent["payload"], { readonly kind: K }>;
  })[] = [];
  for (const ev of events) {
    if (isVisibleEventKind(ev, kind)) {
      matched.push(ev);
    }
  }
  return matched;
}

describe("@molf/engine visibility & security", () => {
  describe("1. 4者マトリクスによる秘匿イベント漏洩防止", () => {
    it("11種の秘匿イベントが当事者以外に1件も漏れず、visibility プロパティが存在しない", () => {
      const clock = new TestClock();
      const { state: initialState } = setupStartedVillage({
        villageIdRaw: "vis_matrix_10",
        composition: TEN_PLAYER_COMPOSITION,
        openVote: true,
        clock,
        hopeRoles: [
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "bot" },
          { hopeRole: "villager", participantKind: "bot" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "bot" },
          { hopeRole: "madman", participantKind: "bot" },
          { hopeRole: "seer", participantKind: "human" },
          { hopeRole: "medium", participantKind: "human" },
          { hopeRole: "bodyguard", participantKind: "human" },
        ],
      });

      let state = initialState;
      const villagers = findPlayersByRole(state, "villager");
      const aliveVillager = villagers[0];
      const executedTarget = villagers[1];
      const nightAttackTarget = villagers[2];
      if (
        aliveVillager === undefined ||
        executedTarget === undefined ||
        nightAttackTarget === undefined
      ) {
        throw new Error("Expected 3 non-dummy villagers");
      }

      const wolves = findPlayersByRole(state, "werewolf");
      const wolfA = wolves[0];
      const wolfB = wolves[1];
      if (wolfA === undefined || wolfB === undefined) {
        throw new Error("Expected 2 werewolves");
      }

      const madman = findPlayerByRole(state, "madman");
      const seer = findPlayerByRole(state, "seer");
      const medium = findPlayerByRole(state, "medium");
      const bodyguard = findPlayerByRole(state, "bodyguard");

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("wolf_d1"),
          actor: makePrincipal(mustUserIdOf(wolfA)),
          channel: "wolf",
          content: "狼の秘密相談Day1",
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("mono_seer"),
          actor: makePrincipal(mustUserIdOf(seer)),
          channel: "monologue",
          content: "占い師の独り言",
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("mono_madman"),
          actor: makePrincipal(mustUserIdOf(madman)),
          channel: "monologue",
          content: "狂人の独り言",
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("fortune_d1"),
          actor: makePrincipal(mustUserIdOf(seer)),
          actionKind: "fortune",
          targetPlayerId: wolfA.playerId,
        },
        clock.advance(100),
      );

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 1 },
        clock.advance(60_000),
      );

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("pub_d2"),
          actor: makePrincipal(mustUserIdOf(aliveVillager)),
          channel: "public",
          content: "おはようございます",
        },
        clock.advance(10_000),
      );

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 2 },
        clock.advance(300_000),
      );

      for (const player of state.players) {
        if (!player.alive || player.userId === null) {
          continue;
        }
        const targetPlayerId =
          player.playerId === executedTarget.playerId
            ? aliveVillager.playerId
            : executedTarget.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("vote_d2"),
            actor: makePrincipal(player.userId),
            targetPlayerId,
          },
          clock.advance(100),
        );
      }

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "vote", expectedDayNumber: 2 },
        clock.advance(60_000),
      );

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("grave_d2"),
          actor: makePrincipal(mustUserIdOf(executedTarget)),
          channel: "grave",
          content: "霊界からの発言です",
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("fortune_d2"),
          actor: makePrincipal(mustUserIdOf(seer)),
          actionKind: "fortune",
          targetPlayerId: madman.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("guard_d2"),
          actor: makePrincipal(mustUserIdOf(bodyguard)),
          actionKind: "guard",
          targetPlayerId: aliveVillager.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("attack_d2"),
          actor: makePrincipal(mustUserIdOf(wolfA)),
          actionKind: "attack",
          targetPlayerId: nightAttackTarget.playerId,
        },
        clock.advance(100),
      );

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 2 },
        clock.advance(60_000),
      );

      expect(state.status).toBe("playing");

      const spectatorViewer: Viewer = {
        kind: "user",
        userId: mustUserId("spectator_outside_user"),
      };
      const guestViewer: Viewer = { kind: "unauthenticated" };
      const aliveVillagerViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(aliveVillager),
      };
      const wolfAViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(wolfA),
      };
      const seerViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(seer),
      };
      const mediumViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(medium),
      };
      const bodyguardViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(bodyguard),
      };
      const madmanViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(madman),
      };
      const deadViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(executedTarget),
      };

      const allNonGuestViewers: readonly Viewer[] = [
        aliveVillagerViewer,
        wolfAViewer,
        seerViewer,
        mediumViewer,
        bodyguardViewer,
        madmanViewer,
        deadViewer,
        spectatorViewer,
        guestViewer,
      ];

      for (const viewer of allNonGuestViewers) {
        const projected = projectEventsForViewer(state.events, viewer, state);
        assertNoVisibilityProperty(projected);
      }

      const guestEvents = projectEventsForViewer(
        state.events,
        guestViewer,
        state,
      );
      const spectatorEvents = projectEventsForViewer(
        state.events,
        spectatorViewer,
        state,
      );
      const villagerEvents = projectEventsForViewer(
        state.events,
        aliveVillagerViewer,
        state,
      );
      const wolfEvents = projectEventsForViewer(
        state.events,
        wolfAViewer,
        state,
      );
      const seerEvents = projectEventsForViewer(
        state.events,
        seerViewer,
        state,
      );
      const mediumEvents = projectEventsForViewer(
        state.events,
        mediumViewer,
        state,
      );
      const bodyguardEvents = projectEventsForViewer(
        state.events,
        bodyguardViewer,
        state,
      );
      const madmanEvents = projectEventsForViewer(
        state.events,
        madmanViewer,
        state,
      );
      const deadEvents = projectEventsForViewer(
        state.events,
        deadViewer,
        state,
      );

      for (const [viewerName, evs, expectedPlayerId] of [
        ["villager", villagerEvents, aliveVillager.playerId],
        ["seer", seerEvents, seer.playerId],
        ["medium", mediumEvents, medium.playerId],
        ["bodyguard", bodyguardEvents, bodyguard.playerId],
        ["wolf", wolfEvents, wolfA.playerId],
        ["madman", madmanEvents, madman.playerId],
      ] as const) {
        const roles = eventsOfKind(evs, "role_assigned");
        expect(roles, `${viewerName} role_assigned count`).toHaveLength(1);
        expect(roles[0]?.payload.playerId).toBe(expectedPlayerId);
      }
      expect(eventsOfKind(spectatorEvents, "role_assigned")).toHaveLength(0);
      expect(eventsOfKind(guestEvents, "role_assigned")).toHaveLength(0);

      expect(eventsOfKind(wolfEvents, "wolf_roster_revealed")).toHaveLength(1);
      expect(eventsOfKind(wolfEvents, "speech_wolf")).toHaveLength(1);
      expect(eventsOfKind(wolfEvents, "wolf_attack_selected")).toHaveLength(1);

      for (const forbiddenEvs of [
        villagerEvents,
        seerEvents,
        mediumEvents,
        bodyguardEvents,
        madmanEvents,
        deadEvents,
        spectatorEvents,
        guestEvents,
      ]) {
        expect(eventsOfKind(forbiddenEvs, "wolf_roster_revealed")).toHaveLength(
          0,
        );
        expect(eventsOfKind(forbiddenEvs, "speech_wolf")).toHaveLength(0);
        expect(eventsOfKind(forbiddenEvs, "wolf_attack_selected")).toHaveLength(
          0,
        );
      }

      const seerMonologues = eventsOfKind(seerEvents, "speech_monologue");
      expect(seerMonologues).toHaveLength(1);
      expect(seerMonologues[0]?.payload.speakerId).toBe(seer.playerId);
      expect(eventsOfKind(madmanEvents, "speech_monologue")).toHaveLength(1);
      expect(eventsOfKind(villagerEvents, "speech_monologue")).toHaveLength(0);
      expect(eventsOfKind(spectatorEvents, "speech_monologue")).toHaveLength(0);
      expect(eventsOfKind(guestEvents, "speech_monologue")).toHaveLength(0);

      expect(eventsOfKind(seerEvents, "fortune_result")).toHaveLength(2);
      for (const forbiddenEvs of [
        villagerEvents,
        wolfEvents,
        mediumEvents,
        bodyguardEvents,
        madmanEvents,
        deadEvents,
        spectatorEvents,
        guestEvents,
      ]) {
        expect(eventsOfKind(forbiddenEvs, "fortune_result")).toHaveLength(0);
      }

      expect(eventsOfKind(mediumEvents, "medium_result")).toHaveLength(1);
      for (const forbiddenEvs of [
        villagerEvents,
        wolfEvents,
        seerEvents,
        bodyguardEvents,
        madmanEvents,
        deadEvents,
        spectatorEvents,
        guestEvents,
      ]) {
        expect(eventsOfKind(forbiddenEvs, "medium_result")).toHaveLength(0);
      }

      expect(eventsOfKind(bodyguardEvents, "guard_submitted")).toHaveLength(1);
      for (const forbiddenEvs of [
        villagerEvents,
        wolfEvents,
        seerEvents,
        mediumEvents,
        madmanEvents,
        deadEvents,
        spectatorEvents,
        guestEvents,
      ]) {
        expect(eventsOfKind(forbiddenEvs, "guard_submitted")).toHaveLength(0);
      }

      expect(
        eventsOfKind(seerEvents, "night_action_submitted").every(
          (e) => e.payload.actorPlayerId === seer.playerId,
        ),
      ).toBe(true);
      expect(eventsOfKind(seerEvents, "night_action_submitted")).toHaveLength(
        2,
      );
      expect(
        eventsOfKind(bodyguardEvents, "night_action_submitted"),
      ).toHaveLength(1);
      expect(eventsOfKind(wolfEvents, "night_action_submitted")).toHaveLength(
        1,
      );
      for (const forbiddenEvs of [
        villagerEvents,
        mediumEvents,
        madmanEvents,
        deadEvents,
        spectatorEvents,
        guestEvents,
      ]) {
        expect(
          eventsOfKind(forbiddenEvs, "night_action_submitted"),
        ).toHaveLength(0);
      }

      const villagerVotes = eventsOfKind(villagerEvents, "vote_submitted");
      expect(villagerVotes).toHaveLength(1);
      expect(villagerVotes[0]?.payload.voterPlayerId).toBe(
        aliveVillager.playerId,
      );
      const wolfVotes = eventsOfKind(wolfEvents, "vote_submitted");
      expect(wolfVotes).toHaveLength(1);
      expect(wolfVotes[0]?.payload.voterPlayerId).toBe(wolfA.playerId);
      expect(eventsOfKind(spectatorEvents, "vote_submitted")).toHaveLength(0);
      expect(eventsOfKind(guestEvents, "vote_submitted")).toHaveLength(0);

      expect(eventsOfKind(deadEvents, "speech_grave")).toHaveLength(1);
      for (const forbiddenEvs of [
        villagerEvents,
        wolfEvents,
        seerEvents,
        mediumEvents,
        bodyguardEvents,
        madmanEvents,
        spectatorEvents,
        guestEvents,
      ]) {
        expect(eventsOfKind(forbiddenEvs, "speech_grave")).toHaveLength(0);
      }
    });
  });

  describe("2. 進行中匿名性 (userId, participantKind) と非公開投票 (openVote = false)", () => {
    it("playing 中は userId/participantKind と非公開投票内訳が秘匿され、epilogue 到達後に開示される", () => {
      const clock = new TestClock();
      const { state: initialState } = setupStartedVillage({
        villageIdRaw: "anon_closed_vote",
        composition: EIGHT_PLAYER_COMPOSITION,
        openVote: false,
        clock,
        hopeRoles: [
          { hopeRole: "villager", participantKind: "human" },
          {
            hopeRole: "villager",
            participantKind: "ai_agent",
            personaId: mustPersonaId("log-euro-01"),
          },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "madman", participantKind: "bot" },
          { hopeRole: "seer", participantKind: "human" },
          { hopeRole: "medium", participantKind: "ai_agent" },
          { hopeRole: "bodyguard", participantKind: "human" },
        ],
      });

      let state = initialState;
      const wolf = findPlayerByRole(state, "werewolf");
      const aliveVillager = findPlayersByRole(state, "villager")[0];
      if (aliveVillager === undefined) {
        throw new Error("Expected alive villager");
      }

      const viewers: readonly Viewer[] = [
        { kind: "user", userId: mustUserIdOf(aliveVillager) },
        { kind: "user", userId: mustUserIdOf(wolf) },
        { kind: "user", userId: mustUserId("spectator_anon") },
        { kind: "unauthenticated" },
      ];

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 1 },
        clock.advance(60_000),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 2 },
        clock.advance(300_000),
      );

      const madman = findPlayerByRole(state, "madman");
      for (const player of state.players) {
        if (!player.alive || player.userId === null) {
          continue;
        }
        const targetPlayerId =
          player.playerId === madman.playerId
            ? aliveVillager.playerId
            : madman.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("v_d2"),
            actor: makePrincipal(player.userId),
            targetPlayerId,
          },
          clock.advance(100),
        );
      }

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "vote", expectedDayNumber: 2 },
        clock.advance(60_000),
      );
      expect(state.status).toBe("playing");

      for (const viewer of viewers) {
        const events = projectEventsForViewer(state.events, viewer, state);
        const joinedEvents = eventsOfKind(events, "player_joined");
        expect(joinedEvents.length).toBeGreaterThan(0);
        for (const joined of joinedEvents) {
          expect(joined.payload.userId).toBeNull();
          expect(PARTICIPANT_KINDS).toContain(joined.payload.participantKind);
        }

        const talliedEvents = eventsOfKind(events, "vote_tallied");
        expect(talliedEvents).toHaveLength(1);
        expect(talliedEvents[0]?.payload.counts.length).toBeGreaterThan(0);
        expect(talliedEvents[0]?.payload.ballots).toEqual([]);

        const digestEvents = eventsOfKind(events, "day_digest");
        expect(digestEvents).toHaveLength(1);
        expect(digestEvents[0]?.payload.dayNumber).toBe(1);

        const projectedState = projectStateForViewer(state, viewer);
        for (const p of projectedState.players) {
          expect(p.userId).toBeNull();
          expect(PARTICIPANT_KINDS).toContain(p.participantKind);
          expect(p.personaId ?? null).toBeNull();
        }
      }

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 2 },
        clock.advance(60_000),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 3 },
        clock.advance(300_000),
      );

      for (const viewer of viewers) {
        const day3Events = projectEventsForViewer(state.events, viewer, state);
        const day2DigestPlaying = eventsOfKind(day3Events, "day_digest").find(
          (e) => e.payload.dayNumber === 2,
        );
        expect(day2DigestPlaying?.payload.voteCounts.length).toBeGreaterThan(0);
        expect(day2DigestPlaying?.payload.voteBallots).toEqual([]);
      }

      const wolfFallbackTarget = state.players.find(
        (p) => p.alive && p.playerId !== wolf.playerId,
      );
      if (wolfFallbackTarget === undefined) {
        throw new Error("Expected alive non-wolf target for wolf vote");
      }

      for (const player of state.players) {
        if (!player.alive || player.userId === null) {
          continue;
        }
        const targetPlayerId =
          player.playerId === wolf.playerId
            ? wolfFallbackTarget.playerId
            : wolf.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("v_d3"),
            actor: makePrincipal(player.userId),
            targetPlayerId,
          },
          clock.advance(100),
        );
      }

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "vote", expectedDayNumber: 3 },
        clock.advance(60_000),
      );
      expect(state.status).toBe("epilogue");

      for (const viewer of viewers) {
        const events = projectEventsForViewer(state.events, viewer, state);
        const joinedEvents = eventsOfKind(events, "player_joined");
        for (const joined of joinedEvents) {
          expect(joined.payload.userId).not.toBeNull();
          expect(PARTICIPANT_KINDS).toContain(joined.payload.participantKind);
        }

        const talliedEvents = eventsOfKind(events, "vote_tallied");
        expect(talliedEvents).toHaveLength(2);
        for (const tallied of talliedEvents) {
          expect(tallied.payload.ballots.length).toBeGreaterThan(0);
        }

        const digestEvents = eventsOfKind(events, "day_digest");
        const day2Digest = digestEvents.find((e) => e.payload.dayNumber === 2);
        expect(day2Digest?.payload.voteBallots.length).toBeGreaterThan(0);

        const projectedState = projectStateForViewer(state, viewer);
        for (const p of projectedState.players) {
          if (p.playerId === state.players[0]?.playerId) {
            expect(p.userId).toBeNull();
            expect(p.participantKind).toBe("npc");
          } else {
            expect(p.userId).not.toBeNull();
            expect(["human", "ai_agent", "bot"]).toContain(p.participantKind);
          }
        }
        // ペルソナIDは epilogue でのみ開示される（Player2 = ai_agent の参加者）
        expect(
          projectedState.players.find((p) => p.displayName === "Player2")
            ?.personaId,
        ).toBe("log-euro-01");
      }
    });
  });

  describe("3. プレイヤー状態フィールドの role, voted, acted 制御", () => {
    it("role は本人および生存人狼の仲間のみ見え、狂人や占い師を含む他者には null", () => {
      const clock = new TestClock();
      const { state } = setupStartedVillage({
        villageIdRaw: "state_role_test",
        composition: TEN_PLAYER_COMPOSITION,
        openVote: true,
        clock,
        hopeRoles: [
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "madman", participantKind: "human" },
          { hopeRole: "seer", participantKind: "human" },
          { hopeRole: "medium", participantKind: "human" },
          { hopeRole: "bodyguard", participantKind: "human" },
        ],
      });

      const wolves = findPlayersByRole(state, "werewolf");
      const wolfA = wolves[0];
      const wolfB = wolves[1];
      if (wolfA === undefined || wolfB === undefined) {
        throw new Error("Expected 2 wolves");
      }
      const madman = findPlayerByRole(state, "madman");
      const seer = findPlayerByRole(state, "seer");

      const wolfAState = projectStateForViewer(state, {
        kind: "user",
        userId: mustUserIdOf(wolfA),
      });
      expect(wolfAState.you.role).toBe("werewolf");
      expect(wolfAState.you.wolfMateIds).toEqual([wolfB.playerId]);
      for (const p of wolfAState.players) {
        if (p.playerId === wolfA.playerId || p.playerId === wolfB.playerId) {
          expect(p.role).toBe("werewolf");
        } else {
          expect(p.role).toBeNull();
        }
      }

      for (const observer of [madman, seer]) {
        const obsState = projectStateForViewer(state, {
          kind: "user",
          userId: mustUserIdOf(observer),
        });
        expect(obsState.you.role).toBe(observer.role);
        expect(obsState.you.wolfMateIds).toEqual([]);
        for (const p of obsState.players) {
          if (p.playerId === observer.playerId) {
            expect(p.role).toBe(observer.role);
          } else {
            expect(p.role).toBeNull();
          }
        }
      }

      for (const viewer of [
        { kind: "user", userId: mustUserId("spectator_role") } as const,
        { kind: "unauthenticated" } as const,
      ]) {
        const vState = projectStateForViewer(state, viewer);
        expect(vState.you.playerId).toBeNull();
        expect(vState.you.role).toBeNull();
        for (const p of vState.players) {
          expect(p.role).toBeNull();
        }
      }
    });

    it("voted は vote フェーズ中の生存者のみ boolean になり、他者に投票先が漏れない", () => {
      const clock = new TestClock();
      const { state: initialState } = setupStartedVillage({
        villageIdRaw: "state_voted_test",
        composition: EIGHT_PLAYER_COMPOSITION,
        openVote: false,
        clock,
        hopeRoles: [
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "madman", participantKind: "human" },
          { hopeRole: "seer", participantKind: "human" },
          { hopeRole: "medium", participantKind: "human" },
          { hopeRole: "bodyguard", participantKind: "human" },
        ],
      });

      const dummy = initialState.players[0];
      if (dummy === undefined || !dummy.isDummy) {
        throw new Error("Expected dummy player at index 0");
      }

      let state = mustApply(
        initialState,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 1 },
        clock.advance(60_000),
      );
      const villager = findPlayersByRole(state, "villager")[0];
      const seer = findPlayerByRole(state, "seer");
      if (villager === undefined) {
        throw new Error("Expected alive villager");
      }

      const dayView = projectStateForViewer(state, {
        kind: "user",
        userId: mustUserIdOf(seer),
      });
      for (const p of dayView.players) {
        expect(p.voted).toBeNull();
      }

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 2 },
        clock.advance(300_000),
      );
      const beforeVoteView = projectStateForViewer(state, {
        kind: "user",
        userId: mustUserIdOf(seer),
      });
      expect(
        findProjectedPlayer(beforeVoteView, dummy.playerId).voted,
      ).toBeNull();
      expect(findProjectedPlayer(beforeVoteView, villager.playerId).voted).toBe(
        false,
      );

      state = mustApply(
        state,
        {
          kind: "cast_vote",
          clientActionId: clock.nextActionId("v_single"),
          actor: makePrincipal(mustUserIdOf(villager)),
          targetPlayerId: seer.playerId,
        },
        clock.advance(100),
      );

      for (const viewer of [
        { kind: "user", userId: mustUserIdOf(seer) } as const,
        { kind: "unauthenticated" } as const,
      ]) {
        const afterVoteView = projectStateForViewer(state, viewer);
        expect(
          findProjectedPlayer(afterVoteView, villager.playerId).voted,
        ).toBe(true);
        expect(findProjectedPlayer(afterVoteView, seer.playerId).voted).toBe(
          false,
        );
        expect(
          findProjectedPlayer(afterVoteView, dummy.playerId).voted,
        ).toBeNull();

        const visibleVoteEvents = eventsOfKind(
          projectEventsForViewer(state.events, viewer, state),
          "vote_submitted",
        );
        expect(visibleVoteEvents).toHaveLength(0);
      }
    });

    it("acted は Day 1 の seer と Day 2 の seer/bodyguard/werewolf 本人のみ false -> true になり他者は常に null", () => {
      const clock = new TestClock();
      const { state: initialState } = setupStartedVillage({
        villageIdRaw: "state_acted_test",
        composition: TEN_PLAYER_COMPOSITION,
        openVote: true,
        clock,
        hopeRoles: [
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "madman", participantKind: "human" },
          { hopeRole: "seer", participantKind: "human" },
          { hopeRole: "medium", participantKind: "human" },
          { hopeRole: "bodyguard", participantKind: "human" },
        ],
      });

      let state = initialState;
      const seer = findPlayerByRole(state, "seer");
      const bodyguard = findPlayerByRole(state, "bodyguard");
      const wolves = findPlayersByRole(state, "werewolf");
      const wolfA = wolves[0];
      const wolfB = wolves[1];
      const villager = findPlayersByRole(state, "villager")[0];
      const madman = findPlayerByRole(state, "madman");
      if (
        wolfA === undefined ||
        wolfB === undefined ||
        villager === undefined
      ) {
        throw new Error("Missing expected players");
      }

      expect(
        findProjectedPlayer(
          projectStateForViewer(state, {
            kind: "user",
            userId: mustUserIdOf(seer),
          }),
          seer.playerId,
        ).acted,
      ).toBe(false);
      expect(
        findProjectedPlayer(
          projectStateForViewer(state, {
            kind: "user",
            userId: mustUserIdOf(bodyguard),
          }),
          bodyguard.playerId,
        ).acted,
      ).toBeNull();
      expect(
        findProjectedPlayer(
          projectStateForViewer(state, {
            kind: "user",
            userId: mustUserIdOf(wolfA),
          }),
          wolfA.playerId,
        ).acted,
      ).toBeNull();

      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("seer_d1"),
          actor: makePrincipal(mustUserIdOf(seer)),
          actionKind: "fortune",
          targetPlayerId: villager.playerId,
        },
        clock.advance(100),
      );
      expect(
        findProjectedPlayer(
          projectStateForViewer(state, {
            kind: "user",
            userId: mustUserIdOf(seer),
          }),
          seer.playerId,
        ).acted,
      ).toBe(true);
      expect(
        findProjectedPlayer(
          projectStateForViewer(state, {
            kind: "user",
            userId: mustUserIdOf(villager),
          }),
          seer.playerId,
        ).acted,
      ).toBeNull();

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 1 },
        clock.advance(60_000),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 2 },
        clock.advance(300_000),
      );
      for (const p of state.players) {
        if (!p.alive || p.userId === null) {
          continue;
        }
        const targetPlayerId =
          p.playerId === madman.playerId ? villager.playerId : madman.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("v_d2_acted"),
            actor: makePrincipal(p.userId),
            targetPlayerId,
          },
          clock.advance(100),
        );
      }
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "vote", expectedDayNumber: 2 },
        clock.advance(60_000),
      );
      expect(state.phase).toBe("night");
      expect(state.dayNumber).toBe(2);

      for (const actor of [seer, bodyguard, wolfA]) {
        const selfView = projectStateForViewer(state, {
          kind: "user",
          userId: mustUserIdOf(actor),
        });
        expect(findProjectedPlayer(selfView, actor.playerId).acted).toBe(false);
        for (const p of selfView.players) {
          if (p.playerId !== actor.playerId) {
            expect(p.acted).toBeNull();
          }
        }
      }
      expect(
        findProjectedPlayer(
          projectStateForViewer(state, {
            kind: "user",
            userId: mustUserIdOf(villager),
          }),
          villager.playerId,
        ).acted,
      ).toBeNull();

      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("seer_d2_a"),
          actor: makePrincipal(mustUserIdOf(seer)),
          actionKind: "fortune",
          targetPlayerId: wolfA.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("guard_d2_a"),
          actor: makePrincipal(mustUserIdOf(bodyguard)),
          actionKind: "guard",
          targetPlayerId: seer.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("attack_d2_a"),
          actor: makePrincipal(mustUserIdOf(wolfA)),
          actionKind: "attack",
          targetPlayerId: villager.playerId,
        },
        clock.advance(100),
      );

      for (const actor of [seer, bodyguard, wolfA]) {
        expect(
          findProjectedPlayer(
            projectStateForViewer(state, {
              kind: "user",
              userId: mustUserIdOf(actor),
            }),
            actor.playerId,
          ).acted,
        ).toBe(true);
      }

      const wolfBView = projectStateForViewer(state, {
        kind: "user",
        userId: mustUserIdOf(wolfB),
      });
      expect(findProjectedPlayer(wolfBView, wolfA.playerId).acted).toBeNull();
      expect(findProjectedPlayer(wolfBView, wolfB.playerId).acted).toBe(false);

      for (const viewer of [
        { kind: "user", userId: mustUserIdOf(villager) } as const,
        { kind: "unauthenticated" } as const,
      ]) {
        const view = projectStateForViewer(state, viewer);
        for (const p of view.players) {
          expect(p.acted).toBeNull();
        }
      }
    });
  });

  describe("4. 死亡プレイヤー (dead_player) の厳格制限 (Q-05, Q-13)", () => {
    it("死亡プレイヤーは霊界チャットのみ閲覧・投稿でき、他者の役職・人狼情報や死亡後の新規霊能結果は見えない", () => {
      const clock = new TestClock();
      const { state: initialState } = setupStartedVillage({
        villageIdRaw: "dead_player_test",
        composition: TEN_PLAYER_COMPOSITION,
        openVote: true,
        clock,
        hopeRoles: [
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "madman", participantKind: "human" },
          { hopeRole: "seer", participantKind: "human" },
          { hopeRole: "medium", participantKind: "human" },
          { hopeRole: "bodyguard", participantKind: "human" },
        ],
      });

      let state = initialState;
      const villagers = findPlayersByRole(state, "villager");
      const villagerA = villagers[0];
      const villagerB = villagers[1];
      const villagerC = villagers[2];
      if (
        villagerA === undefined ||
        villagerB === undefined ||
        villagerC === undefined
      ) {
        throw new Error("Expected 3 non-dummy villagers");
      }
      const wolfA = findPlayersByRole(state, "werewolf")[0];
      if (wolfA === undefined) {
        throw new Error("Expected wolfA");
      }
      const medium = findPlayerByRole(state, "medium");
      const bodyguard = findPlayerByRole(state, "bodyguard");
      const madman = findPlayerByRole(state, "madman");

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("wolf_chat"),
          actor: makePrincipal(mustUserIdOf(wolfA)),
          channel: "wolf",
          content: "死者に聞かれたくない人狼チャット",
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 1 },
        clock.advance(60_000),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 2 },
        clock.advance(300_000),
      );

      for (const p of state.players) {
        if (!p.alive || p.userId === null) {
          continue;
        }
        const targetPlayerId =
          p.playerId === villagerB.playerId
            ? villagerA.playerId
            : villagerB.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("v_d2_dead"),
            actor: makePrincipal(p.userId),
            targetPlayerId,
          },
          clock.advance(100),
        );
      }
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "vote", expectedDayNumber: 2 },
        clock.advance(60_000),
      );

      const mediumAliveEvents = projectEventsForViewer(
        state.events,
        { kind: "user", userId: mustUserIdOf(medium) },
        state,
      );
      expect(eventsOfKind(mediumAliveEvents, "medium_result")).toHaveLength(1);

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("grave_vB"),
          actor: makePrincipal(mustUserIdOf(villagerB)),
          channel: "grave",
          content: "死後の霊界コメント",
        },
        clock.advance(100),
      );

      const deadVillagerState = projectStateForViewer(state, {
        kind: "user",
        userId: mustUserIdOf(villagerB),
      });
      expect(deadVillagerState.you.alive).toBe(false);
      for (const p of deadVillagerState.players) {
        if (p.playerId === villagerB.playerId) {
          expect(p.role).toBe("villager");
        } else {
          expect(p.role).toBeNull();
        }
      }
      const deadVillagerEvents = projectEventsForViewer(
        state.events,
        { kind: "user", userId: mustUserIdOf(villagerB) },
        state,
      );
      expect(eventsOfKind(deadVillagerEvents, "speech_grave")).toHaveLength(1);
      expect(eventsOfKind(deadVillagerEvents, "speech_wolf")).toHaveLength(0);
      expect(
        eventsOfKind(deadVillagerEvents, "wolf_roster_revealed"),
      ).toHaveLength(0);
      expect(
        eventsOfKind(deadVillagerEvents, "wolf_attack_selected"),
      ).toHaveLength(0);

      const aliveGraveAttempt = applyCommand(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("grave_alive_fail"),
          actor: makePrincipal(mustUserIdOf(villagerA)),
          channel: "grave",
          content: "生存者が霊界へ割り込み",
        },
        clock.advance(100),
      );
      expect(aliveGraveAttempt.ok).toBe(false);
      if (!aliveGraveAttempt.ok) {
        expect(aliveGraveAttempt.error.code).toBe("FORBIDDEN_ROLE");
      }

      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("guard_c"),
          actor: makePrincipal(mustUserIdOf(bodyguard)),
          actionKind: "guard",
          targetPlayerId: villagerC.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("attack_c"),
          actor: makePrincipal(mustUserIdOf(wolfA)),
          actionKind: "attack",
          targetPlayerId: villagerC.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 2 },
        clock.advance(60_000),
      );

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 3 },
        clock.advance(300_000),
      );
      for (const p of state.players) {
        if (!p.alive || p.userId === null) {
          continue;
        }
        const targetPlayerId =
          p.playerId === medium.playerId ? villagerA.playerId : medium.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("v_d3_medium"),
            actor: makePrincipal(p.userId),
            targetPlayerId,
          },
          clock.advance(100),
        );
      }
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "vote", expectedDayNumber: 3 },
        clock.advance(60_000),
      );

      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("guard_c2"),
          actor: makePrincipal(mustUserIdOf(bodyguard)),
          actionKind: "guard",
          targetPlayerId: villagerC.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("attack_c2"),
          actor: makePrincipal(mustUserIdOf(wolfA)),
          actionKind: "attack",
          targetPlayerId: villagerC.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 3 },
        clock.advance(60_000),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 4 },
        clock.advance(300_000),
      );
      for (const p of state.players) {
        if (!p.alive || p.userId === null) {
          continue;
        }
        const targetPlayerId =
          p.playerId === madman.playerId ? villagerA.playerId : madman.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("v_d4_madman"),
            actor: makePrincipal(p.userId),
            targetPlayerId,
          },
          clock.advance(100),
        );
      }
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "vote", expectedDayNumber: 4 },
        clock.advance(60_000),
      );
      expect(state.status).toBe("playing");

      const mediumDeadViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(medium),
      };
      const mediumDeadEvents = projectEventsForViewer(
        state.events,
        mediumDeadViewer,
        state,
      );
      const mediumResults = eventsOfKind(mediumDeadEvents, "medium_result");
      expect(mediumResults).toHaveLength(1);
      expect(mediumResults[0]?.payload.executedPlayerId).toBe(
        villagerB.playerId,
      );
      expect(mediumResults[0]?.payload.result).toBe("human");

      const mediumDeadState = projectStateForViewer(state, mediumDeadViewer);
      expect(mediumDeadState.you.alive).toBe(false);
      expect(mediumDeadState.privateAbilityHistory).toHaveLength(1);
      expect(mediumDeadState.privateAbilityHistory[0]?.targetPlayerId).toBe(
        villagerB.playerId,
      );

      const rawMediumEvents = state.events.filter(
        (e) => e.payload.kind === "medium_result",
      );
      expect(rawMediumEvents).toHaveLength(1);
    });
  });

  describe("5. 越境 replyToSeq オラクル攻撃防止", () => {
    it("他人の monologue / 人狼の speech_wolf / 存在しない seq 999999 で同一エラーコードと同一メッセージが返る", () => {
      const clock = new TestClock();
      const { state: initialState } = setupStartedVillage({
        villageIdRaw: "oracle_reply_test",
        composition: EIGHT_PLAYER_COMPOSITION,
        openVote: true,
        clock,
        hopeRoles: [
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "madman", participantKind: "human" },
          { hopeRole: "seer", participantKind: "human" },
          { hopeRole: "medium", participantKind: "human" },
          { hopeRole: "bodyguard", participantKind: "human" },
        ],
      });

      let state = initialState;
      const villager = findPlayersByRole(state, "villager")[0];
      const wolf = findPlayerByRole(state, "werewolf");
      const seer = findPlayerByRole(state, "seer");
      if (villager === undefined) {
        throw new Error("Expected alive villager");
      }

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("mono_target"),
          actor: makePrincipal(mustUserIdOf(seer)),
          channel: "monologue",
          content: "他人の独り言",
        },
        clock.advance(100),
      );
      const monoSeq = state.events.at(-1)?.seq;
      if (monoSeq === undefined) {
        throw new Error("Missing monologue seq");
      }

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("wolf_target"),
          actor: makePrincipal(mustUserIdOf(wolf)),
          channel: "wolf",
          content: "人狼チャット",
        },
        clock.advance(100),
      );
      const wolfSeq = state.events.at(-1)?.seq;
      if (wolfSeq === undefined) {
        throw new Error("Missing wolf speech seq");
      }

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 1 },
        clock.advance(60_000),
      );

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("pub_ok_base"),
          actor: makePrincipal(mustUserIdOf(seer)),
          channel: "public",
          content: "公開の話題",
        },
        clock.advance(10_000),
      );
      const publicSeq = state.events.at(-1)?.seq;
      if (publicSeq === undefined) {
        throw new Error("Missing public speech seq");
      }

      const attackerPrincipal = makePrincipal(mustUserIdOf(villager));

      const monoReplyResult = applyCommand(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("reply_mono"),
          actor: attackerPrincipal,
          channel: "public",
          content: "越境アンカー1",
          replyToSeq: monoSeq,
        },
        clock.advance(10_000),
      );
      const wolfReplyResult = applyCommand(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("reply_wolf"),
          actor: attackerPrincipal,
          channel: "public",
          content: "越境アンカー2",
          replyToSeq: wolfSeq,
        },
        clock.advance(10_000),
      );
      const missingReplyResult = applyCommand(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("reply_missing"),
          actor: attackerPrincipal,
          channel: "public",
          content: "存在しないseq",
          replyToSeq: mustEventSeq(999_999),
        },
        clock.advance(10_000),
      );

      expect(monoReplyResult.ok).toBe(false);
      expect(wolfReplyResult.ok).toBe(false);
      expect(missingReplyResult.ok).toBe(false);

      if (
        !monoReplyResult.ok &&
        !wolfReplyResult.ok &&
        !missingReplyResult.ok
      ) {
        expect(monoReplyResult.error.code).toBe("INVALID_TARGET");
        expect(wolfReplyResult.error.code).toBe("INVALID_TARGET");
        expect(missingReplyResult.error.code).toBe("INVALID_TARGET");
        expect(monoReplyResult.error.message).toBe(
          missingReplyResult.error.message,
        );
        expect(wolfReplyResult.error.message).toBe(
          missingReplyResult.error.message,
        );
        expect(monoReplyResult.error.retryable).toBe(
          missingReplyResult.error.retryable,
        );
        expect(wolfReplyResult.error.retryable).toBe(
          missingReplyResult.error.retryable,
        );
      }

      const validReplyResult = applyCommand(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("reply_public_ok"),
          actor: attackerPrincipal,
          channel: "public",
          content: "公開発言への返信",
          replyToSeq: publicSeq,
        },
        clock.advance(10_000),
      );
      expect(validReplyResult.ok).toBe(true);
    });
  });

  describe("6. エピローグ全開示 (Q-15, Q-18)", () => {
    it("game_ended 後に未認証ゲストおよび全プレイヤーへ独り言・狼チャット・霊界・役職・投票内訳・userId/participantKind が全開示される", () => {
      const clock = new TestClock();
      const { state: initialState } = setupStartedVillage({
        villageIdRaw: "epilogue_full_reveal",
        composition: EIGHT_PLAYER_COMPOSITION,
        openVote: false,
        clock,
        hopeRoles: [
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "bot" },
          { hopeRole: "werewolf", participantKind: "bot" },
          { hopeRole: "madman", participantKind: "human" },
          { hopeRole: "seer", participantKind: "human" },
          { hopeRole: "medium", participantKind: "bot" },
          { hopeRole: "bodyguard", participantKind: "human" },
        ],
      });

      let state = initialState;
      const villagers = findPlayersByRole(state, "villager");
      const villagerA = villagers[0];
      const villagerB = villagers[1];
      if (villagerA === undefined || villagerB === undefined) {
        throw new Error("Expected 2 non-dummy villagers");
      }
      const wolf = findPlayerByRole(state, "werewolf");
      const seer = findPlayerByRole(state, "seer");
      const bodyguard = findPlayerByRole(state, "bodyguard");

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("epi_mono_v"),
          actor: makePrincipal(mustUserIdOf(villagerA)),
          channel: "monologue",
          content: "村人の独り言",
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("epi_mono_w"),
          actor: makePrincipal(mustUserIdOf(wolf)),
          channel: "monologue",
          content: "人狼の独り言",
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("epi_wolf"),
          actor: makePrincipal(mustUserIdOf(wolf)),
          channel: "wolf",
          content: "人狼チャット発言",
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("epi_seer_d1"),
          actor: makePrincipal(mustUserIdOf(seer)),
          actionKind: "fortune",
          targetPlayerId: villagerA.playerId,
        },
        clock.advance(100),
      );

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 1 },
        clock.advance(60_000),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 2 },
        clock.advance(300_000),
      );
      for (const p of state.players) {
        if (!p.alive || p.userId === null) {
          continue;
        }
        const targetPlayerId =
          p.playerId === villagerB.playerId
            ? villagerA.playerId
            : villagerB.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("epi_v_d2"),
            actor: makePrincipal(p.userId),
            targetPlayerId,
          },
          clock.advance(100),
        );
      }
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "vote", expectedDayNumber: 2 },
        clock.advance(60_000),
      );

      state = mustApply(
        state,
        {
          kind: "post_speech",
          clientActionId: clock.nextActionId("epi_grave"),
          actor: makePrincipal(mustUserIdOf(villagerB)),
          channel: "grave",
          content: "霊界の発言",
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("epi_seer_d2"),
          actor: makePrincipal(mustUserIdOf(seer)),
          actionKind: "fortune",
          targetPlayerId: wolf.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("epi_guard_d2"),
          actor: makePrincipal(mustUserIdOf(bodyguard)),
          actionKind: "guard",
          targetPlayerId: villagerA.playerId,
        },
        clock.advance(100),
      );
      state = mustApply(
        state,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("epi_attack_d2"),
          actor: makePrincipal(mustUserIdOf(wolf)),
          actionKind: "attack",
          targetPlayerId: villagerA.playerId,
        },
        clock.advance(100),
      );

      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "night", expectedDayNumber: 2 },
        clock.advance(60_000),
      );
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "day", expectedDayNumber: 3 },
        clock.advance(300_000),
      );
      for (const p of state.players) {
        if (!p.alive || p.userId === null) {
          continue;
        }
        const targetPlayerId =
          p.playerId === wolf.playerId ? villagerA.playerId : wolf.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("epi_v_d3"),
            actor: makePrincipal(p.userId),
            targetPlayerId,
          },
          clock.advance(100),
        );
      }
      state = mustApply(
        state,
        { kind: "advance_phase", expectedPhase: "vote", expectedDayNumber: 3 },
        clock.advance(60_000),
      );
      expect(state.status).toBe("epilogue");

      const viewers: readonly Viewer[] = [
        { kind: "unauthenticated" },
        { kind: "user", userId: mustUserId("spectator_epilogue") },
        { kind: "user", userId: mustUserIdOf(villagerA) },
        { kind: "user", userId: mustUserIdOf(villagerB) },
        { kind: "user", userId: mustUserIdOf(wolf) },
      ];

      for (const viewer of viewers) {
        const events = projectEventsForViewer(state.events, viewer, state);
        assertNoVisibilityProperty(events);

        expect(eventsOfKind(events, "game_ended")).toHaveLength(1);
        expect(eventsOfKind(events, "speech_monologue")).toHaveLength(2);
        expect(eventsOfKind(events, "speech_wolf")).toHaveLength(1);
        expect(eventsOfKind(events, "speech_grave")).toHaveLength(1);
        expect(eventsOfKind(events, "role_assigned")).toHaveLength(8);
        expect(eventsOfKind(events, "wolf_roster_revealed")).toHaveLength(1);
        expect(eventsOfKind(events, "wolf_attack_selected")).toHaveLength(1);
        expect(eventsOfKind(events, "fortune_result")).toHaveLength(2);
        expect(eventsOfKind(events, "medium_result")).toHaveLength(2);
        expect(eventsOfKind(events, "guard_submitted")).toHaveLength(1);
        expect(eventsOfKind(events, "night_action_submitted")).toHaveLength(4);
        expect(eventsOfKind(events, "vote_submitted").length).toBeGreaterThan(
          0,
        );

        const tallied = eventsOfKind(events, "vote_tallied");
        expect(tallied).toHaveLength(2);
        for (const t of tallied) {
          expect(t.payload.ballots.length).toBeGreaterThan(0);
        }

        const projectedState = projectStateForViewer(state, viewer);
        expect(projectedState.status).toBe("epilogue");
        for (const p of projectedState.players) {
          expect(p.role).not.toBeNull();
          if (p.playerId === state.players[0]?.playerId) {
            expect(p.userId).toBeNull();
            expect(p.participantKind).toBe("npc");
          } else {
            expect(p.userId).not.toBeNull();
            expect(["human", "ai_agent", "bot"]).toContain(p.participantKind);
          }
        }
      }
    });
  });

  describe("7. 運営システムメッセージの公開投影", () => {
    it("projects system_message to spectators and participants unchanged", () => {
      const clock = new TestClock();
      const creatorId = mustUserId("u_sys_creator");
      const villageId = mustVillageId("v_sys_msg_01");
      const state = mustCreateVillage(
        {
          villageId,
          creatorUserId: creatorId,
          name: "システムメッセージ村",
          rngSeed: 42,
          roleComposition: {
            villager: 3,
            werewolf: 1,
            madman: 0,
            seer: 1,
            medium: 0,
            bodyguard: 0,
          },
        },
        clock.now(),
      );
      const envelope: VillageState["events"][number] = {
        seq: mustEventSeq(state.nextSeq),
        villageId,
        occurredAt: new Date(clock.now()).toISOString(),
        phase: "recruiting",
        dayNumber: 0,
        visibility: { kind: "public" },
        payload: {
          kind: "system_message",
          messageId: "broadcast-1",
          title: "ランナー更新のお願い（参加中の方へ）",
          body: "cloneしたリポジトリで git pull し、pnpm install してランナーを再起動してください。",
          expiresAt: null,
        },
      };
      const withMessage: VillageState = {
        ...state,
        events: [...state.events, envelope],
        nextSeq: state.nextSeq + 1,
      };

      const viewers: Viewer[] = [
        { kind: "unauthenticated" },
        { kind: "user", userId: creatorId },
        { kind: "user", userId: mustUserId("u_sys_other") },
      ];
      for (const viewer of viewers) {
        const projected = projectEventsForViewer(
          withMessage.events,
          viewer,
          withMessage,
        );
        const found = projected.find(
          (e) => e.payload.kind === "system_message",
        );
        expect(found).toBeDefined();
        if (found?.payload.kind === "system_message") {
          expect(found.payload.messageId).toBe("broadcast-1");
          expect(found.payload.title).toBe(
            "ランナー更新のお願い（参加中の方へ）",
          );
          expect(found.payload.body).toContain("git pull");
          expect(found.payload.expiresAt).toBeNull();
        }
      }
    });

    it("produces identical state projection and phase transitions with empty events array when abilityRecords/latestVoteTally/replyTargetEnvelope are used", () => {
      const villageId = mustVillageId("v_lean_equiv_01");
      const creatorId = mustUserId("u_lean_1");
      const baseInput: CreateVillageInput = {
        villageId,
        creatorUserId: creatorId,
        name: "Lean Equivalence Village",
        rngSeed: 12345,
        openVote: true,
        roleComposition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 1,
          medium: 1,
          bodyguard: 1,
        },
      };

      const clock = { now: BASE_NOW_MS };
      const tick = () => {
        clock.now += 1000;
        return clock.now;
      };

      const fullInit = createVillage(baseInput, BASE_NOW_MS);
      const leanInit = createVillage(baseInput, BASE_NOW_MS);
      if (!fullInit.ok || !leanInit.ok) {
        throw new Error("createVillage failed");
      }

      let fullState = fullInit.state;
      let leanState: VillageState = { ...leanInit.state, events: [] };
      const leanEventLog = [...leanInit.emittedEvents];

      const userIds: UserId[] = [creatorId];
      for (let i = 2; i <= 6; i += 1) {
        userIds.push(mustUserId(`u_lean_${i}`));
      }

      const runOnBoth = (
        command: VillageCommand,
        replyTargetSeq?: EventSeq,
      ): void => {
        const now = tick();
        const rFull = applyCommand(fullState, command, now);
        if (!rFull.ok) {
          throw new Error(`full apply failed: ${rFull.error.message}`);
        }
        const replyTargetEnvelope =
          replyTargetSeq !== undefined
            ? (leanEventLog.find((e) => e.seq === replyTargetSeq) ?? null)
            : undefined;
        const rLean = applyCommand(
          leanState,
          command,
          now,
          replyTargetEnvelope !== undefined
            ? { replyTargetEnvelope }
            : undefined,
        );
        if (!rLean.ok) {
          throw new Error(`lean apply failed: ${rLean.error.message}`);
        }
        expect(rLean.emittedEvents).toEqual(rFull.emittedEvents);
        fullState = rFull.state;
        leanState = { ...rLean.state, events: [] };
        leanEventLog.push(...rLean.emittedEvents);
      };

      userIds.forEach((uid, idx) => {
        runOnBoth({
          kind: "join_village",
          clientActionId: mustActionId(`join_${idx}`),
          actor: makePrincipal(uid),
          displayName: `Player${idx + 1}`,
          participantKind: "human",
        });
      });

      runOnBoth({
        kind: "start_game",
        clientActionId: mustActionId("start_1"),
        actor: makePrincipal(creatorId),
      });

      const requireFound = <T>(val: T | undefined, label: string): T => {
        if (val === undefined) {
          throw new Error(`Missing in test: ${label}`);
        }
        return val;
      };
      const requireUser = (p: PlayerState): UserId =>
        requireFound(p.userId ?? undefined, `userId of ${p.playerId}`);

      const seer = requireFound(
        fullState.players.find((p) => p.role === "seer"),
        "seer",
      );
      const bodyguard = requireFound(
        fullState.players.find((p) => p.role === "bodyguard"),
        "bodyguard",
      );
      const wolf = requireFound(
        fullState.players.find((p) => p.role === "werewolf"),
        "wolf",
      );
      const targetForSeer = requireFound(
        fullState.players.find(
          (p) => p.alive && p.playerId !== seer.playerId && !p.isDummy,
        ),
        "targetForSeer",
      );

      runOnBoth({
        kind: "submit_night_action",
        clientActionId: mustActionId("seer_d1"),
        actor: makePrincipal(requireUser(seer)),
        actionKind: "fortune",
        targetPlayerId: targetForSeer.playerId,
      });

      // Night 1 -> Day 2
      runOnBoth({
        kind: "advance_phase",
        expectedPhase: "night",
        expectedDayNumber: 1,
      });

      const speaker1 = requireFound(
        fullState.players.find((p) => p.alive && p.userId !== null),
        "speaker1",
      );
      const speaker2 = requireFound(
        fullState.players.find(
          (p) =>
            p.alive && p.userId !== null && p.playerId !== speaker1.playerId,
        ),
        "speaker2",
      );

      runOnBoth({
        kind: "post_speech",
        clientActionId: mustActionId("speech_1"),
        actor: makePrincipal(requireUser(speaker1)),
        channel: "public",
        content: "おはようございます。",
      });
      const firstSpeechSeq = requireFound(
        leanEventLog[leanEventLog.length - 1],
        "firstSpeech",
      ).seq;

      runOnBoth(
        {
          kind: "post_speech",
          clientActionId: mustActionId("speech_2"),
          actor: makePrincipal(requireUser(speaker2)),
          channel: "public",
          content: "返信テストです。",
          replyToSeq: firstSpeechSeq,
        },
        firstSpeechSeq,
      );

      // Wolf monologue should not be reply-targetable from public channel
      runOnBoth({
        kind: "post_speech",
        clientActionId: mustActionId("mono_1"),
        actor: makePrincipal(requireUser(wolf)),
        channel: "monologue",
        content: "内緒の独り言",
      });
      const monoSeq = requireFound(
        leanEventLog[leanEventLog.length - 1],
        "mono",
      ).seq;
      const invalidReply = applyCommand(
        leanState,
        {
          kind: "post_speech",
          clientActionId: mustActionId("speech_bad_reply"),
          actor: makePrincipal(requireUser(speaker1)),
          channel: "public",
          content: "不正返信",
          replyToSeq: monoSeq,
        },
        tick(),
        {
          replyTargetEnvelope:
            leanEventLog.find((e) => e.seq === monoSeq) ?? null,
        },
      );
      expect(invalidReply.ok).toBe(false);

      // Day 2 -> Vote 2
      runOnBoth({
        kind: "advance_phase",
        expectedPhase: "day",
        expectedDayNumber: 2,
      });

      // Cast votes
      const aliveHumans = fullState.players.filter((p) => p.alive);
      aliveHumans.forEach((p, idx) => {
        if (p.userId === null) return;
        const target = requireFound(
          aliveHumans.find((t) => t.playerId !== p.playerId),
          "voteTarget",
        );
        runOnBoth({
          kind: "cast_vote",
          clientActionId: mustActionId(`vote_d2_${idx}`),
          actor: makePrincipal(p.userId),
          targetPlayerId: target.playerId,
        });
      });

      // Vote 2 -> Night 2
      runOnBoth({
        kind: "advance_phase",
        expectedPhase: "vote",
        expectedDayNumber: 2,
      });

      // Bodyguard action on Night 2 if alive
      if (
        fullState.status === "playing" &&
        fullState.players.find((p) => p.playerId === bodyguard.playerId)?.alive
      ) {
        const guardTarget = requireFound(
          fullState.players.find(
            (p) => p.alive && p.playerId !== bodyguard.playerId,
          ),
          "guardTarget",
        );
        runOnBoth({
          kind: "submit_night_action",
          clientActionId: mustActionId("guard_d2"),
          actor: makePrincipal(requireUser(bodyguard)),
          actionKind: "guard",
          targetPlayerId: guardTarget.playerId,
        });
      }

      // Night 2 -> Day 3 (uses latestVoteTally for day_digest)
      if (fullState.status === "playing") {
        runOnBoth({
          kind: "advance_phase",
          expectedPhase: "night",
          expectedDayNumber: 2,
        });
      }

      const viewers: Viewer[] = [
        { kind: "unauthenticated" },
        ...userIds.map((userId) => ({ kind: "user", userId }) as const),
      ];
      for (const viewer of viewers) {
        expect(projectStateForViewer(leanState, viewer)).toEqual(
          projectStateForViewer(fullState, viewer),
        );
      }
      expect(leanState.events).toHaveLength(0);
    });
  });

  describe("8. 狩人 abilityRecords と events フォールバックの一貫性", () => {
    function setupNight2WithLivingBodyguard(villageIdRaw: string) {
      const clock = new TestClock();
      const { state: started } = setupStartedVillage({
        villageIdRaw,
        composition: EIGHT_PLAYER_COMPOSITION,
        hopeRoles: [
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "villager", participantKind: "human" },
          { hopeRole: "werewolf", participantKind: "human" },
          { hopeRole: "madman", participantKind: "human" },
          { hopeRole: "seer", participantKind: "human" },
          { hopeRole: "medium", participantKind: "human" },
          { hopeRole: "bodyguard", participantKind: "human" },
        ],
        openVote: true,
        clock,
        rngSeed: 101,
      });

      const seer = findPlayerByRole(started, "seer");
      const bodyguard = findPlayerByRole(started, "bodyguard");
      const wolf = findPlayerByRole(started, "werewolf");

      let state = mustApply(
        started,
        {
          kind: "advance_phase",
          expectedPhase: "night",
          expectedDayNumber: 1,
        },
        clock.advance(60_000),
      );
      state = mustApply(
        state,
        {
          kind: "advance_phase",
          expectedPhase: "day",
          expectedDayNumber: 2,
        },
        clock.advance(60_000),
      );

      const executeTarget = state.players.find(
        (p) =>
          p.alive &&
          p.playerId !== bodyguard.playerId &&
          p.playerId !== wolf.playerId &&
          p.playerId !== seer.playerId &&
          !p.isDummy,
      );
      if (executeTarget === undefined) {
        throw new Error("Missing executeTarget");
      }
      for (const p of state.players) {
        if (!p.alive || p.userId === null) continue;
        const target =
          p.playerId === executeTarget.playerId
            ? seer.playerId
            : executeTarget.playerId;
        state = mustApply(
          state,
          {
            kind: "cast_vote",
            clientActionId: clock.nextActionId("vote"),
            actor: makePrincipal(p.userId),
            targetPlayerId: target,
          },
          clock.advance(100),
        );
      }

      state = mustApply(
        state,
        {
          kind: "advance_phase",
          expectedPhase: "vote",
          expectedDayNumber: 2,
        },
        clock.advance(60_000),
      );
      expect(state.phase).toBe("night");
      expect(state.dayNumber).toBe(2);
      const aliveBg = state.players.find(
        (p) => p.playerId === bodyguard.playerId && p.alive,
      );
      expect(aliveBg).toBeDefined();

      return { state, clock, bodyguard, seer, wolf };
    }

    it("resubmitting a guard target in the same night produces 1 upserted record and matches events fallback", () => {
      const {
        state: night2,
        clock,
        bodyguard,
        seer,
        wolf,
      } = setupNight2WithLivingBodyguard("v_guard_upsert_01");

      const candidates = night2.players.filter(
        (p) =>
          p.alive &&
          p.playerId !== bodyguard.playerId &&
          p.playerId !== seer.playerId &&
          p.playerId !== wolf.playerId,
      );
      const firstTarget = candidates[0] ?? seer;
      const secondTarget = seer;
      expect(firstTarget.playerId).not.toBe(secondTarget.playerId);

      const bgPrincipal = makePrincipal(mustUserIdOf(bodyguard));
      const afterFirst = mustApply(
        night2,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("guard"),
          actor: bgPrincipal,
          actionKind: "guard",
          targetPlayerId: firstTarget.playerId,
        },
        clock.advance(100),
      );
      const afterSecond = mustApply(
        afterFirst,
        {
          kind: "submit_night_action",
          clientActionId: clock.nextActionId("guard"),
          actor: bgPrincipal,
          actionKind: "guard",
          targetPlayerId: secondTarget.playerId,
        },
        clock.advance(100),
      );

      const day2Guards = (afterSecond.abilityRecords ?? []).filter(
        (r) =>
          r.dayNumber === 2 &&
          r.actorPlayerId === bodyguard.playerId &&
          r.kind === "guard",
      );
      expect(day2Guards).toEqual([
        {
          dayNumber: 2,
          actorPlayerId: bodyguard.playerId,
          kind: "guard",
          targetPlayerId: secondTarget.playerId,
        },
      ]);

      const bgViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(bodyguard),
      };
      const withRecords = projectStateForViewer(afterSecond, bgViewer);
      const fromEvents = projectStateForViewer(
        { ...afterSecond, abilityRecords: undefined },
        bgViewer,
      );
      expect(withRecords.privateAbilityHistory).toEqual([
        {
          dayNumber: 2,
          kind: "guard",
          targetPlayerId: secondTarget.playerId,
        },
      ]);
      expect(fromEvents).toEqual(withRecords);
    });

    it("fallback random guard on night >= 2 records guard_submitted and matches events fallback", () => {
      const {
        state: night2,
        clock,
        bodyguard,
        seer,
      } = setupNight2WithLivingBodyguard("v_guard_fallback_01");

      const day3 = mustApply(
        night2,
        {
          kind: "advance_phase",
          expectedPhase: "night",
          expectedDayNumber: 2,
        },
        clock.advance(60_000),
      );

      const bgViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(bodyguard),
      };
      const seerViewer: Viewer = {
        kind: "user",
        userId: mustUserIdOf(seer),
      };

      const bgEvents = projectEventsForViewer(day3.events, bgViewer, day3);
      const guardEvents = eventsOfKind(bgEvents, "guard_submitted");
      expect(guardEvents).toHaveLength(1);
      const fallbackTargetId = guardEvents[0]?.payload.targetPlayerId;
      expect(fallbackTargetId).toBeDefined();
      expect(fallbackTargetId).not.toBe(bodyguard.playerId);

      const seerEvents = projectEventsForViewer(day3.events, seerViewer, day3);
      expect(eventsOfKind(seerEvents, "guard_submitted")).toHaveLength(0);

      const withRecords = projectStateForViewer(day3, bgViewer);
      const fromEvents = projectStateForViewer(
        { ...day3, abilityRecords: undefined },
        bgViewer,
      );
      expect(withRecords.privateAbilityHistory).toEqual([
        {
          dayNumber: 2,
          kind: "guard",
          targetPlayerId: fallbackTargetId,
        },
      ]);
      expect(fromEvents).toEqual(withRecords);
    });
  });
});
