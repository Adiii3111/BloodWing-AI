// Discrete-event simulation of scheduled-transfusion blood logistics.
//
// One Simulation instance is one replication of one scenario. Events are processed in time
// order from a priority queue; the UI advances the clock with runUntil() and reads state, so
// every animation reflects actual model state. Random inputs come from named streams, so
// scenarios run with the same seed and replication share demand, supply, perturbations and
// weather (common random numbers).

import { Rng } from '../core/rng';
import { alongPath, type LatLon } from '../core/geo';
import type { ModelParams } from '../domain/params';
import { droneUnitCapacity } from '../domain/params';
import { hospitalsOf } from '../domain/network';
import { poissonQuantile } from '../core/stats';
import type {
  Appointment,
  BloodGroup,
  InfeasibleReason,
  Mode,
  Network,
  Perturbation,
  Profile,
  ScenarioDef,
  UnitStatus,
} from '../domain/types';
import { BLOOD_GROUPS, PROFILES } from '../domain/types';
import { TravelModel, WeatherModel } from '../routing/travel';
import { evaluateRoute, solveRouting, type RoutePlan, type RouteStop } from '../routing/vrp';
import { generateDemand, type Demand } from './demand';
import { Inventory, requirementFor, type UnitRequirement } from './inventory';
import { deliveryWindow, plannedDirectTravel } from './jit';

export interface SimConfig {
  params: ModelParams;
  network: Network;
  scenario: ScenarioDef;
  seed: number;
  replication: number;
  /** Precomputed demand (shared across scenarios); generated from the seed when omitted. */
  demand?: Demand;
  /** Researcher interventions (extra appointments and perturbations). */
  manualAppointments?: Appointment[];
  manualPerturbations?: Perturbation[];
  recordEvents?: boolean;
}

export type DeliveryKind = 'jit' | 'replenishment' | 'expedite';
export type DeliveryStatus = 'pending' | 'assigned' | 'in-transit' | 'delivered' | 'cancelled';

export interface Delivery {
  id: number;
  kind: DeliveryKind;
  hospitalId: string;
  siteIdx: number;
  unitIds: number[];
  apptId?: number;
  earliest: number;
  latest: number;
  ready: number;
  createdAt: number;
  status: DeliveryStatus;
  mode?: Mode;
  missionId?: number;
  loadAt?: number;
  arrivedAt?: number;
  receivedAt?: number;
  /** Must use ground transport (drone infeasible) — a contingency delivery. */
  forceGround?: boolean;
  /** Deadline can no longer be met; dispatched as soon as possible. */
  late?: boolean;
  lastReason?: InfeasibleReason;
  /** Hospital-stock key for replenishment deliveries. */
  stockKey?: string;
}

export interface MissionStop {
  siteIdx: number;
  deliveryIds: number[];
  plannedArrival: number;
  actualArrival?: number;
}

export interface Mission {
  id: number;
  vehicleId: number;
  mode: Mode;
  kind: DeliveryKind | 'mixed';
  plan: RoutePlan;
  stops: MissionStop[];
  status: 'planned' | 'active' | 'done' | 'aborted';
  loadAt: number;
  departAt: number;
  /** Realized timeline of legs. */
  legs: { from: number; to: number; depart: number; arrive: number; km: number; path: LatLon[]; payloadUnits: number; energyWh: number }[];
  returnAt: number;
  readyAt: number;
  energyWh: number;
  km: number;
  units: number;
  contingency: boolean;
  late: boolean;
  abortReason?: InfeasibleReason;
  method: string;
  directKm: number;
}

export interface Vehicle {
  id: number;
  mode: Mode;
  label: string;
  role: 'primary' | 'contingency';
  status: 'idle' | 'mission' | 'charging' | 'repair';
  availableAt: number;
  missionId?: number;
  busyMin: number;
  chargeMin: number;
}

export interface SimLogEntry {
  t: number;
  kind: string;
  severity: 'info' | 'warn' | 'alert';
  text: string;
  ref?: string;
}

export interface SeriesPoint {
  t: number;
  centerAvailable: number;
  centerReserved: number;
  hospitalStock: number;
  inTransit: number;
  expiredCum: number;
  transfusedCum: number;
  activeMissions: number;
}

type EventType =
  | 'day'
  | 'hour'
  | 'confirm'
  | 'retryReserve'
  | 'plan'
  | 'depart'
  | 'arrive'
  | 'missionEnd'
  | 'received'
  | 'prepStart'
  | 'transfuse'
  | 'waitTimeout'
  | 'perturb'
  | 'review'
  | 'repaired';

interface SimEvent {
  t: number;
  seq: number;
  type: EventType;
  a?: number;
  b?: number;
  v?: number;
  p?: Perturbation;
}

/** Binary min-heap keyed on (t, seq). */
class EventQueue {
  private h: SimEvent[] = [];
  get size() {
    return this.h.length;
  }
  peek(): SimEvent | undefined {
    return this.h[0];
  }
  push(e: SimEvent) {
    const h = this.h;
    h.push(e);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (less(h[i], h[p])) {
        [h[i], h[p]] = [h[p], h[i]];
        i = p;
      } else break;
    }
  }
  pop(): SimEvent | undefined {
    const h = this.h;
    if (h.length === 0) return undefined;
    const top = h[0];
    const last = h.pop()!;
    if (h.length > 0) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < h.length && less(h[l], h[m])) m = l;
        if (r < h.length && less(h[r], h[m])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]];
        i = m;
      }
    }
    return top;
  }
}
const less = (x: SimEvent, y: SimEvent) => x.t < y.t || (x.t === y.t && x.seq < y.seq);

export interface Activity {
  missions: Record<Mode, number>;
  contingencyMissions: number;
  lateMissions: number;
  abortedMissions: number;
  km: Record<Mode, number>;
  emptyReturnKm: Record<Mode, number>;
  directKm: Record<Mode, number>;
  motionMin: Record<Mode, number>;
  busyMin: Record<Mode, number>;
  stops: Record<Mode, number>;
  unitsCarried: Record<Mode, number>;
  droneEnergyWh: number;
  droneChargeMin: number;
  fuelL: number;
  shipments: Record<Mode, number>;
  missionEnergyPctSum: number;
}

export class Simulation {
  readonly params: ModelParams;
  readonly network: Network;
  readonly scenario: ScenarioDef;
  readonly seed: number;
  readonly replication: number;
  readonly travel: TravelModel;
  readonly weather: WeatherModel;
  readonly inventory: Inventory;
  readonly demand: Demand;
  readonly appts = new Map<number, Appointment>();
  readonly deliveries = new Map<number, Delivery>();
  readonly missions = new Map<number, Mission>();
  readonly vehicles: Vehicle[] = [];
  readonly log: SimLogEntry[] = [];
  readonly series: SeriesPoint[] = [];
  readonly reasonCounts: Partial<Record<InfeasibleReason, number>> = {};
  readonly activity: Activity;
  readonly horizon: number;
  readonly measureFrom: number;
  readonly endTime: number;
  now = 0;
  private q = new EventQueue();
  private seq = 0;
  private nextDelivery = 1;
  private nextMission = 1;
  private apptVersion = new Map<number, number>();
  private waiting = new Map<number, number>(); // apptId → wait start
  private stockTargets = new Map<string, Map<string, number>>();
  /** Strictest maximum unit age (days) among a hospital's patients for each stock key. */
  private stockMaxAge = new Map<string, Map<string, number>>();
  private rngSupply: Rng;
  private rngBackground: Rng;
  private rngTravel: Rng;
  private rngFailure: Rng;
  private rngHospital: Rng;
  private rngReturn: Rng;
  private recordEvents: boolean;
  /** Units reserved for an appointment and later released unused. */
  releasedReserved = 0;
  returnsAccepted = 0;
  returnsDiscarded = 0;
  backgroundUnmet = 0;
  manualLog: string[] = [];
  private loggedReason = new Set<string>();

