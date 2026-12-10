// Domain types shared by every engine. Times are simulation minutes from t = 0
// (Monday 00:00 of synthetic week 1). Distances are km, energy Wh, money USD.

export const BLOOD_GROUPS = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

/**
 * Abstract antigen profile. A research abstraction for extended phenotype matching:
 * 'STD' units carry no tracked profile; P1–P3 stand for progressively rarer matched
 * profiles. They are not a real antigen system.
 */
export const PROFILES = ['STD', 'P1', 'P2', 'P3'] as const;
export type Profile = (typeof PROFILES)[number];
export type MatchedProfile = Exclude<Profile, 'STD'>;

export type FacilityKind = 'center' | 'hospital' | 'droneBase';

export interface Facility {
  id: string;
  name: string;
  short: string;
  kind: FacilityKind;
  lat: number;
  lon: number;
  /** True for a real institution shown at its public location; false for hypothetical sites. */
  real: boolean;
  /** How the coordinates were obtained and how much to trust them. */
  coordNote: string;
  /** Hospitals only: synthetic count of chronically transfused patients under scheduled care. */
  scheduledPatients?: number;
  /** Hospitals only: whether a drone landing point is assumed available (hypothetical). */
  droneReceiving?: boolean;
}

export interface RestrictedZone {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radiusKm: number;
  active: boolean;
  note: string;
}

export interface Network {
  id: string;
  name: string;
  city: string;
  facilities: Facility[];
  zones: RestrictedZone[];
  notes: string;
}

export interface PatientCategory {
  id: string;
  name: string;
  /** Share of each hospital's scheduled patients in this category (shares are normalised). */
  share: number;
  intervalDaysMin: number;
  intervalDaysMax: number;
  unitsMin: number;
  unitsMax: number;
  /** Probability that a patient in this category requires an antigen-matched profile. */
  matchedProb: number;
  /** Maximum unit age at transfusion (days); 42 imposes no extra restriction. */
  maxUnitAgeDays: number;
}

export type Mode = 'drone' | 'ground';
export type Strategy = 'replenishment' | 'jit-direct' | 'jit-milkrun';

export interface ScenarioDef {
  id: string;
  name: string;
  short: string;
  strategy: Strategy;
  /** Primary transport mode. */
  mode: Mode;
  /**
   * Ground vehicles available in a drone scenario. In S4–S6 this is the contingency fleet,
   * used only when a drone delivery is infeasible. In the hybrid it is the full ground fleet.
   */
  groundBackup: 'none' | 'contingency' | 'full';
  description: string;
}

export type UnitStatus =
  | 'available' // at the regional center, free
  | 'reserved' // at the center, reserved for an appointment
  | 'in-transit'
  | 'at-hospital' // received at a hospital, not yet allocated to a transfusion
  | 'allocated' // crossmatched / issued for a specific appointment
  | 'awaiting-return' // at a hospital, to be returned to the center
  | 'transfused'
  | 'expired'
  | 'discarded'
  | 'issued-other'; // consumed by demand outside the study scope (other customers)

export const TERMINAL_STATUSES: UnitStatus[] = ['transfused', 'expired', 'discarded', 'issued-other'];

export interface BloodUnit {
  id: number;
  group: BloodGroup;
  profile: Profile;
  producedAt: number;
  expiresAt: number;
  /** Arrival in the regional center's inventory. */
  receivedAt: number;
  status: UnitStatus;
  /** 'center', a hospital id, or 'transit'. */
  location: string;
  apptId?: number;
  missionId?: number;
  arrivedHospitalAt?: number;
  endedAt?: number;
}

export type ApptStatus = 'scheduled' | 'cancelled' | 'fulfilled' | 'unfulfilled';

export interface Appointment {
  id: number;
  patientId: string;
  hospitalId: string;
  categoryId: string;
  group: BloodGroup;
  /** Required antigen profile, or null when standard ABO/RhD-identical units suffice. */
  profile: MatchedProfile | null;
  maxUnitAgeDays: number;
  units: number;
  time: number;
  originalTime: number;
  originalUnits: number;
  status: ApptStatus;
  /** When the regional center is asked to reserve units (time − confirmation lead). */
  confirmAt: number;
  // Outcome fields.
  startedAt?: number;
  waitMin?: number;
  unfulfilledReason?: string;
  manual?: boolean;
}

export interface Patient {
  id: string;
  hospitalId: string;
  categoryId: string;
  group: BloodGroup;
  profile: MatchedProfile | null;
  intervalDays: number;
  unitsTypical: number;
}

export type PerturbationKind = 'cancel' | 'reschedule' | 'quantity';

export interface Perturbation {
  apptId: number;
  kind: PerturbationKind;
  /** When the change becomes known to the system. */
  at: number;
  newTime?: number;
  newUnits?: number;
  manual?: boolean;
}

export type InfeasibleReason =
  | 'no-compatible-stock'
  | 'no-vehicle'
  | 'payload'
  | 'energy'
  | 'weather'
  | 'cold-chain'
  | 'deadline'
  | 'airspace'
  | 'drone-receiving'
  | 'operating-hours'
  | 'time-window';

export const REASON_LABEL: Record<InfeasibleReason, string> = {
  'no-compatible-stock': 'No compatible stock',
  'no-vehicle': 'No vehicle available',
  payload: 'Exceeds payload',
  energy: 'Insufficient battery',
  weather: 'Weather grounding',
  'cold-chain': 'Cold-chain limit',
  deadline: 'Deadline cannot be met',
  airspace: 'No permitted corridor',
  'drone-receiving': 'No drone receiving point',
  'operating-hours': 'Outside operating hours',
  'time-window': 'Time-window conflict',
};
