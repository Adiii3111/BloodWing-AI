// Deterministic pseudo-random numbers.
//
// Every stochastic process in the model draws from its own named stream, derived from
// (base seed, replication, stream name). Scenarios compared in one experiment therefore
// see identical patient schedules, cancellations, blood production and weather
// (common random numbers), and a run is exactly reproducible from its seed.

/** 32-bit FNV-1a hash of a string. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32 generator. The whole state is one 32-bit integer. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  static stream(seed: number, replication: number, name: string): Rng {
    return new Rng(hashString(`${seed >>> 0}:${replication}:${name}`));
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  uniform(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  /** Integer in [a, b], inclusive. */
  int(a: number, b: number): number {
    return Math.min(b, Math.floor(this.uniform(a, b + 1)));
  }
  bernoulli(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.min(arr.length - 1, Math.floor(this.next() * arr.length))];
  }
  /** Draw a key from {key: weight}. Weights need not sum to 1. */
  weighted<K extends string>(weights: Readonly<Record<K, number>>): K {
    const entries = Object.entries(weights) as [K, number][];
    const total = entries.reduce((s, [, w]) => s + Math.max(0, w), 0);
    let r = this.next() * total;
    for (const [k, w] of entries) {
      r -= Math.max(0, w);
      if (r < 0) return k;
    }
    return entries[entries.length - 1][0];
  }
  normal(mean = 0, sd = 1): number {
    // Box–Muller; 1 − u keeps the logarithm finite.
    const u = 1 - this.next();
    const v = this.next();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  /** Lognormal multiplier with median 1 and log-scale standard deviation sigma. */
  lognormalFactor(sigma: number): number {
    return sigma <= 0 ? 1 : Math.exp(this.normal(0, sigma));
  }
  exponential(mean: number): number {
    return -mean * Math.log(1 - this.next());
  }
  /** Poisson variate: Knuth for small means, normal approximation (rounded, ≥ 0) above 40. */
  poisson(lambda: number): number {
    if (lambda <= 0) return 0;
    if (lambda > 40) return Math.max(0, Math.round(this.normal(lambda, Math.sqrt(lambda))));
    const L = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= this.next();
    } while (p > L);
    return k - 1;
  }
}
