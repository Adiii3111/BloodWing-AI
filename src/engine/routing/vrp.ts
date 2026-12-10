// Capacitated vehicle routing with time windows (CVRPTW) for blood deliveries, with the
// extra constraints of perishable, drone-borne cargo: payload, battery energy and reserve,
// return-to-base, cold-chain hold time, operating hours, weather and restricted airspace.
//
// Methods
//   exact     For n ≤ exactLimit stops: enumerate every feasible route (depth-first over
//             sequences, pruned when a prefix is infeasible), keep the shortest sequence for
//             each subset, then solve the set-partitioning problem with at most K routes by
//             dynamic programming over subsets. The result is optimal for the stated
//             objective among routes that depart as late as their time windows allow.
//   heuristic Clarke–Wright savings construction, then local search (intra-route 2-opt,
//             inter-route relocate and swap) until no improving move remains. Best found,
//             not proven optimal.
//   direct    One route per stop (no consolidation): the JIT-direct baseline.
//
// Departure timing is just-in-time: each route leaves as late as possible while every stop
// is reached by its latest arrival time, computed with planning (inflated) travel times.

import type { ModelParams } from '../domain/params';
import { droneUnitCapacity } from '../domain/params';
import type { InfeasibleReason, Mode } from '../domain/types';
import type { TravelModel } from './travel';

export interface RouteStop {
  siteIdx: number;
  units: number;
  /** Earliest acceptable arrival. */
  earliest: number;
  /** Latest acceptable arrival (required hospital receipt time). */
  latest: number;
  /** Time the units are packed and ready to load at the regional center. */
  ready: number;
  /** Ids of the deliveries this stop serves. */
  refs: number[];
  /** Must be served in this planning epoch (it cannot safely wait for the next one). */
  mustGo: boolean;
}

export type Method = 'exact' | 'heuristic' | 'direct';

export interface RoutingInput {
  mode: Mode;
  stops: RouteStop[];
  /** Availability times of the vehicles that may be used, one per vehicle. */
  vehicleAvailable: number[];
  now: number;
  travel: TravelModel;
  params: ModelParams;
  method?: 'auto' | Method;
  exactLimit?: number;
  /** Late recovery: dispatch as soon as possible and ignore latest-arrival limits. */
  ignoreDeadlines?: boolean;
  /** 'latest' (default): just-in-time departure. 'earliest': leave as soon as early-arrival limits allow. */
  timing?: 'latest' | 'earliest';
}

export interface Leg {
  from: number;
  to: number;
  km: number;
  depart: number;
  arrive: number;
  payloadUnits: number;
  payloadKg: number;
  energyWh: number;
}

export interface RoutePlan {
  seq: number[];
  feasible: boolean;
  reason?: InfeasibleReason;
  /** Departure from the regional center. */
  depart: number;
  /** Loading starts (vehicle must be at the center). Cold-chain clock starts here. */
  loadAt: number;
  arrivals: number[];
  legs: Leg[];
  km: number;
  energyWh: number;
  returnAt: number;
  /** When the vehicle can start its next mission (after turnaround and charging). */
  readyAt: number;
  units: number;
  batteryEndPct: number;
  coldChainMin: number;
  vehicle?: number;
}

export interface Solution {
  routes: RoutePlan[];
  unserved: { stop: number; reason: InfeasibleReason }[];
  method: Method;
  optimal: boolean;
  objective: number;
  routesEvaluated: number;
  runtimeMs: number;
  note: string;
}

const MISSION_PENALTY_KM = 0.25;
const MUST_GO_PENALTY = 1e6;
const MAX_EXACT_EVALUATIONS = 250_000;

export function capacityUnits(mode: Mode, params: ModelParams): number {
  return mode === 'drone' ? droneUnitCapacity(params.drone) : params.ground.capacityUnits;
}

export function routeCost(r: RoutePlan): number {
  return r.km + MISSION_PENALTY_KM;
}

function infeasible(seq: number[], reason: InfeasibleReason, units = 0): RoutePlan {
  return {
    seq,
    feasible: false,
    reason,
    depart: NaN,
    loadAt: NaN,
    arrivals: [],
    legs: [],
    km: Infinity,
    energyWh: Infinity,
    returnAt: NaN,
    readyAt: NaN,
    units,
    batteryEndPct: NaN,
    coldChainMin: NaN,
  };
}

