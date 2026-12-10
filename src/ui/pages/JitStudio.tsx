import { useMemo, useState } from 'react';
import { useStore } from '../state/store';
import { Badge, PageHead, Panel, ParamField, Stat } from '../components/ui';
import { jitTimeline, type JitTimeline } from '../../engine/sim/jit';
import { requirementFor } from '../../engine/sim/inventory';
import { evaluateRoute, type RoutePlan } from '../../engine/routing/vrp';
import { REASON_LABEL, type Appointment, type Mode } from '../../engine/domain/types';
import { clock, fmt, minutes, simTime } from '../format';

const KIND_COLOR: Record<string, string> = { center: 'var(--muted)', transport: 'var(--cyan)', buffer: 'var(--amber)', hospital: 'var(--violet)', clinical: 'var(--crimson)' };

function Gantt({ tl, from, to }: { tl: JitTimeline; from: number; to: number }) {
  const span = Math.max(1, to - from);
  const x = (t: number) => `${(100 * (t - from)) / span}%`;
  return (
    <div className="gantt">
      {tl.steps.map((s) => (
        <div className="gantt-row" key={s.key}>
          <div className="small muted">{s.label}</div>
          <div className="gantt-track">
            <div className="gantt-bar" style={{ left: x(s.start), width: `${(100 * Math.max(0.5, s.end - s.start)) / span}%`, background: s.key === 'travel' && tl.mode === 'ground' ? 'var(--amber)' : KIND_COLOR[s.kind] }} title={`${clock(s.start)} – ${clock(s.end)}`} />
          </div>
        </div>
      ))}
      <div className="gantt-row">
        <div />
        <div className="row small dim" style={{ justifyContent: 'space-between' }}>
          <span className="mono">{clock(from)}</span>
          <span className="mono">{clock((from + to) / 2)}</span>
          <span className="mono">{clock(to)}</span>
        </div>
      </div>
    </div>
  );
}

interface Check {
  label: string;
  ok: boolean;
  detail: string;
}

/**
 * Feasibility of a single direct delivery for an appointment, evaluated at time `asOf`.
 * Open appointments are evaluated now; past ones as of when the request became known.
 */
function evaluate(a: Appointment, mode: Mode, sim: ReturnType<typeof useStore>['sim'], asOf: number): { tl: JitTimeline; plan: RoutePlan; checks: Check[] } {
  const live = asOf === sim.now;
  const p = sim.params;
  const site = sim.travel.idx(a.hospitalId);
  const tl = jitTimeline(a.time, site, mode, sim.travel, p);
  const plan = evaluateRoute([0], {
    mode,
    stops: [{ siteIdx: site, units: a.units, earliest: tl.earliestArrival, latest: tl.latestArrival, ready: asOf, refs: [], mustGo: true }],
    vehicleAvailable: [asOf],
    now: asOf,
    travel: sim.travel,
    params: p,
  });
  const req = requirementFor(a, p);
  const statuses = ['available' as const];
  const avail = sim.inventory.select('center', statuses, req, 0, sim.now) ?? [];
  const reserved = [...sim.inventory.units.values()].filter((u) => u.apptId === a.id && u.status !== 'transfused').length;
  const checks: Check[] = [];
  if (live)
    checks.push({
      label: 'Compatible stock',
      ok: reserved >= a.units || avail.length + reserved >= a.units,
      detail: `${reserved} reserved for this appointment · ${avail.length} other compatible units available (${a.group}${a.profile ? `, profile ${a.profile}` : ''}, max age ${a.maxUnitAgeDays} d)`,
    });
  checks.push({ label: live ? 'Deadline reachable from now' : 'Deadline reachable when requested', ok: tl.latestCenterPrepStart >= asOf, detail: `Latest center preparation start ${simTime(tl.latestCenterPrepStart)}` });
  if (mode === 'drone') {
    const cap = Math.floor((p.drone.payloadKg - p.drone.packagingKg) / p.drone.unitWeightKg);
    checks.push({ label: 'Payload', ok: a.units <= cap, detail: `${a.units} units × ${p.drone.unitWeightKg} kg + ${p.drone.packagingKg} kg packaging vs ${p.drone.payloadKg} kg (capacity ${cap} units)` });
    const leg = sim.travel.droneLegs[sim.travel.baseIdx][site];
    checks.push({ label: 'Permitted corridor', ok: Number.isFinite(leg.km), detail: Number.isFinite(leg.km) ? `${fmt(leg.km, 1)} km${leg.path.length > 2 ? ' with detour around restricted airspace' : ''}` : 'Destination unreachable without entering restricted airspace' });
    checks.push({ label: 'Drone receiving point', ok: sim.network.facilities[site].droneReceiving !== false, detail: sim.network.facilities[site].droneReceiving !== false ? 'Assumed available (hypothetical)' : 'Not available at this hospital' });
    const sev = sim.weather.severeDuring(tl.latestDispatch - 30, tl.latestArrival + 60);
    checks.push({ label: 'Weather', ok: !sev, detail: sev ? 'Severe-weather episode overlaps the planned flight window (perfect forecast assumed)' : `Forecast at dispatch: ${sim.weather.stateAt(tl.latestDispatch)}` });
    if (plan.feasible) checks.push({ label: 'Battery incl. return & reserve', ok: true, detail: `${fmt(plan.energyWh, 0)} Wh used · ${fmt(plan.batteryEndPct, 0)}% remaining (reserve ${p.drone.reservePct}%)` });
  }
  checks.push({ label: 'Cold-chain hold', ok: plan.feasible || plan.reason !== 'cold-chain', detail: plan.feasible ? `${fmt(plan.coldChainMin, 0)} min from loading to last drop (limit ${mode === 'drone' ? p.drone.coldChainMin : p.ground.coldChainMin} min)` : '' });
  return { tl, plan, checks };
}

