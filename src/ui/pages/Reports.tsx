import { useMemo, useState } from 'react';
import { useStore } from '../state/store';
import { Badge, Notice, PageHead, Panel } from '../components/ui';
import { summarizeByScenario, MODEL_VERSION } from '../../engine/analysis/experiment';
import { KPI_BY_KEY, KPI_DEFS } from '../../engine/analysis/kpis';
import { SCENARIO_BY_ID } from '../../engine/domain/scenarios';
import { PARAM_DEFS, PARAM_CLASS_LABEL, getParam, defaultParams } from '../../engine/domain/params';

const DEFAULTS = defaultParams();
import { hospitalsOf } from '../../engine/domain/network';
import { extractRecord } from '../../engine/analysis/record';
import { computeKpis } from '../../engine/analysis/kpis';
import { fmt, simTime } from '../format';
import { download, downloadCsv, downloadJson } from '../download';

const REPORT_KPIS = ['fulfilmentRate', 'onTimeFulfilmentRate', 'onTimeDeliveryRate', 'leadTimeMean', 'leadTimeP90', 'hospitalInvAvg', 'wastageRate', 'expiredUnits', 'missions', 'km', 'stopsPerMission', 'contingencyShare', 'costTotal', 'costPerUnit', 'co2Total', 'co2PerUnit'];

function markdownReport(store: ReturnType<typeof useStore>): string {
  const { config, experiment, sim } = store;
  const lines: string[] = [];
  lines.push('# BloodWing AI — Experiment report', '');
  lines.push(`Generated ${new Date().toISOString()} · model v${MODEL_VERSION}`, '');
  lines.push('> Research prototype. Synthetic data only. Not a clinical decision-support system and not an operational drone service.', '');
  lines.push('## Configuration', '');
  lines.push(`- Network: ${config.network.name} (${hospitalsOf(config.network).length} hospitals, ${config.network.zones.filter((z) => z.active).length} active restricted zones)`);
  lines.push(`- Horizon ${config.params.sim.horizonDays} d, warm-up ${config.params.sim.warmupDays} d, planning epoch ${config.params.sim.planningIntervalMin} min`);
  lines.push(`- Drone fleet ${config.params.drone.fleetSize}, ground fleet ${config.params.ground.fleetSize} (+${config.params.ground.contingencyFleet} contingency)`);
  lines.push('');
  if (experiment) {
    const s = summarizeByScenario(experiment.results);
    lines.push('## Scenario experiment', '');
    lines.push(`${experiment.spec.replications} replications per scenario, base seed ${experiment.spec.seed}, common random numbers. Values: mean ± 95% CI half-width.`, '');
    lines.push(`| KPI | ${experiment.spec.scenarioIds.join(' | ')} |`);
    lines.push(`|---|${experiment.spec.scenarioIds.map(() => '---:').join('|')}|`);
    for (const k of REPORT_KPIS) {
      const d = KPI_BY_KEY[k];
      lines.push(`| ${d.label} (${d.unit}) | ${experiment.spec.scenarioIds.map((id) => `${fmt(s[id][k].mean, d.digits)} ± ${fmt(s[id][k].halfWidth, d.digits)}`).join(' | ')} |`);
    }
    lines.push('');
  } else {
    lines.push('_No replicated experiment has been run in this session._', '');
  }
  const k = computeKpis(extractRecord(sim), config.params);
  lines.push(`## Live run (${sim.scenario.id}, seed ${sim.seed}, replication ${sim.replication}, clock ${simTime(sim.now)})`, '');
  for (const key of REPORT_KPIS) lines.push(`- ${KPI_BY_KEY[key].label}: ${fmt(k[key], KPI_BY_KEY[key].digits)} ${KPI_BY_KEY[key].unit}`);
  lines.push('', '## Assumptions', '');
  const byClass = PARAM_DEFS.reduce((m, d) => ((m[d.cls] = (m[d.cls] ?? 0) + 1), m), {} as Record<string, number>);
  lines.push(Object.entries(byClass).map(([c, n]) => `${PARAM_CLASS_LABEL[c as keyof typeof PARAM_CLASS_LABEL]}: ${n}`).join(' · '));
  lines.push('', 'No parameter has been validated against real-world data.');
  return lines.join('\n');
}