/** Evaluate one stop sequence: timing, payload, energy and every feasibility rule. */
export function evaluateRoute(seq: number[], input: RoutingInput, vehicleAvailableAt?: number): RoutePlan {
  const { travel, params, mode, stops } = input;
  const drone = mode === 'drone';
  const dp = params.drone;
  const units = seq.reduce((s, i) => s + stops[i].units, 0);
  if (seq.length === 0) return infeasible(seq, 'no-vehicle');
  if (units > capacityUnits(mode, params)) return infeasible(seq, 'payload', units);

  const center = travel.centerIdx;
  const home = drone ? travel.baseIdx : center;
  const positioning = drone && !travel.baseIsCenter();
  if (drone) {
    for (const i of seq) if (travel.facilities[stops[i].siteIdx].droneReceiving === false) return infeasible(seq, 'drone-receiving', units);
    const sites = [center, ...seq.map((i) => stops[i].siteIdx), home];
    for (let k = 1; k < sites.length; k++) if (!Number.isFinite(travel.droneKm(sites[k - 1], sites[k]))) return infeasible(seq, 'airspace', units);
    if (positioning && !Number.isFinite(travel.droneKm(home, center))) return infeasible(seq, 'airspace', units);
  }

  const loading = params.center.loadingMin;
  const unload = drone ? dp.unloadMin : params.ground.unloadMin;
  const avail = vehicleAvailableAt ?? input.now;
  const posMin = positioning ? travel.droneMin(home, center, avail, true) : 0;
  const ready = Math.max(...seq.map((i) => stops[i].ready));
  const d0 = Math.max(input.now + loading, ready + loading, avail + posMin + loading);

  const legTime = (a: number, b: number, t: number) => (drone ? travel.droneMin(a, b, t, true) : travel.groundMin(a, b, t, true));

  const simulate = (dep: number) => {
    let t = dep;
    let prev = center;
    let load = units;
    const arrivals: number[] = [];
    const legs: Leg[] = [];
    let energy = 0;
    let km = 0;
    for (const i of seq) {
      const s = stops[i];
      const lt = legTime(prev, s.siteIdx, t);
      const payloadKg = drone ? dp.packagingKg + load * dp.unitWeightKg : 0;
      const e = drone ? travel.droneLegWh(prev, s.siteIdx, payloadKg, t) : 0;
      const legKm = drone ? travel.droneKm(prev, s.siteIdx) : travel.groundKm[prev][s.siteIdx];
      const arr = t + lt;
      legs.push({ from: prev, to: s.siteIdx, km: legKm, depart: t, arrive: arr, payloadUnits: load, payloadKg, energyWh: e });
      arrivals.push(arr);
      energy += e;
      km += legKm;
      t = (!drone && arr < s.earliest ? s.earliest : arr) + unload;
      load -= s.units;
      prev = s.siteIdx;
    }
    const lt = legTime(prev, home, t);
    const payloadKg = drone ? dp.packagingKg : 0;
    const e = drone ? travel.droneLegWh(prev, home, payloadKg, t) : 0;
    const legKm = drone ? travel.droneKm(prev, home) : travel.groundKm[prev][home];
    legs.push({ from: prev, to: home, km: legKm, depart: t, arrive: t + lt, payloadUnits: 0, payloadKg, energyWh: e });
    energy += e;
    km += legKm;
    if (positioning) {
      const pe = travel.droneLegWh(home, center, 0, dep - loading - posMin);
      energy += pe;
      km += travel.droneKm(home, center);
    }
    return { arrivals, legs, energy, km, returnAt: t + lt };
  };

  const meetsLatest = (r: ReturnType<typeof simulate>) => input.ignoreDeadlines || r.arrivals.every((a, k) => a <= stops[seq[k]].latest + 1e-6);

  let r0 = simulate(d0);
  if (!meetsLatest(r0)) return infeasible(seq, 'deadline', units);

  // Latest departure that still meets every latest-arrival time (just-in-time dispatch).
  let dep = d0;
  if (input.timing === 'earliest' && !input.ignoreDeadlines) {
    // Work-ahead: leave as early as possible without reaching any stop before its earliest time.
    const shift = Math.max(0, ...r0.arrivals.map((a, k) => stops[seq[k]].earliest - a));
    const cand = d0 + shift;
    const rc = simulate(cand);
    dep = meetsLatest(rc) ? cand : d0;
  } else if (!input.ignoreDeadlines) {
    const slack = Math.min(...r0.arrivals.map((a, k) => stops[seq[k]].latest - a));
    let lo = d0;
    let hi = d0 + Math.max(0, slack) + 30;
    if (meetsLatest(simulate(hi))) lo = hi;
    else {
      for (let it = 0; it < 16 && hi - lo > 0.5; it++) {
        const mid = (lo + hi) / 2;
        if (meetsLatest(simulate(mid))) lo = mid;
        else hi = mid;
      }
    }
    dep = lo;
  }

  if (drone) {
    // Operating hours: departure and return must fall inside the daily window.
    const day = Math.floor((dep - loading) / 1440);
    const winStart = day * 1440 + dp.opStartHour * 60;
    const winEnd = day * 1440 + dp.opEndHour * 60;
    let r = simulate(dep);
    if (dep - loading < winStart || r.returnAt > winEnd) {
      const duration = r.returnAt - dep;
      const latestStart = Math.min(dep, winEnd - duration);
      const candidate = Math.max(d0, winStart + loading);
      if (latestStart + 1e-6 >= candidate) {
        dep = latestStart;
        r = simulate(dep);
        if (dep - loading < winStart - 1e-6 || r.returnAt > winEnd + 1e-6 || !meetsLatest(r)) return infeasible(seq, 'operating-hours', units);
      } else return infeasible(seq, 'operating-hours', units);
    }
  }

  r0 = simulate(dep);
  const loadAt = dep - loading;
  if (drone) {
    for (let k = 0; k < seq.length; k++) if (r0.arrivals[k] < stops[seq[k]].earliest - 1e-6) return infeasible(seq, 'time-window', units);
    if (input.travel.weather?.severeDuring(loadAt, r0.returnAt)) return infeasible(seq, 'weather', units);
  }
  const lastArrival = r0.arrivals[r0.arrivals.length - 1];
  const coldChain = lastArrival - loadAt;
  if (coldChain > (drone ? dp.coldChainMin : params.ground.coldChainMin)) return infeasible(seq, 'cold-chain', units);
  let readyAt = r0.returnAt + 5;
  let batteryEndPct = NaN;
  if (drone) {
    const usable = dp.batteryWh * (1 - dp.reservePct / 100);
    if (r0.energy > usable + 1e-9) return infeasible(seq, 'energy', units);
    batteryEndPct = 100 * (1 - r0.energy / dp.batteryWh);
    readyAt = r0.returnAt + dp.turnaroundMin + (r0.energy / (dp.chargeKw * 1000)) * 60;
  }
  return {
    seq,
    feasible: true,
    depart: dep,
    loadAt,
    arrivals: r0.arrivals,
    legs: r0.legs,
    km: r0.km,
    energyWh: r0.energy,
    returnAt: r0.returnAt,
    readyAt,
    units,
    batteryEndPct,
    coldChainMin: coldChain,
  };
}

