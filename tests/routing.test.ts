import { describe, expect, it } from 'vitest';
import { defaultParams, droneUnitCapacity, type ModelParams } from '../src/engine/domain/params';
import { bostonNetwork } from '../src/engine/domain/network';
import { Rng } from '../src/engine/core/rng';
import { TravelModel } from '../src/engine/routing/travel';
import { evaluateRoute, solveRouting, type RouteStop, type RoutingInput } from '../src/engine/routing/vrp';
import { jitTimeline } from '../src/engine/sim/jit';

const NOON = 12 * 60;

function setup(mod?: (p: ModelParams) => void, netMod?: (n: ReturnType<typeof bostonNetwork>) => void) {
  const p = defaultParams();
  mod?.(p);
  const net = bostonNetwork();
  netMod?.(net);
  const travel = new TravelModel(net, p, null);
  const stop = (id: string, units: number, latest = NOON + 240, earliest = NOON - 240): RouteStop => ({ siteIdx: travel.idx(id), units, earliest, latest, ready: NOON - 60, refs: [], mustGo: true });
  const input = (mode: 'drone' | 'ground', stops: RouteStop[], vehicles = 3, extra: Partial<RoutingInput> = {}): RoutingInput => ({
    mode,
    stops,
    vehicleAvailable: Array.from({ length: vehicles }, () => NOON),
    now: NOON,
    travel,
    params: p,
    ...extra,
  });
  return { p, travel, stop, input };
}

describe('route evaluation', () => {
  it('rejects payloads above drone capacity', () => {
    const { p, stop, input } = setup();
    const cap = droneUnitCapacity(p.drone);
    expect(evaluateRoute([0], input('drone', [stop('BMC', cap)])).feasible).toBe(true);
    const r = evaluateRoute([0], input('drone', [stop('BMC', cap + 1)]));
    expect(r.feasible).toBe(false);
    expect(r.reason).toBe('payload');
  });

  it('rejects missions the battery cannot complete with reserve', () => {
    const { stop, input } = setup((p) => (p.drone.batteryWh = 150));
    const r = evaluateRoute([0], input('drone', [stop('MGH', 1)]));
    expect(r.reason).toBe('energy');
  });

  it('includes the return-to-base leg in energy and checks the reserve', () => {
    const { p, stop, input } = setup();
    const r = evaluateRoute([0], input('drone', [stop('MGH', 2)]));
    expect(r.feasible).toBe(true);
    const outbound = r.legs[0].energyWh;
    expect(r.legs).toHaveLength(2);
    expect(r.energyWh).toBeGreaterThan(outbound);
    expect(r.energyWh).toBeLessThanOrEqual(p.drone.batteryWh * (1 - p.drone.reservePct / 100));
    expect(r.legs[1].payloadUnits).toBe(0);
  });

  it('reduces payload after each stop of a milk run', () => {
    const { stop, input } = setup();
    const r = evaluateRoute([0, 1], input('drone', [stop('BWH', 2), stop('BCH', 2)]));
    expect(r.feasible).toBe(true);
    expect(r.legs.map((l) => l.payloadUnits)).toEqual([4, 2, 0]);
    expect(r.legs[0].payloadKg).toBeGreaterThan(r.legs[1].payloadKg);
  });

  it('times departures just in time and meets every deadline', () => {
    const { stop, input } = setup();
    const s = [stop('BMC', 2, NOON + 120, NOON - 300)];
    const r = evaluateRoute([0], input('ground', s));
    expect(r.feasible).toBe(true);
    expect(r.arrivals[0]).toBeLessThanOrEqual(NOON + 120 + 1e-6);
    expect(NOON + 120 - r.arrivals[0]).toBeLessThan(2); // departs as late as possible
  });

  it('can time departures early for work-ahead without arriving before the earliest time', () => {
    const { stop, input } = setup();
    const s = [stop('BMC', 2, NOON + 240, NOON + 30)];
    const r = evaluateRoute([0], input('ground', s, 3, { timing: 'earliest' }));
    expect(r.feasible).toBe(true);
    expect(r.arrivals[0]).toBeGreaterThanOrEqual(NOON + 30 - 1e-6);
    expect(r.arrivals[0]).toBeLessThan(NOON + 120);
  });

  it('reports infeasible deadlines', () => {
    const { stop, input } = setup();
    const r = evaluateRoute([0], input('ground', [stop('MGH', 2, NOON + 5)]));
    expect(r.feasible).toBe(false);
    expect(r.reason).toBe('deadline');
  });

  it('enforces the cold-chain hold time', () => {
    const { stop, input } = setup((p) => (p.ground.coldChainMin = 10));
    expect(evaluateRoute([0], input('ground', [stop('MGH', 2)])).reason).toBe('cold-chain');
  });

  it('blocks drone corridors into restricted zones and respects drone receiving points', () => {
    const { stop, input } = setup(undefined, (n) => n.zones.push({ id: 'Z', name: 'test', lat: 42.3631, lon: -71.0688, radiusKm: 0.5, active: true, note: '' }));
    expect(evaluateRoute([0], input('drone', [stop('MGH', 1)])).reason).toBe('airspace');
    const s2 = setup(undefined, (n) => (n.facilities.find((f) => f.id === 'BMC')!.droneReceiving = false));
    expect(evaluateRoute([0], s2.input('drone', [s2.stop('BMC', 1)])).reason).toBe('drone-receiving');
  });

  it('enforces drone operating hours', () => {
    const { stop, input } = setup((p) => {
      p.drone.opStartHour = 13;
      p.drone.opEndHour = 14;
    });
    expect(evaluateRoute([0], input('drone', [stop('BMC', 1, NOON + 30, NOON - 100)])).reason).toBe('operating-hours');
  });
});

