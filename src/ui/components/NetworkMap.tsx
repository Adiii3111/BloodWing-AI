// Leaflet map of the network digital twin. Uses free CARTO/OSM raster tiles (no API key);
// falls back to a plain schematic background when tiles cannot be loaded.

import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { haversineKm, type LatLon } from '../../engine/core/geo';
import type { Network } from '../../engine/domain/types';
import type { ModelParams } from '../../engine/domain/params';
import { TravelModel } from '../../engine/routing/travel';
import type { Simulation } from '../../engine/sim/simulation';

export interface MapRoute {
  path: LatLon[];
  color: string;
  dashed?: boolean;
  weight?: number;
  label?: string;
}

interface Props {
  network: Network;
  params: ModelParams;
  sim?: Simulation;
  tick?: number;
  routes?: MapRoute[];
  showCorridors?: boolean;
  showGround?: boolean;
  height?: 'short' | 'normal' | 'tall';
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onMapClick?: (lat: number, lon: number) => void;
  onMove?: (id: string, lat: number, lon: number) => void;
  draggable?: boolean;
}

const TILES = {
  dark: { url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', attr: '&copy; OpenStreetMap contributors &copy; CARTO' },
  osm: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '&copy; OpenStreetMap contributors' },
};
type Basemap = keyof typeof TILES | 'none';