  constructor(cfg: SimConfig) {
    this.params = cfg.params;
    this.network = cfg.network;
    this.scenario = cfg.scenario;
    this.seed = cfg.seed;
    this.replication = cfg.replication;
    this.recordEvents = cfg.recordEvents ?? false;
    const p = this.params;
    this.horizon = p.sim.horizonDays * 1440;
    this.measureFrom = Math.min(p.sim.warmupDays, p.sim.horizonDays - 1) * 1440;
    this.endTime = this.horizon + Math.max(12 * 60, p.hospital.maxPatientWaitMin + 60);
    this.weather = new WeatherModel(p, cfg.seed, cfg.replication, p.sim.horizonDays + 2);
    this.travel = new TravelModel(cfg.network, p, this.weather);
    this.inventory = new Inventory(p.compatibility.rule, this.measureFrom);
    this.rngSupply = Rng.stream(cfg.seed, cfg.replication, 'supply');
    this.rngBackground = Rng.stream(cfg.seed, cfg.replication, 'background');
    this.rngTravel = Rng.stream(cfg.seed, cfg.replication, `travel:${cfg.scenario.mode}`);
    this.rngFailure = Rng.stream(cfg.seed, cfg.replication, 'failures');
    this.rngHospital = Rng.stream(cfg.seed, cfg.replication, 'hospital');
    this.rngReturn = Rng.stream(cfg.seed, cfg.replication, 'returns');
    const zero = () => ({ drone: 0, ground: 0 });
    this.activity = {
      missions: zero(),
      contingencyMissions: 0,
      lateMissions: 0,
      abortedMissions: 0,
      km: zero(),
      emptyReturnKm: zero(),
      directKm: zero(),
      motionMin: zero(),
      busyMin: zero(),
      stops: zero(),
      unitsCarried: zero(),
      droneEnergyWh: 0,
      droneChargeMin: 0,
      fuelL: 0,
      shipments: zero(),
      missionEnergyPctSum: 0,
    };

    const base = cfg.demand ?? generateDemand(p, cfg.network, cfg.seed, cfg.replication);
    const appointments = [...base.appointments.map((a) => ({ ...a })), ...(cfg.manualAppointments ?? []).map((a) => ({ ...a }))];
    const perturbations = [...base.perturbations, ...(cfg.manualPerturbations ?? [])].sort((x, y) => x.at - y.at);
    this.demand = { patients: base.patients, appointments, perturbations };
    for (const a of appointments) this.appts.set(a.id, a);
    this.setup();
  }

  // ───────────────────────────── setup ─────────────────────────────

  private setup() {
    const p = this.params;
    const s = this.scenario;
    let vid = 1;
    const droneCount = s.mode === 'drone' ? p.drone.fleetSize : 0;
    const groundCount = s.mode === 'ground' ? p.ground.fleetSize : s.groundBackup === 'full' ? p.ground.fleetSize : s.groundBackup === 'contingency' ? p.ground.contingencyFleet : 0;
    for (let k = 0; k < droneCount; k++)
      this.vehicles.push({ id: vid++, mode: 'drone', label: `Drone ${String(k + 1).padStart(2, '0')}`, role: 'primary', status: 'idle', availableAt: 0, busyMin: 0, chargeMin: 0 });
    for (let k = 0; k < groundCount; k++)
      this.vehicles.push({
        id: vid++,
        mode: 'ground',
        label: `Van ${String(k + 1).padStart(2, '0')}`,
        role: s.mode === 'drone' ? 'contingency' : 'primary',
        status: 'idle',
        availableAt: 0,
        busyMin: 0,
        chargeMin: 0,
      });

    // Initial center stock with a spread of ages.
    const initial = Math.round(p.supply.initialStockDays * p.supply.dailyUnitsMean);
    for (let k = 0; k < initial; k++) {
      const ageDays = this.rngSupply.uniform(p.supply.ageAtReceiptMinDays, Math.min(p.supply.shelfLifeDays - 1, p.supply.ageAtReceiptMinDays + 3 * Math.max(1, p.supply.initialStockDays)));
      this.receiveUnit(-ageDays * 1440, 0);
    }

    if (s.strategy === 'replenishment') this.initReplenishment();

    for (let d = 0; d <= p.sim.horizonDays; d++) this.push({ t: d * 1440, type: 'day', a: d });
    for (let t = 60; t <= this.endTime; t += 60) this.push({ t, type: 'hour' });
    for (let t = 0; t <= this.endTime; t += p.sim.planningIntervalMin) this.push({ t, type: 'plan' });
    if (s.strategy === 'replenishment') for (let d = 0; d < p.sim.horizonDays; d++) this.push({ t: d * 1440 + p.replenishment.reviewHour * 60, type: 'review', a: d });

    for (const a of this.appts.values()) this.scheduleAppointment(a);
    for (const pt of this.demand.perturbations) this.push({ t: pt.at, type: 'perturb', p: pt });
    this.snapshot();
  }

  private receiveUnit(producedAt: number, now: number) {
    const p = this.params;
    const group = this.rngSupply.weighted(p.bloodGroupMix) as BloodGroup;
    const u = this.rngSupply.next();
    let profile: Profile = 'STD';
    let acc = 0;
    for (const pr of ['P1', 'P2', 'P3'] as const) {
      acc += p.profiles.supplyShare[pr];
      if (u < acc) {
        profile = pr;
        break;
      }
    }
    return this.inventory.receive(group, profile, producedAt, now, p.supply.shelfLifeDays);
  }

  private stockKey(group: BloodGroup, profile: Profile) {
    return `${group}|${profile}`;
  }

  private initReplenishment() {
    const p = this.params;
    for (const h of hospitalsOf(this.network)) {
      const rates = new Map<string, number>(); // appointments per day
      const unitRates = new Map<string, number>(); // units per day
      const maxAge = new Map<string, number>();
      const catAge = new Map(p.demand.categories.map((c) => [c.id, c.maxUnitAgeDays]));
      for (const pt of this.demand.patients.filter((x) => x.hospitalId === h.id)) {
        const key = this.stockKey(pt.group, pt.profile ?? 'STD');
        rates.set(key, (rates.get(key) ?? 0) + 1 / pt.intervalDays);
        unitRates.set(key, (unitRates.get(key) ?? 0) + pt.unitsTypical / pt.intervalDays);
        maxAge.set(key, Math.min(maxAge.get(key) ?? Infinity, catAge.get(pt.categoryId) ?? p.supply.shelfLifeDays));
      }
      this.stockMaxAge.set(h.id, maxAge);
      const targets = new Map<string, number>();
      // Base stock = (service-level quantile of appointments over the cover period) × mean units per appointment.
      for (const [key, rate] of rates) {
        const unitsPerAppt = (unitRates.get(key) ?? 0) / rate;
        targets.set(key, Math.ceil(poissonQuantile(rate * p.replenishment.coverDays, p.replenishment.serviceLevel) * unitsPerAppt));
      }
      this.stockTargets.set(h.id, targets);
      // Start each hospital at its target level.
      for (const [key, target] of targets) {
        const [group, profile] = key.split('|') as [BloodGroup, Profile];
        const req: UnitRequirement = { group, profile, validUntil: 0, producedAfter: -Infinity };
        const ids = (this.inventory.select('center', ['available'], req, 0, 0, (u) => u.profile === profile) ?? []).slice(0, target);
        for (const id of ids) {
          this.inventory.transition(id, 'in-transit', 0);
          this.inventory.transition(id, 'at-hospital', 0, h.id);
          const unit = this.inventory.get(id);
          unit.arrivedHospitalAt = 0;
        }
      }
    }
  }

