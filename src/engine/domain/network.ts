import type { Facility, Network, RestrictedZone } from './types';

// Default study network: Boston, Massachusetts.
//
// Hospitals are real tertiary/academic medical centers shown at approximate main-campus
// coordinates taken from public maps. They must be verified against an authoritative
// source before publication. No hospital is affiliated with, endorses or supplied data to
// this research prototype; their patient counts are synthetic.
//
// The regional blood center and the drone base are HYPOTHETICAL sites chosen for
// modelling; they do not represent any existing facility. Restricted zones are simplified
// illustrations, not airspace boundaries. Boston lies largely within controlled airspace
// around Logan International Airport, so any real drone operation would require
// regulatory authorisation that this model does not represent.

const APPROX = 'Approximate main-campus coordinates from public maps; verify before publication.';

export const BOSTON_FACILITIES: Facility[] = [
  { id: 'RBC', name: 'Regional Blood Center (hypothetical)', short: 'Regional Center', kind: 'center', lat: 42.2795, lon: -71.144, real: false, coordNote: 'Hypothetical site chosen for modelling.' },
  { id: 'BASE', name: 'Drone Operations Base (hypothetical, co-located)', short: 'Drone Base', kind: 'droneBase', lat: 42.2797, lon: -71.1436, real: false, coordNote: 'Hypothetical; co-located with the regional center.' },
  { id: 'MGH', name: 'Massachusetts General Hospital', short: 'MGH', kind: 'hospital', lat: 42.3631, lon: -71.0688, real: true, coordNote: APPROX, scheduledPatients: 42, droneReceiving: true },
  { id: 'BWH', name: "Brigham and Women's Hospital", short: 'Brigham', kind: 'hospital', lat: 42.3359, lon: -71.1072, real: true, coordNote: APPROX, scheduledPatients: 36, droneReceiving: true },
  { id: 'BMC', name: 'Boston Medical Center', short: 'BMC', kind: 'hospital', lat: 42.335, lon: -71.0725, real: true, coordNote: APPROX, scheduledPatients: 44, droneReceiving: true },
  { id: 'BIDMC', name: 'Beth Israel Deaconess Medical Center', short: 'BIDMC', kind: 'hospital', lat: 42.3389, lon: -71.106, real: true, coordNote: APPROX, scheduledPatients: 28, droneReceiving: true },
  { id: 'BCH', name: "Boston Children's Hospital", short: "Children's", kind: 'hospital', lat: 42.3374, lon: -71.1054, real: true, coordNote: APPROX, scheduledPatients: 52, droneReceiving: true },
  { id: 'TMC', name: 'Tufts Medical Center', short: 'Tufts MC', kind: 'hospital', lat: 42.3495, lon: -71.0637, real: true, coordNote: APPROX, scheduledPatients: 32, droneReceiving: true },
];

export const BOSTON_ZONES: RestrictedZone[] = [
  { id: 'Z-BOS', name: 'Airport exclusion (simplified)', lat: 42.3656, lon: -71.0096, radiusKm: 3, active: true, note: 'Illustrative circle around Logan International Airport. Real controlled airspace is far larger and more complex.' },
  { id: 'Z-DT', name: 'Downtown restricted area (illustrative)', lat: 42.3565, lon: -71.0605, radiusKm: 1, active: false, note: 'Illustrative zone for sensitivity experiments; inactive by default.' },
];

export function bostonNetwork(): Network {
  return {
    id: 'boston-v1',
    name: 'Boston tertiary network',
    city: 'Boston, MA',
    facilities: BOSTON_FACILITIES.map((f) => ({ ...f })),
    zones: BOSTON_ZONES.map((z) => ({ ...z })),
    notes:
      'Initial candidate study location. Hospitals at approximate public coordinates with synthetic patient counts; regional center and drone base are hypothetical.',
  };
}

/** A minimal starting point for building a network in another city with the editor. */
export function blankNetwork(lat: number, lon: number, city = 'Custom location'): Network {
  return {
    id: `custom-${Math.round(lat * 1000)}-${Math.round(lon * 1000)}`,
    name: 'Custom network',
    city,
    facilities: [
      { id: 'RBC', name: 'Regional Blood Center', short: 'Regional Center', kind: 'center', lat, lon, real: false, coordNote: 'Placed with the network editor.' },
      { id: 'BASE', name: 'Drone Operations Base', short: 'Drone Base', kind: 'droneBase', lat: lat + 0.0002, lon: lon + 0.0004, real: false, coordNote: 'Placed with the network editor.' },
      { id: 'H1', name: 'Tertiary Hospital 1', short: 'Hospital 1', kind: 'hospital', lat: lat + 0.04, lon: lon + 0.03, real: false, coordNote: 'Placed with the network editor.', scheduledPatients: 30, droneReceiving: true },
    ],
    zones: [],
    notes: 'User-built network.',
  };
}

export function centerOf(n: Network): Facility {
  const c = n.facilities.find((f) => f.kind === 'center');
  if (!c) throw new Error('Network has no regional blood center');
  return c;
}

export function baseOf(n: Network): Facility {
  return n.facilities.find((f) => f.kind === 'droneBase') ?? centerOf(n);
}

export function hospitalsOf(n: Network): Facility[] {
  return n.facilities.filter((f) => f.kind === 'hospital');
}

/** Structural problems that prevent a simulation from running. Empty when valid. */
export function validateNetwork(n: Network): string[] {
  const issues: string[] = [];
  const centers = n.facilities.filter((f) => f.kind === 'center');
  if (centers.length !== 1) issues.push(`The network needs exactly one regional blood center (found ${centers.length}).`);
  if (n.facilities.filter((f) => f.kind === 'droneBase').length > 1) issues.push('At most one drone base is supported.');
  if (hospitalsOf(n).length === 0) issues.push('Add at least one tertiary hospital.');
  const ids = new Set<string>();
  for (const f of n.facilities) {
    if (ids.has(f.id)) issues.push(`Duplicate facility id ${f.id}.`);
    ids.add(f.id);
    if (!Number.isFinite(f.lat) || !Number.isFinite(f.lon) || Math.abs(f.lat) > 90 || Math.abs(f.lon) > 180) issues.push(`${f.name} has invalid coordinates.`);
  }
  return issues;
}
