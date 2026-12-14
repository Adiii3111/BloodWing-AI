import { useState } from 'react';
import { Notice, PageHead, Panel } from '../components/ui';

interface ArchNode {
  id: string;
  x: number;
  y: number;
  w: number;
  title: string;
  sub: string;
  href: string;
  detail: string;
}

const NODES: ArchNode[] = [
  { id: 'net', x: 20, y: 30, w: 170, title: 'Network digital twin', sub: 'facilities · zones · corridors', href: '#/fleet', detail: 'Editable geographic network: regional blood center, drone base, tertiary hospitals and restricted airspace. Drone corridors are computed around active zones; ground distances use great-circle × circuity.' },
  { id: 'pat', x: 20, y: 130, w: 170, title: 'Synthetic patients', sub: 'TDT · SCD · other', href: '#/patients', detail: 'Synthetic chronically transfused patients with category-specific intervals, unit requirements, blood groups and abstract antigen profiles. Generates appointments, cancellations, reschedules and quantity changes.' },
  { id: 'inv', x: 20, y: 230, w: 170, title: 'Unit-level inventory', sub: 'FEFO · status machine', href: '#/inventory', detail: 'Every red-cell unit is tracked from receipt to transfusion, expiry, return or discard. Allowed transitions are enforced and conservation is checked continuously.' },
  { id: 'jit', x: 250, y: 80, w: 180, title: 'JIT backward scheduler', sub: 'deadline → dispatch time', href: '#/jit', detail: 'For each appointment, works backward from transfusion time through hospital preparation, receiving, safety buffer, travel, loading and center preparation to find the latest feasible dispatch.' },
  { id: 'vrp', x: 250, y: 190, w: 180, title: 'Milk-run optimizer', sub: 'CVRPTW · exact + heuristic', href: '#/fleet', detail: 'Capacitated vehicle routing with time windows, payload, battery, reserve, cold-chain and airspace constraints. Exact set partitioning for small instances; savings + local search heuristic otherwise.' },
  { id: 'des', x: 490, y: 135, w: 180, title: 'Discrete-event simulation', sub: 'seeded · replicated', href: '#/research/run', detail: 'Event-driven model of supply, demand, planning epochs, dispatch, travel, receipt, preparation and transfusion. Common random numbers align scenarios for paired comparisons.' },
  { id: 'kpi', x: 730, y: 50, w: 170, title: 'KPI framework', sub: 'operational · inventory · transport', href: '#/methodology', detail: 'Each KPI is defined by numerator, denominator and measurement window and computed from a serialisable run record.' },
  { id: 'eco', x: 730, y: 140, w: 170, title: 'Economics & emissions', sub: 'cost · CO₂e · break-even', href: '#/economics', detail: 'Activity-based cost model and operational emissions. Recomputed from the same run records without re-simulating, which allows break-even analysis.' },
  { id: 'lab', x: 730, y: 230, w: 170, title: 'Research lab', sub: 'scenarios · CIs · DOE', href: '#/lab', detail: 'Scenario experiments S1–S6 and hybrid with replications, confidence intervals, paired comparisons, sensitivity sweeps and 2^k factorial designs.' },
];

const EDGES: [string, string][] = [
  ['net', 'jit'],
  ['pat', 'jit'],
  ['inv', 'jit'],
  ['net', 'vrp'],
  ['jit', 'vrp'],
  ['jit', 'des'],
  ['vrp', 'des'],
  ['inv', 'des'],
  ['pat', 'des'],
  ['des', 'kpi'],
  ['des', 'eco'],
  ['des', 'lab'],
];