  stockTargetsFor(hospitalId: string): Map<string, number> {
    return this.stockTargets.get(hospitalId) ?? new Map();
  }

  private scheduleAppointment(a: Appointment) {
    const v = (this.apptVersion.get(a.id) ?? 0) + 1;
    this.apptVersion.set(a.id, v);
    if (this.scenario.strategy !== 'replenishment') this.push({ t: Math.max(this.now, a.confirmAt), type: 'confirm', a: a.id, v });
    this.push({ t: Math.max(this.now, a.time - this.params.hospital.prepMin), type: 'prepStart', a: a.id, v });
  }

  private push(e: Omit<SimEvent, 'seq'>) {
    this.q.push({ ...e, seq: this.seq++ });
  }

  private note(kind: string, severity: SimLogEntry['severity'], text: string, ref?: string) {
    if (this.recordEvents) this.log.push({ t: this.now, kind, severity, text, ref });
  }

  private countReason(r: InfeasibleReason, key: string) {
    if (this.loggedReason.has(key)) return;
    this.loggedReason.add(key);
    if (this.now >= this.measureFrom) this.reasonCounts[r] = (this.reasonCounts[r] ?? 0) + 1;
  }

  // ───────────────────────────── public control ─────────────────────────────

  get finished(): boolean {
    return this.q.size === 0 || (this.q.peek()?.t ?? Infinity) > this.endTime;
  }

  /** Process every event with time ≤ t, then set the clock to t. */
  runUntil(t: number) {
    const target = Math.min(t, this.endTime);
    for (;;) {
      const e = this.q.peek();
      if (!e || e.t > target) break;
      this.q.pop();
      this.now = Math.max(this.now, e.t);
      this.handle(e);
    }
    this.now = Math.max(this.now, target);
    this.inventory.advance(this.now);
  }

  run() {
    this.runUntil(this.endTime);
    return this;
  }

  /** Researcher intervention at the current simulation time. */
  intervene(pt: Omit<Perturbation, 'at'>): string | null {
    const a = this.appts.get(pt.apptId);
    if (!a) return 'Unknown appointment.';
    if (a.status !== 'scheduled') return `Appointment is already ${a.status}.`;
    if (a.time - this.params.hospital.prepMin <= this.now) return 'Pre-transfusion preparation has already started.';
    const full: Perturbation = { ...pt, at: this.now, manual: true };
    this.manualLog.push(`${full.kind} appt ${a.id} at t=${Math.round(this.now)}`);
    this.applyPerturbation(full);
    return null;
  }

  addAppointment(a: Omit<Appointment, 'id' | 'status' | 'originalTime' | 'originalUnits' | 'confirmAt'>): Appointment | string {
    if (a.time - this.params.hospital.prepMin <= this.now) return 'The appointment must be later than the current time plus preparation.';
    const id = Math.max(0, ...this.appts.keys()) + 1;
    const appt: Appointment = {
      ...a,
      id,
      status: 'scheduled',
      originalTime: a.time,
      originalUnits: a.units,
      confirmAt: Math.max(this.now, a.time - this.params.demand.confirmLeadHours * 60),
      manual: true,
    };
    this.appts.set(id, appt);
    this.manualLog.push(`add appt ${id} at t=${Math.round(this.now)}`);
    this.note('appointment', 'info', `Manual appointment #${id} added for ${a.hospitalId}`, `A${id}`);
    this.scheduleAppointment(appt);
    return appt;
  }

  // ───────────────────────────── event handling ─────────────────────────────

  private handle(e: SimEvent) {
    switch (e.type) {
      case 'day':
        return this.onDay(e.a!);
      case 'hour':
        return this.onHour();
      case 'confirm':
        if (this.apptVersion.get(e.a!) === e.v) this.reserveForAppointment(e.a!);
        return;
      case 'retryReserve':
        if (this.apptVersion.get(e.a!) === e.v) this.reserveForAppointment(e.a!);
        return;
      case 'plan':
        return this.plan();
      case 'depart':
        return this.onDepart(e.a!);
      case 'arrive':
        return this.onArrive(e.a!, e.b!);
      case 'missionEnd':
        return this.onMissionEnd(e.a!);
      case 'received':
        return this.onReceived(e.a!);
      case 'prepStart':
        if (this.apptVersion.get(e.a!) === e.v) this.onPrepStart(e.a!);
        return;
      case 'transfuse':
        return this.onTransfuse(e.a!);
      case 'waitTimeout':
        if (this.apptVersion.get(e.a!) === e.v) this.onWaitTimeout(e.a!);
        return;
      case 'perturb':
        return this.applyPerturbation(e.p!);
      case 'review':
        return this.onReview();
      case 'repaired': {
        const v = this.vehicles.find((x) => x.id === e.a)!;
        v.status = 'idle';
        v.availableAt = this.now;
        this.note('fleet', 'info', `${v.label} returned to service`);
        return;
      }
    }
  }

  private onDay(day: number) {
    const p = this.params;
    if (day >= p.sim.horizonDays) return;
    const n = this.rngSupply.poisson(p.supply.dailyUnitsMean);
    for (let k = 0; k < n; k++) {
      const age = this.rngSupply.uniform(p.supply.ageAtReceiptMinDays, Math.max(p.supply.ageAtReceiptMinDays, p.supply.ageAtReceiptMaxDays));
      this.receiveUnit(this.now - age * 1440, this.now);
    }
    const m = this.rngBackground.poisson(p.supply.backgroundDailyUnitsMean);
    for (let k = 0; k < m; k++) {
      const group = this.rngBackground.weighted(p.bloodGroupMix) as BloodGroup;
      const ids = this.inventory.select('center', ['available'], { group, profile: null, validUntil: this.now, producedAfter: -Infinity }, 1, this.now, (u) => u.group === group);
      if (ids) this.inventory.transition(ids[0], 'issued-other', this.now);
      else if (this.now >= this.measureFrom) this.backgroundUnmet++;
    }
    this.note('supply', 'info', `Received ${n} RBC units; issued ${m} to other demand`);
    // Units awaiting return travel back with the daily courier.
    for (const u of this.inventory.units.values()) {
      if (u.status !== 'awaiting-return') continue;
      if (u.expiresAt > this.now && this.rngReturn.bernoulli(p.center.returnAcceptProb)) {
        this.inventory.transition(u.id, 'available', this.now);
        if (this.now >= this.measureFrom) this.returnsAccepted++;
      } else {
        this.inventory.transition(u.id, u.expiresAt <= this.now ? 'expired' : 'discarded', this.now);
        if (this.now >= this.measureFrom) this.returnsDiscarded++;
      }
    }
  }

  private onHour() {
    this.expirySweep();
    this.snapshot();
  }

