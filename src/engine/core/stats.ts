// Descriptive and inferential statistics for replication output.

export function mean(xs: number[]): number {
  return xs.length === 0 ? NaN : xs.reduce((s, x) => s + x, 0) / xs.length;
}

/** Sample standard deviation (n − 1 denominator). */
export function sd(xs: number[]): number {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Linear-interpolation percentile (type 7, as in R and NumPy's default). p ∈ [0, 1]. */
export function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const h = (s.length - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(h);
  return s[lo] + (h - lo) * ((s[Math.min(lo + 1, s.length - 1)] ?? s[lo]) - s[lo]);
}

/** Inverse standard normal CDF (Acklam's rational approximation, |error| < 1.2e-9). */
export function normalQuantile(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/**
 * Student-t quantile. Exact closed forms for 1 and 2 degrees of freedom, otherwise the
 * Cornish–Fisher expansion around the normal quantile (error < 0.002 for df ≥ 3 at p = 0.975).
 */
export function tQuantile(p: number, df: number): number {
  if (!(df > 0)) return NaN;
  if (df === 1) return Math.tan(Math.PI * (p - 0.5));
  if (df === 2) return (2 * p - 1) / Math.sqrt(2 * p * (1 - p));
  const z = normalQuantile(p);
  const z3 = z ** 3, z5 = z ** 5, z7 = z ** 7, z9 = z ** 9;
  return (
    z +
    (z3 + z) / (4 * df) +
    (5 * z5 + 16 * z3 + 3 * z) / (96 * df ** 2) +
    (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * df ** 3) +
    (79 * z9 + 776 * z7 + 1482 * z5 - 1920 * z3 - 945 * z) / (92160 * df ** 4)
  );
}

export interface Summary {
  n: number;
  mean: number;
  sd: number;
  /** Half-width of the two-sided t confidence interval. NaN when n < 2. */
  halfWidth: number;
  lo: number;
  hi: number;
  min: number;
  max: number;
}

export function summarize(xs: number[], level = 0.95): Summary {
  const finite = xs.filter((x) => Number.isFinite(x));
  const n = finite.length;
  const m = mean(finite);
  const s = sd(finite);
  const hw = n >= 2 ? tQuantile(1 - (1 - level) / 2, n - 1) * (s / Math.sqrt(n)) : NaN;
  return {
    n,
    mean: m,
    sd: s,
    halfWidth: hw,
    lo: m - hw,
    hi: m + hw,
    min: n ? Math.min(...finite) : NaN,
    max: n ? Math.max(...finite) : NaN,
  };
}

export interface PairedComparison extends Summary {
  /** Mean of baseline values, for percentage change. */
  baselineMean: number;
  /** (treatment − baseline) / |baseline| × 100, NaN when the baseline mean is 0. */
  pctChange: number;
  /** True when the CI of the paired difference excludes 0. */
  significant: boolean;
}

/**
 * Paired-t comparison of treatment vs baseline over replications that share random
 * numbers. Differences are treatment − baseline, replication by replication.
 */
export function pairedComparison(treatment: number[], baseline: number[], level = 0.95): PairedComparison {
  if (treatment.length !== baseline.length) throw new Error('paired samples must have equal length');
  const diffs: number[] = [];
  const base: number[] = [];
  for (let i = 0; i < treatment.length; i++) {
    if (Number.isFinite(treatment[i]) && Number.isFinite(baseline[i])) {
      diffs.push(treatment[i] - baseline[i]);
      base.push(baseline[i]);
    }
  }
  const s = summarize(diffs, level);
  const bm = mean(base);
  return {
    ...s,
    baselineMean: bm,
    pctChange: bm === 0 ? NaN : (s.mean / Math.abs(bm)) * 100,
    significant: Number.isFinite(s.halfWidth) && (s.lo > 0 || s.hi < 0),
  };
}

/** Upper p-quantile of a Poisson(λ) distribution (smallest k with CDF ≥ p). */
export function poissonQuantile(lambda: number, p: number): number {
  if (lambda <= 0) return 0;
  if (lambda > 200) return Math.ceil(lambda + normalQuantile(p) * Math.sqrt(lambda));
  let k = 0;
  let pmf = Math.exp(-lambda);
  let cdf = pmf;
  while (cdf < p && k < 10000) {
    k++;
    pmf *= lambda / k;
    cdf += pmf;
  }
  return k;
}
