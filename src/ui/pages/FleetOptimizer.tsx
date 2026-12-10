import { useMemo, useState } from 'react';
import { useStore } from '../state/store';
import { Badge, PageHead, Panel, ParamField, Seg, Stat, Tabs } from '../components/ui';
import { NetworkMap, type MapRoute } from '../components/NetworkMap';
import { TravelModel } from '../../engine/routing/travel';
import { solveRouting, type Solution, type RouteStop } from '../../engine/routing/vrp';
import { bostonNetwork, blankNetwork, hospitalsOf, validateNetwork } from '../../engine/domain/network';
import { droneUnitCapacity } from '../../engine/domain/params';
import { REASON_LABEL, type Facility, type Mode, type Network } from '../../engine/domain/types';
import { clock, fmt, minutes } from '../format';
import { downloadJson } from '../download';

const DRONE_SHADES = ['var(--cyan)', '#4f8fc4', '#1f5a8a', '#7aa9d4', '#2c74b0', '#5b7fa6'];
const GROUND_SHADES = ['var(--amber)', '#c98f2c', '#9c6a14', '#d9a85a'];

interface StopRow {
  id: string;
  units: number;
  offset: number; // minutes after the planning time
}

function Optimizer() {
  const { config } = useStore();
  const { network, params } = config;
  const hospitals = hospitalsOf(network);
  const [rows, setRows] = useState<StopRow[]>(() => hospitals.map((h, i) => ({ id: h.id, units: i % 3 === 2 ? 0 : 1 + (i % 2), offset: 120 + 30 * i })));
  const [method, setMethod] = useState<'auto' | 'exact' | 'heuristic' | 'direct'>('auto');
  const [hour, setHour] = useState(10);
  const [drones, setDrones] = useState(params.drone.fleetSize);
  const [vans, setVans] = useState(params.ground.fleetSize);
  const [result, setResult] = useState<{ drone: Solution; ground: Solution; stops: RouteStop[]; ids: string[]; t0: number } | null>(null);
  const travel = useMemo(() => new TravelModel(network, params, null), [network, params]);
  const syncRows = rows.filter((r) => hospitals.some((h) => h.id === r.id));
  for (const h of hospitals) if (!syncRows.some((r) => r.id === h.id)) syncRows.push({ id: h.id, units: 0, offset: 180 });

  const run = () => {
    const t0 = 1440 + hour * 60; // a Tuesday
    const active = syncRows.filter((r) => r.units > 0);
    const stops: RouteStop[] = active.map((r, i) => ({ siteIdx: travel.idx(r.id), units: r.units, latest: t0 + r.offset, earliest: t0 + r.offset - params.jit.maxEarlyArrivalMin, ready: t0, refs: [i], mustGo: true }));
    const common = { stops, now: t0, travel, params, method } as const;
    const drone = solveRouting({ ...common, mode: 'drone' as Mode, vehicleAvailable: Array.from({ length: drones }, () => t0) });
    const ground = solveRouting({ ...common, mode: 'ground' as Mode, vehicleAvailable: Array.from({ length: vans }, () => t0) });
    setResult({ drone, ground, stops, ids: active.map((r) => r.id), t0 });
  };

  const routes: MapRoute[] = [];
  if (result) {
    result.drone.routes.forEach((r, k) =>
      r.legs.forEach((l) => routes.push({ path: travel.droneLegs[l.from][l.to].path, color: DRONE_SHADES[k % DRONE_SHADES.length], weight: l.payloadUnits > 0 ? 3.5 : 2, dashed: l.payloadUnits === 0, label: `Drone route ${k + 1}: ${l.payloadUnits} units on board` })),
    );
    result.ground.routes.forEach((r, k) =>
      r.legs.forEach((l) =>
        routes.push({ path: [network.facilities[l.from], network.facilities[l.to]], color: GROUND_SHADES[k % GROUND_SHADES.length], weight: 2.5, dashed: true, label: `Ground route ${k + 1} (schematic straight line; distance uses circuity factor)` }),
      ),
    );
  }

  const summary = (s: Solution) => {
    const km = s.routes.reduce((a, r) => a + r.km, 0);
    const lastArrival = Math.max(0, ...s.routes.map((r) => Math.max(...r.arrivals)));
    const stopsServed = s.routes.reduce((a, r) => a + r.seq.length, 0);
    return { km, missions: s.routes.length, stopsServed, energy: s.routes.reduce((a, r) => a + r.energyWh, 0), lastArrival, units: s.routes.reduce((a, r) => a + r.units, 0) };
  };

  return (
    <div className="stack">
      <div className="grid g-side">
        <Panel title="Delivery requests (one planning epoch)">
          <div className="stack" style={{ gap: 10 }}>
            <div className="grid g3">
              <label className="field">
                <span>Planning time (Tue, h)</span>
                <input className="input mono" type="number" min={0} max={22} value={hour} onChange={(e) => setHour(Math.max(0, Math.min(22, Number(e.target.value) || 0)))} />
              </label>
              <label className="field">
                <span>Drones</span>
                <input className="input mono" type="number" min={0} max={20} value={drones} onChange={(e) => setDrones(Math.max(0, Number(e.target.value) || 0))} />
              </label>
              <label className="field">
                <span>Vans</span>
                <input className="input mono" type="number" min={0} max={20} value={vans} onChange={(e) => setVans(Math.max(0, Number(e.target.value) || 0))} />
              </label>
            </div>
            <table className="t">
              <thead>
                <tr>
                  <th>Hospital</th>
                  <th className="num">Units</th>
                  <th className="num">Deadline (+min)</th>
                </tr>
              </thead>
              <tbody>
                {syncRows.map((r, i) => (
                  <tr key={r.id}>
                    <td>{network.facilities.find((f) => f.id === r.id)?.short}</td>
                    <td className="num">
                      <input className="input mono" style={{ width: 64 }} type="number" min={0} max={20} value={r.units} onChange={(e) => setRows(syncRows.map((x, j) => (j === i ? { ...x, units: Math.max(0, Number(e.target.value) || 0) } : x)))} aria-label="Units" />
                    </td>
                    <td className="num">
                      <input className="input mono" style={{ width: 76 }} type="number" min={10} step={10} value={r.offset} onChange={(e) => setRows(syncRows.map((x, j) => (j === i ? { ...x, offset: Math.max(10, Number(e.target.value) || 10) } : x)))} aria-label="Deadline offset" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="row">
              <Seg
                value={method}
                onChange={setMethod}
                options={[
                  { value: 'auto', label: 'Auto' },
                  { value: 'exact', label: 'Exact' },
                  { value: 'heuristic', label: 'Heuristic' },
                  { value: 'direct', label: 'Direct' },
                ]}
              />
              <button className="btn primary" onClick={run}>
                Optimize
              </button>
            </div>
            <p className="tiny dim">
              Drone capacity {droneUnitCapacity(params.drone)} units · van capacity {params.ground.capacityUnits} units. Both modes solve the same requests with the same method so ground
              consolidation is a fair baseline. Auto uses the exact method up to 7 stops.
            </p>
          </div>
        </Panel>
        <NetworkMap network={network} params={params} routes={routes} showCorridors={!result} showGround={!result} height="tall" />
      </div>
      {result && (
        <div className="grid g2">
          {(['drone', 'ground'] as const).map((mode) => {
            const s = result[mode];
            const sm = summary(s);
            return (
              <Panel
                key={mode}
                title={`${mode === 'drone' ? 'Drone milk-run' : 'Ground consolidation (baseline)'}`}
                actions={
                  <>
                    <Badge tone={s.optimal ? 'green' : 'amber'}>{s.method}{s.optimal ? ' · optimal' : ''}</Badge>
                    <span className="tiny dim">{fmt(s.runtimeMs, 0)} ms</span>
                  </>
                }
              >
                <div className="stats">
                  <Stat label="Routes" value={sm.missions} />
                  <Stat label="Distance" value={fmt(sm.km, 1)} unit="km" accent={mode === 'drone' ? 'cyan' : 'amber'} />
                  <Stat label="Stops served" value={`${sm.stopsServed}/${result.stops.length}`} accent={sm.stopsServed < result.stops.length ? 'crimson' : 'green'} />
                  {mode === 'drone' && <Stat label="Energy" value={fmt(sm.energy, 0)} unit="Wh" />}
                </div>
                <p className="tiny dim mt">{s.note}</p>
                <table className="t mt">
                  <thead>
                    <tr>
                      <th>Route</th>
                      <th>Sequence</th>
                      <th className="num">Units</th>
                      <th className="num">Depart</th>
                      <th className="num">Arrivals</th>
                      <th className="num">Payload by leg</th>
                      <th className="num">km</th>
                      {mode === 'drone' && <th className="num">Battery end</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {s.routes.map((r, k) => (
                      <tr key={k}>
                        <td>
                          <span style={{ color: (mode === 'drone' ? DRONE_SHADES : GROUND_SHADES)[k % 6 % (mode === 'drone' ? 6 : 4)] }}>■</span> {k + 1}
                        </td>
                        <td className="small">{r.seq.map((i) => result.ids[i]).join(' → ')} → base</td>
                        <td className="num">{r.units}</td>
                        <td className="num">{clock(r.depart)}</td>
                        <td className="num small">
                          {r.arrivals.map((t, i) => (
                            <span key={i} style={{ color: t > result.stops[r.seq[i]].latest + 1e-6 ? 'var(--crimson)' : undefined }}>
                              {clock(t)}{' '}
                            </span>
                          ))}
                        </td>
                        <td className="num small mono">{r.legs.map((l) => l.payloadUnits).join(' → ')}</td>
                        <td className="num">{fmt(r.km, 1)}</td>
                        {mode === 'drone' && <td className="num">{fmt(r.batteryEndPct, 0)}%</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {s.unserved.length > 0 && (
                  <div className="callout crimson mt small">
                    Unserved:{' '}
                    {s.unserved.map((u) => (
                      <span key={u.stop}>
                        {result.ids[u.stop]} ({REASON_LABEL[u.reason]}){' '}
                      </span>
                    ))}
                    — these requests would need another mode, another epoch or more vehicles.
                  </div>
                )}
                <p className="tiny dim mt">
                  Last arrival {sm.lastArrival ? clock(sm.lastArrival) : '—'} · makespan from planning time {sm.lastArrival ? minutes(sm.lastArrival - result.t0) : '—'}
                </p>
              </Panel>
            );
          })}
        </div>
      )}
    </div>
  );
}

function NetworkEditor() {
  const { config, setNetwork } = useStore();
  const net = config.network;
  const [mode, setMode] = useState<'select' | 'hospital' | 'zone'>('select');
  const [sel, setSel] = useState<string | null>(null);
  const issues = validateNetwork(net);
  const update = (f: (n: Network) => void) => {
    const n = structuredClone(net);
    f(n);
    if (validateNetwork(n).length === 0 || validateNetwork(n).length <= validateNetwork(net).length) setNetwork(n);
  };
  const setFac = (id: string, patch: Partial<Facility>) => update((n) => Object.assign(n.facilities.find((f) => f.id === id)!, patch));
  const onMapClick = (lat: number, lon: number) => {
    if (mode === 'hospital')
      update((n) => {
        let k = n.facilities.length + 1;
        while (n.facilities.some((f) => f.id === `H${k}`)) k++;
        n.facilities.push({ id: `H${k}`, name: `Tertiary Hospital ${k}`, short: `Hosp ${k}`, kind: 'hospital', lat, lon, real: false, coordNote: 'Placed with the network editor (hypothetical).', scheduledPatients: 30, droneReceiving: true });
      });
    else if (mode === 'zone')
      update((n) => {
        n.zones.push({ id: `Z${Date.now() % 100000}`, name: 'Restricted zone', lat, lon, radiusKm: 0.8, active: true, note: 'Added with the network editor (illustrative).' });
      });
  };
  return (
    <div className="stack">
      <div className="row">
        <Seg
          value={mode}
          onChange={setMode}
          options={[
            { value: 'select', label: 'Select / drag' },
            { value: 'hospital', label: 'Click to add hospital' },
            { value: 'zone', label: 'Click to add zone' },
          ]}
        />
        <button className="btn" onClick={() => setNetwork(bostonNetwork())}>
          Reset to Boston
        </button>
        <button
          className="btn"
          onClick={() => {
            const c = net.facilities.find((f) => f.kind === 'center') ?? net.facilities[0];
            setNetwork(blankNetwork(c?.lat ?? 42.36, c?.lon ?? -71.06));
          }}
        >
          New blank network here
        </button>
        <button className="btn ghost" onClick={() => downloadJson(`network-${net.id}.json`, net)}>
          Export JSON
        </button>
        <label className="btn ghost">
          Import JSON
          <input
            type="file"
            accept="application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const n = JSON.parse(await f.text()) as Network;
                const v = validateNetwork(n);
                if (v.length) alert(`Network rejected:\n${v.join('\n')}`);
                else setNetwork(n);
              } catch {
                alert('Could not read that file as a network JSON.');
              }
            }}
          />
        </label>
      </div>
      {issues.length > 0 && <div className="callout crimson small">{issues.join(' ')}</div>}
      <div className="grid g-main">
        <NetworkMap
          network={net}
          params={config.params}
          height="tall"
          draggable={mode === 'select'}
          selectedId={sel}
          onSelect={setSel}
          onMapClick={onMapClick}
          onMove={(id, lat, lon) => setFac(id, { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, coordNote: 'Moved with the network editor.' })}
        />
        <div className="stack">
          <Panel title="Facilities" flush>
            <div className="table-wrap" style={{ maxHeight: 360 }}>
              <table className="t">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th className="num">Patients</th>
                    <th>Drone pad</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {net.facilities.map((f) => (
                    <tr key={f.id} className={sel === f.id ? 'sel' : ''} onClick={() => setSel(f.id)}>
                      <td>
                        <input className="input" defaultValue={f.short} key={f.id + f.short} onBlur={(e) => e.target.value && setFac(f.id, { short: e.target.value })} aria-label="Short name" />
                        <div className="tiny dim">
                          {f.kind} · {f.real ? 'real (approx.)' : 'hypothetical'} · {f.lat.toFixed(4)}, {f.lon.toFixed(4)}
                        </div>
                      </td>
                      <td className="num">
                        {f.kind === 'hospital' && (
                          <input
                            className="input mono"
                            style={{ width: 64 }}
                            type="number"
                            min={0}
                            defaultValue={f.scheduledPatients}
                            key={f.id + String(f.scheduledPatients)}
                            onBlur={(e) => setFac(f.id, { scheduledPatients: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                            aria-label="Scheduled patients"
                          />
                        )}
                      </td>
                      <td>{f.kind === 'hospital' && <input type="checkbox" checked={f.droneReceiving !== false} onChange={(e) => setFac(f.id, { droneReceiving: e.target.checked })} aria-label="Drone receiving point" />}</td>
                      <td>
                        {f.kind === 'hospital' && (
                          <button className="btn sm ghost" onClick={() => update((n) => (n.facilities = n.facilities.filter((x) => x.id !== f.id)))} aria-label="Remove">
                            ✕
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="Restricted airspace (illustrative)" flush>
            <table className="t">
              <thead>
                <tr>
                  <th>Zone</th>
                  <th className="num">Radius km</th>
                  <th>Active</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {net.zones.map((z, i) => (
                  <tr key={z.id}>
                    <td className="small">{z.name}</td>
                    <td className="num">
                      <input
                        className="input mono"
                        style={{ width: 64 }}
                        type="number"
                        step={0.1}
                        min={0.1}
                        defaultValue={z.radiusKm}
                        key={z.id + z.radiusKm}
                        onBlur={(e) => update((n) => (n.zones[i].radiusKm = Math.max(0.1, Number(e.target.value) || 0.1)))}
                        aria-label="Radius"
                      />
                    </td>
                    <td>
                      <input type="checkbox" checked={z.active} onChange={(e) => update((n) => (n.zones[i].active = e.target.checked))} aria-label="Active" />
                    </td>
                    <td>
                      <button className="btn sm ghost" onClick={() => update((n) => n.zones.splice(i, 1))} aria-label="Remove zone">
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
          <p className="tiny dim">
            Hospital locations are approximate public locations; patient counts, drone pads, the regional center and the drone base are hypothetical. Restricted zones are simplified
            illustrations, not real airspace. Any change restarts the live simulation.
          </p>
        </div>
      </div>
    </div>
  );
}

export function FleetOptimizer() {
  const [tab, setTab] = useState<'optimizer' | 'network' | 'fleet'>('optimizer');
  return (
    <>
      <PageHead
        eyebrow="Fleet & Milk-Run Optimizer"
        title="Capacitated routing with time windows"
        lede="The optimizer used inside the simulation, exposed as a sandbox. Drone routes respect payload, battery with reserve and return to base, cold-chain hold time, operating hours and restricted corridors; ground consolidation solves the same requests as a baseline."
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'optimizer', label: 'Milk-run optimizer' },
          { id: 'network', label: 'Network editor (digital twin)' },
          { id: 'fleet', label: 'Fleet parameters' },
        ]}
      />
      {tab === 'optimizer' && <Optimizer />}
      {tab === 'network' && <NetworkEditor />}
      {tab === 'fleet' && (
        <div className="grid g2">
          <Panel title="Drone fleet">
            <div className="form-grid">
              {[
                'drone.fleetSize',
                'drone.payloadKg',
                'drone.packagingKg',
                'drone.unitWeightKg',
                'drone.cruiseKmh',
                'drone.batteryWh',
                'drone.whPerKmEmpty',
                'drone.whPerKmPerKg',
                'drone.takeoffLandingWh',
                'drone.takeoffLandingMin',
                'drone.reservePct',
                'drone.chargeKw',
                'drone.turnaroundMin',
                'drone.unloadMin',
                'drone.coldChainMin',
                'drone.failureProb',
                'drone.repairHours',
                'drone.opStartHour',
                'drone.opEndHour',
                'drone.operatorRatio',
              ].map((k) => (
                <ParamField key={k} k={k} />
              ))}
            </div>
          </Panel>
          <div className="stack">
            <Panel title="Ground fleet">
              <div className="form-grid">
                {['ground.fleetSize', 'ground.contingencyFleet', 'ground.capacityUnits', 'ground.freeFlowKmh', 'ground.circuity', 'ground.peakFactor', 'ground.trafficScale', 'ground.unloadMin', 'ground.coldChainMin', 'ground.incidentProb', 'ground.incidentDelayMeanMin', 'ground.fuelLPer100km'].map((k) => (
                  <ParamField key={k} k={k} />
                ))}
              </div>
            </Panel>
            <Panel title="Weather">
              <div className="form-grid">
                {['weather.severeEpisodeProbPerDay', 'weather.severeMinHours', 'weather.severeMaxHours', 'weather.marginalDayProb', 'weather.marginalSpeedFactor', 'weather.marginalEnergyFactor'].map((k) => (
                  <ParamField key={k} k={k} />
                ))}
              </div>
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}
