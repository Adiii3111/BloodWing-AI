import { useState } from 'react';
import type { Simulation } from '../../engine/sim/simulation';
import { Panel } from './ui';
import { simTime } from '../format';
import { downloadCsv } from '../download';

export function EventLog({ sim, height = 360 }: { sim: Simulation; height?: number }) {
  const [filter, setFilter] = useState<'all' | 'warn' | 'alert'>('all');
  const [q, setQ] = useState('');
  const rows = sim.log.filter((e) => (filter === 'all' || (filter === 'warn' ? e.severity !== 'info' : e.severity === 'alert')) && (!q || e.text.toLowerCase().includes(q.toLowerCase())));
  const shown = rows.slice(-400).reverse();
  return (
    <Panel
      title={`Event log (${sim.log.length})`}
      flush
      actions={
        <>
          <input className="input" style={{ width: 130, height: 26 }} placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter log" />
          <select className="input" style={{ width: 96, height: 26 }} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Severity">
            <option value="all">All</option>
            <option value="warn">Warnings</option>
            <option value="alert">Alerts</option>
          </select>
          <button
            className="btn sm ghost"
            onClick={() =>
              downloadCsv(
                `event-log-${sim.scenario.id}-seed${sim.seed}.csv`,
                sim.log.map((e) => ({ t_min: Math.round(e.t * 10) / 10, time: simTime(e.t), kind: e.kind, severity: e.severity, text: e.text, ref: e.ref ?? '' })),
              )
            }
          >
            CSV
          </button>
        </>
      }
    >
      <div className="log" style={{ maxHeight: height, minHeight: Math.min(height, 120) }}>
        {shown.map((e, i) => (
          <div className="log-row" key={i}>
            <span className="t">{simTime(e.t)}</span>
            <span className={`sev-${e.severity}`}>{e.severity === 'info' ? '·' : e.severity === 'warn' ? '!' : '‼'}</span>
            <span>{e.text}</span>
          </div>
        ))}
        {shown.length === 0 && <div className="empty">No events yet. Start the simulation.</div>}
        {rows.length > 400 && <div className="empty">Showing the latest 400 of {rows.length} matching events. Export CSV for the full log.</div>}
      </div>
    </Panel>
  );
}