function Architecture() {
  const [sel, setSel] = useState<string>('des');
  const node = NODES.find((n) => n.id === sel)!;
  const by = Object.fromEntries(NODES.map((n) => [n.id, n]));
  const H = 46;
  return (
    <div className="arch">
      <svg viewBox="0 0 920 300" role="img" aria-label="System architecture">
        {EDGES.map(([a, b]) => {
          const A = by[a];
          const B = by[b];
          const x1 = A.x + A.w;
          const y1 = A.y + H / 2;
          const x2 = B.x;
          const y2 = B.y + H / 2;
          const mx = (x1 + x2) / 2;
          return <path key={a + b} className={`edge ${sel === a || sel === b ? 'on' : ''}`} d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} />;
        })}
        {NODES.map((n) => (
          <g key={n.id} className={`node ${sel === n.id ? 'on' : ''}`} onClick={() => setSel(n.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(n.id)}>
            <rect x={n.x} y={n.y} width={n.w} height={H} rx={7} />
            <text x={n.x + 12} y={n.y + 20}>
              {n.title}
            </text>
            <text className="sub" x={n.x + 12} y={n.y + 36}>
              {n.sub}
            </text>
          </g>
        ))}
      </svg>
      <div className="row mt" style={{ alignItems: 'flex-start' }}>
        <div className="callout" style={{ flex: 1 }}>
          <b style={{ color: 'var(--text)' }}>{node.title}.</b> {node.detail}
        </div>
        <a className="btn sm" href={node.href}>
          Open →
        </a>
      </div>
    </div>
  );
}

