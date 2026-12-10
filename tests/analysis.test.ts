import { describe, expect, it } from 'vitest';
import { defaultParams } from '../src/engine/domain/params';
import { bostonNetwork } from '../src/engine/domain/network';
import { costs, emissions } from '../src/engine/analysis/economics';
import { computeKpis } from '../src/engine/analysis/kpis';
import type { RunRecord } from '../src/engine/analysis/record';
import { compareToBaseline, factorialEffects, recomputeKpis, runExperiment, runFactorial, runGrid, summarizeByScenario } from '../src/engine/analysis/experiment';
import { fastParams } from './helpers';

function record(): RunRecord {
  const z = () => ({ drone: 0, ground: 0 });
  return {
    scenarioId: 'T',
    replication: 0,
    seed: 0,
    measureDays: 10,
    fleet: { drones: 4, vans: 1 },
    appts: { scheduled: 100, cancelled: 5, fulfilled: 90, fulfilledOnTime: 80, unfulfilled: 10, waits: [0, 10, 20], unfulfilledReasons: {} },
    deliveries: { delivered: 50, onTime: 45, leadTimes: [10, 20, 30], latenessPositive: [], contingency: 5 },
    inventory: {
      centerUnitMin: 100 * 1440 * 10,
      hospitalUnitMin: 20 * 1440 * 10,
      transfused: 200,
      expiredCenter: 3,
      expiredHospital: 2,
      discarded: 1,
      issuedOther: 94,
      releasedReserved: 4,
      returnsAccepted: 2,
      returnsDiscarded: 1,
      hospitalDwellMin: [60, 120],
      backgroundUnmet: 0,
    },
    activity: {
      missions: { drone: 40, ground: 10 },
      contingencyMissions: 5,
      lateMissions: 0,
      abortedMissions: 2,
      km: { drone: 400, ground: 200 },
      emptyReturnKm: { drone: 100, ground: 50 },
      directKm: { drone: 500, ground: 250 },
      motionMin: { drone: 600, ground: 600 },
      busyMin: { drone: 1200, ground: 900 },
      stops: { drone: 60, ground: 20 },
      unitsCarried: { drone: 160, ground: 40 },
      droneEnergyWh: 90000,
      droneChargeMin: 300,
      fuelL: 26,
      shipments: { drone: 40, ground: 20 },
      missionEnergyPctSum: 40 * 30,
      ...{ _z: z() },
    } as RunRecord['activity'],
    reasons: {},
    conservation: { balanced: true, created: 300, sum: 300, locationErrors: 0 },
  };
}

describe('economics and emissions', () => {
  it('matches a hand calculation', () => {
    const p = defaultParams();
    const r = record();
    const c = costs(r, p);
    const e = p.economics;
    const ownership = 4 * (e.droneCapexUsd / (e.droneLifeYears * 365)) * 10 + 4 * (e.chargerCapexUsd / (e.chargerLifeYears * 365)) * 10 + 1 * (e.vanCapexUsd / (e.vanLifeYears * 365)) * 10;
    expect(c.ownership).toBeCloseTo(ownership, 6);
    expect(c.energy).toBeCloseTo((90 / p.emissions.chargingEfficiency) * e.electricityUsdPerKWh + 26 * e.fuelUsdPerL, 6);
    expect(c.maintenance).toBeCloseTo(10 * e.droneMaintUsdPerFlightHour + 200 * e.vanMaintUsdPerKm, 6);
    const operatorHours = 1 * (p.drone.opEndHour - p.drone.opStartHour) * 10;
    expect(c.labor).toBeCloseTo(operatorHours * e.operatorWageUsdPerHour + (15 + (10 * e.driverPaidOverheadMin) / 60) * e.driverWageUsdPerHour, 6);
    expect(c.packaging).toBe(60 * e.packagingUsdPerShipment);
    expect(c.holding).toBeCloseTo(100 * 10 * e.holdingUsdPerUnitDayCenter + 20 * 10 * e.holdingUsdPerUnitDayHospital, 6);
    expect(c.wastage).toBe(6 * e.rbcUnitCostUsd);
    expect(c.total).toBeCloseTo(c.transport + c.holding + c.wastage, 6);
    expect(c.perUnit).toBeCloseTo(c.total / 200, 6);
    const em = emissions(r, p);
    expect(em.groundKg).toBeCloseTo(26 * p.emissions.dieselKgCO2ePerL, 6);
    expect(em.droneKg).toBeCloseTo((90 / p.emissions.chargingEfficiency) * p.emissions.gridKgCO2ePerKWh, 6);
    expect(em.perUnitKg).toBeCloseTo(em.totalKg / 200, 9);
  });

  it('computes ratio KPIs from their numerators and denominators', () => {
    const k = computeKpis(record(), defaultParams());
    expect(k.fulfilmentRate).toBe(90);
    expect(k.onTimeFulfilmentRate).toBe(80);
    expect(k.onTimeDeliveryRate).toBe(90);
    expect(k.missionCompletion).toBeCloseTo((100 * 50) / 52, 9);
    expect(k.hospitalInvAvg).toBe(20);
    expect(k.wastageRate).toBeCloseTo((100 * 6) / 300, 9);
    expect(k.consolidationSavings).toBeCloseTo((100 * 150) / 750, 9);
    expect(k.stopsPerMission).toBeCloseTo(80 / 50, 9);
    expect(k.batteryUtil).toBe(30);
  });
});