describe('routing solver', () => {
  it('produces feasible, capacity-respecting routes that cover every stop when possible', () => {
    const { p, stop, input } = setup();
    const stops = [stop('MGH', 1), stop('BWH', 2), stop('BCH', 1), stop('BMC', 2), stop('TMC', 1)];
    const sol = solveRouting(input('drone', stops, 4));
    expect(sol.method).toBe('exact');
    expect(sol.optimal).toBe(true);
    const served = sol.routes.flatMap((r) => r.seq).sort();
    expect(served).toEqual([0, 1, 2, 3, 4]);
    for (const r of sol.routes) {
      expect(r.feasible).toBe(true);
      expect(r.units).toBeLessThanOrEqual(droneUnitCapacity(p.drone));
    }
  });

  it('never uses more routes than vehicles, and reports the rest unserved', () => {
    const { stop, input } = setup();
    const stops = [stop('MGH', 3), stop('BWH', 3), stop('BMC', 3), stop('TMC', 3)];
    const sol = solveRouting(input('drone', stops, 2));
    expect(sol.routes.length).toBeLessThanOrEqual(2);
    expect(sol.routes.flatMap((r) => r.seq).length + sol.unserved.length).toBe(4);
    expect(sol.unserved.every((u) => u.reason === 'no-vehicle')).toBe(true);
  });

  it('handles zero available vehicles gracefully', () => {
    const { stop, input } = setup();
    const sol = solveRouting(input('ground', [stop('MGH', 2), stop('BMC', 2)], 0));
    expect(sol.routes).toHaveLength(0);
    expect(sol.unserved).toHaveLength(2);
  });

  it('consolidation never travels farther than direct delivery', () => {
    const { stop, input } = setup();
    const stops = [stop('BWH', 1), stop('BCH', 1), stop('BIDMC', 1)];
    const milk = solveRouting(input('drone', stops, 3));
    const direct = solveRouting(input('drone', stops, 3, { method: 'direct' }));
    const km = (s: typeof milk) => s.routes.reduce((x, r) => x + r.km, 0);
    expect(km(milk)).toBeLessThan(km(direct));
    expect(milk.routes.length).toBeLessThan(direct.routes.length);
  });

  it('heuristic solutions are feasible and never better than the exact optimum', () => {
    const ids = ['MGH', 'BWH', 'BMC', 'BIDMC', 'BCH', 'TMC'];
    for (let trial = 0; trial < 8; trial++) {
      const rng = new Rng(100 + trial);
      const { stop, input } = setup();
      const stops = Array.from({ length: 6 }, () => {
        const latest = NOON + rng.uniform(60, 300);
        return stop(rng.pick(ids), rng.int(1, 3), latest, latest - 240);
      });
      for (const mode of ['drone', 'ground'] as const) {
        const exact = solveRouting(input(mode, stops, 4, { method: 'exact' }));
        const heur = solveRouting(input(mode, stops, 4, { method: 'heuristic' }));
        expect(heur.objective).toBeGreaterThanOrEqual(exact.objective - 1e-6);
        for (const r of heur.routes) expect(r.feasible).toBe(true);
      }
    }
  });

  it('labels heuristic solutions as not proven optimal', () => {
    const { stop, input } = setup();
    const sol = solveRouting(input('ground', [stop('MGH', 1), stop('BMC', 1)], 2, { method: 'heuristic' }));
    expect(sol.optimal).toBe(false);
    expect(sol.note).toMatch(/not established/);
  });
});

describe('JIT timeline', () => {
  it('works backward from the transfusion time', () => {
    const { p, travel } = setup();
    const appt = 2 * 1440 + 9 * 60;
    const t = jitTimeline(appt, travel.idx('MGH'), 'ground', travel, p);
    expect(t.requiredReceipt).toBe(appt - p.hospital.prepMin);
    expect(t.latestArrival).toBe(appt - p.hospital.prepMin - p.hospital.receivingMin - p.jit.safetyBufferMin);
    expect(t.latestDispatch).toBeCloseTo(t.latestArrival - t.plannedTravelMin, 9);
    expect(t.latestLoadStart).toBe(t.latestDispatch - p.center.loadingMin);
    expect(t.latestCenterPrepStart).toBe(t.latestLoadStart - p.center.prepMin);
    expect(t.earliestArrival).toBe(t.latestArrival - p.jit.maxEarlyArrivalMin);
  });
});
