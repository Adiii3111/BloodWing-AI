import { useStore } from '../state/store';
import { simTime } from '../format';
import { SCENARIOS } from '../../engine/domain/scenarios';

const SPEEDS = [
  { value: 30, label: '30×' },
  { value: 120, label: '2 h/s' },
  { value: 480, label: '8 h/s' },
  { value: 1440, label: '1 d/s' },
];

export function SimControls({ showScenario = true }: { showScenario?: boolean }) {
  const { sim, playing, setPlaying, speed, setSpeed, step, runToEnd, resetSim, config, setScenario } = useStore();
  const done = sim.now >= sim.endTime;
  const progress = (100 * sim.now) / sim.endTime;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row">
        {showScenario && (
          <select className="input" style={{ width: 250 }} value={config.scenarioId} onChange={(e) => setScenario(e.target.value)} aria-label="Scenario">
            {SCENARIOS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} — {s.name}
              </option>
            ))}
          </select>
        )}
        <button className={`btn ${playing ? '' : 'primary'}`} onClick={() => setPlaying(!playing)} disabled={done}>
          {playing ? '❚❚ Pause' : '▶ Run'}
        </button>
        <button className="btn" onClick={() => step(60)} disabled={playing || done} title="Advance one simulated hour">
          +1 h
        </button>
        <button className="btn" onClick={() => step(1440)} disabled={playing || done} title="Advance one simulated day">
          +1 day
        </button>
        <button className="btn" onClick={runToEnd} disabled={done}>
          Run to end
        </button>
        <button className="btn ghost" onClick={resetSim}>
          Reset
        </button>
        <div className="seg" title="Simulation speed">
          {SPEEDS.map((s) => (
            <button key={s.value} className={speed === s.value ? 'on' : ''} onClick={() => setSpeed(s.value)}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="row small muted">
        <span className="mono">{simTime(sim.now)}</span>
        <div className="progress" style={{ flex: 1, minWidth: 120 }}>
          <div style={{ width: `${progress}%` }} />
        </div>
        <span>
          warm-up ends {simTime(sim.measureFrom)} · horizon {config.params.sim.horizonDays} d
        </span>
      </div>
    </div>
  );
}
