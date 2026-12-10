// Unit-level blood inventory with an explicit status machine.
//
// Guarantees (checked by tests and by conservation()):
//  • every unit is created once and is always in exactly one status;
//  • illegal transitions throw (no double allocation, no reuse of terminal units);
//  • expired units are never reserved, dispatched or allocated;
//  • allocation respects the compatibility abstraction and remaining-shelf-life rules.
// This is a research abstraction of blood allocation, not a clinical decision system.

import type { ModelParams } from '../domain/params';
import type { Appointment, BloodGroup, BloodUnit, Profile, UnitStatus } from '../domain/types';
import { BLOOD_GROUPS, TERMINAL_STATUSES } from '../domain/types';

const ALLOWED: Record<UnitStatus, UnitStatus[]> = {
  available: ['reserved', 'in-transit', 'issued-other', 'expired', 'discarded'],
  reserved: ['available', 'in-transit', 'expired'],
  'in-transit': ['at-hospital', 'available', 'reserved', 'expired'],
  'at-hospital': ['allocated', 'awaiting-return', 'expired', 'discarded'],
  allocated: ['transfused', 'at-hospital', 'awaiting-return', 'expired'],
  'awaiting-return': ['available', 'discarded', 'expired'],
  transfused: [],
  expired: [],
  discarded: [],
  'issued-other': [],
};

const CENTER_STATUSES: UnitStatus[] = ['available', 'reserved'];
const HOSPITAL_STATUSES: UnitStatus[] = ['at-hospital', 'allocated', 'awaiting-return'];

/** ABO/RhD red-cell compatibility of donor unit → recipient. */
export function rbcCompatible(donor: BloodGroup, recipient: BloodGroup): boolean {
  const abo = (g: BloodGroup) => g.replace(/[+-]/, '');
  const d = abo(donor);
  const r = abo(recipient);
  const aboOk = d === 'O' || d === r || r === 'AB';
  const rhOk = donor.endsWith('-') || recipient.endsWith('+');
  return aboOk && rhOk;
}

export interface UnitRequirement {
  group: BloodGroup;
  profile: Profile | null;
  /** The unit must not expire before this time. */
  validUntil: number;
  /** The unit must have been produced at or after this time (maximum age at transfusion). */
  producedAfter: number;
}

export function requirementFor(a: Appointment, params: ModelParams): UnitRequirement {
  return {
    group: a.group,
    profile: a.profile,
    validUntil: a.time + params.supply.minRemainingAfterApptHours * 60,
    producedAfter: a.time - a.maxUnitAgeDays * 1440,
  };
}

export interface ConservationReport {
  created: number;
  byStatus: Record<UnitStatus, number>;
  sum: number;
  balanced: boolean;
  locationErrors: number;
}

export class Inventory {
  readonly units = new Map<number, BloodUnit>();
  private nextId = 1;
  created = 0;
  /** Unit-minutes held at the center and at hospitals (scheduled-transfusion stock), after measureFrom. */
  centerUnitMin = 0;
  hospitalUnitMin = 0;
  private lastT = 0;
  private centerCount = 0;
  private hospitalCount = 0;

  constructor(
    private readonly rule: 'identical' | 'compatible',
    private readonly measureFrom: number,
  ) {}

  /** Accumulate inventory-time areas up to `now`. Must be called before any change. */
  advance(now: number) {
    if (now <= this.lastT) return;
    const from = Math.max(this.lastT, this.measureFrom);
    if (now > from) {
      this.centerUnitMin += this.centerCount * (now - from);
      this.hospitalUnitMin += this.hospitalCount * (now - from);
    }
    this.lastT = now;
  }

  receive(group: BloodGroup, profile: Profile, producedAt: number, now: number, shelfLifeDays: number): BloodUnit {
    this.advance(now);
    const u: BloodUnit = {
      id: this.nextId++,
      group,
      profile,
      producedAt,
      expiresAt: producedAt + shelfLifeDays * 1440,
      receivedAt: now,
      status: 'available',
      location: 'center',
    };
    this.units.set(u.id, u);
    this.created++;
    this.centerCount++;
    return u;
  }

  get(id: number): BloodUnit {
    const u = this.units.get(id);
    if (!u) throw new Error(`Unknown unit ${id}`);
    return u;
  }