  private expirySweep() {
    for (const u of this.inventory.expiredCandidates(this.now)) {
      const appt = u.apptId !== undefined ? this.appts.get(u.apptId) : undefined;
      this.inventory.transition(u.id, 'expired', this.now);
      this.note('expiry', 'warn', `Unit ${u.id} (${u.group}) expired at ${u.location === 'center' ? 'regional center' : u.location}`);
      if (appt && appt.status === 'scheduled' && this.scenario.strategy !== 'replenishment' && u.location === 'center') {
        // A reserved unit expired before dispatch: reserve a replacement.
        this.push({ t: this.now, type: 'retryReserve', a: appt.id, v: this.apptVersion.get(appt.id) });
      }
    }
  }

  private snapshot() {
    const c = this.inventory.conservation().byStatus;
    this.series.push({
      t: this.now,
      centerAvailable: c.available,
      centerReserved: c.reserved,
      hospitalStock: c['at-hospital'] + c.allocated + c['awaiting-return'],
      inTransit: c['in-transit'],
      expiredCum: c.expired,
      transfusedCum: c.transfused,
      activeMissions: [...this.missions.values()].filter((m) => m.status === 'active').length,
    });
  }

  // ───────────────────────────── appointments & reservations ─────────────────────────────

  private unitsOf(apptId: number, statuses: UnitStatus[]): number[] {
    const out: number[] = [];
    for (const u of this.inventory.units.values()) if (u.apptId === apptId && statuses.includes(u.status)) out.push(u.id);
    return out;
  }

  /** JIT: reserve units at the regional center for an appointment and create its deliveries. */
  private reserveForAppointment(apptId: number) {
    const a = this.appts.get(apptId);
    if (!a || a.status !== 'scheduled') return;
    const have = this.unitsOf(a.id, ['reserved', 'in-transit', 'at-hospital', 'allocated']).length;
    const need = a.units - have;
    if (need <= 0) return;
    const req = requirementFor(a, this.params);
    const ids = this.inventory.select('center', ['available'], req, need, this.now);
    const win = deliveryWindow(a.time, this.params);
    if (!ids) {
      this.countReason('no-compatible-stock', `stock:${a.id}`);
      this.note('shortage', 'alert', `No compatible ${a.group}${a.profile ? ` ${a.profile}` : ''} units for appointment #${a.id}; retrying hourly`, `A${a.id}`);
      if (this.now + 60 < a.time - this.params.hospital.prepMin) this.push({ t: this.now + 60, type: 'retryReserve', a: a.id, v: this.apptVersion.get(a.id) });
      return;
    }
    for (const id of ids) {
      this.inventory.transition(id, 'reserved', this.now);
      this.inventory.get(id).apptId = a.id;
    }
    this.note('reserve', 'info', `Reserved ${ids.length} unit(s) for appointment #${a.id} (${a.hospitalId})`, `A${a.id}`);
    this.createDeliveries('jit', a.hospitalId, ids, win.earliest, win.latest, this.now + this.params.center.prepMin, a.id);
  }

  private createDeliveries(kind: DeliveryKind, hospitalId: string, unitIds: number[], earliest: number, latest: number, ready: number, apptId?: number, stockKey?: string) {
    const cap = this.scenario.mode === 'drone' ? Math.max(1, droneUnitCapacity(this.params.drone)) : this.params.ground.capacityUnits;
    for (let k = 0; k < unitIds.length; k += cap) {
      const d: Delivery = {
        id: this.nextDelivery++,
        kind,
        hospitalId,
        siteIdx: this.travel.idx(hospitalId),
        unitIds: unitIds.slice(k, k + cap),
        apptId,
        earliest,
        latest,
        ready,
        createdAt: this.now,
        status: 'pending',
        stockKey,
      };
      this.deliveries.set(d.id, d);
    }
  }

  private onPrepStart(apptId: number) {
    const a = this.appts.get(apptId)!;
    if (a.status !== 'scheduled') return;
    if (this.scenario.strategy === 'replenishment') return this.prepFromHospitalStock(a);
    const ready = this.receivedValidUnits(a);
    if (ready.length >= a.units) return this.startTransfusionPrep(a, ready.slice(0, a.units));
    // Units not yet received: the patient waits.
    this.waiting.set(a.id, this.now);
    this.note('wait', 'warn', `Appointment #${a.id}: units not received at preparation start (${ready.length}/${a.units})`, `A${a.id}`);
    this.push({ t: a.time + this.params.hospital.maxPatientWaitMin - this.params.hospital.prepMin, type: 'waitTimeout', a: a.id, v: this.apptVersion.get(a.id) });
  }

  private receivedValidUnits(a: Appointment): number[] {
    return this.unitsOf(a.id, ['at-hospital']).filter((id) => {
      const u = this.inventory.get(id);
      const d = [...this.deliveries.values()].find((x) => x.unitIds.includes(id) && x.apptId === a.id);
      return u.expiresAt > this.now && (d?.receivedAt ?? Infinity) <= this.now;
    });
  }

  private prepFromHospitalStock(a: Appointment) {
    const req = requirementFor(a, this.params);
    const allocatedAlready = this.unitsOf(a.id, ['allocated']);
    const need = a.units - allocatedAlready.length;
    const local = this.inventory.select(a.hospitalId, ['at-hospital'], req, 0, this.now, (u) => u.apptId === undefined) ?? [];
    const take = local.slice(0, Math.max(0, need));
    for (const id of take) {
      this.inventory.transition(id, 'allocated', this.now);
      this.inventory.get(id).apptId = a.id;
    }
    const short = need - take.length;
    if (short <= 0) {
      this.push({ t: Math.max(this.now, a.time), type: 'transfuse', a: a.id });
      return;
    }
    // Hospital stock cannot cover the appointment: expedite from the regional center.
    const ids = this.inventory.select('center', ['available'], req, short, this.now);
    this.waiting.set(a.id, this.now);
    this.push({ t: a.time + this.params.hospital.maxPatientWaitMin - this.params.hospital.prepMin, type: 'waitTimeout', a: a.id, v: this.apptVersion.get(a.id) });
    if (!ids) {
      this.countReason('no-compatible-stock', `stock:${a.id}`);
      this.note('shortage', 'alert', `Appointment #${a.id}: hospital stock short by ${short} and no compatible units at the center`, `A${a.id}`);
      return;
    }
    for (const id of ids) {
      this.inventory.transition(id, 'reserved', this.now);
      this.inventory.get(id).apptId = a.id;
    }
    this.note('expedite', 'warn', `Appointment #${a.id}: hospital stock short by ${short}; expedited order placed`, `A${a.id}`);
    this.createDeliveries('expedite', a.hospitalId, ids, this.now, this.now, this.now + this.params.center.prepMin, a.id);
    for (const d of this.deliveries.values()) if (d.apptId === a.id && d.kind === 'expedite' && d.status === 'pending') d.late = true;
  }

  private startTransfusionPrep(a: Appointment, unitIds: number[]) {
    for (const id of unitIds) this.inventory.transition(id, 'allocated', this.now);
    const start = Math.max(a.time, this.now + this.params.hospital.prepMin);
    this.waiting.delete(a.id);
    this.push({ t: start, type: 'transfuse', a: a.id });
  }

