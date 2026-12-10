// Geometry for the network digital twin.
//
// Ground distances are great-circle distances multiplied by a road-circuity factor
// (no road network or paid routing API is used). Drone distances follow the shortest
// path around active restricted zones, found on a visibility graph whose obstacles are
// the zones inflated to circumscribing polygons. These corridors are hypothetical and
// carry no implication of airspace authorisation.

export interface LatLon {
  lat: number;
  lon: number;
}

const EARTH_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Local equirectangular projection (km) around an origin; accurate to well under 1% at city scale. */
export function toXY(p: LatLon, origin: LatLon): [number, number] {
  const kx = 111.32 * Math.cos(rad(origin.lat));
  return [(p.lon - origin.lon) * kx, (p.lat - origin.lat) * 110.574];
}

export function fromXY(x: number, y: number, origin: LatLon): LatLon {
  const kx = 111.32 * Math.cos(rad(origin.lat));
  return { lat: origin.lat + y / 110.574, lon: origin.lon + x / kx };
}

export interface CircleZone extends LatLon {
  radiusKm: number;
}

/** Shortest distance (km) from segment a–b to point c, in the local projection around c. */
export function segmentPointDistanceKm(a: LatLon, b: LatLon, c: LatLon): number {
  const [ax, ay] = toXY(a, c);
  const [bx, by] = toXY(b, c);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

export function segmentCrossesZone(a: LatLon, b: LatLon, z: CircleZone): boolean {
  return segmentPointDistanceKm(a, b, z) < z.radiusKm - 1e-9;
}

export function pointInZone(p: LatLon, z: CircleZone): boolean {
  return haversineKm(p, z) < z.radiusKm - 1e-9;
}

export function polylineKm(path: LatLon[]): number {
  let d = 0;
  for (let i = 1; i < path.length; i++) d += haversineKm(path[i - 1], path[i]);
  return d;
}

/** Position at fraction f ∈ [0, 1] of a polyline's length. */
export function alongPath(path: LatLon[], f: number): LatLon {
  if (path.length === 0) throw new Error('empty path');
  if (path.length === 1 || f <= 0) return path[0];
  if (f >= 1) return path[path.length - 1];
  const segs: number[] = [];
  for (let i = 1; i < path.length; i++) segs.push(haversineKm(path[i - 1], path[i]));
  let target = f * segs.reduce((s, x) => s + x, 0);
  for (let i = 0; i < segs.length; i++) {
    if (target <= segs[i] || i === segs.length - 1) {
      const g = segs[i] === 0 ? 1 : Math.min(1, target / segs[i]);
      const a = path[i];
      const b = path[i + 1];
      return { lat: a.lat + (b.lat - a.lat) * g, lon: a.lon + (b.lon - a.lon) * g };
    }
    target -= segs[i];
  }
  return path[path.length - 1];
}

export interface PathResult {
  km: number;
  path: LatLon[];
  /** False when every path is blocked (e.g. an endpoint lies inside a restricted zone). */
  feasible: boolean;
}

const POLY_SIDES = 16;

/**
 * Shortest obstacle-avoiding path between two points.
 * Each zone is replaced by a regular polygon that circumscribes it (with a 2% margin), so a
 * path along polygon edges never enters the zone. Dijkstra runs on the visibility graph of
 * the endpoints and all polygon vertices that lie outside every zone.
 */
export function avoidZonesPath(a: LatLon, b: LatLon, zones: CircleZone[]): PathResult {
  if (zones.some((z) => pointInZone(a, z) || pointInZone(b, z))) return { km: Infinity, path: [a, b], feasible: false };
  const blocking = zones.filter((z) => z.radiusKm > 0);
  const clear = (p: LatLon, q: LatLon) => blocking.every((z) => !segmentCrossesZone(p, q, z));
  if (clear(a, b)) return { km: haversineKm(a, b), path: [a, b], feasible: true };

  const nodes: LatLon[] = [a, b];
  for (const z of blocking) {
    const r = (z.radiusKm / Math.cos(Math.PI / POLY_SIDES)) * 1.02;
    for (let k = 0; k < POLY_SIDES; k++) {
      const ang = (2 * Math.PI * k) / POLY_SIDES;
      const v = fromXY(r * Math.cos(ang), r * Math.sin(ang), z);
      if (blocking.every((o) => !pointInZone(v, o))) nodes.push(v);
    }
  }
  const n = nodes.length;
  const dist = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array<boolean>(n).fill(false);
  dist[0] = 0;
  for (let it = 0; it < n; it++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u === -1 || dist[i] < dist[u])) u = i;
    if (u === -1 || dist[u] === Infinity) break;
    if (u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v] || v === u) continue;
      const w = haversineKm(nodes[u], nodes[v]);
      if (dist[u] + w < dist[v] && clear(nodes[u], nodes[v])) {
        dist[v] = dist[u] + w;
        prev[v] = u;
      }
    }
  }
  if (dist[1] === Infinity) return { km: Infinity, path: [a, b], feasible: false };
  const path: LatLon[] = [];
  for (let v = 1; v !== -1; v = prev[v]) path.unshift(nodes[v]);
  return { km: dist[1], path, feasible: true };
}