function bitCount(m: number): number {
  let c = 0;
  while (m) {
    m &= m - 1;
    c++;
  }
  return c;
}

/** Penalty for leaving a stop unserved in this epoch. */
function unservedPenalty(stop: RouteStop, singleton: RoutePlan): number {
  if (stop.mustGo) return MUST_GO_PENALTY * Math.max(1, stop.units);
  // An optional stop can wait; it is worth including only if that is cheaper than its own trip later.
  return singleton.feasible ? routeCost(singleton) : 0;
}

export function solveRouting(input: RoutingInput): Solution {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const n = input.stops.length;
  const K = input.vehicleAvailable.length;
  const limit = input.exactLimit ?? 7;
  let method: Method = input.method && input.method !== 'auto' ? input.method : n <= limit ? 'exact' : 'heuristic';
  if (method === 'exact' && n > Math.max(limit, 12)) method = 'heuristic';
  const avail = K > 0 ? Math.min(...input.vehicleAvailable) : input.now;
  let evaluated = 0;
  const evalRoute = (seq: number[]) => {
    evaluated++;
    return evaluateRoute(seq, input, avail);
  };

  if (n === 0) return { routes: [], unserved: [], method, optimal: true, objective: 0, routesEvaluated: 0, runtimeMs: 0, note: 'No deliveries to plan.' };

  const singles = input.stops.map((_, i) => evalRoute([i]));
  let note = '';
  let result: Omit<Solution, 'runtimeMs' | 'routesEvaluated'> | null = null;

  if (method === 'exact') {
    const best = new Map<number, RoutePlan>();
    let aborted = false;
    const dfs = (seq: number[], mask: number) => {
      if (aborted) return;
      for (let j = 0; j < n; j++) {
        if (mask & (1 << j)) continue;
        const next = [...seq, j];
        const m = mask | (1 << j);
        const plan = next.length === 1 ? singles[j] : evalRoute(next);
        if (evaluated > MAX_EXACT_EVALUATIONS) {
          aborted = true;
          return;
        }
        if (!plan.feasible) continue;
        const cur = best.get(m);
        if (!cur || routeCost(plan) < routeCost(cur) - 1e-9) best.set(m, plan);
        dfs(next, m);
      }
    };
    dfs([], 0);
    if (aborted) {
      method = 'heuristic';
      note = `Exact enumeration exceeded ${MAX_EXACT_EVALUATIONS.toLocaleString()} route evaluations; fell back to the heuristic. `;
    } else {
      result = setPartition(input, best, singles, K);
    }
  }

  if (!result && method === 'heuristic') result = heuristic(input, singles, K, evalRoute);
  if (!result) result = direct(input, singles, K);

  const sol = assignVehicles({ ...result, routesEvaluated: evaluated, runtimeMs: 0, note: note + result.note }, input);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  sol.runtimeMs = t1 - t0;
  return sol;
}

