import { describe, expect, it } from 'vitest';
import { fastParams, runSim } from './helpers';
import { CORE_SCENARIO_IDS, SCENARIO_BY_ID, SCENARIOS } from '../src/engine/domain/scenarios';
import { bostonNetwork } from '../src/engine/domain/network';
import { generateDemand } from '../src/engine/sim/demand';
import { Simulation } from '../src/engine/sim/simulation';

describe('simulation integrity', () => {
  it.each(SCENARIOS.map((s) => s.id))('%s conserves inventory and never marks late deliveries on time', (id) => {
    const { sim, record } = runSim(id, fastParams());
    const c = sim.conservation();
    expect(c.balanced).toBe(true);
    expect(c.locationErrors).toBe(0);
    for (const d of sim.deliveries.values()) {
      if (d.status === 'delivered' && d.arrivedAt! > d.latest + 1e-6) expect(record.deliveries.onTime).toBeLessThan(record.deliveries.delivered);
    }
    // Every transfusion used units that had not expired.
    for (const u of sim.inventory.units.values()) if (u.status === 'transfused') expect(u.expiresAt).toBeGreaterThan(u.endedAt!);
  });

  it('is exactly reproducible with the same seed and differs with another', () => {
    const p = fastParams();
    const a = runSim('S6', p, 11).kpis;
    const b = runSim('S6', p, 11).kpis;
    const c = runSim('S6', p, 12).kpis;
    expect(a).toEqual(b);
    expect(a.km).not.toBe(c.km);
  });

  it('gives every scenario the same appointments (common random numbers)', () => {
    const p = fastParams();
    const counts = CORE_SCENARIO_IDS.map((id) => runSim(id, p, 5).record.appts.scheduled + runSim(id, p, 5).record.appts.cancelled);
    expect(new Set(counts).size).toBe(1);
  });

  it('allocates only compatible, sufficiently fresh units to appointments', () => {
    const { sim } = runSim('S3', fastParams());
    for (const u of sim.inventory.units.values()) {
      if (u.status !== 'transfused' || u.apptId === undefined) continue;
      const a = sim.appts.get(u.apptId)!;
      expect(u.group).toBe(a.group);
      if (a.profile) expect(u.profile).toBe(a.profile);
      expect(u.producedAt).toBeGreaterThanOrEqual(a.time - a.maxUnitAgeDays * 1440 - 1e-6);
    }
  });

  it('releases units when appointments are cancelled', () => {
    const { sim, record } = runSim('S2', fastParams((p) => (p.demand.cancelProb = 0.4)));
    for (const a of sim.appts.values()) {
      if (a.status !== 'cancelled') continue;
      for (const u of sim.inventory.units.values()) if (u.apptId === a.id) expect(['transfused', 'allocated']).not.toContain(u.status);
    }
    expect(record.inventory.releasedReserved).toBeGreaterThan(0);
  });
});

