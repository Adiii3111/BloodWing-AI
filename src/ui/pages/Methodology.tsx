import { useState } from 'react';
import { useStore } from '../state/store';
import { Badge, ClassBadge, PageHead, Panel, Tabs } from '../components/ui';
import { PARAM_CLASS_LABEL, PARAM_DEFS, getParam, type ParamClass } from '../../engine/domain/params';
import { KPI_DEFS } from '../../engine/analysis/kpis';
import { runReplication } from '../../engine/analysis/experiment';
import { solveRouting, type RouteStop } from '../../engine/routing/vrp';
import { TravelModel } from '../../engine/routing/travel';
import { hospitalsOf } from '../../engine/domain/network';
import { Rng } from '../../engine/core/rng';
import { tQuantile } from '../../engine/core/stats';
import { downloadCsv } from '../download';

interface CheckResult {
  name: string;
  pass: boolean;
  detail: string;
}

function runChecks(store: ReturnType<typeof useStore>): CheckResult[] {
  const { sim, config } = store;
  const out: CheckResult[] = [];
  const c = sim.conservation();
  out.push({ name: 'Inventory conservation (live run)', pass: c.balanced && c.locationErrors === 0, detail: `${c.sum} units across statuses vs ${c.created} created; ${c.locationErrors} location inconsistencies.` });
  let expiredUse = 0;
  for (const u of sim.inventory.units.values()) if (u.status === 'transfused' && u.endedAt !== undefined && u.expiresAt <= u.endedAt) expiredUse++;
  out.push({ name: 'No expired unit transfused (live run)', pass: expiredUse === 0, detail: `${expiredUse} violations.` });
  const p = structuredClone(config.params);
  p.sim.horizonDays = 8;
  p.sim.warmupDays = 1;
  const r1 = runReplication(p, config.network, 'S6', 77, 0);
  const r2 = runReplication(p, config.network, 'S6', 77, 0);
  out.push({ name: 'Seed reproducibility', pass: JSON.stringify(r1.kpis) === JSON.stringify(r2.kpis), detail: 'Two runs of S6 with seed 77 produced identical KPI vectors.' });
  const r3 = runReplication(p, config.network, 'S3', 77, 0);
  const n = (r: typeof r1) => r.record.appts.scheduled + r.record.appts.cancelled;
  out.push({ name: 'Common random numbers across scenarios', pass: n(r1) === n(r3), detail: `S6 and S3 saw ${n(r1)} and ${n(r3)} appointments for the same seed and replication.` });
  out.push({ name: 'On-time never exceeds delivered', pass: r1.record.deliveries.onTime <= r1.record.deliveries.delivered && r3.record.deliveries.onTime <= r3.record.deliveries.delivered, detail: `S6: ${r1.record.deliveries.onTime}/${r1.record.deliveries.delivered}; S3: ${r3.record.deliveries.onTime}/${r3.record.deliveries.delivered}.` });
  const travel = new TravelModel(config.network, config.params, null);
  const hs = hospitalsOf(config.network);
  let worse = 0;
  let infeasible = 0;
  for (let trial = 0; trial < 6 && hs.length > 0; trial++) {
    const rng = new Rng(500 + trial);
    const t0 = 1440 + 600;
    const stops: RouteStop[] = Array.from({ length: Math.min(6, Math.max(2, hs.length)) }, (_, i) => {
      const latest = t0 + rng.uniform(60, 300);
      return { siteIdx: travel.idx(rng.pick(hs).id), units: rng.int(1, 3), latest, earliest: latest - 240, ready: t0, refs: [i], mustGo: true };
    });
    for (const mode of ['drone', 'ground'] as const) {
      const base = { mode, stops, vehicleAvailable: [t0, t0, t0, t0], now: t0, travel, params: config.params };
      const ex = solveRouting({ ...base, method: 'exact' });
      const he = solveRouting({ ...base, method: 'heuristic' });
      if (he.objective < ex.objective - 1e-6) worse++;
      infeasible += he.routes.filter((r) => !r.feasible).length;
    }
  }
  out.push({ name: 'Exact routing ≤ heuristic objective', pass: worse === 0 && infeasible === 0, detail: `12 random instances: ${worse} cases where the heuristic beat the “exact” optimum; ${infeasible} infeasible heuristic routes.` });
  out.push({ name: 'Student-t quantiles', pass: Math.abs(tQuantile(0.975, 4) - 2.776) < 0.01 && Math.abs(tQuantile(0.975, 29) - 2.045) < 0.002, detail: `t(0.975, 4) = ${tQuantile(0.975, 4).toFixed(3)}; t(0.975, 29) = ${tQuantile(0.975, 29).toFixed(3)}.` });
  return out;
}

