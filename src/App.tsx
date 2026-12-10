import { useEffect, useState, type ComponentType } from 'react';
import { StoreProvider, useStore } from './ui/state/store';
import { SCENARIO_BY_ID } from './engine/domain/scenarios';
import { simTime } from './ui/format';
import { Overview } from './ui/pages/Overview';
import { MissionControl } from './ui/pages/MissionControl';
import { Patients } from './ui/pages/Patients';
import { InventoryPage } from './ui/pages/InventoryPage';
import { JitStudio } from './ui/pages/JitStudio';
import { FleetOptimizer } from './ui/pages/FleetOptimizer';
import { SimulationStudio } from './ui/pages/SimulationStudio';
import { ResearchLab } from './ui/pages/ResearchLab';
import { Economics } from './ui/pages/Economics';
import { Methodology } from './ui/pages/Methodology';
import { Reports } from './ui/pages/Reports';

export interface Route {
  id: string;
  key: string;
  label: string;
  component: ComponentType;
}

export const ROUTES: Route[] = [
  { id: 'overview', key: 'A', label: 'Overview', component: Overview },
  { id: 'mission', key: 'B', label: 'Mission Control', component: MissionControl },
  { id: 'patients', key: 'C', label: 'Patient Scheduling', component: Patients },
  { id: 'inventory', key: 'D', label: 'Inventory', component: InventoryPage },
  { id: 'jit', key: 'E', label: 'JIT Studio', component: JitStudio },
  { id: 'fleet', key: 'F', label: 'Fleet & Milk-Run', component: FleetOptimizer },
  { id: 'simulation', key: 'G', label: 'Simulation Studio', component: SimulationStudio },
  { id: 'lab', key: 'H', label: 'Research Lab', component: ResearchLab },
  { id: 'economics', key: 'I', label: 'Economics & Sustainability', component: Economics },
  { id: 'methodology', key: 'J', label: 'Methodology', component: Methodology },
  { id: 'reports', key: 'K', label: 'Reports', component: Reports },
];

function useHashRoute(): string {
  const read = () => window.location.hash.replace(/^#\/?/, '').split('?')[0] || 'overview';
  const [r, setR] = useState(read);
  useEffect(() => {
    const on = () => {
      setR(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden>
      <path d="M16 3c4.6 6.3 7.6 10 7.6 14.2a7.6 7.6 0 1 1-15.2 0C8.4 13 11.4 9.3 16 3z" fill="#e0344b" />
      <path d="M2 14h7M23 14h7M4 19h5M23 19h5" stroke="#3fc8e4" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function StatusBar({ onMenu }: { onMenu: () => void }) {
  const { sim, config, playing } = useStore();
  const ws = sim.weather.stateAt(sim.now);
  const sc = SCENARIO_BY_ID[config.scenarioId];
  return (
    <div className="statusbar">
      <button className="btn sm menu-btn" onClick={onMenu} aria-label="Open navigation">
        ☰
      </button>
      <span>
        Scenario <b>{sc.short}</b>
      </span>
      <span className="sep" />
      <span>
        Clock <b className="mono">{simTime(sim.now)}</b> {playing ? <span className="cyan">● running</span> : <span className="dim">paused</span>}
      </span>
      <span className="sep" />
      <span>
        Seed <b className="mono">{config.seed}</b> · rep <b className="mono">{config.replication}</b>
      </span>
      <span className="sep" />
      <span>
        Weather <b className={ws === 'severe' ? 'crimson' : ws === 'marginal' ? 'amber' : ''}>{ws}</b>
      </span>
      <span className="notice-pill" title="Synthetic data. Not a clinical decision-support system and not an operational drone service.">
        Research prototype · synthetic data · not for clinical use
      </span>
    </div>
  );
}

function Shell() {
  const route = useHashRoute();
  const [open, setOpen] = useState(false);
  const r = ROUTES.find((x) => x.id === route) ?? ROUTES[0];
  const Page = r.component;
  useEffect(() => {
    document.title = `${r.label} · BloodWing AI`;
    setOpen(false);
  }, [r]);
  return (
    <div className="shell">
      <nav className={`rail ${open ? 'open' : ''}`} aria-label="Sections">
        <div className="brand">
          <Logo />
          <div>
            <div className="brand-name">BloodWing AI</div>
            <div className="brand-sub">Research platform</div>
          </div>
        </div>
        <div className="nav">
          {ROUTES.map((x) => (
            <a key={x.id} href={`#/${x.id}`} className={x.id === r.id ? 'active' : ''}>
              <span className="key">{x.key}</span>
              <span>{x.label}</span>
            </a>
          ))}
        </div>
        <div className="rail-foot">
          Patient-centric JIT blood delivery using drones and milk-run optimization for scheduled transfusions.
          <br />
          <br />
          Academic research prototype. Synthetic data. Model v2.0.0.
        </div>
      </nav>
      <div className="main">
        <StatusBar onMenu={() => setOpen((o) => !o)} />
        <main className="page">
          <Page />
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}