export function Overview() {
  return (
    <>
      <PageHead
        eyebrow="Project brief"
        title="Patient-Centric Just-in-Time Blood Delivery Using Drones and Milk-Run Optimization for Scheduled Transfusions"
        lede={
          <>
            A simulation and optimization platform for studying whether drone-enabled, just-in-time milk-run delivery can serve chronically transfused patients at tertiary hospitals
            with lower hospital inventory and wastage, without compromising scheduled-transfusion reliability.
          </>
        }
      />
      <div className="stack">
        <Notice />
        <div className="grid g3">
          <Panel title="The healthcare problem">
            <p className="small" style={{ color: 'var(--text)' }}>
              Patients with transfusion-dependent conditions — such as beta-thalassaemia and selected sickle cell disease patients — receive red cells on recurring, scheduled
              appointments. Their demand is largely predictable, yet hospitals typically hold dedicated stock for it, which ties up perishable units and contributes to wastage.
            </p>
          </Panel>
          <Panel title="The research idea">
            <p className="small" style={{ color: 'var(--text)' }}>
              Turn the scheduled-transfusion share of distribution from an <b>inventory-driven</b> into a <b>patient-demand-driven</b> system: work backward from each appointment,
              reserve units centrally, and deliver just in time — consolidating hospitals into drone or ground milk-runs. The question is not whether drones replace vans, but whether
              appointment-driven logistics changes inventory, wastage, reliability, cost and emissions.
            </p>
          </Panel>
          <Panel title="What it does not claim">
            <ul className="prose small" style={{ margin: 0 }}>
              <li>Hospitals keep their emergency reserves independently; only stock dedicated to scheduled transfusions is studied.</li>
              <li>It does not eliminate hospital inventory, and central inventory carries its own holding cost and wastage, which are counted.</li>
              <li>Delivery ends at hospital receiving; clinical verification and pre-transfusion steps remain and are modelled as time requirements.</li>
            </ul>
          </Panel>
        </div>
        <Panel title="Foundation: Winter Simulation Conference 2026">
          <div className="grid g2">
            <div className="small" style={{ color: 'var(--text)' }}>
              <p>
                <b>Chilkuri, K. R., Kadlabal Sripad, A. and Martagan, T.</b> “Simulation and Performance Evaluation of a Multi-Echelon Perishable Blood Supply Chain with Inter-Hospital
                Transshipment.” Accepted for presentation and publication, Winter Simulation Conference 2026.
              </p>
              <p className="muted">
                That study simulated a multi-echelon network — stochastic donations and demand, perishability, regional processing centers with capacity limits, community and tertiary
                hospitals, and inter-hospital transshipment.
              </p>
            </div>
            <div className="small" style={{ color: 'var(--text)' }}>
              <p className="muted" style={{ marginBottom: 6 }}>
                Reported findings that motivate this project:
              </p>
              <ul className="prose small" style={{ margin: 0 }}>
                <li>Inter-hospital inventory sharing can reduce wastage and improve demand satisfaction under certain supply–demand imbalances.</li>
                <li>Increasing donations beyond processing capacity can increase congestion and wastage.</li>
              </ul>
              <p className="muted mt">
                This project narrows to scheduled chronic transfusions at tertiary hospitals and asks whether appointment-driven JIT delivery and milk-run routing can reduce the stock
                held for them. It is a distinct, proposed continuation; its novelty has not yet been established.
              </p>
            </div>
          </div>
        </Panel>
        <Panel title="System architecture — click a component">
          <Architecture />
        </Panel>
        <div className="grid g2">
          <Panel title="Research questions">
            <ol className="prose" style={{ paddingLeft: 18, margin: 0 }}>
              <li>
                <b>RQ1.</b> How do JIT delivery policies (direct and milk-run) compare with traditional periodic replenishment in hospital inventory, wastage and scheduled-transfusion
                fulfilment?
              </li>
              <li>
                <b>RQ2.</b> Under which network, payload, battery and weather conditions do drone milk-runs outperform comparably consolidated ground delivery?
              </li>
              <li>
                <b>RQ3.</b> How sensitive are lead time, on-time fulfilment and cost to schedule perturbations — cancellations, reschedules and quantity changes?
              </li>
              <li>
                <b>RQ4.</b> At what fleet size, demand level and cost parameters does a drone-based JIT system break even with ground delivery?
              </li>
            </ol>
          </Panel>
          <Panel title="Testable hypotheses">
            <ul className="prose" style={{ margin: 0 }}>
              <li>
                <b>H1.</b> JIT milk-run policies reduce mean hospital inventory relative to replenishment (S3 vs S1, S6 vs S4) with no statistically significant loss in fulfilment.
              </li>
              <li>
                <b>H2.</b> Drone JIT milk-runs (S6) achieve shorter delivery lead times than ground JIT milk-runs (S3) under the baseline network.
              </li>
              <li>
                <b>H3.</b> Milk-run consolidation reduces distance per delivered unit relative to direct JIT (S3 vs S2, S6 vs S5).
              </li>
              <li>
                <b>H4.</b> The drone advantage declines as the frequency of severe weather increases, with a threshold beyond which ground contingency dominates.
              </li>
            </ul>
            <p className="small dim mt">Hypotheses are stated for testing in the Research Lab with paired comparisons and confidence intervals. They are not claimed results.</p>
          </Panel>
        </div>
        <div className="grid g2">
          <Panel title="Scope boundaries">
            <div className="grid g2">
              <div>
                <div className="small green mb">In scope</div>
                <ul className="prose small" style={{ margin: 0 }}>
                  <li>Tertiary hospitals</li>
                  <li>Scheduled chronic transfusions (configurable TDT, SCD, other)</li>
                  <li>Red-blood-cell units</li>
                  <li>One regional blood center</li>
                  <li>Ground versus drone transport</li>
                  <li>JIT and milk-run delivery policies</li>
                </ul>
              </div>
              <div>
                <div className="small crimson mb">Out of scope</div>
                <ul className="prose small" style={{ margin: 0 }}>
                  <li>Emergency and trauma transfusion</li>
                  <li>Community hospitals</li>
                  <li>Unscheduled demand at the study hospitals</li>
                  <li>Platelets, plasma and other products</li>
                  <li>Clinical decision-making</li>
                  <li>Real patient data</li>
                </ul>
              </div>
            </div>
          </Panel>
          <Panel title="Research team">
            <div className="stack" style={{ gap: 10 }}>
              <div>
                <b>Aditya Kadlabal Sripad</b>
                <div className="small muted">Researcher</div>
              </div>
              <div>
                <b>Hiranmai Devarasetty</b>
                <div className="small muted">Researcher</div>
              </div>
              <div>
                <b>Prof. Tugce Martagan</b>
                <div className="small muted">Proposed faculty collaborator, subject to her agreement</div>
              </div>
              <div className="callout mt">
                Builds on: Chilkuri, Kadlabal Sripad and Martagan, “Simulation and Performance Evaluation of a Multi-Echelon Perishable Blood Supply Chain with Inter-Hospital
                Transshipment,” Winter Simulation Conference 2026.
              </div>
            </div>
          </Panel>
        </div>
        <Panel title="How to use this platform">
          <div className="grid g3 small">
            <div>
              <b>1 · Configure</b>
              <p className="muted">Edit the network (F), patient categories (C) and parameters. Every section shares the same configuration, saved locally in your browser.</p>
            </div>
            <div>
              <b>2 · Observe</b>
              <p className="muted">Run the live simulation in Mission Control (B) or the Simulation Studio (G). Intervene with cancellations or reschedules and watch the JIT engine respond.</p>
            </div>
            <div>
              <b>3 · Experiment</b>
              <p className="muted">Run replicated scenario experiments in the Research Lab (H), analyse costs and emissions (I), and export reports (K).</p>
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
