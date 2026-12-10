import { useMemo } from 'react';
import { useStore } from '../state/store';
import { Badge, PageHead, Panel, ParamField, Stat } from '../components/ui';
import { SimControls } from '../components/SimControls';
import { EventLog } from '../components/EventLog';
import { extractRecord } from '../../engine/analysis/record';
import { computeKpis, KPI_DEFS } from '../../engine/analysis/kpis';
import { REASON_LABEL, type InfeasibleReason } from '../../engine/domain/types';
import { SCENARIO_BY_ID } from '../../engine/domain/scenarios';
import { fmt, simTime } from '../format';
import { downloadCsv, downloadJson } from '../download';

export function SimulationStudio() {
  const { sim, tick, config, setSeed } = useStore();
  const finished = sim.now >= sim.endTime;
  const record = useMemo(
    () => extractRecord(sim),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sim, finished ? -1 : Math.floor(tick / 15)],
  );
  const kpis = useMemo(() => computeKpis(record, config.params), [record, config.params]);
  const sc = SCENARIO_BY_ID[config.scenarioId];
  const groups = [...new Set(KPI_DEFS.map((d) => d.group))];
  return (
    <>
      <PageHead
        eyebrow="G · Simulation Studio"
        title="Discrete-event simulation"
        lede="A custom event-driven engine (no commercial simulation package). One run is one replication of one scenario. Random inputs come from named streams keyed by seed and replication, so runs are exactly reproducible."
      />
      <div className="stack">
        <Panel>
          <SimControls />
        </Panel>
        <div className="grid g-side">
          <div className="stack">
            <Panel title="Run configuration">
              <div className="stack" style={{ gap: 10 }}>
                <div className="callout small">
                  <b style={{ color: 'var(--text)' }}>{sc.name}.</b> {sc.description}
                </div>
                <div className="grid g2">
                  <label className="field">
                    <span>Seed</span>
                    <input className="input mono" type="number" defaultValue={config.seed} key={config.seed} onBlur={(e) => setSeed(Math.round(Number(e.target.value) || 0))} />
                  </label>
                  <label className="field">
                    <span>Replication index</span>
                    <input className="input mono" type="number" min={0} defaultValue={config.replication} key={`r${config.replication}`} onBlur={(e) => setSeed(config.seed, Math.max(0, Math.round(Number(e.target.value) || 0)))} />
                  </label>
                </div>
                <div className="form-grid">
                  {['sim.horizonDays', 'sim.warmupDays', 'sim.planningIntervalMin', 'sim.lookaheadMin', 'sim.workAhead'].map((k) => (
                    <ParamField key={k} k={k} compact />
                  ))}
                </div>
              </div>
            </Panel>
            <Panel title="Infeasibility reasons recorded">
              {Object.keys(sim.reasonCounts).length === 0 ? (
                <p className="small dim">None so far.</p>
              ) : (
                <div className="stack" style={{ gap: 6 }}>
                  {(Object.entries(sim.reasonCounts) as [InfeasibleReason, number][]).map(([r, n]) => (
                    <div key={r} className="row small" style={{ justifyContent: 'space-between' }}>
                      <span>{REASON_LABEL[r]}</span>
                      <span className="mono">{n}</span>
                    </div>
                  ))}
                  <p className="tiny dim">Counts planning-epoch evaluations in which a delivery could not be served by its preferred option; each is followed by a contingency or retry.</p>
                </div>
              )}
            </Panel>
          </div>
          <div className="stack">
            <div className="stats">
              <Stat label="Status" value={finished ? 'Complete' : sim.now < sim.measureFrom ? 'Warm-up' : 'Measuring'} accent={finished ? 'green' : 'cyan'} sub={simTime(sim.now)} />
              <Stat label="Fulfilment" value={fmt(kpis.fulfilmentRate, 1)} unit="%" accent="green" />
              <Stat label="On-time fulfilment" value={fmt(kpis.onTimeFulfilmentRate, 1)} unit="%" />
              <Stat label="Hospital inventory" value={fmt(kpis.hospitalInvAvg, 1)} unit="units" accent="crimson" />
              <Stat label="Distance" value={fmt(kpis.km, 0)} unit="km" />
              <Stat label="Conservation" value={record.conservation.balanced ? 'PASS' : 'FAIL'} accent={record.conservation.balanced ? 'green' : 'crimson'} sub={`${record.conservation.created} units`} />
            </div>
            <Panel
              title={`Run KPIs ${finished ? '' : '(partial — run to end for final values)'}`}
              flush
              actions={
                <>
                  <button
                    className="btn sm ghost"
                    onClick={() =>
                      downloadCsv(
                        `run-kpis-${sc.id}-seed${config.seed}-rep${config.replication}.csv`,
                        KPI_DEFS.map((d) => ({ scenario: sc.id, seed: config.seed, replication: config.replication, kpi: d.key, label: d.label, unit: d.unit, value: kpis[d.key] })),
                      )
                    }
                  >
                    CSV
                  </button>
                  <button className="btn sm ghost" onClick={() => downloadJson(`run-record-${sc.id}-seed${config.seed}.json`, record)}>
                    Record JSON
                  </button>
                </>
              }
            >
              <div className="table-wrap" style={{ maxHeight: 520 }}>
                <table className="t">
                  <thead>
                    <tr>
                      <th>KPI</th>
                      <th className="num">Value</th>
                      <th>Unit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((g) => [
                      <tr key={g}>
                        <td colSpan={3}>
                          <Badge tone="cyan">{g}</Badge>
                        </td>
                      </tr>,
                      ...KPI_DEFS.filter((d) => d.group === g).map((d) => (
                        <tr key={d.key}>
                          <td title={d.definition}>{d.label}</td>
                          <td className="num">{fmt(kpis[d.key], d.digits)}</td>
                          <td className="small muted">{d.unit}</td>
                        </tr>
                      )),
                    ])}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        </div>
        <EventLog sim={sim} />
      </div>
    </>
  );
}