function setPartition(input: RoutingInput, best: Map<number, RoutePlan>, singles: RoutePlan[], K: number): Omit<Solution, 'runtimeMs' | 'routesEvaluated'> {
  const n = input.stops.length;
  const full = (1 << n) - 1;
  const penalty = input.stops.map((s, i) => unservedPenalty(s, singles[i]));
  const penOf = (mask: number) => {
    let p = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) p += penalty[i];
    return p;
  };
  // f[k][mask]: minimum cost to cover exactly `mask` with k routes.
  const kMax = Math.min(K, n);
  const f: Float64Array[] = [];
  const choice: Int32Array[] = [];
  for (let k = 0; k <= kMax; k++) {
    f.push(new Float64Array(full + 1).fill(Infinity));
    choice.push(new Int32Array(full + 1).fill(-1));
  }
  f[0][0] = 0;
  const routeMasks = [...best.keys()];
  for (let k = 1; k <= kMax; k++) {
    for (let mask = 1; mask <= full; mask++) {
      if (bitCount(mask) < k) continue;
      const low = mask & -mask;
      let bestVal = Infinity;
      let bestR = -1;
      for (const rm of routeMasks) {
        if (!(rm & low) || (rm & mask) !== rm) continue;
        const prev = f[k - 1][mask ^ rm];
        if (prev === Infinity) continue;
        const v = prev + routeCost(best.get(rm)!);
        if (v < bestVal) {
          bestVal = v;
          bestR = rm;
        }
      }
      f[k][mask] = bestVal;
      choice[k][mask] = bestR;
    }
  }
  let bestTotal = Infinity;
  let bestK = 0;
  let bestMask = 0;
  for (let k = 0; k <= kMax; k++) {
    for (let mask = 0; mask <= full; mask++) {
      if (f[k][mask] === Infinity) continue;
      const total = f[k][mask] + penOf(full ^ mask);
      if (total < bestTotal - 1e-9 || (Math.abs(total - bestTotal) < 1e-9 && k < bestK)) {
        bestTotal = total;
        bestK = k;
        bestMask = mask;
      }
    }
  }
  const routes: RoutePlan[] = [];
  let mask = bestMask;
  for (let k = bestK; k > 0; k--) {
    const rm = choice[k][mask];
    routes.push(best.get(rm)!);
    mask ^= rm;
  }
  const unserved: Solution['unserved'] = [];
  for (let i = 0; i < n; i++) {
    if (bestMask & (1 << i)) continue;
    unserved.push({ stop: i, reason: singles[i].feasible ? 'no-vehicle' : singles[i].reason! });
  }
  return {
    routes,
    unserved,
    method: 'exact',
    optimal: true,
    objective: bestTotal,
    note: `Exact: ${best.size} feasible routes enumerated; set partition with at most ${K} routes solved to optimality.`,
  };
}

