// Live counters read directly from the running simulation state.

import type { Simulation } from '../engine/sim/simulation';

export interface LiveStats {
  apptsDue: number;
  fulfilled: number;
  onTime: number;
  unfulfilled: number;
  cancelled: number;
  upcoming: number;
  activeMissions: number;
  missionsDone: number;
  deliveriesLate: number;
  delivered: number;
  centerAvailable: number;
  hospitalStock: number;
  inTransit: number;
  expired: number;
  transfused: number;
  contingency: number;
}

export function liveStats(sim: Simulation): LiveStats {
  const s: LiveStats = {
    apptsDue: 0,
    fulfilled: 0,
    onTime: 0,
    unfulfilled: 0,
    cancelled: 0,
    upcoming: 0,
    activeMissions: 0,
    missionsDone: 0,
    deliveriesLate: 0,
    delivered: 0,
    centerAvailable: 0,
    hospitalStock: 0,
    inTransit: 0,
    expired: 0,
    transfused: 0,
    contingency: 0,
  };
  for (const a of sim.appts.values()) {
    if (a.status === 'cancelled') s.cancelled++;
    else if (a.status === 'fulfilled') {
      s.fulfilled++;
      if ((a.waitMin ?? 0) <= 0.5) s.onTime++;
    } else if (a.status === 'unfulfilled') s.unfulfilled++;
    else if (a.time > sim.now) s.upcoming++;
  }
  s.apptsDue = s.fulfilled + s.unfulfilled;
  for (const m of sim.missions.values()) {
    if (m.status === 'active') s.activeMissions++;
    else if (m.status === 'done') s.missionsDone++;
  }
  for (const d of sim.deliveries.values()) {
    if (d.status !== 'delivered') continue;
    s.delivered++;
    if (d.arrivedAt !== undefined && d.arrivedAt > d.latest + 1e-6) s.deliveriesLate++;
    if (d.forceGround) s.contingency++;
  }
  for (const u of sim.inventory.units.values()) {
    if (u.status === 'available') s.centerAvailable++;
    else if (u.status === 'at-hospital' || u.status === 'allocated') s.hospitalStock++;
    else if (u.status === 'in-transit') s.inTransit++;
    else if (u.status === 'expired') s.expired++;
    else if (u.status === 'transfused') s.transfused++;
  }
  return s;
}
