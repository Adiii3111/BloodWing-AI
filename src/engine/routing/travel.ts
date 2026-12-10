// Travel-time, distance, energy and weather model shared by the optimizer and the simulator.

import { avoidZonesPath, haversineKm, type LatLon } from '../core/geo';
import { Rng } from '../core/rng';
import type { ModelParams } from '../domain/params';
import type { Facility, Network } from '../domain/types';

export type WeatherState = 'clear' | 'marginal' | 'severe';

export interface WeatherEpisode {
  start: number;
  end: number;
}

/** Weather over the horizon: marginal days plus severe episodes during which drones are grounded. */
export class WeatherModel {
  readonly marginalDays: Set<number>;
  readonly episodes: WeatherEpisode[];
  constructor(params: ModelParams, seed: number, replication: number, days: number) {
    const rng = Rng.stream(seed, replication, 'weather');
    const w = params.weather;
    this.marginalDays = new Set();
    this.episodes = [];
    for (let day = 0; day < days + 2; day++) {
      if (rng.bernoulli(w.marginalDayProb)) this.marginalDays.add(day);
      if (rng.bernoulli(w.severeEpisodeProbPerDay)) {
        const start = day * 1440 + rng.uniform(0, 1440);
        const len = rng.uniform(Math.min(w.severeMinHours, w.severeMaxHours), Math.max(w.severeMinHours, w.severeMaxHours)) * 60;
        this.episodes.push({ start, end: start + len });
      }
    }
  }
  stateAt(t: number): WeatherState {
    if (this.episodes.some((e) => t >= e.start && t < e.end)) return 'severe';
    return this.marginalDays.has(Math.floor(t / 1440)) ? 'marginal' : 'clear';
  }
  /** True if any severe episode overlaps [a, b]. */
  severeDuring(a: number, b: number): boolean {
    return this.episodes.some((e) => e.start < b && e.end > a);
  }
}

export interface LegInfo {
  km: number;
  path: LatLon[];
}

/**
 * Distances between facilities for each mode.
 * Ground: great-circle × circuity (no road network; drawn as estimated, not actual, roads).
 * Drone: shortest path around active restricted zones (hypothetical corridor).
 */
export class TravelModel {
  readonly facilities: Facility[];
  readonly index: Map<string, number>;
  readonly droneLegs: LegInfo[][];
  readonly groundKm: number[][];
  readonly centerIdx: number;
  readonly baseIdx: number;
  constructor(
    readonly network: Network,
    readonly params: ModelParams,
    readonly weather: WeatherModel | null,
  ) {
    this.facilities = network.facilities;
    this.index = new Map(this.facilities.map((f, i) => [f.id, i]));
    const zones = network.zones.filter((z) => z.active);
    const n = this.facilities.length;
    this.droneLegs = [];
    this.groundKm = [];
    for (let i = 0; i < n; i++) {
      this.droneLegs.push([]);
      this.groundKm.push([]);
      for (let j = 0; j < n; j++) {
        if (i === j) {
          this.droneLegs[i].push({ km: 0, path: [this.facilities[i]] });
          this.groundKm[i].push(0);
          continue;
        }
        if (j < i) {
          const back = this.droneLegs[j][i];
          this.droneLegs[i].push({ km: back.km, path: [...back.path].reverse() });
          this.groundKm[i].push(this.groundKm[j][i]);
          continue;
        }
        const r = avoidZonesPath(this.facilities[i], this.facilities[j], zones);
        this.droneLegs[i].push({ km: r.feasible ? r.km : Infinity, path: r.path });
        this.groundKm[i].push(haversineKm(this.facilities[i], this.facilities[j]) * params.ground.circuity);
      }
    }
    this.centerIdx = this.facilities.findIndex((f) => f.kind === 'center');
    const b = this.facilities.findIndex((f) => f.kind === 'droneBase');
    this.baseIdx = b >= 0 ? b : this.centerIdx;
  }

  idx(id: string): number {
    const i = this.index.get(id);
    if (i === undefined) throw new Error(`Unknown facility ${id}`);
    return i;
  }

  /** Ground speed (km/h) at time t: free flow, slowed in weekday peaks, scaled by traffic severity. */
  groundSpeedKmh(t: number): number {
    const g = this.params.ground;
    const day = Math.floor(t / 1440);
    const weekday = ((day % 7) + 7) % 7;
    const h = (((t % 1440) + 1440) % 1440) / 60;
    let peak = 0;
    if (weekday < 5) {
      // Trapezoids: ramp 30 min each side around 07:00–09:30 and 16:00–18:30.
      const tri = (a: number, b: number) => Math.max(0, Math.min(1, (h - (a - 0.5)) / 0.5, (b + 0.5 - h) / 0.5));
      peak = Math.max(tri(7, 9.5), tri(16, 18.5));
    }
    const slow = (1 - g.peakFactor) * g.trafficScale * peak;
    return g.freeFlowKmh * Math.max(0.15, 1 - slow);
  }

  /** Planned or nominal ground travel time (min) from i to j departing at t. */
  groundMin(i: number, j: number, t: number, planning: boolean): number {
    if (i === j) return 0;
    const base = (this.groundKm[i][j] / this.groundSpeedKmh(t)) * 60;
    return planning ? base * this.params.jit.planningTravelFactor : base;
  }

  droneSpeedFactor(t: number): number {
    return this.weather?.stateAt(t) === 'marginal' ? this.params.weather.marginalSpeedFactor : 1;
  }

  droneEnergyFactor(t: number): number {
    return this.weather?.stateAt(t) === 'marginal' ? this.params.weather.marginalEnergyFactor : 1;
  }

  droneKm(i: number, j: number): number {
    return this.droneLegs[i][j].km;
  }

  /** Planned or nominal drone leg time (min), including one take-off and one landing. */
  droneMin(i: number, j: number, t: number, planning: boolean): number {
    if (i === j) return 0;
    const d = this.params.drone;
    const km = this.droneKm(i, j);
    if (!Number.isFinite(km)) return Infinity;
    const base = (km / (d.cruiseKmh * this.droneSpeedFactor(t))) * 60 + d.takeoffLandingMin;
    return planning ? base * Math.min(this.params.jit.planningTravelFactor, 1 + 3 * d.travelNoiseSigma) : base;
  }

  /** Energy (Wh) for a drone leg carrying payloadKg, including one take-off/landing. */
  droneLegWh(i: number, j: number, payloadKg: number, t: number): number {
    if (i === j) return 0;
    const d = this.params.drone;
    return (d.whPerKmEmpty + d.whPerKmPerKg * payloadKg) * this.droneKm(i, j) * this.droneEnergyFactor(t) + d.takeoffLandingWh;
  }

  /** Base and center closer than 100 m are treated as one site (no positioning flight). */
  baseIsCenter(): boolean {
    return this.baseIdx === this.centerIdx || haversineKm(this.facilities[this.baseIdx], this.facilities[this.centerIdx]) < 0.1;
  }
}