function heuristic(
  input: RoutingInput,
  singles: RoutePlan[],
  K: number,
  evalRoute: (seq: number[]) => RoutePlan,
): Omit<Solution, 'runtimeMs' | 'routesEvaluated'> {
  const { stops, travel, mode } = input;
  const n = stops.length;
  const distKm = (a: number, b: number) => (mode === 'drone' ? travel.droneKm(a, b) : travel.groundKm[a][b]);
  const c = travel.centerIdx;
  let routes: RoutePlan[] = [];
  const unserved: Solution['unserved'] = [];
  const routeOf = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    if (singles[i].feasible) {
      routeOf.set(i, routes.length);
      routes.push(singles[i]);
    } else unserved.push({ stop: i, reason: singles[i].reason! });
  }
  // Clarke–Wright savings.
  const savings: [number, number, number][] = [];
  for (const i of routeOf.keys())
    for (const j of routeOf.keys()) {
      if (j <= i) continue;
      const s = distKm(c, stops[i].siteIdx) + distKm(c, stops[j].siteIdx) - distKm(stops[i].siteIdx, stops[j].siteIdx);
      if (s > -1e-9) savings.push([s, i, j]);
    }
  savings.sort((a, b) => b[0] - a[0]);
  for (const [, i, j] of savings) {
    const ri = routeOf.get(i)!;
    const rj = routeOf.get(j)!;
    if (ri === rj) continue;
    const A = routes[ri].seq;
    const B = routes[rj].seq;
    const options: number[][] = [];
    if (A[A.length - 1] === i && B[0] === j) options.push([...A, ...B]);
    if (B[B.length - 1] === j && A[0] === i) options.push([...B, ...A]);
    if (A[A.length - 1] === i && B[B.length - 1] === j) options.push([...A, ...[...B].reverse()]);
    if (A[0] === i && B[0] === j) options.push([...[...A].reverse(), ...B]);
    let bestPlan: RoutePlan | null = null;
    for (const seq of options) {
      const p = evalRoute(seq);
      if (p.feasible && routeCost(p) < routeCost(routes[ri]) + routeCost(routes[rj]) - 1e-9 && (!bestPlan || routeCost(p) < routeCost(bestPlan))) bestPlan = p;
    }
    if (bestPlan) {
      routes[ri] = bestPlan;
      routes[rj] = { ...routes[rj], seq: [] };
      for (const s of bestPlan.seq) routeOf.set(s, ri);
    }
  }
  routes = routes.filter((r) => r.seq.length > 0);

  // Local search.
  const total = (rs: RoutePlan[]) => rs.reduce((s, r) => s + routeCost(r), 0);
  let improved = true;
  let rounds = 0;
  while (improved && rounds < 30) {
    improved = false;
    rounds++;
    // Intra-route 2-opt.
    for (let r = 0; r < routes.length; r++) {
      const seq = routes[r].seq;
      for (let a = 0; a < seq.length - 1 && !improved; a++)
        for (let b = a + 1; b < seq.length && !improved; b++) {
          const cand = [...seq.slice(0, a), ...seq.slice(a, b + 1).reverse(), ...seq.slice(b + 1)];
          const p = evalRoute(cand);
          if (p.feasible && routeCost(p) < routeCost(routes[r]) - 1e-9) {
            routes[r] = p;
            improved = true;
          }
        }
    }
    // Inter-route relocate (including emptying a route).
    for (let r1 = 0; r1 < routes.length && !improved; r1++)
      for (let pos = 0; pos < routes[r1].seq.length && !improved; pos++) {
        const s = routes[r1].seq[pos];
        const rest = routes[r1].seq.filter((_, k) => k !== pos);
        const restPlan = rest.length ? evalRoute(rest) : null;
        if (restPlan && !restPlan.feasible) continue;
        for (let r2 = 0; r2 < routes.length && !improved; r2++) {
          if (r2 === r1) continue;
          for (let ins = 0; ins <= routes[r2].seq.length && !improved; ins++) {
            const cand = [...routes[r2].seq.slice(0, ins), s, ...routes[r2].seq.slice(ins)];
            const p = evalRoute(cand);
            if (!p.feasible) continue;
            const before = routeCost(routes[r1]) + routeCost(routes[r2]);
            const after = (restPlan ? routeCost(restPlan) : 0) + routeCost(p);
            if (after < before - 1e-9) {
              routes[r2] = p;
              if (restPlan) routes[r1] = restPlan;
              else routes.splice(r1, 1);
              improved = true;
            }
          }
        }
      }
    // Inter-route swap.
    for (let r1 = 0; r1 < routes.length && !improved; r1++)
      for (let r2 = r1 + 1; r2 < routes.length && !improved; r2++)
        for (let a = 0; a < routes[r1].seq.length && !improved; a++)
          for (let b = 0; b < routes[r2].seq.length && !improved; b++) {
            const s1 = [...routes[r1].seq];
            const s2 = [...routes[r2].seq];
            [s1[a], s2[b]] = [s2[b], s1[a]];
            const p1 = evalRoute(s1);
            if (!p1.feasible) continue;
            const p2 = evalRoute(s2);
            if (!p2.feasible) continue;
            if (routeCost(p1) + routeCost(p2) < routeCost(routes[r1]) + routeCost(routes[r2]) - 1e-9) {
              routes[r1] = p1;
              routes[r2] = p2;
              improved = true;
            }
          }
  }

  const kept = limitFleet(routes, input, K, unserved);
  const penalty = unserved.reduce((s, u) => s + unservedPenalty(stops[u.stop], singles[u.stop]), 0);
  return {
    routes: kept,
    unserved,
    method: 'heuristic',
    optimal: false,
    objective: total(kept) + penalty,
    note: `Heuristic: Clarke–Wright savings + local search (${rounds} improvement rounds). Best found; optimality not established.`,
  };
}