  private onTransfuse(apptId: number) {
    const a = this.appts.get(apptId)!;
    if (a.status !== 'scheduled') return;
    const units = this.unitsOf(a.id, ['allocated']);
    if (units.length < a.units) return; // Quantity increased after allocation; waiting continues.
    for (const id of units.slice(0, a.units)) this.inventory.transition(id, 'transfused', this.now);
    // Any other units tied to this appointment (e.g. after a quantity decrease) go back.
    for (const id of this.unitsOf(a.id, ['allocated', 'at-hospital', 'reserved'])) this.releaseUnit(id);
    a.status = 'fulfilled';
    a.startedAt = this.now;
    a.waitMin = Math.max(0, this.now - a.time);
    this.waiting.delete(a.id);
    this.note('transfusion', a.waitMin > 0 ? 'warn' : 'info', `Appointment #${a.id} transfused${a.waitMin > 0 ? ` after a ${Math.round(a.waitMin)}-min delivery-related wait` : ' on schedule'}`, `A${a.id}`);
  }

  private onWaitTimeout(apptId: number) {
    const a = this.appts.get(apptId)!;
    if (a.status !== 'scheduled' || !this.waiting.has(a.id)) return;
    const pendingD = [...this.deliveries.values()].filter((d) => d.apptId === a.id && d.status !== 'cancelled' && d.status !== 'delivered');
    a.status = 'unfulfilled';
    a.unfulfilledReason = pendingD[0]?.lastReason ?? (pendingD.length ? 'deadline' : 'no-compatible-stock');
    this.waiting.delete(a.id);
    this.note('unfulfilled', 'alert', `Appointment #${a.id} could not be served within the maximum wait (${a.unfulfilledReason})`, `A${a.id}`);
    this.releaseAppointmentUnits(a);
  }

  /** Release or return every unit tied to an appointment that will not use them. */
  private releaseAppointmentUnits(a: Appointment) {
    for (const u of [...this.inventory.units.values()]) {
      if (u.apptId !== a.id) continue;
      this.releaseUnit(u.id);
    }
    for (const d of this.deliveries.values()) if (d.apptId === a.id && d.status === 'pending') d.status = 'cancelled';
  }

  private releaseUnit(id: number) {
    const u = this.inventory.get(id);
    const measured = this.now >= this.measureFrom;
    if (u.status === 'reserved') {
      this.inventory.transition(id, 'available', this.now);
      if (measured) this.releasedReserved++;
    } else if (u.status === 'at-hospital' || u.status === 'allocated') {
      if (this.scenario.strategy === 'replenishment' && u.status === 'allocated') {
        this.inventory.transition(id, 'at-hospital', this.now);
        u.apptId = undefined;
      } else {
        this.inventory.transition(id, 'awaiting-return', this.now);
        if (measured) this.releasedReserved++;
      }
    }
    // In-transit units are handled on arrival (their appointment is no longer scheduled).
  }

  private applyPerturbation(pt: Perturbation) {
    const a = this.appts.get(pt.apptId);
    if (!a || a.status !== 'scheduled') return;
    if (this.now >= a.time - this.params.hospital.prepMin && pt.kind !== 'cancel') return;
    if (pt.kind === 'cancel') {
      a.status = 'cancelled';
      this.note('cancel', 'info', `Appointment #${a.id} cancelled${pt.manual ? ' (manual)' : ''}`, `A${a.id}`);
      this.waiting.delete(a.id);
      this.releaseAppointmentUnits(a);
      return;
    }
    if (pt.kind === 'reschedule' && pt.newTime !== undefined) {
      const old = a.time;
      a.time = pt.newTime;
      a.confirmAt = Math.max(this.now, a.time - this.params.demand.confirmLeadHours * 60);
      this.note('reschedule', 'info', `Appointment #${a.id} moved by ${((a.time - old) / 1440).toFixed(1)} days${pt.manual ? ' (manual)' : ''}`, `A${a.id}`);
      const win = deliveryWindow(a.time, this.params);
      for (const d of this.deliveries.values()) {
        if (d.apptId !== a.id || d.status !== 'pending') continue;
        d.earliest = win.earliest;
        d.latest = win.latest;
      }
      // Reserved units must still satisfy shelf-life rules at the new time.
      const req = requirementFor(a, this.params);
      for (const id of this.unitsOf(a.id, ['reserved'])) {
        if (!this.inventory.compatible(this.inventory.get(id), req)) {
          for (const d of this.deliveries.values()) if (d.status === 'pending' && d.unitIds.includes(id)) d.unitIds = d.unitIds.filter((x) => x !== id);
          this.releaseUnit(id);
        }
      }
      for (const d of this.deliveries.values()) if (d.status === 'pending' && d.unitIds.length === 0) d.status = 'cancelled';
      this.scheduleAppointment(a);
      return;
    }
    if (pt.kind === 'quantity' && pt.newUnits !== undefined) {
      const old = a.units;
      a.units = pt.newUnits;
      this.note('quantity', 'info', `Appointment #${a.id}: ${old} → ${a.units} unit(s)${pt.manual ? ' (manual)' : ''}`, `A${a.id}`);
      if (this.scenario.strategy === 'replenishment') return;
      const tied = this.unitsOf(a.id, ['reserved', 'in-transit', 'at-hospital', 'allocated']);
      if (a.units > tied.length && this.now >= a.confirmAt) this.reserveForAppointment(a.id);
      if (a.units < tied.length) {
        let excess = tied.length - a.units;
        // Release reserved, undispatched units first.
        for (const d of this.deliveries.values()) {
          if (excess <= 0) break;
          if (d.apptId !== a.id || d.status !== 'pending') continue;
          while (excess > 0 && d.unitIds.length > 0) {
            const id = d.unitIds.pop()!;
            this.releaseUnit(id);
            excess--;
          }
          if (d.unitIds.length === 0) d.status = 'cancelled';
        }
      }
    }
  }

  // ───────────────────────────── replenishment ─────────────────────────────

  private onReview() {
    const p = this.params;
    for (const [hid, targets] of this.stockTargets) {
      for (const [key, target] of targets) {
        const [group, profile] = key.split('|') as [BloodGroup, Profile];
        const onHand = this.inventory.count((u) => u.location === hid && u.status === 'at-hospital' && u.apptId === undefined && u.group === group && u.profile === profile);
        let onOrder = 0;
        for (const d of this.deliveries.values()) if (d.kind === 'replenishment' && d.hospitalId === hid && d.stockKey === key && (d.status === 'pending' || d.status === 'assigned' || d.status === 'in-transit')) onOrder += d.unitIds.length;
        const q = target - onHand - onOrder;
        if (q <= 0) continue;
        // Units must still be usable by the hospital's most age-restricted patients after the cover period.
        const maxAge = this.stockMaxAge.get(hid)?.get(key) ?? p.supply.shelfLifeDays;
        const producedAfter = maxAge < p.supply.shelfLifeDays ? this.now - (maxAge - p.replenishment.coverDays) * 1440 : -Infinity;
        const req: UnitRequirement = { group, profile, validUntil: this.now + p.replenishment.coverDays * 1440, producedAfter };
        let ids = this.inventory.select('center', ['available'], req, q, this.now, (u) => u.profile === profile);
        if (!ids) {
          ids = this.inventory.select('center', ['available'], req, 0, this.now, (u) => u.profile === profile)?.slice(0, q) ?? [];
          this.note('shortage', 'warn', `Replenishment for ${hid} ${key}: center can supply ${ids.length}/${q}`);
        }
        if (ids.length === 0) continue;
        for (const id of ids) this.inventory.transition(id, 'reserved', this.now);
        this.createDeliveries('replenishment', hid, ids, this.now + p.replenishment.windowStartMin, this.now + p.replenishment.windowEndMin, this.now + p.center.prepMin, undefined, key);
      }
    }
    this.note('review', 'info', 'Daily replenishment review completed');
  }