describe('extreme and infeasible cases', () => {
  it('zero available blood: nothing is transfused and every appointment is unfulfilled', () => {
    const { record, sim } = runSim('S3', fastParams((p) => {
      p.supply.dailyUnitsMean = 0;
      p.supply.initialStockDays = 0;
      p.supply.backgroundDailyUnitsMean = 0;
    }));
    expect(record.inventory.transfused).toBe(0);
    expect(record.appts.fulfilled).toBe(0);
    expect(record.appts.unfulfilled).toBe(record.appts.scheduled);
    expect(record.reasons['no-compatible-stock']).toBeGreaterThan(0);
    expect(sim.conservation().balanced).toBe(true);
  });

  it('zero drones: drone scenarios fall back to the ground contingency fleet', () => {
    const { record } = runSim('S6', fastParams((p) => (p.drone.fleetSize = 0)));
    expect(record.activity.missions.drone).toBe(0);
    expect(record.activity.missions.ground).toBeGreaterThan(0);
    expect(record.appts.fulfilled).toBeGreaterThan(0);
  });

  it('zero drones and no contingency: appointments go unfulfilled, never silently served', () => {
    const { record } = runSim('S6', fastParams((p) => {
      p.drone.fleetSize = 0;
      p.ground.contingencyFleet = 0;
    }));
    expect(record.inventory.transfused).toBe(0);
    expect(record.appts.unfulfilled).toBe(record.appts.scheduled);
  });

  it('extremely high demand still conserves inventory', () => {
    const { sim, record } = runSim('S6', fastParams((p) => (p.demand.demandScale = 4)));
    expect(sim.conservation().balanced).toBe(true);
    expect(record.appts.scheduled).toBeGreaterThan(0);
  });

  it('insufficient payload capacity sends every delivery to ground contingency', () => {
    const { record } = runSim('S5', fastParams((p) => (p.drone.payloadKg = 0.8)));
    expect(record.activity.missions.drone).toBe(0);
    expect(record.deliveries.contingency).toBe(record.deliveries.delivered);
  });

  it('insufficient battery records energy infeasibility', () => {
    const { record } = runSim('S6', fastParams((p) => (p.drone.batteryWh = 120)));
    expect(record.activity.missions.drone).toBe(0);
    expect(record.reasons.energy).toBeGreaterThan(0);
  });

  it('severe weather every day grounds drones for the episode duration', () => {
    const { sim, record } = runSim('S6', fastParams((p) => {
      p.weather.severeEpisodeProbPerDay = 1;
      p.weather.severeMinHours = 24;
      p.weather.severeMaxHours = 24;
    }));
    for (const m of sim.missions.values()) if (m.mode === 'drone' && m.status === 'done') expect(sim.weather.severeDuring(m.loadAt, m.returnAt)).toBe(false);
    expect(record.reasons.weather).toBeGreaterThan(0);
  });

  it('infeasible deadlines are detected and the deliveries are dispatched late, not counted on time', () => {
    const { record } = runSim('S2', fastParams((p) => (p.demand.confirmLeadHours = 1)));
    expect(record.reasons.deadline).toBeGreaterThan(0);
    expect(record.deliveries.onTime).toBeLessThan(record.deliveries.delivered);
  });

  it('complete cancellation: no scheduled transfusions remain', () => {
    const { record, kpis } = runSim('S3', fastParams((p) => (p.demand.cancelProb = 1)));
    expect(record.appts.scheduled).toBe(0);
    expect(record.inventory.transfused).toBe(0);
    expect(kpis.fulfilmentRate).toBeNaN();
  });

  it('all hospitals requiring deliveries at the same time', () => {
    const { sim, record } = runSim('S6', fastParams((p) => {
      p.demand.clinicStartHour = 9;
      p.demand.clinicEndHour = 9;
      p.demand.concentration = 1;
    }));
    expect(sim.conservation().balanced).toBe(true);
    expect(record.appts.fulfilled + record.appts.unfulfilled).toBe(record.appts.scheduled);
  });

  it('accepts manual interventions and replays them deterministically', () => {
    const p = fastParams();
    const make = () => new Simulation({ params: p, network: bostonNetwork(), scenario: SCENARIO_BY_ID.S3, seed: 3, replication: 0 });
    const s1 = make();
    s1.runUntil(3 * 1440);
    const target = [...s1.appts.values()].find((a) => a.status === 'scheduled' && a.time > 4 * 1440)!;
    expect(s1.intervene({ apptId: target.id, kind: 'cancel' })).toBeNull();
    s1.run();
    expect(s1.appts.get(target.id)!.status).toBe('cancelled');
    expect(s1.conservation().balanced).toBe(true);
  });
});

describe('demand generator', () => {
  it('creates only synthetic patients with valid attributes', () => {
    const p = fastParams();
    const d = generateDemand(p, bostonNetwork(), 1, 0);
    expect(d.patients.length).toBeGreaterThan(100);
    for (const a of d.appointments) {
      expect(a.units).toBeGreaterThan(0);
      const h = ((a.time % 1440) + 1440) % 1440;
      expect(h).toBeGreaterThanOrEqual(p.demand.clinicStartHour * 60);
      expect(h).toBeLessThanOrEqual(p.demand.clinicEndHour * 60);
      expect(Math.floor(a.time / 1440) % 7).toBeLessThan(p.demand.clinicDaysPerWeek);
    }
  });
});