export function Reports() {
  const store = useStore();
  const { config, experiment, sim, exportConfig, replaceConfig, resetConfig } = store;
  const [msg, setMsg] = useState<string | null>(null);
  const summary = useMemo(() => (experiment ? summarizeByScenario(experiment.results) : null), [experiment]);
  return (
    <>
      <PageHead
        eyebrow="K · Reports"
        title="Reports and reproducibility"
        lede="Export configurations, results and logs so every number can be reproduced: a saved configuration plus seed and replication count regenerates the same experiment."
        actions={
          <button className="btn" onClick={() => window.print()}>
            Print / PDF
          </button>
        }
      />
      <div className="stack">
        <div className="grid g3 no-print">
          <Panel title="Configuration">
            <div className="stack" style={{ gap: 8 }}>
              <button className="btn" onClick={() => downloadJson(`bloodwing-config-v${MODEL_VERSION}.json`, exportConfig())}>
                Export configuration JSON
              </button>
              <label className="btn">
                Import configuration JSON
                <input
                  type="file"
                  accept="application/json"
                  hidden
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try {
                      replaceConfig(JSON.parse(await f.text()));
                      setMsg(`Imported ${f.name}. Unknown or invalid fields were replaced by defaults.`);
                    } catch {
                      setMsg('Could not parse that file.');
                    }
                  }}
                />
              </label>
              <button
                className="btn ghost"
                onClick={() => {
                  if (confirm('Reset every parameter, the network and patient categories to defaults?')) resetConfig();
                }}
              >
                Reset to defaults
              </button>
              {msg && <div className="callout small">{msg}</div>}
              <p className="tiny dim">The configuration is also saved automatically in this browser’s local storage.</p>
            </div>
          </Panel>
          <Panel title="Results">
            <div className="stack" style={{ gap: 8 }}>
              <button className="btn" disabled={!experiment} onClick={() => experiment && downloadJson(`experiment-${experiment.createdAt.slice(0, 19)}.json`, experiment)}>
                Experiment JSON (full)
              </button>
              <button className="btn" disabled={!experiment} onClick={() => experiment && downloadCsv('experiment-replications.csv', experiment.results.map((r) => ({ scenario: r.scenarioId, replication: r.replication, seed: experiment.spec.seed, ...r.kpis })))}>
                Replication KPIs CSV
              </button>
              <button className="btn" onClick={() => download(`bloodwing-report-${new Date().toISOString().slice(0, 10)}.md`, markdownReport(store), 'text/markdown')}>
                Markdown report
              </button>
              {!experiment && <p className="tiny dim">Run an experiment in the Research Lab to enable result exports.</p>}
            </div>
          </Panel>
          <Panel title="Live run">
            <div className="stack" style={{ gap: 8 }}>
              <button className="btn" onClick={() => downloadCsv(`event-log-${sim.scenario.id}.csv`, sim.log.map((e) => ({ t_min: e.t, time: simTime(e.t), kind: e.kind, severity: e.severity, text: e.text })))}>
                Event log CSV ({sim.log.length})
              </button>
              <button
                className="btn"
                onClick={() =>
                  downloadCsv(
                    `appointments-${sim.scenario.id}.csv`,
                    [...sim.appts.values()].map((a) => ({ id: a.id, patient: a.patientId, hospital: a.hospitalId, category: a.categoryId, group: a.group, profile: a.profile ?? 'STD', units: a.units, time: a.time, originalTime: a.originalTime, status: a.status, waitMin: a.waitMin ?? '', reason: a.unfulfilledReason ?? '' })),
                  )
                }
              >
                Appointments CSV
              </button>
              <button
                className="btn"
                onClick={() =>
                  downloadCsv(
                    `missions-${sim.scenario.id}.csv`,
                    [...sim.missions.values()].map((m) => ({ id: m.id, vehicle: m.vehicleId, mode: m.mode, status: m.status, method: m.method, stops: m.stops.map((s) => sim.travel.facilities[s.siteIdx].id).join('>'), units: m.units, km: m.km, energyWh: m.energyWh, loadAt: m.loadAt, departAt: m.departAt, returnAt: m.returnAt, contingency: m.contingency, late: m.late, abortReason: m.abortReason ?? '' })),
                  )
                }
              >
                Missions CSV
              </button>
            </div>
          </Panel>
        </div>
        <Panel title="Report preview">
          <div className="prose" style={{ maxWidth: 'none' }}>
            <Notice />
            <h3>Configuration</h3>
            <div className="kv">
              <span>Network</span>
              <span>
                {config.network.name} — {hospitalsOf(config.network).length} tertiary hospitals, {config.network.zones.filter((z) => z.active).length} active restricted zones
              </span>
              <span>Horizon / warm-up</span>
              <span>
                {config.params.sim.horizonDays} d / {config.params.sim.warmupDays} d
              </span>
              <span>Fleets</span>
              <span>
                {config.params.drone.fleetSize} drones · {config.params.ground.fleetSize} vans (+{config.params.ground.contingencyFleet} contingency in drone scenarios)
              </span>
              <span>Patient categories</span>
              <span>{config.params.demand.categories.map((c) => c.name).join(', ')}</span>
              <span>Model version</span>
              <span>v{MODEL_VERSION}</span>
            </div>
            <h3>Scenario experiment</h3>
            {experiment && summary ? (
              <>
                <p className="small muted">
                  {experiment.spec.replications} replications per scenario · base seed {experiment.spec.seed} · common random numbers · mean ± 95% CI half-width.
                </p>
                <div className="table-wrap" style={{ maxHeight: 'none' }}>
                  <table className="t">
                    <thead>
                      <tr>
                        <th>KPI</th>
                        {experiment.spec.scenarioIds.map((id) => (
                          <th key={id} className="num">
                            {id}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {REPORT_KPIS.map((k) => (
                        <tr key={k}>
                          <td>
                            {KPI_BY_KEY[k].label} <span className="dim">({KPI_BY_KEY[k].unit})</span>
                          </td>
                          {experiment.spec.scenarioIds.map((id) => (
                            <td key={id} className="num">
                              {fmt(summary[id][k].mean, KPI_BY_KEY[k].digits)} <span className="dim">± {fmt(summary[id][k].halfWidth, KPI_BY_KEY[k].digits)}</span>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="small muted mt">
                  Scenario key:{' '}
                  {experiment.spec.scenarioIds.map((id) => (
                    <span key={id}>
                      <Badge>{id}</Badge> {SCENARIO_BY_ID[id]?.name}.{' '}
                    </span>
                  ))}
                </p>
              </>
            ) : (
              <p className="muted">No replicated experiment has been run in this session.</p>
            )}
            <h3>Assumptions</h3>
            <p className="small muted">
              {PARAM_DEFS.length} registered parameters; {PARAM_DEFS.filter((d) => d.cls === 'preliminary').length} preliminary, {PARAM_DEFS.filter((d) => d.cls === 'synthetic').length} synthetic,{' '}
              {PARAM_DEFS.filter((d) => d.cls === 'literature').length} literature-informed (references to be confirmed), {PARAM_DEFS.filter((d) => d.cls === 'user').length} design choices, 0 validated. Full registry in
              Methodology (J). Non-default values in this configuration:
            </p>
            <NonDefault />
            <p className="tiny dim mt">{KPI_DEFS.length} KPIs are defined in Methodology (J) with numerator, denominator and measurement window.</p>
          </div>
        </Panel>
      </div>
    </>
  );
}

function NonDefault() {
  const { config } = useStore();
  const changed = PARAM_DEFS.filter((d) => getParam(config.params, d.key) !== getParam(DEFAULTS, d.key));
  if (changed.length === 0) return <p className="small muted">All parameters are at their default values.</p>;
  return (
    <ul className="small">
      {changed.map((d) => (
        <li key={d.key}>
          {d.label}: {getParam(config.params, d.key)} {d.unit} <span className="dim">(default {getParam(DEFAULTS, d.key)})</span>
        </li>
      ))}
    </ul>
  );
}
