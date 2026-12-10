import { useEffect, useState, type ComponentType } from 'react';
import { StoreProvider } from './ui/state/store';
import { setTheme, useTheme } from './ui/theme';
import { AdvancedSettings, ADVANCED_EVENT } from './ui/components/AdvancedSettings';
import { Logo } from './ui/components/Logo';
import { Home } from './ui/pages/Home';
import { Simulate } from './ui/pages/Simulate';
import { Results } from './ui/pages/Results';
import { Overview as ProjectBrief } from './ui/pages/Overview';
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

export interface WorkspaceTab {
  id: string;
  label: string;
  component: ComponentType;
}

/** Advanced research workspace: every detailed capability, sharing the same state as the main pages. */
export const WORKSPACE: WorkspaceTab[] = [
  { id: 'lab', label: 'Experiments', component: ResearchLab },
  { id: 'live', label: 'Live operations', component: MissionControl },
  { id: 'run', label: 'Run details & event log', component: SimulationStudio },
  { id: 'patients', label: 'Patients & appointments', component: Patients },
  { id: 'inventory', label: 'Inventory', component: InventoryPage },
  { id: 'jit', label: 'Just-in-time scheduling', component: JitStudio },
  { id: 'fleet', label: 'Fleet, routing & network', component: FleetOptimizer },
  { id: 'economics', label: 'Cost & emissions', component: Economics },
  { id: 'methodology', label: 'Methodology & assumptions', component: Methodology },
  { id: 'reports', label: 'Reports & exports', component: Reports },
  { id: 'brief', label: 'Project brief', component: ProjectBrief },
];

export const MAIN = [
  { id: 'overview', label: 'Overview', component: Home },
  { id: 'simulation', label: 'Simulation', component: Simulate },
  { id: 'results', label: 'Results', component: Results },
];

/** Earlier URLs (sections A–K) keep working by redirecting into the workspace. */
export const LEGACY: Record<string, string> = {
  mission: 'research/live',
  patients: 'research/patients',
  inventory: 'research/inventory',
  jit: 'research/jit',
  fleet: 'research/fleet',
  lab: 'research/lab',
  economics: 'research/economics',
  methodology: 'research/methodology',
  reports: 'research/reports',
  simulate: 'simulation',
};

function readRoute(): string {
  return window.location.hash.replace(/^#\/?/, '').split('?')[0] || 'overview';
}

function useHashRoute(): string {
  const [r, setR] = useState(readRoute);
  useEffect(() => {
    const on = () => {
      const next = readRoute();
      if (LEGACY[next]) {
        window.location.replace(`#/${LEGACY[next]}`);
        return;
      }
      setR(next);
      window.scrollTo(0, 0);
    };
    on();
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

function GearIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  );
}

function ThemeIcon({ dark }: { dark: boolean }) {
  return dark ? (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  ) : (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    </svg>
  );
}

function TopBar({ route, onAdvanced }: { route: string; onAdvanced: () => void }) {
  const theme = useTheme();
  const top = route.split('/')[0];
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <a className="brand" href="#/overview" aria-label="BloodWing AI home">
          <Logo />
          <span>BloodWing AI</span>
        </a>
        <nav className="topnav" aria-label="Main">
          {MAIN.map((m) => (
            <a key={m.id} href={`#/${m.id}`} className={top === m.id ? 'active' : ''} aria-current={top === m.id ? 'page' : undefined}>
              {m.label}
            </a>
          ))}
        </nav>
        <div className="top-actions">
          <a className={`text-link hide-sm ${top === 'research' ? 'active' : ''}`} href="#/research/lab">
            Research
          </a>
          <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} title={theme === 'dark' ? 'Light mode' : 'Dark mode'}>
            <ThemeIcon dark={theme === 'dark'} />
          </button>
          <button className="icon-btn" onClick={onAdvanced} aria-label="Advanced settings" title="Advanced settings">
            <GearIcon />
          </button>
        </div>
      </div>
    </header>
  );
}

function Workspace({ tab }: { tab: string }) {
  const t = WORKSPACE.find((x) => x.id === tab) ?? WORKSPACE[0];
  const Page = t.component;
  return (
    <>
      <div className="ws-head">
        <div className="ws-head-inner">
          <div className="ws-title">
            <h1>Research workspace</h1>
            <span className="small muted">Full model detail for researchers. It uses the same configuration, simulation and results as the main pages.</span>
          </div>
          <nav className="ws-tabs" aria-label="Research workspace">
            {WORKSPACE.map((x) => (
              <a key={x.id} href={`#/research/${x.id}`} className={x.id === t.id ? 'active' : ''} aria-current={x.id === t.id ? 'page' : undefined}>
                {x.label}
              </a>
            ))}
          </nav>
        </div>
      </div>
      <main className="page wide">
        <Page />
      </main>
    </>
  );
}

function Shell() {
  const route = useHashRoute();
  const [advanced, setAdvanced] = useState(false);
  const [top, sub] = route.split('/');
  const main = MAIN.find((m) => m.id === top);
  const title = top === 'research' ? `${(WORKSPACE.find((x) => x.id === sub) ?? WORKSPACE[0]).label} · Research` : (main?.label ?? 'Overview');

  useEffect(() => {
    document.title = `${title} · BloodWing AI`;
  }, [title]);
  useEffect(() => {
    const open = () => setAdvanced(true);
    window.addEventListener(ADVANCED_EVENT, open);
    return () => window.removeEventListener(ADVANCED_EVENT, open);
  }, []);

  const Page = main?.component ?? Home;
  return (
    <>
      <TopBar route={route} onAdvanced={() => setAdvanced(true)} />
      {top === 'research' ? <Workspace tab={sub ?? 'lab'} /> : <Page />}
      <footer className="site-foot">
        <span>BloodWing AI · academic research prototype · synthetic data · not for clinical use · not an operational drone service</span>
        <span>
          <a href="#/research/lab">Research workspace</a> · <a href="#/research/methodology">Methodology</a> · <a href="#/research/reports">Exports</a> · <a href="https://github.com/Adiii3111/bloodwing-ai">Source code</a>
        </span>
      </footer>
      {advanced && <AdvancedSettings onClose={() => setAdvanced(false)} />}
    </>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}
