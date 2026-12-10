// A compact, serialisable record of one replication. KPIs and costs are computed from it,
// so economic assumptions can be changed without re-running the simulation.

import type { InfeasibleReason } from '../domain/types';
import type { Activity, Simulation } from '../sim/simulation';

export interface RunRecord {
  scenarioId: string;
  replication: number;
  seed: number;
  measureDays: number;
  fleet: { drones: number; vans: number };
  appts: {
    scheduled: number;
    cancelled: number;
    fulfilled: number;
    fulfilledOnTime: number;
    unfulfilled: number;
    waits: number[];
    unfulfilledReasons: Record<string, number>;
  };
  deliveries: { delivered: number; onTime: number; leadTimes: number[]; latenessPositive: number[]; contingency: number };
  inventory: {
    centerUnitMin: number;
    hospitalUnitMin: number;
    transfused: number;
    expiredCenter: number;
    expiredHospital: number;
    discarded: number;
    issuedOther: number;
    releasedReserved: number;
    returnsAccepted: number;
    returnsDiscarded: number;
    hospitalDwellMin: number[];
    backgroundUnmet: number;
  };
  activity: Activity;
  reasons: Partial<Record<InfeasibleReason, number>>;
  conservation: { balanced: boolean; created: number; sum: number; locationErrors: number };
}

export function extractRecord(sim: Simulation): RunRecord {
  const from = sim.measureFrom;
  const to = sim.horizon;
  const inWin = (t: number | undefined) => t !== undefined && t >= from && t < to;
  const appts = [...sim.appts.values()].filter((a) => inWin(a.time));
  const scheduled = appts.filter((a) => a.status !== 'cancelled');
  const fulfilled = scheduled.filter((a) => a.status === 'fulfilled');
  const unfulfilledReasons: Record<string, number> = {};
  for (const a of scheduled) if (a.status === 'unfulfilled') unfulfilledReasons[a.unfulfilledReason ?? 'unknown'] = (unfulfilledReasons[a.unfulfilledReason ?? 'unknown'] ?? 0) + 1;

  const delivered = [...sim.deliveries.values()].filter((d) => d.status === 'delivered' && inWin(d.arrivedAt));
  const missions = new Map([...sim.missions.values()].map((m) => [m.id, m]));

  let expiredCenter = 0;
  let expiredHospital = 0;
  let discarded = 0;
  let issuedOther = 0;
  let transfused = 0;
  const dwell: number[] = [];
  for (const u of sim.inventory.units.values()) {
    if (!inWin(u.endedAt)) continue;
    if (u.status === 'expired') {
      if (u.location === 'center' || u.location === 'transit') expiredCenter++;
      else expiredHospital++;
    } else if (u.status === 'discarded') discarded++;
    else if (u.status === 'issued-other') issuedOther++;
    else if (u.status === 'transfused') {
      transfused++;
      if (u.arrivedHospitalAt !== undefined) dwell.push(u.endedAt! - u.arrivedHospitalAt);
    }
  }
  const cons = sim.conservation();
  return {
    scenarioId: sim.scenario.id,
    replication: sim.replication,
    seed: sim.seed,
    measureDays: (to - from) / 1440,
    fleet: { drones: sim.vehicles.filter((v) => v.mode === 'drone').length, vans: sim.vehicles.filter((v) => v.mode === 'ground').length },
    appts: {
      scheduled: scheduled.length,
      cancelled: appts.length - scheduled.length,
      fulfilled: fulfilled.length,
      fulfilledOnTime: fulfilled.filter((a) => (a.waitMin ?? 0) < 0.5).length,
      unfulfilled: scheduled.filter((a) => a.status === 'unfulfilled').length,
      waits: fulfilled.map((a) => a.waitMin ?? 0),
      unfulfilledReasons,
    },
    deliveries: {
      delivered: delivered.length,
      onTime: delivered.filter((d) => d.arrivedAt! <= d.latest + 1e-6).length,
      leadTimes: delivered.map((d) => d.arrivedAt! - (d.loadAt ?? d.arrivedAt!)),
      latenessPositive: delivered.map((d) => Math.max(0, d.arrivedAt! - d.latest)),
      contingency: delivered.filter((d) => d.missionId !== undefined && missions.get(d.missionId)?.contingency).length,
    },
    inventory: {
      centerUnitMin: sim.inventory.centerUnitMin,
      hospitalUnitMin: sim.inventory.hospitalUnitMin,
      transfused,
      expiredCenter,
      expiredHospital,
      discarded,
      issuedOther,
      releasedReserved: sim.releasedReserved,
      returnsAccepted: sim.returnsAccepted,
      returnsDiscarded: sim.returnsDiscarded,
      hospitalDwellMin: dwell,
      backgroundUnmet: sim.backgroundUnmet,
    },
    activity: structuredClone(sim.activity),
    reasons: { ...sim.reasonCounts },
    conservation: { balanced: cons.balanced, created: cons.created, sum: cons.sum, locationErrors: cons.locationErrors },
  };
}
