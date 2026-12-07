export function initRng(seed: number): number {
  return seed >>> 0;
}

export function nextUint32(state: number): readonly [number, number] {
  const nextState = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(nextState ^ (nextState >>> 15), 1 | nextState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const value = (t ^ (t >>> 14)) >>> 0;
  return [value, nextState >>> 0];
}

export function nextInt(
  state: number,
  maxExclusive: number,
): readonly [number, number] {
  if (!Number.isSafeInteger(maxExclusive) || maxExclusive <= 0) {
    throw new RangeError(
      `maxExclusive must be a positive integer: ${maxExclusive}`,
    );
  }
  const range = 0x1_0000_0000;
  const limit = range - (range % maxExclusive);
  let currentState = state;
  while (true) {
    const [value, nextState] = nextUint32(currentState);
    currentState = nextState;
    if (value < limit) {
      return [value % maxExclusive, currentState];
    }
  }
}

export function pickOne<T>(
  state: number,
  items: readonly [T, ...T[]],
): readonly [T, number] {
  const [index, nextState] = nextInt(state, items.length);
  const picked = items[index];
  if (picked === undefined) {
    return [items[0], nextState];
  }
  return [picked, nextState];
}

export function shuffle<T>(
  state: number,
  items: readonly T[],
): readonly [T[], number] {
  const result = [...items];
  let currentState = state;
  for (let i = result.length - 1; i > 0; i -= 1) {
    const [j, nextState] = nextInt(currentState, i + 1);
    currentState = nextState;
    const itemI = result[i];
    const itemJ = result[j];
    if (itemI !== undefined && itemJ !== undefined) {
      result[i] = itemJ;
      result[j] = itemI;
    }
  }
  return [result, currentState];
}