function facilityIcon(kind: string, selected: boolean, label: string, labelRow: number) {
  const ring = selected ? 'stroke="#e6e9ef" stroke-width="2"' : 'stroke="#090b10" stroke-width="1.5"';
  let svg: string;
  if (kind === 'center') svg = `<svg width="22" height="22" viewBox="0 0 22 22"><rect x="2" y="2" width="18" height="18" rx="3" fill="#e0344b" ${ring}/><path d="M11 6c2.2 3 3.6 4.8 3.6 6.6a3.6 3.6 0 1 1-7.2 0C7.4 10.8 8.8 9 11 6z" fill="#fff"/></svg>`;
  else if (kind === 'droneBase') svg = `<svg width="20" height="20" viewBox="0 0 20 20"><polygon points="10,1 18,5.5 18,14.5 10,19 2,14.5 2,5.5" fill="#0d1017" stroke="#3fc8e4" stroke-width="2"/><circle cx="10" cy="10" r="2.5" fill="#3fc8e4"/></svg>`;
  else svg = `<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8.5" fill="#121620" ${selected ? 'stroke="#e6e9ef" stroke-width="2"' : 'stroke="#e0344b" stroke-width="2"'}/><path d="M8.6 5h2.8v3.6H15v2.8h-3.6V15H8.6v-3.6H5V8.6h3.6z" fill="#e0344b"/></svg>`;
  return L.divIcon({
    className: 'fac-icon',
    html: `<div style="position:relative">${svg}${label ? `<div class="fac-label" style="position:absolute;${labelRow % 2 === 1 ? 'right:24px;text-align:right' : 'left:24px'};top:${2 + 16 * Math.floor(labelRow / 2)}px">${label}</div>` : ''}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

function vehicleIcon(mode: 'drone' | 'ground', active: boolean) {
  const svg =
    mode === 'drone'
      ? `<svg width="16" height="16" viewBox="0 0 16 16"><polygon points="8,1 15,15 8,11 1,15" fill="${active ? '#3fc8e4' : '#2a6f80'}" stroke="#090b10" stroke-width="1"/></svg>`
      : `<svg width="14" height="14" viewBox="0 0 14 14"><rect x="1" y="1" width="12" height="12" rx="2" fill="${active ? '#f0b44c' : '#7a6235'}" stroke="#090b10" stroke-width="1"/></svg>`;
  return L.divIcon({ className: 'veh-icon', html: svg, iconSize: [16, 16], iconAnchor: [8, 8] });
}

export function NetworkMap(props: Props) {
  const { network, params, sim, tick, routes, showCorridors = true, showGround = true, height = 'normal', selectedId, onSelect, onMapClick, onMove, draggable } = props;
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const tileLayer = useRef<L.TileLayer | null>(null);
  const staticLayer = useRef<L.LayerGroup | null>(null);
  const routeLayer = useRef<L.LayerGroup | null>(null);
  const vehLayer = useRef<L.LayerGroup | null>(null);
  const [basemap, setBasemap] = useState<Basemap>('dark');
  const [tileFailed, setTileFailed] = useState(false);
  const cb = useRef({ onSelect, onMapClick, onMove });
  cb.current = { onSelect, onMapClick, onMove };

  // Corridor geometry from the same travel model the optimizer uses.
  const travel = useMemo(() => {
    try {
      return new TravelModel(network, params, null);
    } catch {
      return null;
    }
  }, [network, params]);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: true, attributionControl: true, preferCanvas: false }).setView([42.33, -71.1], 12);
    staticLayer.current = L.layerGroup().addTo(m);
    routeLayer.current = L.layerGroup().addTo(m);
    vehLayer.current = L.layerGroup().addTo(m);
    m.on('click', (e: L.LeafletMouseEvent) => cb.current.onMapClick?.(e.latlng.lat, e.latlng.lng));
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // Basemap tiles with failure detection.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    tileLayer.current?.remove();
    tileLayer.current = null;
    setTileFailed(false);
    if (basemap === 'none') return;
    let errors = 0;
    let loaded = 0;
    const t = L.tileLayer(TILES[basemap].url, { attribution: TILES[basemap].attr, maxZoom: 18, subdomains: 'abcd' });
    t.on('tileerror', () => {
      errors++;
      if (errors > 4 && loaded === 0) setTileFailed(true);
    });
    t.on('tileload', () => loaded++);
    t.addTo(m);
    tileLayer.current = t;
  }, [basemap]);

  // Facilities, zones, corridors and ground links.
  useEffect(() => {
    const m = map.current;
    const layer = staticLayer.current;
    if (!m || !layer) return;
    layer.clearLayers();
    for (const z of network.zones) {
      L.circle([z.lat, z.lon], {
        radius: z.radiusKm * 1000,
        color: z.active ? '#e0344b' : '#5c6478',
        weight: 1,
        dashArray: '4 4',
        fillColor: z.active ? '#e0344b' : '#5c6478',
        fillOpacity: z.active ? 0.07 : 0.03,
        interactive: true,
      })
        .bindPopup(`<b>${z.name}</b><br/>${z.active ? 'Active — drones may not enter' : 'Inactive'}<br/><span style="color:#8b93a7">${z.note}</span>`)
        .addTo(layer);
    }
    if (travel) {
      const hospitals = network.facilities.map((f, i) => ({ f, i })).filter((x) => x.f.kind === 'hospital');
      for (const { f, i } of hospitals) {
        if (showGround && travel.centerIdx >= 0) {
          const c = network.facilities[travel.centerIdx];
          L.polyline(
            [
              [c.lat, c.lon],
              [f.lat, f.lon],
            ],
            { color: '#f0b44c', weight: 1.2, opacity: 0.45, dashArray: '2 6' },
          )
            .bindTooltip(`Ground link (schematic): ${travel.groundKm[travel.centerIdx][i].toFixed(1)} km road-distance estimate — not actual road geometry`, { sticky: true })
            .addTo(layer);
        }
        if (showCorridors) {
          const leg = travel.droneLegs[travel.baseIdx][i];
          if (Number.isFinite(leg.km))
            L.polyline(
              leg.path.map((p) => [p.lat, p.lon] as [number, number]),
              { color: '#3fc8e4', weight: 1.4, opacity: 0.55 },
            )
              .bindTooltip(`Hypothetical drone corridor: ${leg.km.toFixed(1)} km${leg.path.length > 2 ? ' (detours around restricted zone)' : ''}`, { sticky: true })
              .addTo(layer);
        }
      }
    }
    // Stack labels of facilities that sit close together; merge a co-located base into the center label.
    const placed: { lat: number; lon: number }[] = [];
    const center = network.facilities.find((x) => x.kind === 'center');
    for (const f of network.facilities) {
      const near = (g: { lat: number; lon: number }) => haversineKm(f, g) < 0.6;
      let label = f.short;
      if (f.kind === 'droneBase' && center && haversineKm(f, center) < 0.3) label = '';
      if (f.kind === 'center') {
        const base = network.facilities.find((x) => x.kind === 'droneBase');
        if (base && haversineKm(f, base) < 0.3) label = `${f.short} + ${base.short}`;
      }
      const row = label ? placed.filter(near).length : 0;
      if (label) placed.push(f);
      const mk = L.marker([f.lat, f.lon], { icon: facilityIcon(f.kind, f.id === selectedId, label, row), draggable: !!draggable, zIndexOffset: f.kind === 'hospital' ? 0 : 200 });
      mk.bindPopup(
        `<b>${f.name}</b><br/><span style="color:#8b93a7">${f.kind === 'hospital' ? 'Tertiary hospital' : f.kind === 'center' ? 'Regional blood center' : 'Drone base'} · ${f.real ? 'real institution, approximate location' : 'hypothetical site'}</span>${
          f.kind === 'hospital' ? `<br/>Synthetic scheduled patients: ${f.scheduledPatients ?? 0}<br/>Drone receiving point: ${f.droneReceiving ? 'assumed' : 'none'}` : ''
        }<br/><span style="color:#5c6478">${f.coordNote}</span>`,
      );
      mk.on('click', () => cb.current.onSelect?.(f.id));
      mk.on('dragend', () => {
        const ll = mk.getLatLng();
        cb.current.onMove?.(f.id, ll.lat, ll.lng);
      });
      mk.addTo(layer);
    }
  }, [network, travel, showCorridors, showGround, selectedId, draggable]);

  // Fit to the network when its facility set changes.
  const fitKey = network.facilities.map((f) => f.id).join('|') + network.id;
  useEffect(() => {
    const m = map.current;
    if (!m || network.facilities.length === 0) return;
    const b = L.latLngBounds(network.facilities.map((f) => [f.lat, f.lon] as [number, number]));
    const fit = () => {
      m.invalidateSize();
      m.fitBounds(b.pad(0.2), { maxZoom: 14 });
    };
    fit();
    const t = setTimeout(fit, 120);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // Highlighted routes (optimizer output).
  useEffect(() => {
    const layer = routeLayer.current;
    if (!layer) return;
    layer.clearLayers();
    for (const r of routes ?? []) {
      const pl = L.polyline(
        r.path.map((p) => [p.lat, p.lon] as [number, number]),
        { color: r.color, weight: r.weight ?? 3, opacity: 0.9, dashArray: r.dashed ? '6 6' : undefined },
      );
      if (r.label) pl.bindTooltip(r.label, { sticky: true });
      pl.addTo(layer);
    }
  }, [routes]);

  // Live vehicles from the running simulation.
  useEffect(() => {
    const layer = vehLayer.current;
    if (!layer) return;
    layer.clearLayers();
    if (!sim) return;
    for (const vp of sim.vehiclePositions()) {
      const active = vp.mission?.status === 'active';
      if (active && vp.mission) {
        const remaining = vp.mission.legs.filter((l) => l.arrive >= sim.now);
        for (const leg of remaining)
          L.polyline(
            leg.path.map((p) => [p.lat, p.lon] as [number, number]),
            { color: vp.vehicle.mode === 'drone' ? '#3fc8e4' : '#f0b44c', weight: 2, opacity: leg.payloadUnits > 0 ? 0.9 : 0.4, dashArray: leg.payloadUnits > 0 ? undefined : '3 5' },
          ).addTo(layer);
      }
      if (!active) continue;
      L.marker([vp.pos.lat, vp.pos.lon], { icon: vehicleIcon(vp.vehicle.mode, active), interactive: true, zIndexOffset: 500 })
        .bindTooltip(`${vp.vehicle.label}${vp.vehicle.role === 'contingency' ? ' (contingency)' : ''} · ${vp.payload} units on board`)
        .addTo(layer);
    }
  }, [sim, tick]);

  const cls = height === 'tall' ? 'map tall' : height === 'short' ? 'map short' : 'map';
  return (
    <div className={cls}>
      <div ref={el} style={{ position: 'absolute', inset: 0, background: tileFailed || basemap === 'none' ? 'repeating-linear-gradient(0deg,#0b0e14 0 39px,#121722 39px 40px),repeating-linear-gradient(90deg,#0b0e14 0 39px,#121722 39px 40px)' : undefined }} />
      <div className="map-tools">
        <div className="seg" style={{ background: 'rgba(13,16,23,0.94)' }}>
          {(['dark', 'osm', 'none'] as Basemap[]).map((b) => (
            <button key={b} className={basemap === b ? 'on' : ''} onClick={() => setBasemap(b)}>
              {b === 'dark' ? 'Dark' : b === 'osm' ? 'OSM' : 'Schematic'}
            </button>
          ))}
        </div>
      </div>
      <div className="map-legend">
        <div>
          <span className="legend-line" style={{ borderColor: '#3fc8e4' }} />
          Hypothetical drone corridor
        </div>
        <div>
          <span className="legend-line dashed" style={{ borderColor: '#f0b44c' }} />
          Ground link (schematic, not road geometry)
        </div>
        <div>
          <span className="legend-line dashed" style={{ borderColor: '#e0344b' }} />
          Restricted airspace (illustrative)
        </div>
        {tileFailed && <div className="amber">Basemap tiles unavailable — schematic background shown.</div>}
      </div>
    </div>
  );
}