  // ───────────────────────────── planning & dispatch ─────────────────────────────

  private vehiclesFor(mode: Mode, horizonEnd: number): Vehicle[] {
    // A vehicle holds at most one mission (planned or active) at a time.
    return this.vehicles.filter((v) => v.mode === mode && v.status !== 'repair' && v.missionId === undefined && v.availableAt <= horizonEnd);
  }

  private latestLoadEstimate(d: Delivery, mode: Mode): number {
    return d.latest - plannedDirectTravel(d.siteIdx, mode, d.latest, this.travel) - this.params.center.loadingMin;
  }

  private plan() {
    const p = this.params;
    const now = this.now;
    const interval = p.sim.planningIntervalMin;
    const pending = [...this.deliveries.values()].filter((d) => d.status === 'pending');
    if (pending.length === 0) return;
    const s = this.scenario;
    const hasGround = this.vehicles.some((v) => v.mode === 'ground');

    // Deliveries whose deadline can no longer be met by any available mode become late recoveries.
    for (const d of pending) {
      if (d.late) continue;
      const modes: Mode[] = s.mode === 'drone' && !d.forceGround ? (hasGround ? ['drone', 'ground'] : ['drone']) : ['ground'];
      const best = Math.min(...modes.map((m) => now + p.center.loadingMin + plannedDirectTravel(d.siteIdx, m, now, this.travel)));
      if (best > d.latest) {
        d.late = true;
        d.lastReason = d.lastReason ?? 'deadline';
        this.countReason(d.lastReason, `late:${d.id}`);
        this.note('infeasible', 'alert', `Delivery D${d.id} to ${d.hospitalId} can no longer meet its deadline (${d.lastReason}); dispatching as soon as possible`, `D${d.id}`);
      }
    }

    const onTime = pending.filter((d) => !d.late);
    if (s.mode === 'drone') {
      const droneD = onTime.filter((d) => !d.forceGround);
      const failed = this.planMode('drone', droneD, now, interval);
      for (const { d, reason } of failed) {
        if (reason === 'no-vehicle') {
          d.lastReason = reason;
          // Wait for a drone unless the delivery must leave now; then fall back to ground.
          if (!hasGround || this.latestLoadEstimate(d, 'drone') > now + interval) continue;
        }
        d.lastReason = reason;
        this.countReason(reason, `drone:${d.id}`);
        if (hasGround) {
          d.forceGround = true;
          this.note('contingency', 'warn', `Drone delivery D${d.id} infeasible (${reason}); evaluating ground contingency`, `D${d.id}`);
        }
      }
    }
    const groundD = onTime.filter((d) => s.mode === 'ground' || d.forceGround);
    if (groundD.length && hasGround) {
      const failed = this.planMode('ground', groundD, now, interval);
      for (const { d, reason } of failed) {
        d.lastReason = reason;
        if (reason !== 'no-vehicle') this.countReason(reason, `ground:${d.id}`);
      }
    }

    // Late recoveries: direct, as soon as possible, ignoring the missed deadline.
    const late = pending.filter((d) => d.late && d.status === 'pending');
    if (late.length) {
      const primary: Mode = s.mode === 'drone' && late.some((d) => !d.forceGround) ? 'drone' : 'ground';
      const remaining = this.planMode(primary, late.filter((d) => primary === 'ground' || !d.forceGround), now, interval, true);
      if (primary === 'drone' && hasGround) {
        const toGround = [...remaining.map((r) => r.d), ...late.filter((d) => d.forceGround)];
        for (const d of toGround) d.forceGround = true;
        this.planMode('ground', toGround.filter((d) => d.status === 'pending'), now, interval, true);
      }
    }
  }

  /** Solve one mode's routing problem and dispatch routes that must load before the next epoch. */
  private planMode(mode: Mode, cands: Delivery[], now: number, interval: number, late = false): { d: Delivery; reason: InfeasibleReason }[] {
    const p = this.params;
    if (cands.length === 0) return [];
    const strategy = this.scenario.strategy;
    const consolidate = strategy !== 'jit-direct';
    const window = p.sim.lookaheadMin;
    const considered = late ? cands : cands.filter((d) => this.latestLoadEstimate(d, mode) <= now + window || (d.kind === 'replenishment' && d.earliest <= now + window));
    if (considered.length === 0) return [];
    const vehicles = this.vehiclesFor(mode, now + interval);
    if (vehicles.length === 0) return considered.filter((d) => late || this.latestLoadEstimate(d, mode) <= now + interval).map((d) => ({ d, reason: 'no-vehicle' as InfeasibleReason }));

    // Build stops. Consolidating strategies merge deliveries to the same hospital.
    const cap = mode === 'drone' ? droneUnitCapacity(p.drone) : p.ground.capacityUnits;
    const stops: RouteStop[] = [];
    const stopDeliveries: Delivery[][] = [];
    const sorted = [...considered].sort((a, b) => a.latest - b.latest);
    for (const d of sorted) {
      const mustGo = late || this.latestLoadEstimate(d, mode) <= now + interval + 1;
      let placed = false;
      if (consolidate) {
        for (let k = 0; k < stops.length; k++) {
          const s = stops[k];
          if (s.siteIdx !== d.siteIdx || s.units + d.unitIds.length > cap) continue;
          const earliest = Math.max(s.earliest, d.earliest);
          const latest = Math.min(s.latest, d.latest);
          if (!late && earliest > latest) continue;
          s.units += d.unitIds.length;
          s.earliest = earliest;
          s.latest = latest;
          s.ready = Math.max(s.ready, d.ready);
          s.refs.push(d.id);
          s.mustGo = s.mustGo || mustGo;
          stopDeliveries[k].push(d);
          placed = true;
          break;
        }
      }
      if (!placed) {
        stops.push({ siteIdx: d.siteIdx, units: d.unitIds.length, earliest: late ? -Infinity : d.earliest, latest: late ? Infinity : d.latest, ready: d.ready, refs: [d.id], mustGo });
        stopDeliveries.push([d]);
      }
    }

    const sol = solveRouting({
      mode,
      stops,
      vehicleAvailable: vehicles.map((v) => Math.max(now, v.availableAt)),
      now,
      travel: this.travel,
      params: p,
      method: consolidate ? 'auto' : 'direct',
      ignoreDeadlines: late,
    });

    const failed: { d: Delivery; reason: InfeasibleReason }[] = [];
    const waiting: RoutePlan[] = [];
    for (const r of sol.routes) {
      if (!late && r.loadAt > now + interval) {
        waiting.push(r); // Not yet: re-plan next epoch (just in time).
        continue;
      }
      const vehicle = vehicles[r.vehicle!];
      this.dispatch(mode, vehicle, r, r.seq.map((i) => stopDeliveries[i]), sol.method, late);
    }
    // Work ahead: a vehicle that is idle now may take the most urgent waiting route early,
    // provided every stop is still reached no earlier than its earliest acceptable arrival.
    if (!late && p.sim.workAhead >= 1 && waiting.length > 0) {
      const idle = this.vehiclesFor(mode, now).sort((a, b) => a.availableAt - b.availableAt);
      for (const r of waiting.sort((a, b) => a.loadAt - b.loadAt)) {
        const v = idle.shift();
        if (!v) break;
        const input = { mode, stops, vehicleAvailable: [Math.max(now, v.availableAt)], now, travel: this.travel, params: p, timing: 'earliest' as const };
        const early = evaluateRoute(r.seq, input, Math.max(now, v.availableAt));
        if (!early.feasible || early.loadAt > now + interval || early.loadAt >= r.loadAt - 1) {
          idle.unshift(v);
          continue;
        }
        this.dispatch(mode, v, early, r.seq.map((i) => stopDeliveries[i]), `${sol.method}, work-ahead`, false);
      }
    }
    for (const u of sol.unserved) {
      for (const d of stopDeliveries[u.stop]) {
        if (!stops[u.stop].mustGo && u.reason === 'no-vehicle') continue;
        failed.push({ d, reason: u.reason });
      }
    }
    return failed;
  }

