import { createHash } from 'node:crypto';

/**
 * Deterministic 32-bit PRNG (Mulberry32) seeded by integer or string hash.
 * Ensures identical sequences across Node.js versions and OS platforms.
 */
export class SeededRNG {
  private state: number;

  constructor(seed: number | string) {
    if (typeof seed === 'string') {
      const digest = createHash('sha256').update(seed).digest();
      this.state = digest.readUInt32BE(0) >>> 0;
    } else {
      this.state = (seed >>> 0) || 0x9e3779b9;
    }
  }

  /** Returns float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns float in [min, max). */
  float(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Returns integer in [min, max] inclusive. */
  int(min: number, max: number): number {
    return Math.floor(this.float(min, max + 1));
  }

  /** Picks one item uniformly at random. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error('Cannot pick from empty array');
    }
    const idx = this.int(0, items.length - 1);
    return items[idx]!;
  }

  /** Returns a deterministic shuffled copy using Fisher-Yates. */
  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      const tmp = out[i]!;
      out[i] = out[j]!;
      out[j] = tmp;
    }
    return out;
  }

  /** Forks a child deterministic PRNG for isolated sub-components. */
  fork(label: string): SeededRNG {
    return new SeededRNG(`${this.state}:${label}`);
  }
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

export function deterministicId(prefix: string, ...parts: Array<string | number>): string {
  const hash = sha256Hex(parts.join('::')).slice(0, 12);
  return `${prefix}_${hash}`;
}
