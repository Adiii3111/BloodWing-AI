// Synthetic patient population and appointment generator.
//
// All patients are fictional. Category parameters (intervals, units, matching needs) are
// synthetic placeholders that researchers can replace with documented values.

import { Rng } from '../core/rng';
import type { ModelParams } from '../domain/params';
import { hospitalsOf } from '../domain/network';
import type { Appointment, BloodGroup, MatchedProfile, Network, Patient, PatientCategory, Perturbation } from '../domain/types';

export interface Demand {
  patients: Patient[];
  appointments: Appointment[];
  perturbations: Perturbation[];
}

const DAY = 1440;

/** Weekday index (0 = Monday) of simulation day d. */
export const weekdayOf = (day: number) => ((day % 7) + 7) % 7;

function nextClinicDay(day: number, clinicDays: number): number {
  let d = day;
  while (weekdayOf(d) >= clinicDays) d++;
  return d;
}

/** Appointment start offsets (minutes after midnight) in 30-minute slots, with morning concentration. */
export function slotWeights(params: ModelParams): { minute: number; w: number }[] {
  const { clinicStartHour, clinicEndHour, concentration } = params.demand;
  const slots: { minute: number; w: number }[] = [];
  const n = Math.max(1, Math.floor((clinicEndHour - clinicStartHour) * 2) + 1);
  for (let k = 0; k < n; k++) {
    const x = n === 1 ? 0 : k / (n - 1);
    slots.push({ minute: Math.round(clinicStartHour * 60 + 30 * k), w: Math.exp(-4 * concentration * x) });
  }
  return slots;
}

function pickSlot(rng: Rng, slots: { minute: number; w: number }[]): number {
  const total = slots.reduce((s, x) => s + x.w, 0);
  let r = rng.next() * total;
  for (const s of slots) {
    r -= s.w;
    if (r < 0) return s.minute;
  }
  return slots[slots.length - 1].minute;
}

function normalisedCategories(cats: PatientCategory[]): Record<string, number> {
  return Object.fromEntries(cats.map((c) => [c.id, Math.max(0, c.share)]));
}

export function generatePatients(params: ModelParams, network: Network, seed: number, replication: number): Patient[] {
  const rng = Rng.stream(seed, replication, 'patients');
  const cats = params.demand.categories;
  const catWeights = normalisedCategories(cats);
  const patients: Patient[] = [];
  for (const h of hospitalsOf(network)) {
    const count = Math.round((h.scheduledPatients ?? 0) * params.demand.demandScale);
    for (let k = 0; k < count; k++) {
      const catId = rng.weighted(catWeights);
      const cat = cats.find((c) => c.id === catId)!;
      const group = rng.weighted(params.bloodGroupMix) as BloodGroup;
      const profile = rng.bernoulli(cat.matchedProb) ? (rng.weighted(params.profiles.patientMix) as MatchedProfile) : null;
      patients.push({
        id: `${h.id}-${String(k + 1).padStart(3, '0')}`,
        hospitalId: h.id,
        categoryId: cat.id,
        group,
        profile,
        intervalDays: rng.int(cat.intervalDaysMin, Math.max(cat.intervalDaysMin, cat.intervalDaysMax)),
        unitsTypical: rng.int(cat.unitsMin, Math.max(cat.unitsMin, cat.unitsMax)),
      });
    }
  }
  return patients;
}

export function generateDemand(params: ModelParams, network: Network, seed: number, replication: number): Demand {
  const patients = generatePatients(params, network, seed, replication);
  const rng = Rng.stream(seed, replication, 'appointments');
  const prng = Rng.stream(seed, replication, 'perturbations');
  const slots = slotWeights(params);
  const horizon = params.sim.horizonDays * DAY;
  const clinicDays = Math.max(1, Math.min(7, Math.round(params.demand.clinicDaysPerWeek)));
  const cats = new Map(params.demand.categories.map((c) => [c.id, c]));
  const appointments: Appointment[] = [];
  let id = 1;
  for (const p of patients) {
    const cat = cats.get(p.categoryId)!;
    // Cycles are counted in clinic days, so load is spread evenly over the clinic week
    // instead of weekend appointments piling onto the next clinic day. The mean calendar
    // interval stays ≈ intervalDays.
    const step = Math.max(1, Math.round((p.intervalDays * clinicDays) / 7));
    let c = rng.int(0, step - 1); // random phase in the cycle at t = 0
    for (;;) {
      const clinicDay = Math.floor(c / clinicDays) * 7 + (c % clinicDays);
      if (clinicDay * DAY >= horizon + 2 * DAY) break;
      const time = clinicDay * DAY + pickSlot(rng, slots);
      if (time >= 0 && time < horizon) {
        appointments.push({
          id: id++,
          patientId: p.id,
          hospitalId: p.hospitalId,
          categoryId: p.categoryId,
          group: p.group,
          profile: p.profile,
          maxUnitAgeDays: cat.maxUnitAgeDays,
          units: p.unitsTypical,
          time,
          originalTime: time,
          originalUnits: p.unitsTypical,
          status: 'scheduled',
          confirmAt: Math.max(0, time - params.demand.confirmLeadHours * 60),
        });
      }
      c += Math.max(1, step + rng.int(-1, 1));
    }
  }
  appointments.sort((a, b) => a.time - b.time || a.id - b.id);

  const perturbations: Perturbation[] = [];
  const dm = params.demand;
  for (const a of appointments) {
    // Draw every variate for every appointment so streams stay aligned when probabilities change.
    const uCancel = prng.next();
    const uLate = prng.next();
    const uCancelAt = prng.next();
    const uRes = prng.next();
    const uResShift = prng.next();
    const uResAt = prng.next();
    const uQty = prng.next();
    const uQtyDir = prng.next();
    const uQtyAt = prng.next();
    if (uCancel < dm.cancelProb) {
      const lead = uLate < dm.lateCancelShare ? 60 + uCancelAt * 11 * 60 : 12 * 60 + uCancelAt * 84 * 60;
      perturbations.push({ apptId: a.id, kind: 'cancel', at: Math.max(0, a.time - lead) });
      continue;
    }
    if (uRes < dm.rescheduleProb) {
      const shiftDays = [-2, -1, 1, 2, 3][Math.min(4, Math.floor(uResShift * 5))];
      const newDay = nextClinicDay(Math.floor(a.time / DAY) + shiftDays, clinicDays);
      const newTime = newDay * DAY + (a.time % DAY);
      const at = Math.max(0, Math.min(a.time, newTime) - (24 + uResAt * 72) * 60);
      if (newTime !== a.time && newTime >= 0 && newTime < horizon) perturbations.push({ apptId: a.id, kind: 'reschedule', at, newTime });
    }
    if (uQty < dm.quantityChangeProb) {
      const newUnits = Math.max(1, a.units + (uQtyDir < 0.5 ? -1 : 1));
      if (newUnits !== a.units) perturbations.push({ apptId: a.id, kind: 'quantity', at: Math.max(0, a.time - (4 + uQtyAt * 44) * 60), newUnits });
    }
  }
  perturbations.sort((x, y) => x.at - y.at);
  return { patients, appointments, perturbations };
}