  private dispatch(mode: Mode, v: Vehicle, plan: RoutePlan, stopDs: Delivery[][], method: string, late: boolean) {
    const id = this.nextMission++;
    const allD = stopDs.flat();
    const kinds = new Set(allD.map((d) => d.kind));
    const directKm = plan.seq.reduce((s, _i, k) => {
      const site = stopDs[k][0].siteIdx;
      const c = this.travel.centerIdx;
      const km = mode === 'drone' ? this.travel.droneKm(c, site) + this.travel.droneKm(site, c) : this.travel.groundKm[c][site] * 2;
      return s + km;
    }, 0);
    const m: Mission = {
      id,
      vehicleId: v.id,
      mode,
      kind: kinds.size === 1 ? [...kinds][0] : 'mixed',
      plan,
      stops: plan.seq.map((_, k) => ({ siteIdx: stopDs[k][0].siteIdx, deliveryIds: stopDs[k].map((d) => d.id), plannedArrival: plan.arrivals[k] })),
      status: 'planned',
      loadAt: plan.loadAt,
      departAt: plan.depart,
      legs: [],
      returnAt: plan.returnAt,
      readyAt: plan.readyAt,
      energyWh: plan.energyWh,
      km: plan.km,
      units: plan.units,
      contingency: mode === 'ground' && this.scenario.mode === 'drone' && allD.some((d) => d.forceGround) && this.scenario.groundBackup === 'contingency',
      late,
      method,
      directKm,
    };
    this.missions.set(id, m);
    for (const d of allD) {
      d.status = 'assigned';
      d.mode = mode;
      d.missionId = id;
    }
    v.missionId = id;
    v.availableAt = plan.readyAt;
    this.push({ t: Math.max(this.now, plan.loadAt), type: 'depart', a: id });
    this.note('dispatch', 'info', `${v.label} scheduled: ${m.stops.map((s) => this.travel.facilities[s.siteIdx].short).join(' → ')} (${plan.units} units, ${method})`, `M${id}`);
  }

  private onDepart(missionId: number) {
    const m = this.missions.get(missionId)!;
    const v = this.vehicles.find((x) => x.id === m.vehicleId)!;
    const p = this.params;
    // Drop deliveries whose appointment was cancelled or changed before loading.
    for (const s of m.stops) {
      s.deliveryIds = s.deliveryIds.filter((id) => {
        const d = this.deliveries.get(id)!;
        if (d.status === 'cancelled' || d.unitIds.length === 0) return false;
        d.unitIds = d.unitIds.filter((u) => {
          const unit = this.inventory.get(u);
          return unit.status === 'reserved' && unit.apptId === d.apptId;
        });
        if (d.unitIds.length === 0) {
          d.status = 'cancelled';
          return false;
        }
        return true;
      });
    }
    const liveStops = m.stops.filter((s) => s.deliveryIds.length > 0);
    const abort = (reason: InfeasibleReason | null, text: string) => {
      m.status = 'aborted';
      m.abortReason = reason ?? undefined;
      if (this.now >= this.measureFrom) this.activity.abortedMissions++;
      for (const s of m.stops)
        for (const id of s.deliveryIds) {
          const d = this.deliveries.get(id)!;
          if (d.status === 'cancelled') continue;
          d.status = 'pending';
          d.missionId = undefined;
          if (reason) {
            d.lastReason = reason;
            if (m.mode === 'drone' && this.vehicles.some((x) => x.mode === 'ground')) d.forceGround = true;
          }
        }
      v.missionId = undefined;
      if (v.status !== 'repair') {
        v.status = 'idle';
        v.availableAt = this.now;
      }
      this.note('abort', reason ? 'alert' : 'info', text, `M${m.id}`);
      if (reason) this.push({ t: this.now, type: 'plan' });
    };
    if (liveStops.length === 0) return abort(null, `Mission M${m.id} cancelled before loading: no remaining deliveries`);
    if (m.mode === 'drone') {
      if (this.weather.severeDuring(this.now, m.plan.returnAt)) {
        this.countReason('weather', `abort:${m.id}`);
        return abort('weather', `Mission M${m.id} grounded by severe weather before departure`);
      }
      if (this.rngFailure.bernoulli(p.drone.failureProb)) {
        v.status = 'repair';
        v.availableAt = this.now + p.drone.repairHours * 60;
        this.push({ t: v.availableAt, type: 'repaired', a: v.id });
        this.countReason('no-vehicle', `fail:${m.id}`);
        return abort('no-vehicle', `${v.label} failed pre-flight checks; deliveries returned to the queue`);
      }
    }
    m.stops = liveStops;
    m.status = 'active';
    v.status = 'mission';
    // Realize travel times from the departure.
    const depart = this.now + p.center.loadingMin;
    m.departAt = depart;
    const home = m.mode === 'drone' ? this.travel.baseIdx : this.travel.centerIdx;
    const seq = [this.travel.centerIdx, ...m.stops.map((s) => s.siteIdx), home];
    let t = depart;
    let load = m.stops.reduce((s, st) => s + st.deliveryIds.reduce((x, id) => x + this.deliveries.get(id)!.unitIds.length, 0), 0);
    m.units = load;
    let energy = 0;
    let km = 0;
    for (let k = 1; k < seq.length; k++) {
      const a = seq[k - 1];
      const b = seq[k];
      let dur: number;
      let legKm: number;
      let path: LatLon[];
      let e = 0;
      if (m.mode === 'drone') {
        dur = this.travel.droneMin(a, b, t, false) * this.rngTravel.lognormalFactor(p.drone.travelNoiseSigma);
        legKm = this.travel.droneKm(a, b);
        path = this.travel.droneLegs[a][b].path;
        e = this.travel.droneLegWh(a, b, load > 0 ? p.drone.packagingKg + load * p.drone.unitWeightKg : p.drone.packagingKg, t);
      } else {
        dur = this.travel.groundMin(a, b, t, false) * this.rngTravel.lognormalFactor(p.ground.travelNoiseSigma * p.ground.trafficScale);
        if (this.rngTravel.bernoulli(p.ground.incidentProb)) dur += this.rngTravel.exponential(p.ground.incidentDelayMeanMin);
        legKm = this.travel.groundKm[a][b];
        path = [this.travel.facilities[a], this.travel.facilities[b]];
      }
      m.legs.push({ from: a, to: b, depart: t, arrive: t + dur, km: legKm, path, payloadUnits: load, energyWh: e });
      energy += e;
      km += legKm;
      t += dur;
      if (k < seq.length - 1) {
        const stop = m.stops[k - 1];
        stop.actualArrival = t;
        this.push({ t, type: 'arrive', a: m.id, b: k - 1 });
        load -= stop.deliveryIds.reduce((x, id) => x + this.deliveries.get(id)!.unitIds.length, 0);
        t += m.mode === 'drone' ? p.drone.unloadMin : p.ground.unloadMin;
      }
    }
    if (m.mode === 'drone' && !this.travel.baseIsCenter()) {
      energy += this.travel.droneLegWh(home, this.travel.centerIdx, 0, this.now);
      km += this.travel.droneKm(home, this.travel.centerIdx);
    }
    m.returnAt = t;
    m.energyWh = energy;
    m.km = km;
    const chargeMin = m.mode === 'drone' ? (energy / (p.drone.chargeKw * 1000)) * 60 : 0;
    m.readyAt = t + (m.mode === 'drone' ? p.drone.turnaroundMin + chargeMin : 5);
    v.availableAt = m.readyAt;
    for (const s of m.stops)
      for (const id of s.deliveryIds) {
        const d = this.deliveries.get(id)!;
        d.status = 'in-transit';
        d.loadAt = this.now;
        for (const u of d.unitIds) {
          this.inventory.transition(u, 'in-transit', this.now);
          this.inventory.get(u).missionId = m.id;
        }
      }
    this.push({ t: m.returnAt, type: 'missionEnd', a: m.id });
    this.note('depart', 'info', `${v.label} departed with ${m.units} units (${m.stops.length} stop${m.stops.length > 1 ? 's' : ''})`, `M${m.id}`);
  }

