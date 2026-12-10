import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/core/rng';
import { mean, normalQuantile, pairedComparison, percentile, poissonQuantile, sd, summarize, tQuantile } from '../src/engine/core/stats';
import { avoidZonesPath, haversineKm, segmentCrossesZone } from '../src/engine/core/geo';

describe('random number streams', () => {
  it('are reproducible from (seed, replication, name)', () => {
    const a = Rng.stream(42, 3, 'supply');
    const b = Rng.stream(42, 3, 'supply');
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });
  it('differ between streams and replications', () => {
    expect(Rng.stream(42, 0, 'supply').next()).not.toBe(Rng.stream(42, 0, 'weather').next());
    expect(Rng.stream(42, 0, 'supply').next()).not.toBe(Rng.stream(42, 1, 'supply').next());
  });
  it('produce Poisson variates with the right mean', () => {
    const r = new Rng(1);
    const xs = Array.from({ length: 20000 }, () => r.poisson(3.5));
    expect(mean(xs)).toBeGreaterThan(3.4);
    expect(mean(xs)).toBeLessThan(3.6);
  });
});

describe('statistics', () => {
  it('computes mean, sd and type-7 percentiles', () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5);
    expect(sd([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
    expect(percentile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(percentile([1, 2, 3, 4], 0.9)).toBeCloseTo(3.7, 6);
  });
  it('matches tabulated normal and t quantiles', () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
    expect(tQuantile(0.975, 1)).toBeCloseTo(12.706, 2);
    expect(tQuantile(0.975, 2)).toBeCloseTo(4.303, 3);
    expect(tQuantile(0.975, 4)).toBeCloseTo(2.776, 2);
    expect(tQuantile(0.975, 9)).toBeCloseTo(2.262, 3);
    expect(tQuantile(0.975, 29)).toBeCloseTo(2.045, 3);
  });
  it('builds t confidence intervals', () => {
    const s = summarize([10, 12, 11, 13, 9]);
    expect(s.mean).toBe(11);
    expect(s.halfWidth).toBeCloseTo(2.776 * (Math.sqrt(2.5) / Math.sqrt(5)), 2);
    expect(summarize([5]).halfWidth).toBeNaN();
  });
  it('pairs replications for comparisons', () => {
    const c = pairedComparison([12, 12.1, 11.9], [10, 10, 10]);
    expect(c.mean).toBe(2);
    expect(c.pctChange).toBeCloseTo(20, 6);
    expect(c.significant).toBe(true);
    expect(() => pairedComparison([1], [1, 2])).toThrow();
  });
  it('finds Poisson quantiles', () => {
    expect(poissonQuantile(0, 0.95)).toBe(0);
    expect(poissonQuantile(2, 0.95)).toBe(5);
    expect(poissonQuantile(10, 0.5)).toBe(10);
  });
});

describe('geography', () => {
  const zone = { lat: 42.36, lon: -71.06, radiusKm: 1 };
  const a = { lat: 42.36, lon: -71.09 };
  const b = { lat: 42.36, lon: -71.03 };
  it('detects zone crossings', () => {
    expect(segmentCrossesZone(a, b, zone)).toBe(true);
    expect(segmentCrossesZone(a, { lat: 42.4, lon: -71.09 }, zone)).toBe(false);
  });
  it('routes around restricted zones with a longer path that never enters them', () => {
    const r = avoidZonesPath(a, b, [zone]);
    expect(r.feasible).toBe(true);
    expect(r.km).toBeGreaterThan(haversineKm(a, b));
    for (let i = 1; i < r.path.length; i++) expect(segmentCrossesZone(r.path[i - 1], r.path[i], zone)).toBe(false);
  });
  it('reports no corridor when an endpoint lies inside a zone', () => {
    expect(avoidZonesPath({ lat: 42.36, lon: -71.06 }, b, [zone]).feasible).toBe(false);
  });
});
