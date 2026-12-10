// Guarantees the simplified interface relies on: the hospital-count setting, configuration
// merging, parameter changes reaching results, a fair baseline, and the plain-language mappings.

import { describe, expect, it } from 'vitest';
import { effectiveNetwork, mergeConfig } from '../src/ui/state/store';
import { bostonNetwork, hospitalsOf } from '../src/engine/domain/network';
import { runExperiment } from '../src/engine/analysis/experiment';
import { KPI_BY_KEY } from '../src/engine/analysis/kpis';
import { SCENARIO_BY_ID } from '../src/engine/domain/scenarios';
import { OUTCOMES, SIMPLE_STRATEGIES, BASELINE_ID } from '../src/ui/simple';
import { fastParams, runSim } from './helpers';

describe('hospital count (effective network)', () => {
  it('keeps the first N hospitals and every non-hospital site', () => {
    const net = bostonNetwork();
    const eff = effectiveNetwork({ network: net, hospitalCount: 3 });
    expect(hospitalsOf(eff).map((h) => h.id)).toEqual(hospitalsOf(net).slice(0, 3).map((h) => h.id));
    expect(eff.facilities.filter((f) => f.kind !== 'hospital')).toHaveLength(net.facilities.filter((f) => f.kind !== 'hospital').length);
  });
  it('returns the full network when unset or too large', () => {
    const net = bostonNetwork();
    expect(effectiveNetwork({ network: net, hospitalCount: null })).toBe(net);
    expect(effectiveNetwork({ network: net, hospitalCount: 99 })).toBe(net);
  });
  it('fewer hospitals means less simulated demand', () => {
    const p = fastParams();
    const all = runExperiment({ name: 't', params: p, network: bostonNetwork(), scenarioIds: ['S6'], replications: 1, seed: 3 });
    const two = runExperiment({ name: 't', params: p, network: effectiveNetwork({ network: bostonNetwork(), hospitalCount: 2 }), scenarioIds: ['S6'], replications: 1, seed: 3 });
    expect(two.results[0].record.appts.scheduled).toBeLessThan(all.results[0].record.appts.scheduled);
  });
});

describe('configuration merging', () => {
  it('accepts a valid hospital count and rejects junk', () => {
    expect(mergeConfig({ hospitalCount: 4 }).hospitalCount).toBe(4);
    expect(mergeConfig({ hospitalCount: -2 }).hospitalCount).toBeNull();
    expect(mergeConfig({ hospitalCount: 'x' }).hospitalCount).toBeNull();
    expect(mergeConfig(null).hospitalCount).toBeNull();
  });
});

describe('parameters reach results', () => {
  it('changing the drone fleet changes drone-scenario outcomes', () => {
    const one = runSim('S6', fastParams((p) => (p.drone.fleetSize = 1)));
    const six = runSim('S6', fastParams((p) => (p.drone.fleetSize = 6)));
    expect(one.record.fleet.drones).toBe(1);
    expect(six.record.fleet.drones).toBe(6);
    expect(one.kpis.fleetUtil).not.toBeCloseTo(six.kpis.fleetUtil, 3);
  });
  it('changing patient demand changes the number of appointments', () => {
    const lo = runSim('S1', fastParams((p) => (p.demand.demandScale = 0.5)));
    const hi = runSim('S1', fastParams((p) => (p.demand.demandScale = 2)));
    expect(hi.record.appts.scheduled).toBeGreaterThan(lo.record.appts.scheduled);
  });
});

describe('fair baseline comparison', () => {
  it('baseline and selected strategy see identical appointments in every replication', () => {
    const exp = runExperiment({ name: 't', params: fastParams(), network: bostonNetwork(), scenarioIds: [BASELINE_ID, 'S6'], replications: 2, seed: 11 });
    for (const rep of [0, 1]) {
      const b = exp.results.find((r) => r.scenarioId === BASELINE_ID && r.replication === rep)!;
      const t = exp.results.find((r) => r.scenarioId === 'S6' && r.replication === rep)!;
      expect(t.record.appts.scheduled).toBe(b.record.appts.scheduled);
      expect(t.record.appts.cancelled).toBe(b.record.appts.cancelled);
      expect(t.record.conservation.balanced).toBe(true);
      expect(b.record.conservation.balanced).toBe(true);
    }
  });
});

describe('plain-language mappings', () => {
  it('every simple strategy is a real scenario with the stated mode', () => {
    for (const s of SIMPLE_STRATEGIES) expect(SCENARIO_BY_ID[s.id].mode).toBe(s.mode);
    expect(SIMPLE_STRATEGIES[0].id).toBe(BASELINE_ID);
  });
  it('every headline outcome is a KPI with the same direction of improvement', () => {
    for (const o of OUTCOMES) expect(KPI_BY_KEY[o.key].better).toBe(o.better);
  });
});