  private onArrive(missionId: number, stopIdx: number) {
    const m = this.missions.get(missionId)!;
    const stop = m.stops[stopIdx];
    const hosp = this.travel.facilities[stop.siteIdx];
    for (const id of stop.deliveryIds) {
      const d = this.deliveries.get(id)!;
      d.status = 'delivered';
      d.arrivedAt = this.now;
      for (const uid of d.unitIds) {
        const u = this.inventory.get(uid);
        if (u.expiresAt <= this.now) {
          this.inventory.transition(uid, 'expired', this.now);
          continue;
        }
        this.inventory.transition(uid, 'at-hospital', this.now, hosp.id);
        u.arrivedHospitalAt = this.now;
        if (d.kind === 'replenishment') u.apptId = undefined;
        const appt = u.apptId !== undefined ? this.appts.get(u.apptId) : undefined;
        if (appt && appt.status !== 'scheduled') this.inventory.transition(uid, 'awaiting-return', this.now);
      }
      const delay = this.params.hospital.receivingMin + (this.rngHospital.bernoulli(this.params.hospital.receivingDelayProb) ? this.rngHospital.exponential(this.params.hospital.receivingDelayMeanMin) : 0);
      this.push({ t: this.now + delay, type: 'received', a: d.id });
    }
    const late = stop.deliveryIds.some((id) => this.now > this.deliveries.get(id)!.latest + 1e-6);
    this.note('arrival', late ? 'warn' : 'info', `${m.mode === 'drone' ? 'Drone' : 'Van'} M${m.id} arrived at ${hosp.short}${late ? ' after the delivery deadline' : ''}`, `M${m.id}`);
  }

  private onReceived(deliveryId: number) {
    const d = this.deliveries.get(deliveryId)!;
    d.receivedAt = this.now;
    if (d.apptId === undefined) return;
    const a = this.appts.get(d.apptId);
    if (!a || a.status !== 'scheduled') return;
    if (this.scenario.strategy === 'replenishment') {
      // Expedited units for a waiting appointment.
      for (const uid of d.unitIds) {
        const u = this.inventory.get(uid);
        if (u.status === 'at-hospital' && u.expiresAt > this.now) {
          this.inventory.transition(uid, 'allocated', this.now);
          u.apptId = a.id;
        }
      }
      if (this.unitsOf(a.id, ['allocated']).length >= a.units) {
        this.waiting.delete(a.id);
        this.push({ t: Math.max(a.time, this.now + this.params.hospital.prepMin), type: 'transfuse', a: a.id });
      }
      return;
    }
    if (this.waiting.has(a.id)) {
      const ready = this.receivedValidUnits(a);
      if (ready.length >= a.units) this.startTransfusionPrep(a, ready.slice(0, a.units));
    }
  }

  private onMissionEnd(missionId: number) {
    const m = this.missions.get(missionId)!;
    const v = this.vehicles.find((x) => x.id === m.vehicleId)!;
    m.status = 'done';
    v.missionId = undefined;
    v.status = m.mode === 'drone' ? 'charging' : 'idle';
    const busy = m.readyAt - m.loadAt;
    const chargeMin = m.mode === 'drone' ? (m.energyWh / (this.params.drone.chargeKw * 1000)) * 60 : 0;
    if (m.loadAt >= this.measureFrom && m.loadAt < this.horizon) {
      const a = this.activity;
      a.missions[m.mode]++;
      if (m.contingency) a.contingencyMissions++;
      if (m.late) a.lateMissions++;
      a.km[m.mode] += m.km;
      a.emptyReturnKm[m.mode] += m.legs[m.legs.length - 1]?.km ?? 0;
      a.directKm[m.mode] += m.directKm;
      a.motionMin[m.mode] += m.legs.reduce((s, l) => s + (l.arrive - l.depart), 0);
      a.busyMin[m.mode] += busy;
      a.stops[m.mode] += m.stops.length;
      a.unitsCarried[m.mode] += m.units;
      a.shipments[m.mode] += m.mode === 'drone' ? 1 : m.stops.length;
      if (m.mode === 'drone') {
        a.droneEnergyWh += m.energyWh;
        a.droneChargeMin += chargeMin;
        a.missionEnergyPctSum += (m.energyWh / this.params.drone.batteryWh) * 100;
      } else a.fuelL += (m.km * this.params.ground.fuelLPer100km) / 100;
      v.busyMin += busy;
      v.chargeMin += chargeMin;
    }
    this.note('return', 'info', `${v.label} back at base${m.mode === 'drone' ? `, charging ${Math.round(chargeMin)} min` : ''}`, `M${m.id}`);
  }

  // ───────────────────────────── live views ─────────────────────────────

  /** Position of every vehicle at the current time, derived from realized mission legs. */
  vehiclePositions(): { vehicle: Vehicle; pos: LatLon; mission?: Mission; payload: number; heading?: LatLon }[] {
    return this.vehicles.map((v) => {
      const home = this.travel.facilities[v.mode === 'drone' ? this.travel.baseIdx : this.travel.centerIdx];
      const m = v.missionId !== undefined ? this.missions.get(v.missionId) : undefined;
      if (!m || m.status !== 'active') return { vehicle: v, pos: home, mission: m, payload: 0 };
      for (const leg of m.legs) {
        if (this.now < leg.depart) return { vehicle: v, pos: this.travel.facilities[leg.from], mission: m, payload: leg.payloadUnits };
        if (this.now <= leg.arrive) {
          const f = (this.now - leg.depart) / Math.max(1e-6, leg.arrive - leg.depart);
          return { vehicle: v, pos: alongPath(leg.path, f), mission: m, payload: leg.payloadUnits, heading: this.travel.facilities[leg.to] };
        }
      }
      return { vehicle: v, pos: home, mission: m, payload: 0 };
    });
  }

  conservation() {
    return this.inventory.conservation();
  }

  profilesInUse(): Profile[] {
    return PROFILES.filter((pr) => this.inventory.count((u) => u.profile === pr) > 0);
  }

  groups(): readonly BloodGroup[] {
    return BLOOD_GROUPS;
  }
}