describe('experiments', () => {
  const p = fastParams((x) => (x.sim.horizonDays = 8));
  const spec = { name: 't', params: p, network: bostonNetwork(), scenarioIds: ['S3', 'S6'], replications: 2, seed: 9 };
  const res = runExperiment(spec);

  it('runs every scenario × replication and summarises with confidence intervals', () => {
    expect(res.results).toHaveLength(4);
    const s = summarizeByScenario(res.results);
    expect(s.S3.costTotal.n).toBe(2);
    expect(Number.isFinite(s.S6.km.halfWidth)).toBe(true);
  });

  it('pairs comparisons by replication', () => {
    const cmp = compareToBaseline(res.results, 'S3');
    const manual = res.results.filter((r) => r.scenarioId === 'S6').map((r, i) => r.kpis.km - res.results.filter((b) => b.scenarioId === 'S3')[i].kpis.km);
    expect(cmp.S6.km.mean).toBeCloseTo((manual[0] + manual[1]) / 2, 9);
  });

  it('recomputes economics without re-simulating', () => {
    const p2 = structuredClone(p);
    p2.economics.droneCapexUsd *= 2;
    const re = recomputeKpis(res.results, p2);
    const s6 = res.results.find((r) => r.scenarioId === 'S6')!;
    const s6b = re.find((r) => r.scenarioId === 'S6')!;
    expect(s6b.kpis.costOwnership).toBeGreaterThan(s6.kpis.costOwnership);
    expect(s6b.kpis.km).toBe(s6.kpis.km);
  });

  it('estimates factorial main effects in the expected direction', () => {
    const runs = runFactorial({ ...spec, scenarioIds: ['S6'], replications: 1 }, [{ key: 'economics.droneCapexUsd', low: 20000, high: 80000 }]);
    const eff = factorialEffects(runs, [{ key: 'economics.droneCapexUsd', low: 20000, high: 80000 }], 'costTotal');
    expect(eff[0].main[0].effect).toBeGreaterThan(0);
  });

  it('runs a two-parameter grid with one summary per cell', () => {
    const g = runGrid({ ...spec, scenarioIds: ['S6'], replications: 1 }, 'drone.fleetSize', [1, 4], 'demand.demandScale', [0.5, 1]);
    expect(g).toHaveLength(4);
    const cell = (a: number, b: number) => g.find((x) => x.a === a && x.b === b)!.summary.missions.mean;
    expect(cell(1, 0.5)).toBeLessThanOrEqual(cell(1, 1) + 1e-9 + 50);
    expect(g.every((x) => x.summary.costTotal.n === 1)).toBe(true);
  });
});