const REFERENCES = [
  'Chilkuri, Kadlabal Sripad and Martagan. “Simulation and Performance Evaluation of a Multi-Echelon Perishable Blood Supply Chain with Inter-Hospital Transshipment.” Winter Simulation Conference, 2026. (Foundation paper.)',
  'Clarke, G. and Wright, J. W. “Scheduling of Vehicles from a Central Depot to a Number of Delivery Points.” Operations Research, 1964.',
  'Solomon, M. M. “Algorithms for the Vehicle Routing and Scheduling Problems with Time Window Constraints.” Operations Research, 1987.',
  'Savelsbergh, M. W. P. “The Vehicle Routing Problem with Time Windows: Minimizing Route Duration.” ORSA Journal on Computing, 1992.',
  'Dorling, K., Heinrichs, J., Messier, G. G. and Magierowski, S. “Vehicle Routing Problems for Drone Delivery.” IEEE Transactions on Systems, Man, and Cybernetics: Systems, 2017.',
  'Nahmias, S. “Perishable Inventory Theory: A Review.” Operations Research, 1982.',
  'Beliën, J. and Forcé, H. “Supply Chain Management of Blood Products: A Literature Review.” European Journal of Operational Research, 2012.',
  'Law, A. M. Simulation Modeling and Analysis. McGraw-Hill (5th ed., 2015).',
];