export function JitStudio() {
  const { sim, tick, config } = useStore();
  void tick;
  const candidates = useMemo(
    () => [...sim.appts.values()].filter((a) => a.status !== 'cancelled').sort((a, b) => Math.abs(a.time - sim.now - 600) - Math.abs(b.time - sim.now - 600)).slice(0, 80).sort((a, b) => a.time - b.time),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sim, tick],
  );
  const [selId, setSelId] = useState<number | null>(null);
  const a = (selId !== null ? sim.appts.get(selId) : undefined) ?? candidates.find((c) => c.time > sim.now + 120) ?? candidates[0];
  const open = !!a && a.status === 'scheduled' && a.time > sim.now;
  const asOf = a ? (open ? sim.now : Math.min(a.confirmAt, a.time - 360)) : 0;
  const drone = a ? evaluate(a, 'drone', sim, asOf) : null;
  const ground = a ? evaluate(a, 'ground', sim, asOf) : null;
  const from = drone && ground ? Math.min(drone.tl.latestCenterPrepStart, ground.tl.latestCenterPrepStart) - 15 : 0;
  const to = a ? a.time + 10 : 1;
  const deliveries = a ? [...sim.deliveries.values()].filter((d) => d.apptId === a.id) : [];
  const allDeliveries = [...sim.deliveries.values()].filter((d) => d.kind !== 'replenishment').slice(-200).reverse();
  const primary = sim.scenario.mode;
  const primaryEval = primary === 'drone' ? drone : ground;
  return (
    <>
      <PageHead
        eyebrow="Just-in-time scheduling"
        title="Backward scheduling from the transfusion time"
        lede="For a scheduled transfusion the JIT engine computes the latest feasible time for every upstream step. Infeasible deliveries state their reason and the ground contingency is evaluated — a failure is never reported as success."
      />
      {!a ? (
        <Panel>
          <div className="empty">No appointments in the current simulation.</div>
        </Panel>
      ) : (
        <div className="stack">
          <div className="grid g-side">
            <Panel title="Appointment" flush>
              <div className="table-wrap" style={{ maxHeight: 520 }}>
                <table className="t">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Time</th>
                      <th>Hosp.</th>
                      <th className="num">U</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {candidates.map((c) => (
                      <tr key={c.id} className={c.id === a.id ? 'sel' : ''} onClick={() => setSelId(c.id)} style={{ cursor: 'pointer' }}>
                        <td className="mono">{c.id}</td>
                        <td className="mono small">{simTime(c.time)}</td>
                        <td>{c.hospitalId}</td>
                        <td className="num">{c.units}</td>
                        <td>
                          <Badge tone={c.status === 'fulfilled' ? 'green' : c.status === 'unfulfilled' ? 'crimson' : undefined}>{c.status}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            <div className="stack">
              <div className="stats">
                <Stat label="Transfusion" value={clock(a.time)} sub={`${simTime(a.time)} · ${a.hospitalId}`} accent="crimson" />
                <Stat label="Units" value={a.units} sub={`${a.group}${a.profile ? ` · ${a.profile}` : ''}`} />
                <Stat label="Delivery deadline" value={clock(ground!.tl.latestArrival)} sub={`window opens ${clock(ground!.tl.earliestArrival)}`} accent="amber" />
                <Stat label="Latest drone dispatch" value={clock(drone!.tl.latestDispatch)} sub={`flight ${minutes(drone!.tl.plannedTravelMin)}`} accent="cyan" />
                <Stat label="Latest ground dispatch" value={clock(ground!.tl.latestDispatch)} sub={`drive ${minutes(ground!.tl.plannedTravelMin)}`} />
              </div>
              {[drone!, ground!].map((ev) => (
                <Panel
                  key={ev.tl.mode}
                  title={`${ev.tl.mode === 'drone' ? 'Drone' : 'Ground'} backward schedule${ev.tl.mode === primary ? ' — primary mode in this scenario' : ev.tl.mode === 'ground' ? ' — contingency' : ''}`}
                  actions={ev.plan.feasible ? <Badge tone="green">{open ? 'feasible now' : 'feasible when requested'}</Badge> : <Badge tone="crimson">infeasible · {ev.plan.reason ? REASON_LABEL[ev.plan.reason] : 'unknown'}</Badge>}
                >
                  <Gantt tl={ev.tl} from={from} to={to} />
                  <div className="grid g2 mt">
                    {ev.checks.map((c) => (
                      <div key={c.label} className="row small" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                        <span className={c.ok ? 'green' : 'crimson'}>{c.ok ? '✓' : '✕'}</span>
                        <div>
                          <b>{c.label}</b>
                          <div className="muted tiny">{c.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Panel>
              ))}
              <Panel title="What the simulation actually did">
                {deliveries.length === 0 ? (
                  <p className="small muted">
                    {a.time - config.params.demand.confirmLeadHours * 60 > sim.now
                      ? `Not yet confirmed: the regional center is asked to reserve units at ${simTime(a.confirmAt)}.`
                      : sim.scenario.strategy === 'replenishment'
                        ? 'Replenishment scenario: this appointment draws on hospital stock; no dedicated JIT delivery.'
                        : 'No delivery has been created yet.'}
                  </p>
                ) : (
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Delivery</th>
                        <th>Kind</th>
                        <th>Mode</th>
                        <th>Status</th>
                        <th className="num">Loaded</th>
                        <th className="num">Arrived</th>
                        <th className="num">Deadline</th>
                        <th>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deliveries.map((d) => (
                        <tr key={d.id}>
                          <td className="mono">D{d.id}</td>
                          <td>{d.kind}</td>
                          <td>{d.mode ?? '—'}</td>
                          <td>{d.status}</td>
                          <td className="num">{d.loadAt !== undefined ? clock(d.loadAt) : '—'}</td>
                          <td className="num" style={{ color: d.arrivedAt !== undefined && d.arrivedAt > d.latest + 1e-6 ? 'var(--crimson)' : undefined }}>
                            {d.arrivedAt !== undefined ? clock(d.arrivedAt) : '—'}
                          </td>
                          <td className="num">{clock(d.latest)}</td>
                          <td className="small">
                            {d.forceGround && <Badge tone="amber">ground contingency</Badge>} {d.late && <Badge tone="crimson">deadline missed</Badge>}{' '}
                            {d.lastReason && <span className="muted">{REASON_LABEL[d.lastReason]}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {!open && <p className="tiny dim mt">This appointment is no longer open; the schedules above are evaluated as of {simTime(asOf)}, when the request became known, ignoring other traffic.</p>}
                {open && primaryEval && !primaryEval.plan.feasible && primary === 'drone' && (
                  <div className="callout crimson mt small">
                    Drone delivery is infeasible ({primaryEval.plan.reason ? REASON_LABEL[primaryEval.plan.reason] : '—'}).{' '}
                    {ground!.plan.feasible
                      ? sim.scenario.groundBackup === 'none'
                        ? 'Ground would be feasible, but this scenario has no ground fleet.'
                        : 'The ground contingency is feasible and will be used if a vehicle is free.'
                      : `The ground contingency is also infeasible (${ground!.plan.reason ? REASON_LABEL[ground!.plan.reason] : '—'}); the delivery will be dispatched as soon as possible and recorded as late.`}
                  </div>
                )}
              </Panel>
            </div>
          </div>
          <Panel title="JIT parameters">
            <div className="form-grid">
              {['jit.safetyBufferMin', 'jit.maxEarlyArrivalMin', 'jit.planningTravelFactor', 'hospital.prepMin', 'hospital.receivingMin', 'hospital.maxPatientWaitMin', 'center.prepMin', 'center.loadingMin', 'sim.planningIntervalMin', 'sim.lookaheadMin'].map((k) => (
                <ParamField key={k} k={k} />
              ))}
            </div>
          </Panel>
          <Panel title={`Recent JIT and expedite deliveries (${allDeliveries.length})`} flush>
            <div className="table-wrap" style={{ maxHeight: 320 }}>
              <table className="t">
                <thead>
                  <tr>
                    <th>Delivery</th>
                    <th>Appt</th>
                    <th>Hospital</th>
                    <th>Kind</th>
                    <th>Mode</th>
                    <th>Status</th>
                    <th className="num">Deadline</th>
                    <th className="num">Arrived</th>
                    <th>Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {allDeliveries.map((d) => (
                    <tr key={d.id} onClick={() => d.apptId !== undefined && setSelId(d.apptId)} style={{ cursor: 'pointer' }}>
                      <td className="mono">D{d.id}</td>
                      <td className="mono">{d.apptId ?? '—'}</td>
                      <td>{d.hospitalId}</td>
                      <td>{d.kind}</td>
                      <td>{d.mode ?? '—'}</td>
                      <td>{d.status}</td>
                      <td className="num">{simTime(d.latest)}</td>
                      <td className="num">{d.arrivedAt !== undefined ? simTime(d.arrivedAt) : '—'}</td>
                      <td>
                        {d.forceGround && <Badge tone="amber">contingency</Badge>} {d.late && <Badge tone="crimson">late</Badge>} {d.lastReason && <span className="tiny muted">{REASON_LABEL[d.lastReason]}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </>
  );
}
