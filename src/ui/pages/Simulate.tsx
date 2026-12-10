// Simulation: a guided three-step flow over the shared live simulation.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';
import { NetworkMap } from '../components/NetworkMap';
import { openAdvanced } from '../components/AdvancedSettings';
import { SIMPLE_STRATEGIES, BASELINE_ID, strategyTitle } from '../simple';
import { SCENARIO_BY_ID } from '../../engine/domain/scenarios';
import { generateDemand } from '../../engine/sim/demand';
import { droneBattery, liveStats } from '../live';
import { clock, fmt, minutes, simTime } from '../format';
import type { Simulation } from '../../engine/sim/simulation';

let rememberedStep = 1;

const FEED_KINDS = new Set(['dispatch', 'depart', 'reserve', 'contingency', 'unfulfilled', 'expiry', 'wait']);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const when = (t: number, now: number) => (Math.floor(t / 1440) === Math.floor(now / 1440) ? clock(t) : `${DAYS[Math.floor(t / 1440) % 7]} ${clock(t)}`);

const SPEEDS = [
  { value: 60, label: '1 h/s' },
  { value: 240, label: '4 h/s' },
  { value: 960, label: '16 h/s' },
  { value: 2880, label: '2 d/s' },
];

function SliderField({ label, value, min, max, step, format, help, onCommit }: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => ReactNode; help: ReactNode; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  // Commit shortly after the last change so dragging does not rebuild the model on every pixel.
  useEffect(() => {
    if (draft === value) return;
    const t = setTimeout(() => onCommit(draft), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);
  const id = `sf-${label.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <div className="slider-field">
      <div className="sf-top">
        <label htmlFor={id}>{label}</label>
        <span className="sf-val">{format(draft)}</span>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={draft} onChange={(e) => setDraft(Number(e.target.value))} />
      <div className="sf-help">{help}</div>
    </div>
  );
}

function StepNav({ step, setStep }: { step: number; setStep: (n: number) => void }) {
  const steps = ['Choose a strategy', 'Configure the network', 'Run'];
  return (
    <div className="steps-nav" role="tablist" aria-label="Simulation steps">
      {steps.map((s, i) => (
        <button key={s} role="tab" aria-selected={step === i + 1} className={`step-pill ${step === i + 1 ? 'on' : step > i + 1 ? 'done' : ''}`} onClick={() => setStep(i + 1)}>
          <span className="num">{step > i + 1 ? '✓' : i + 1}</span>
          {s}
        </button>
      ))}
    </div>
  );
}

function StepScenario({ next }: { next: () => void }) {
  const { config, setScenario } = useStore();
  const simple = SIMPLE_STRATEGIES.some((s) => s.id === config.scenarioId);
  return (
    <section>
      <h1 className="step-title">Choose a delivery strategy</h1>
      <p className="step-sub">Each strategy is tested on the same patients, blood supply, weather and travel conditions, so any difference comes from the strategy itself. The recommended default is the drone milk-run.</p>
      <div className="choice-grid">
        {SIMPLE_STRATEGIES.map((s) => (
          <button key={s.id} className={`choice ${config.scenarioId === s.id ? 'on' : ''}`} onClick={() => setScenario(s.id)} aria-pressed={config.scenarioId === s.id}>
            <div className="choice-top">
              <span className="radio-dot" />
              <h3>{s.title}</h3>
              {s.id === BASELINE_ID && <span className="badge tag">Baseline</span>}
              {s.id === 'S6' && <span className="badge crimson tag">Proposed</span>}
            </div>
            <p>{s.blurb}</p>
          </button>
        ))}
      </div>
      {!simple && (
        <p className="callout mt">
          Currently selected from Advanced Settings: <b>{SCENARIO_BY_ID[config.scenarioId]?.name}</b>.
        </p>
      )}
      <div className="step-actions">
        <button className="btn primary lg" onClick={next}>
          Continue
        </button>
        <button className="btn ghost" onClick={openAdvanced}>
          More research scenarios
        </button>
      </div>
    </section>
  );
}

function StepNetwork({ next, back }: { next: () => void; back: () => void }) {
  const { config, fullNetwork, setHospitalCount, setParams } = useStore();
  const sc = SCENARIO_BY_ID[config.scenarioId];
  const drone = sc.mode === 'drone';
  const totalHospitals = fullNetwork.facilities.filter((f) => f.kind === 'hospital').length;
  const hospitals = config.network.facilities.filter((f) => f.kind === 'hospital');
  const p = config.params;
  // Appointment volume read from the actual demand generator for this configuration.
  const perWeek = useMemo(() => {
    try {
      const d = generateDemand(p, config.network, config.seed, config.replication);
      return d.appointments.length / Math.max(1, p.sim.horizonDays / 7);
    } catch {
      return NaN;
    }
  }, [p, config.network, config.seed, config.replication]);

  return (
    <section>
      <h1 className="step-title">Configure the network</h1>
      <p className="step-sub">Four settings are enough to begin. Every other assumption (battery, payload, blood compatibility, costs, weather, delivery buffers, random seed) is in Advanced Settings.</p>
      <div className="sliders">
        <SliderField
          label="Hospitals"
          value={hospitals.length}
          min={1}
          max={totalHospitals}
          step={1}
          format={(v) => `${v} of ${totalHospitals}`}
          help={<>Tertiary hospitals served from one regional blood center. Included: {hospitals.map((h) => h.short).join(', ')}.</>}
          onCommit={(v) => setHospitalCount(v >= totalHospitals ? null : v)}
        />
        <SliderField
          label="Scheduled patient demand"
          value={p.demand.demandScale}
          min={0.5}
          max={2}
          step={0.25}
          format={(v) => `${fmt(v, 2)}×`}
          help={<>About {fmt(perWeek, 0)} scheduled transfusion appointments per week at the current setting (synthetic patients).</>}
          onCommit={(v) => setParams((q) => (q.demand.demandScale = v))}
        />
        {drone ? (
          <SliderField
            label="Drones"
            value={p.drone.fleetSize}
            min={1}
            max={12}
            step={1}
            format={(v) => `${v}`}
            help={<>Drones based at the regional center. {p.ground.contingencyFleet} van(s) stand by for flights that cannot go ahead. The ground baseline uses {p.ground.fleetSize} van(s).</>}
            onCommit={(v) => setParams((q) => (q.drone.fleetSize = v))}
          />
        ) : (
          <SliderField
            label="Delivery vans"
            value={p.ground.fleetSize}
            min={1}
            max={8}
            step={1}
            format={(v) => `${v}`}
            help="Refrigerated vans based at the regional center. The same van fleet is used by the traditional baseline."
            onCommit={(v) => setParams((q) => (q.ground.fleetSize = v))}
          />
        )}
        <SliderField
          label="Simulation duration"
          value={p.sim.horizonDays}
          min={14}
          max={91}
          step={7}
          format={(v) => `${v / 7} weeks`}
          help={<>The first {p.sim.warmupDays} days are a warm-up and are not counted in the results.</>}
          onCommit={(v) => setParams((q) => (q.sim.horizonDays = v))}
        />
      </div>
      <div className="step-actions">
        <button className="btn primary lg" onClick={next}>
          Continue
        </button>
        <button className="btn ghost" onClick={back}>
          Back
        </button>
        <button className="btn ghost" onClick={openAdvanced}>
          Advanced settings
        </button>
      </div>
    </section>
  );
}

type Selection = { kind: 'facility' | 'vehicle' | 'appt'; id: string } | null;

function Inspector({ sim, sel, onClose }: { sim: Simulation; sel: NonNullable<Selection>; onClose: () => void }) {
  const fac = (idx: number) => sim.network.facilities[idx]?.short ?? '—';
  let title = '';
  let body: ReactNode = null;
  if (sel.kind === 'facility') {
    const f = sim.network.facilities.find((x) => x.id === sel.id);
    if (!f) return null;
    title = f.name;
    if (f.kind === 'hospital') {
      const day = Math.floor(sim.now / 1440);
      const today = [...sim.appts.values()].filter((a) => a.hospitalId === f.id && Math.floor(a.time / 1440) === day && a.status !== 'cancelled');
      const onHand = [...sim.inventory.units.values()].filter((u) => u.location === f.id && (u.status === 'at-hospital' || u.status === 'allocated')).length;
      const incoming = [...sim.deliveries.values()].filter((d) => d.hospitalId === f.id && (d.status === 'in-transit' || d.status === 'assigned'));
      body = (
        <div className="kv">
          <span>Type</span>
          <span>Tertiary hospital{f.real ? ' (approximate public location)' : ' (hypothetical)'}</span>
          <span>Scheduled patients</span>
          <span>{f.scheduledPatients ?? 0} (synthetic)</span>
          <span>Appointments today</span>
          <span>
            {today.length} · {today.filter((a) => a.status === 'fulfilled').length} done
          </span>
          <span>Units on hand</span>
          <span>{onHand}</span>
          <span>Deliveries on the way</span>
          <span>{incoming.length}</span>
          <span>Drone landing point</span>
          <span>{f.droneReceiving ? 'Assumed (hypothetical)' : 'None'}</span>
        </div>
      );
    } else {
      const available = [...sim.inventory.units.values()].filter((u) => u.status === 'available').length;
      const reserved = [...sim.inventory.units.values()].filter((u) => u.status === 'reserved').length;
      body = (
        <div className="kv">
          <span>Type</span>
          <span>{f.kind === 'center' ? 'Regional blood center' : 'Drone base'} (hypothetical site)</span>
          <span>Units available</span>
          <span>{available}</span>
          <span>Reserved for appointments</span>
          <span>{reserved}</span>
        </div>
      );
    }
  } else if (sel.kind === 'vehicle') {
    const v = sim.vehicles.find((x) => String(x.id) === sel.id);
    if (!v) return null;
    const vp = sim.vehiclePositions().find((x) => x.vehicle.id === v.id);
    const m = v.missionId !== undefined ? sim.missions.get(v.missionId) : undefined;
    const bat = droneBattery(sim, v.id);
    title = `${v.label}${v.role === 'contingency' ? ' · standby van' : ''}`;
    body = (
      <>
        <div className="kv">
          <span>Type</span>
          <span>{v.mode === 'drone' ? 'Drone' : 'Refrigerated van'}</span>
          <span>Status</span>
          <span>{v.status === 'mission' ? 'On a delivery' : v.status}</span>
          <span>Blood on board</span>
          <span>{vp?.payload ?? 0} units</span>
          {v.mode === 'drone' && (
            <>
              <span>Battery</span>
              <span>
                {fmt(bat.pct, 0)}% · {bat.state}
              </span>
            </>
          )}
        </div>
        {m && m.status === 'active' && (
          <div className="mt">
            <div className="small muted mb">This trip ({m.stops.length > 1 ? `milk run, ${m.stops.length} stops` : 'single stop'})</div>
            {m.stops.map((s, i) => (
              <div key={i} className="row small" style={{ justifyContent: 'space-between', padding: '3px 0' }}>
                <span>
                  {i + 1}. {fac(s.siteIdx)}
                </span>
                <span className="muted">{s.actualArrival !== undefined ? `arrived ${clock(s.actualArrival)}` : `due ${clock(s.plannedArrival)}`}</span>
              </div>
            ))}
            <div className="row small muted" style={{ justifyContent: 'space-between', padding: '3px 0' }}>
              <span>Return to base</span>
              <span>{clock(m.returnAt)}</span>
            </div>
          </div>
        )}
      </>
    );
  } else {
    const a = sim.appts.get(Number(sel.id));
    if (!a) return null;
    const d = [...sim.deliveries.values()].filter((x) => x.apptId === a.id).pop();
    const cat = sim.params.demand.categories.find((c) => c.id === a.categoryId);
    title = `Transfusion at ${sim.network.facilities.find((f) => f.id === a.hospitalId)?.short ?? a.hospitalId}`;
    body = (
      <div className="kv">
        <span>Scheduled</span>
        <span>{simTime(a.time)}</span>
        <span>Patient group</span>
        <span>{cat?.name ?? a.categoryId} (synthetic)</span>
        <span>Red-cell units</span>
        <span>
          {a.units} · {a.group}
          {a.profile ? ` · matched ${a.profile}` : ''}
        </span>
        <span>Status</span>
        <span>{a.status === 'scheduled' ? (a.time > sim.now ? 'Upcoming' : 'Waiting for blood') : a.status}</span>
        <span>Blood delivery</span>
        <span>{d ? `${d.status}${d.mode ? ` by ${d.mode === 'drone' ? 'drone' : 'van'}` : ''}${d.forceGround ? ' (backup)' : ''}` : a.time - sim.now > sim.params.demand.confirmLeadHours * 60 ? 'Not planned yet' : 'Planning'}</span>
        {d && (
          <>
            <span>Must arrive by</span>
            <span>{clock(d.latest)}</span>
          </>
        )}
        {d?.arrivedAt !== undefined && (
          <>
            <span>Arrived</span>
            <span>
              {clock(d.arrivedAt)} ({minutes(a.time - d.arrivedAt)} before)
            </span>
          </>
        )}
        {a.waitMin !== undefined && a.waitMin > 0.5 && (
          <>
            <span>Patient waited</span>
            <span>{minutes(a.waitMin)}</span>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="side-sec">
      <div className="row" style={{ marginBottom: 10 }}>
        <h3 style={{ margin: 0, color: 'var(--text)', fontSize: 15 }}>{title}</h3>
        <button className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close details">
          Close
        </button>
      </div>
      {body}
    </div>
  );
}

function StepRun({ back }: { back: () => void }) {
  const { sim, tick, config, playing, setPlaying, speed, setSpeed, resetSim, runToEnd } = useStore();
  const [sel, setSel] = useState<Selection>(null);
  const live = useMemo(() => liveStats(sim), [sim, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = sim.now >= sim.endTime;
  const progress = (100 * sim.now) / sim.endTime;
  const upcoming = useMemo(
    () =>
      [...sim.appts.values()]
        .filter((a) => a.status === 'scheduled' && a.time >= sim.now - 30)
        .sort((x, y) => x.time - y.time)
        .slice(0, 6),
    [sim, tick], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Plain-language feed: dispatches, departures, reservations and outcomes. Technical retry
  // notices stay in the full operations view.
  const feed = sim.log.filter((e) => FEED_KINDS.has(e.kind)).slice(-5).reverse();
  const onTimePct = live.apptsDue > 0 ? (100 * live.onTime) / live.apptsDue : NaN;
  const selectedId = sel?.kind === 'vehicle' ? `veh:${sel.id}` : sel?.kind === 'facility' ? sel.id : null;

  return (
    <section>
      <div className="row" style={{ alignItems: 'flex-end', marginBottom: 18 }}>
        <div>
          <h1 className="step-title" style={{ marginBottom: 2 }}>
            {strategyTitle(config.scenarioId)}
          </h1>
          <div className="small muted">
            {config.network.facilities.filter((f) => f.kind === 'hospital').length} hospitals · {config.params.sim.horizonDays / 7} weeks · {SCENARIO_BY_ID[config.scenarioId].mode === 'drone' ? `${config.params.drone.fleetSize} drones` : `${config.params.ground.fleetSize} vans`} ·{' '}
            <button className="btn sm ghost" style={{ padding: '0 6px', height: 22 }} onClick={back}>
              change
            </button>
          </div>
        </div>
      </div>

      <div className="run-bar">
        {!playing && sim.now === 0 ? (
          <button className="btn primary lg" onClick={() => setPlaying(true)}>
            ▶ Run Simulation
          </button>
        ) : (
          <button className={`btn ${playing ? '' : 'primary'}`} onClick={() => setPlaying(!playing)} disabled={done}>
            {playing ? '❚❚ Pause' : '▶ Resume'}
          </button>
        )}
        <button className="btn ghost" onClick={resetSim} disabled={sim.now === 0}>
          Reset
        </button>
        <div className="seg" role="group" aria-label="Speed">
          {SPEEDS.map((s) => (
            <button key={s.value} className={speed === s.value ? 'on' : ''} onClick={() => setSpeed(s.value)} title={`${s.value / 60} simulated hours per real second`}>
              {s.label}
            </button>
          ))}
        </div>
        <span className="run-clock" aria-live="off">
          {simTime(sim.now)}
        </span>
        <div className="run-progress">
          <div className="progress" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Simulation progress">
            <div style={{ width: `${progress}%` }} />
          </div>
          <div className="tiny dim" style={{ marginTop: 4 }}>
            {sim.now < sim.measureFrom ? 'Warm-up (not counted)' : done ? 'Complete' : 'Measuring'} · {Math.round(progress)}%
          </div>
        </div>
        <button className="btn sm ghost" onClick={runToEnd} disabled={done} title="Skip to the end without animation">
          Skip to end
        </button>
      </div>

      {done && (
        <div className="notice row" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
          <span>
            <strong>Simulation complete.</strong> See how this strategy compares with traditional ground delivery on identical inputs.
          </span>
          <a className="btn primary" href="#/results">
            See results
          </a>
        </div>
      )}

      <div className="run-layout">
        <div>
          <NetworkMap
            network={config.network}
            params={config.params}
            sim={sim}
            tick={tick}
            showGround={SCENARIO_BY_ID[config.scenarioId].mode === 'ground'}
            showCorridors={SCENARIO_BY_ID[config.scenarioId].mode === 'drone'}
            selectedId={selectedId}
            onSelect={(id) => setSel(id.startsWith('veh:') ? { kind: 'vehicle', id: id.slice(4) } : { kind: 'facility', id })}
          />
          <div className="kpi-strip" aria-live="polite">
            <div>
              <div className="k-label">Transfusions completed</div>
              <div className="k-val">{live.fulfilled}</div>
            </div>
            <div>
              <div className="k-label">Started on time</div>
              <div className="k-val">{Number.isFinite(onTimePct) ? `${fmt(onTimePct, 0)}%` : '—'}</div>
            </div>
            <div>
              <div className="k-label">Deliveries under way</div>
              <div className="k-val">{live.activeMissions}</div>
            </div>
            <div>
              <div className="k-label">Units at hospitals</div>
              <div className="k-val">{live.hospitalStock}</div>
            </div>
          </div>
          <p className="tiny dim mt">
            Click a hospital, the regional center or a moving vehicle for details. Vehicle positions and arrival pulses come directly from simulation events. Drone paths are hypothetical, not authorised flight corridors. Day 1 starts on a Monday.
          </p>
        </div>
        <aside className="side">
          {sel && <Inspector sim={sim} sel={sel} onClose={() => setSel(null)} />}
          <div className="side-sec">
            <h3>Upcoming transfusions</h3>
            {upcoming.length === 0 ? (
              <div className="small dim">None scheduled.</div>
            ) : (
              <div className="appt-list">
                {upcoming.map((a) => {
                  const d = [...sim.deliveries.values()].filter((x) => x.apptId === a.id).pop();
                  const ready = d?.status === 'delivered';
                  return (
                    <button key={a.id} className={`appt ${sel?.kind === 'appt' && sel.id === String(a.id) ? 'sel' : ''}`} onClick={() => setSel({ kind: 'appt', id: String(a.id) })}>
                      <span className="time">{when(a.time, sim.now)}</span>
                      <span>
                        {sim.network.facilities.find((f) => f.id === a.hospitalId)?.short} · {a.units} u
                      </span>
                      <span className={`badge ${ready ? 'green' : d?.status === 'in-transit' ? 'cyan' : ''}`}>{ready ? 'blood ready' : d?.status === 'in-transit' ? 'on the way' : d ? 'planned' : 'scheduled'}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="side-sec">
            <h3>Latest activity</h3>
            {feed.length === 0 ? (
              <div className="small dim">Press Run to start.</div>
            ) : (
              <div className="feed">
                {feed.map((e, i) => (
                  <div key={`${e.t}-${i}`} className={e.severity === 'alert' ? 'crimson' : e.severity === 'warn' ? 'amber' : ''}>
                    <span className="ft">{clock(e.t)}</span>
                    {e.text}
                  </div>
                ))}
              </div>
            )}
            <a className="small" href="#/research/live" style={{ display: 'inline-block', marginTop: 10 }}>
              Full operations view
            </a>
          </div>
        </aside>
      </div>
    </section>
  );
}

export function Simulate() {
  const { sim } = useStore();
  const [step, setStepState] = useState(() => (sim.now > 0 ? 3 : rememberedStep));
  const setStep = (n: number) => {
    rememberedStep = n;
    setStepState(n);
    window.scrollTo({ top: 0 });
  };
  return (
    <main className="page wide">
      <StepNav step={step} setStep={setStep} />
      {step === 1 && <StepScenario next={() => setStep(2)} />}
      {step === 2 && <StepNetwork next={() => setStep(3)} back={() => setStep(1)} />}
      {step === 3 && <StepRun back={() => setStep(2)} />}
    </main>
  );
}
