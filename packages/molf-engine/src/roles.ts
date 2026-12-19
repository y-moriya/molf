import { shuffle } from "./rng";
import {
  type ApiError,
  type CampId,
  type NightActionKind,
  type PlayerId,
  type PlayerState,
  ROLE_IDS,
  type RoleId,
  type SpeciesResult,
} from "./types";

export interface RoleMetadata {
  readonly role: RoleId;
  readonly label: string;
  readonly camp: CampId;
  readonly speciesResult: SpeciesResult;
  readonly headcountGroup: SpeciesResult;
  readonly nightActionKind: NightActionKind | null;
  readonly minNightActionDay: number | null;
}

export const ROLE_METADATA: Readonly<Record<RoleId, RoleMetadata>> = {
  villager: {
    role: "villager",
    label: "村人",
    camp: "villager",
    speciesResult: "human",
    headcountGroup: "human",
    nightActionKind: null,
    minNightActionDay: null,
  },
  werewolf: {
    role: "werewolf",
    label: "人狼",
    camp: "werewolf",
    speciesResult: "werewolf",
    headcountGroup: "werewolf",
    nightActionKind: "attack",
    minNightActionDay: 2,
  },
  madman: {
    role: "madman",
    label: "狂人",
    camp: "werewolf",
    speciesResult: "human",
    headcountGroup: "human",
    nightActionKind: null,
    minNightActionDay: null,
  },
  seer: {
    role: "seer",
    label: "占い師",
    camp: "villager",
    speciesResult: "human",
    headcountGroup: "human",
    nightActionKind: "fortune",
    minNightActionDay: 1,
  },
  medium: {
    role: "medium",
    label: "霊能者",
    camp: "villager",
    speciesResult: "human",
    headcountGroup: "human",
    nightActionKind: null,
    minNightActionDay: null,
  },
  bodyguard: {
    role: "bodyguard",
    label: "狩人",
    camp: "villager",
    speciesResult: "human",
    headcountGroup: "human",
    nightActionKind: "guard",
    minNightActionDay: 2,
  },
};

export const ROLE_LABELS: Readonly<Record<RoleId, string>> = {
  villager: ROLE_METADATA.villager.label,
  werewolf: ROLE_METADATA.werewolf.label,
  madman: ROLE_METADATA.madman.label,
  seer: ROLE_METADATA.seer.label,
  medium: ROLE_METADATA.medium.label,
  bodyguard: ROLE_METADATA.bodyguard.label,
};

export function getTotalSeats(
  composition: Readonly<Record<RoleId, number>>,
): number {
  let total = 0;
  for (const role of ROLE_IDS) {
    total += composition[role];
  }
  return total;
}

export function validateRoleComposition(
  composition: Readonly<Record<RoleId, number>>,
): ApiError | null {
  for (const role of ROLE_IDS) {
    const count = composition[role];
    if (!Number.isSafeInteger(count) || count < 0) {
      return {
        code: "VALIDATION_ERROR",
        message: `Role count for ${role} must be a non-negative integer`,
        retryable: false,
      };
    }
  }

  if (composition.villager < 1) {
    return {
      code: "VALIDATION_ERROR",
      message: "roleComposition.villager must be at least 1 for the dummy slot",
      retryable: false,
    };
  }

  if (composition.werewolf < 1) {
    return {
      code: "VALIDATION_ERROR",
      message: "roleComposition.werewolf must be at least 1",
      retryable: false,
    };
  }

  const totalSeats = getTotalSeats(composition);
  const minimumSeats = 2 * composition.werewolf + 2;
  if (totalSeats < minimumSeats) {
    return {
      code: "VALIDATION_ERROR",
      message: `Total seats (${totalSeats}) must be at least ${minimumSeats} so Day 1 dummy attack does not end the game`,
      retryable: false,
    };
  }

  return null;
}

export interface RoleAssignmentResult {
  readonly assignments: ReadonlyMap<PlayerId, RoleId>;
  readonly rngState: number;
}

export function assignRoles(
  players: readonly PlayerState[],
  composition: Readonly<Record<RoleId, number>>,
  rngState: number,
): RoleAssignmentResult {
  const assignments = new Map<PlayerId, RoleId>();
  const remaining: Record<RoleId, number> = {
    villager: composition.villager,
    werewolf: composition.werewolf,
    madman: composition.madman,
    seer: composition.seer,
    medium: composition.medium,
    bodyguard: composition.bodyguard,
  };

  for (const player of players) {
    if (player.isDummy) {
      assignments.set(player.playerId, "villager");
      remaining.villager -= 1;
    }
  }

  let currentRng = rngState;

  for (const role of ROLE_IDS) {
    const quota = remaining[role];
    if (quota <= 0) {
      continue;
    }
    const applicants = players.filter(
      (player) => !assignments.has(player.playerId) && player.hopeRole === role,
    );
    if (applicants.length === 0) {
      continue;
    }
    if (applicants.length <= quota) {
      for (const applicant of applicants) {
        assignments.set(applicant.playerId, role);
      }
      remaining[role] -= applicants.length;
    } else {
      const [shuffledApplicants, nextRng] = shuffle(currentRng, applicants);
      currentRng = nextRng;
      for (let i = 0; i < quota; i += 1) {
        const chosen = shuffledApplicants[i];
        if (chosen !== undefined) {
          assignments.set(chosen.playerId, role);
        }
      }
      remaining[role] = 0;
    }
  }

  const unassignedPlayers = players.filter(
    (player) => !assignments.has(player.playerId),
  );
  const remainingRolesPool: RoleId[] = [];
  for (const role of ROLE_IDS) {
    const count = remaining[role];
    for (let i = 0; i < count; i += 1) {
      remainingRolesPool.push(role);
    }
  }

  const [shuffledRoles, finalRng] = shuffle(currentRng, remainingRolesPool);
  currentRng = finalRng;

  for (let i = 0; i < unassignedPlayers.length; i += 1) {
    const player = unassignedPlayers[i];
    const role = shuffledRoles[i];
    if (player !== undefined && role !== undefined) {
      assignments.set(player.playerId, role);
    }
  }

  return {
    assignments,
    rngState: currentRng,
  };
}

export function evaluateWinner(players: readonly PlayerState[]): CampId | null {
  let wolves = 0;
  let humans = 0;

  for (const player of players) {
    if (!player.alive || player.role === null) {
      continue;
    }
    const group = ROLE_METADATA[player.role].headcountGroup;
    if (group === "werewolf") {
      wolves += 1;
    } else {
      humans += 1;
    }
  }

  if (wolves === 0) {
    return "villager";
  }
  if (wolves >= humans) {
    return "werewolf";
  }
  return null;
}