export function Methodology() {
  const store = useStore();
  const { config } = store;
  const [tab, setTab] = useState<'model' | 'algorithms' | 'assumptions' | 'kpis' | 'validation' | 'limitations'>('model');
  const [cls, setCls] = useState<ParamClass | 'all'>('all');
  const [checks, setChecks] = useState<CheckResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const counts = PARAM_DEFS.reduce((m, d) => ((m[d.cls] = (m[d.cls] ?? 0) + 1), m), {} as Record<string, number>);
  return (
    <>
      <PageHead eyebrow="J · Methodology" title="Model, algorithms and scientific integrity" lede="How the platform works, what it assumes, how each indicator is defined, and what it cannot claim." />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'model', label: 'Model formulation' },
          { id: 'algorithms', label: 'Algorithms' },
          { id: 'assumptions', label: `Assumption registry (${PARAM_DEFS.length})` },
          { id: 'kpis', label: `KPI definitions (${KPI_DEFS.length})` },
          { id: 'validation', label: 'Verification checks' },
          { id: 'limitations', label: 'Limitations & references' },
        ]}
      />
      {tab === 'model' && (
        <div className="prose">
          <h3>System</h3>
          <p>
            One regional blood center supplies red-cell units to a set of tertiary hospitals that run scheduled chronic-transfusion clinics. Units arrive at the center daily (Poisson), age
            from collection, and expire after the shelf life. Background demand from customers outside the study scope consumes units at the center. Time is continuous (minutes); t = 0 is
            Monday 00:00 of week 1.
          </p>
          <h3>Demand</h3>
          <p>
            Each hospital has a synthetic population of chronically transfused patients split into configurable categories. A patient in category c has a transfusion interval drawn from
            U[a<sub>c</sub>, b<sub>c</sub>] days and a typical unit requirement in [u<sub>c</sub>, v<sub>c</sub>]. Appointments are placed on clinic days at 30-minute slots, weighted
            toward the morning by a concentration parameter. Each appointment can be cancelled, rescheduled or change quantity; the change is revealed to the system at a random notice time.
          </p>
          <h3>JIT backward scheduling</h3>
          <div className="formula">{`required receipt   R  = T − hospital preparation
delivery deadline  L  = R − receiving − safety buffer
earliest arrival   E  = L − maximum early arrival
latest dispatch    D  = L − planned travel(mode, L)   (travel × planning factor)
latest loading     Lₗ = D − loading time
latest center prep Lₚ = Lₗ − center preparation`}</div>
          <p>
            If Lₚ has already passed when the request is known, the deadline is infeasible: the delivery is flagged late and dispatched as soon as possible. Its late arrival is counted
            against on-time delivery and any patient wait against fulfilment.
          </p>
          <h3>Strategies</h3>
          <ul>
            <li>
              <b>Traditional replenishment (S1, S4):</b> each hospital holds base stock per blood group and profile. Base stock = ⌈Poisson quantile at service level of appointments over
              the cover period × mean units per appointment⌉. Daily review orders up to target with freshness-aware selection; shortages trigger expedited deliveries.
            </li>
            <li>
              <b>JIT direct (S2, S5):</b> units for each appointment are reserved at confirmation and delivered individually to arrive inside [E, L].
            </li>
            <li>
              <b>JIT milk-run (S3, S6, H1):</b> at every planning epoch, deliveries whose latest dispatch falls within the look-ahead are consolidated into multi-stop routes by the CVRPTW
              solver. Requests that cannot safely wait for the next epoch are “must-go”.
            </li>
          </ul>
          <h3>Drone energy</h3>
          <div className="formula">{`leg energy (Wh) = (e₀ + e₁ · payload_kg) · km · weather factor + take-off/landing energy
mission energy  = Σ legs including the empty return to base
feasible ⇔ mission energy ≤ battery · (1 − reserve)
charge time     = mission energy / charger power`}</div>
          <p>Payload capacity in units = ⌊(max payload − packaging) / unit weight⌋. Drones fly only inside operating hours, outside severe-weather episodes, and around active restricted zones.</p>
          <h3>Ground travel</h3>
          <div className="formula">{`road km ≈ great-circle km × circuity
speed(t) = free-flow · (1 − (1 − peak factor) · traffic scale · peak(t))     peak(t) ∈ [0, 1], weekday peaks
realised time = planned time × lognormal noise (+ random incident delay)`}</div>
          <h3>Contingency</h3>
          <p>
            In drone scenarios, a delivery that is infeasible by drone (payload, energy, weather, corridor, receiving point, operating hours) is reassigned to the ground contingency fleet,
            recorded with its reason and counted in the contingency share.
          </p>
        </div>
      )}
      {tab === 'algorithms' && (
        <div className="prose">
          <h3>Routing problem</h3>
          <p>
            At each planning epoch the dispatcher solves a capacitated vehicle-routing problem with time windows (CVRPTW) per mode: stops i with demand qᵢ and window [Eᵢ, Lᵢ], vehicles
            available at given times, capacity Q (units), and for drones the energy, reserve and cold-chain constraints above. The objective minimises total distance plus a small
            per-mission penalty, with large penalties for unserved must-go stops.
          </p>
          <h3>Exact method (small instances)</h3>
          <p>
            Depth-first enumeration of all feasible routes with prefix pruning (capacity, energy, time windows), each timed just-in-time by binary search on the latest feasible departure.
            A set-partitioning dynamic programme over stop subsets then chooses at most K routes covering the stops at minimum cost. Used when the number of stops is at most the exact
            limit (default 7) and the enumeration stays below 250,000 route evaluations; otherwise it falls back to the heuristic. Solutions are labelled “optimal” only when this method
            completes.
          </p>
          <h3>Heuristic (larger instances)</h3>
          <p>
            Clarke–Wright savings construction, followed by local search: intra-route 2-opt, inter-route relocate and swap moves, accepting only feasible improving moves. Labelled
            “heuristic — optimality not established”.
          </p>
          <h3>Fleet assignment</h3>
          <p>Routes are assigned to vehicles by availability time; if there are more routes than vehicles, the lowest-value routes are left unserved for the next epoch and recorded as “No vehicle available”.</p>
          <h3>Discrete-event simulation</h3>
          <p>
            Binary-heap event list keyed on (time, sequence). Events: daily supply, hourly expiry sweep and snapshot, confirmation and reservation, planning epochs, dispatch, departure,
            arrival, receipt, preparation start, transfusion, wait timeout, schedule perturbation, inventory review and repair. Appointment versioning invalidates stale events after a
            reschedule.
          </p>
          <h3>Output analysis</h3>
          <div className="formula">{`CI(95%) = x̄ ± t(0.975, n−1) · s / √n
paired:  dᵣ = KPI(scenario, r) − KPI(baseline, r);  CI on mean(d)  (common random numbers)
2^k factorial main effect of factor j = mean(response | j high) − mean(response | j low)`}</div>
          <p>Warm-up deletion: statistics are collected only after the warm-up period. The warm-up length is a researcher choice; a formal procedure (e.g., Welch’s method) is planned.</p>
        </div>
      )}
      {tab === 'assumptions' && (
        <Panel
          title="Assumption and parameter registry"
          flush
          actions={
            <>
              <select className="input" style={{ width: 200, height: 26 }} value={cls} onChange={(e) => setCls(e.target.value as ParamClass | 'all')} aria-label="Classification">
                <option value="all">All classifications</option>
                {(Object.keys(PARAM_CLASS_LABEL) as ParamClass[]).map((c) => (
                  <option key={c} value={c}>
                    {PARAM_CLASS_LABEL[c]} ({counts[c] ?? 0})
                  </option>
                ))}
              </select>
              <button className="btn sm ghost" onClick={() => downloadCsv('assumption-registry.csv', PARAM_DEFS.map((d) => ({ key: d.key, label: d.label, group: d.group, value: getParam(config.params, d.key), unit: d.unit, classification: PARAM_CLASS_LABEL[d.cls], source: d.source, description: d.description ?? '' })))}>
                CSV
              </button>
            </>
          }
        >
          <div className="panel-body small muted">
            Classification legend: <ClassBadge cls="literature" /> informed by published literature, reference still to be confirmed · <ClassBadge cls="user" /> experimental design choice ·{' '}
            <ClassBadge cls="synthetic" /> generates test data · <ClassBadge cls="preliminary" /> modelling assumption awaiting review · <ClassBadge cls="validated" /> validated against data —{' '}
            <b>no parameter currently carries this class</b>.
          </div>
          <div className="table-wrap" style={{ maxHeight: 640 }}>
            <table className="t">
              <thead>
                <tr>
                  <th>Group</th>
                  <th>Parameter</th>
                  <th className="num">Current value</th>
                  <th>Unit</th>
                  <th>Classification</th>
                  <th>Source / status</th>
                </tr>
              </thead>
              <tbody>
                {PARAM_DEFS.filter((d) => cls === 'all' || d.cls === cls).map((d) => (
                  <tr key={d.key}>
                    <td className="small muted">{d.group}</td>
                    <td>
                      {d.label}
                      <div className="tiny dim mono">{d.key}</div>
                    </td>
                    <td className="num">{getParam(config.params, d.key)}</td>
                    <td className="small muted">{d.unit}</td>
                    <td>
                      <ClassBadge cls={d.cls} />
                    </td>
                    <td className="small muted" style={{ maxWidth: 420 }}>
                      {d.source}
                      {d.description && <div className="tiny dim">{d.description}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      {tab === 'kpis' && (
        <Panel title="KPI framework" flush>
          <div className="table-wrap" style={{ maxHeight: 680 }}>
            <table className="t">
              <thead>
                <tr>
                  <th>Group</th>
                  <th>KPI</th>
                  <th>Numerator</th>
                  <th>Denominator</th>
                  <th>Unit</th>
                  <th>Better</th>
                  <th>Definition</th>
                </tr>
              </thead>
              <tbody>
                {KPI_DEFS.map((d) => (
                  <tr key={d.key}>
                    <td className="small muted">{d.group}</td>
                    <td>{d.label}</td>
                    <td className="small">{d.numerator}</td>
                    <td className="small">{d.denominator}</td>
                    <td className="small muted">{d.unit}</td>
                    <td className="small">{d.better}</td>
                    <td className="small muted" style={{ maxWidth: 380 }}>
                      {d.definition}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      {tab === 'validation' && (
        <div className="stack">
          <Panel title="Verification checks (run in your browser)">
            <p className="small muted">
              These checks verify that the implementation behaves as specified (verification). They are not validation against real-world data, which has not been performed. The full
              automated test suite runs with <code>npm test</code>.
            </p>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setTimeout(() => {
                  try {
                    setChecks(runChecks(store));
                  } finally {
                    setBusy(false);
                  }
                }, 20);
              }}
            >
              {busy ? 'Running…' : 'Run verification checks'}
            </button>
            {checks && (
              <table className="t mt">
                <tbody>
                  {checks.map((c) => (
                    <tr key={c.name}>
                      <td style={{ width: 70 }}>{c.pass ? <Badge tone="green">PASS</Badge> : <Badge tone="crimson">FAIL</Badge>}</td>
                      <td>
                        <b>{c.name}</b>
                        <div className="small muted">{c.detail}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </div>
      )}
      {tab === 'limitations' && (
        <div className="prose">
          <h3>Scientific integrity statement</h3>
          <p>
            BloodWing AI is an academic research prototype. All patients are synthetic. Hospital names and approximate public locations are used only to make the geography realistic;
            patient counts, drone receiving points, the regional center and the drone base are hypothetical. It is not a clinical decision-support system and not an operational drone
            service. No result here should inform clinical or operational decisions.
          </p>
          <h3>Key limitations</h3>
          <ul>
            <li>No parameter has been validated against real operational data. Many are preliminary placeholders requiring literature review and faculty input.</li>
            <li>Ground travel uses great-circle distance × circuity with a stylised peak-hour profile, not a road network.</li>
            <li>Restricted airspace is represented by illustrative circles; real airspace, regulations (e.g., beyond-visual-line-of-sight approvals) and noise or community constraints are not modelled.</li>
            <li>Weather forecasts are perfect within an episode; there is no wind vector, temperature effect on batteries or forecast error.</li>
            <li>Compatibility is an abstraction (ABO/RhD plus three abstract antigen profiles), not a full extended-phenotype model.</li>
            <li>One regional center; no inter-hospital transshipment (studied in the foundation paper) and no emergency demand.</li>
            <li>Costs exclude regulatory, insurance, infrastructure and integration costs; emissions are operational only (no life-cycle assessment).</li>
            <li>Warm-up length is chosen by the researcher; formal initial-transient detection is not yet implemented.</li>
          </ul>
          <h3>Parameters needing literature review or faculty input</h3>
          <ul>
            <li>Drone payload, energy model coefficients, reserve, charging power, cold-chain hold time, failure and repair rates.</li>
            <li>Transfusion intervals and units per transfusion by category; share of patients needing antigen-matched units; maximum unit age at transfusion.</li>
            <li>Hospital receiving, verification and pre-transfusion preparation times; safety buffer; maximum acceptable patient wait.</li>
            <li>Regional center supply rate, age at receipt, background demand and return-acceptance policy.</li>
            <li>All cost and emission factors.</li>
          </ul>
          <h3>References</h3>
          <p className="small muted">Listed for methodological context. Bibliographic details should be verified against the original sources before citation; no DOIs are given here deliberately.</p>
          <ol className="small">
            {REFERENCES.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}