function direct(input: RoutingInput, singles: RoutePlan[], K: number): Omit<Solution, 'runtimeMs' | 'routesEvaluated'> {
  const unserved: Solution['unserved'] = [];
  const routes: RoutePlan[] = [];
  singles.forEach((p, i) => (p.feasible ? routes.push(p) : unserved.push({ stop: i, reason: p.reason! })));
  const kept = limitFleet(routes, input, K, unserved);
  const penalty = unserved.reduce((s, u) => s + unservedPenalty(input.stops[u.stop], singles[u.stop]), 0);
  return {
    routes: kept,
    unserved,
    method: 'direct',
    optimal: false,
    objective: kept.reduce((s, r) => s + routeCost(r), 0) + penalty,
    note: 'Direct delivery: one route per stop, no consolidation.',
  };
}

/** Keep at most K routes: must-go units first, then the earliest departures. */
function limitFleet(routes: RoutePlan[], input: RoutingInput, K: number, unserved: Solution['unserved']): RoutePlan[] {
  if (routes.length <= K) return routes;
  const mustUnits = (r: RoutePlan) => r.seq.reduce((s, i) => s + (input.stops[i].mustGo ? input.stops[i].units : 0), 0);
  const ranked = [...routes].sort((a, b) => mustUnits(b) - mustUnits(a) || a.depart - b.depart);
  for (const r of ranked.slice(K)) for (const s of r.seq) unserved.push({ stop: s, reason: 'no-vehicle' });
  return ranked.slice(0, K);
}

/**
 * Give each route a vehicle, earliest-loading route first to the earliest-available vehicle.
 * A route is re-timed if its vehicle becomes available later than assumed; routes that
 * then become infeasible are reported unserved.
 */
function assignVehicles(sol: Solution, input: RoutingInput): Solution {
  const vehicles = input.vehicleAvailable.map((t, v) => ({ v, t })).sort((a, b) => a.t - b.t);
  const routes: RoutePlan[] = [];
  const order = [...sol.routes].sort((a, b) => a.loadAt - b.loadAt);
  for (const r of order) {
    const veh = vehicles.shift();
    if (!veh) {
      for (const s of r.seq) sol.unserved.push({ stop: s, reason: 'no-vehicle' });
      continue;
    }
    let plan = r;
    const assumed = Math.min(...input.vehicleAvailable);
    if (veh.t > assumed + 1e-6) plan = evaluateRoute(r.seq, input, veh.t);
    if (!plan.feasible) {
      for (const s of r.seq) sol.unserved.push({ stop: s, reason: plan.reason === 'deadline' ? 'no-vehicle' : plan.reason! });
      vehicles.unshift(veh);
      continue;
    }
    routes.push({ ...plan, vehicle: veh.v });
  }
  return { ...sol, routes };
}