  /** Change a unit's status. Throws on an illegal transition or on moving an expired unit forward. */
  transition(id: number, to: UnitStatus, now: number, location?: string) {
    this.advance(now);
    const u = this.get(id);
    if (!ALLOWED[u.status].includes(to)) throw new Error(`Illegal unit transition ${u.status} → ${to} (unit ${id})`);
    if ((to === 'reserved' || to === 'in-transit' || to === 'allocated' || to === 'transfused') && u.expiresAt <= now)
      throw new Error(`Unit ${id} is expired and cannot move to ${to}`);
    const wasC = CENTER_STATUSES.includes(u.status);
    const wasH = HOSPITAL_STATUSES.includes(u.status);
    u.status = to;
    if (location !== undefined) u.location = location;
    if (to === 'available' || to === 'reserved') u.location = 'center';
    if (to === 'in-transit') u.location = 'transit';
    if (TERMINAL_STATUSES.includes(to)) u.endedAt = now;
    if (to === 'available') {
      u.apptId = undefined;
      u.missionId = undefined;
    }
    const isC = CENTER_STATUSES.includes(to);
    const isH = HOSPITAL_STATUSES.includes(to);
    this.centerCount += (isC ? 1 : 0) - (wasC ? 1 : 0);
    this.hospitalCount += (isH ? 1 : 0) - (wasH ? 1 : 0);
  }

  compatible(u: BloodUnit, req: UnitRequirement): boolean {
    const groupOk = this.rule === 'identical' ? u.group === req.group : rbcCompatible(u.group, req.group);
    const profileOk = req.profile === null || req.profile === 'STD' || u.profile === req.profile;
    return groupOk && profileOk && u.expiresAt >= req.validUntil && u.producedAt >= req.producedAfter;
  }

  /**
   * FEFO selection of `count` units at a location in one of `statuses`, satisfying `req`.
   * Preference: identical group first (when the rule allows substitutes), then units without
   * a tracked profile when none is required (keeping matched units for patients who need
   * them), then earliest expiry. Returns null when fewer than `count` units qualify.
   */
  /** count ≤ 0 returns every qualifying unit, in preference order. */
  select(location: string, statuses: UnitStatus[], req: UnitRequirement, count: number, now: number, filter?: (u: BloodUnit) => boolean): number[] | null {
    const cands: BloodUnit[] = [];
    for (const u of this.units.values()) {
      if (u.location !== location || !statuses.includes(u.status) || u.expiresAt <= now) continue;
      if (!this.compatible(u, req)) continue;
      if (filter && !filter(u)) continue;
      cands.push(u);
    }
    const k = count > 0 ? count : cands.length;
    if (cands.length < k) return null;
    const needsProfile = req.profile !== null && req.profile !== 'STD';
    cands.sort(
      (a, b) =>
        (a.group === req.group ? 0 : 1) - (b.group === req.group ? 0 : 1) ||
        (needsProfile ? 0 : (a.profile === 'STD' ? 0 : 1) - (b.profile === 'STD' ? 0 : 1)) ||
        a.expiresAt - b.expiresAt ||
        a.id - b.id,
    );
    return cands.slice(0, k).map((u) => u.id);
  }

  /** Units past expiry that are still in a non-terminal state. */
  expiredCandidates(now: number): BloodUnit[] {
    const out: BloodUnit[] = [];
    for (const u of this.units.values()) if (!TERMINAL_STATUSES.includes(u.status) && u.status !== 'in-transit' && u.expiresAt <= now) out.push(u);
    return out;
  }

  count(pred: (u: BloodUnit) => boolean): number {
    let c = 0;
    for (const u of this.units.values()) if (pred(u)) c++;
    return c;
  }

  centerAvailableByGroup(): Record<BloodGroup, number> {
    const out = Object.fromEntries(BLOOD_GROUPS.map((g) => [g, 0])) as Record<BloodGroup, number>;
    for (const u of this.units.values()) if (u.status === 'available') out[u.group]++;
    return out;
  }

  conservation(): ConservationReport {
    const byStatus = {
      available: 0,
      reserved: 0,
      'in-transit': 0,
      'at-hospital': 0,
      allocated: 0,
      'awaiting-return': 0,
      transfused: 0,
      expired: 0,
      discarded: 0,
      'issued-other': 0,
    } as Record<UnitStatus, number>;
    let locationErrors = 0;
    for (const u of this.units.values()) {
      byStatus[u.status]++;
      if ((u.status === 'available' || u.status === 'reserved') && u.location !== 'center') locationErrors++;
      if (u.status === 'in-transit' && u.location !== 'transit') locationErrors++;
      if (HOSPITAL_STATUSES.includes(u.status) && (u.location === 'center' || u.location === 'transit')) locationErrors++;
    }
    const sum = Object.values(byStatus).reduce((s, x) => s + x, 0);
    const liveC = byStatus.available + byStatus.reserved;
    const liveH = byStatus['at-hospital'] + byStatus.allocated + byStatus['awaiting-return'];
    if (liveC !== this.centerCount || liveH !== this.hospitalCount) locationErrors++;
    return { created: this.created, byStatus, sum, balanced: sum === this.created && sum === this.units.size, locationErrors };
  }
}
