import { useMemo } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../state/store';
import { NetworkMap } from '../components/NetworkMap';
import { SimControls } from '../components/SimControls';
import { Badge, ChartPanel, PageHead, Panel, Stat } from '../components/ui';
import { liveStats } from '../live';
import { clock, fmt, simTime } from '../format';
import { EventLog } from '../components/EventLog';

export function MissionControl() {
  const { sim, tick, config } = useStore();
  const s = liveStats(sim);
  const series = useMemo(
    () => sim.series.filter((_, i) => i % 2 === 0).map((p) => ({ ...p, day: p.t / 1440 })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sim, sim.series.length],
  );
  const active = [...sim.missions.values()].filter((m) => m.status === 'active');
  const hosp = (i: number) => sim.travel.facilities[i]?.short ?? '?';
  void tick;
  return (
    <>
      <PageHead eyebrow="B · Mission Control" title="Live operations" lede="Every vehicle position, counter and log line below is read from the running discrete-event model state — nothing is animated independently." />
      <div className="stack">
        <Panel>
          <SimControls />
        </Panel>
        <div className="stats">
          <Stat label="Transfusions due" value={s.apptsDue} sub={`${s.upcoming} upcoming`} />
          <Stat label="Fulfilled" value={s.fulfilled} sub={`${s.onTime} with no delay`} accent="green" />
          <Stat label="Unfulfilled" value={s.unfulfilled} accent={s.unfulfilled ? 'crimson' : undefined} sub={`${s.cancelled} cancelled`} />
          <Stat label="Active missions" value={s.activeMissions} accent="cyan" sub={`${s.missionsDone} completed`} />
          <Stat label="Late deliveries" value={s.deliveriesLate} accent={s.deliveriesLate ? 'amber' : undefined} sub={`of ${s.delivered} delivered`} />
          <Stat label="Center available" value={s.centerAvailable} unit="units" sub={`${s.inTransit} in transit`} />
          <Stat label="Hospital stock" value={s.hospitalStock} unit="units" accent="crimson" sub={`${s.expired} expired total`} />
        </div>
        <div className="grid g-main">
          <NetworkMap network={config.network} params={config.params} sim={sim} tick={tick} height="tall" />
          <div className="stack">
            <Panel title="Fleet" flush>
              <div className="table-wrap" style={{ maxHeight: 290 }}>
                <table className="t">
                  <thead>
                    <tr>
                      <th>Vehicle</th>
                      <th>Status</th>
                      <th>Mission</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sim.vehicles.map((v) => {
                      const m = v.missionId !== undefined ? sim.missions.get(v.missionId) : undefined;
                      const status = m?.status === 'active' ? 'en route' : m?.status === 'planned' ? 'loading' : v.availableAt > sim.now ? (v.mode === 'drone' ? 'charging' : 'turnaround') : v.status === 'repair' ? 'repair' : 'idle';
                      return (
                        <tr key={v.id}>
                          <td>
                            <span className={v.mode === 'drone' ? 'cyan' : 'amber'}>{v.mode === 'drone' ? '▲' : '■'}</span> {v.label}
                            {v.role === 'contingency' && <span className="dim tiny"> · contingency</span>}
                          </td>
                          <td>
                            <Badge tone={status === 'en route' ? 'cyan' : status === 'repair' ? 'crimson' : status === 'idle' ? undefined : 'amber'}>{status}</Badge>
                          </td>
                          <td className="small muted">
                            {m && (m.status === 'active' || m.status === 'planned') ? `M${m.id} · ${m.stops.map((x) => hosp(x.siteIdx)).join(' → ')} · ${m.units}u` : v.availableAt > sim.now ? `ready ${clock(v.availableAt)}` : ''}
                          </td>
                        </tr>
                      );
                    })}
                    {sim.vehicles.length === 0 && (
                      <tr>
                        <td colSpan={3} className="dim">
                          No vehicles in this configuration.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
            <Panel title={`Active missions (${active.length})`} flush>
              <div className="table-wrap" style={{ maxHeight: 250 }}>
                <table className="t">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Route</th>
                      <th className="num">Units</th>
                      <th className="num">Return</th>
                    </tr>
                  </thead>
                  <tbody>
                    {active.map((m) => (
                      <tr key={m.id}>
                        <td className="mono">
                          M{m.id}
                          {m.contingency && <Badge tone="amber">cont.</Badge>}
                          {m.late && <Badge tone="crimson">late</Badge>}
                        </td>
                        <td className="small">{m.stops.map((x) => hosp(x.siteIdx)).join(' → ')}</td>
                        <td className="num">{m.units}</td>
                        <td className="num">{clock(m.returnAt)}</td>
                      </tr>
                    ))}
                    {active.length === 0 && (
                      <tr>
                        <td colSpan={4} className="dim">
                          No vehicle is en route at {simTime(sim.now)}.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        </div>
        <div className="grid g2">
          <ChartPanel title="Inventory position over time" filename="inventory-position">
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={series} margin={{ top: 6, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" type="number" domain={[0, config.params.sim.horizonDays]} tickFormatter={(d: number) => `D${Math.floor(d) + 1}`} />
                <YAxis />
                <Tooltip labelFormatter={(d: number) => simTime(d * 1440)} formatter={(v: number) => fmt(v, 0)} />
                <Area dataKey="centerAvailable" name="Center available" stroke="#8b93a7" fill="#8b93a7" fillOpacity={0.12} isAnimationActive={false} />
                <Area dataKey="hospitalStock" name="Hospital stock" stroke="#e0344b" fill="#e0344b" fillOpacity={0.15} isAnimationActive={false} />
                <Area dataKey="inTransit" name="In transit" stroke="#3fc8e4" fill="#3fc8e4" fillOpacity={0.15} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartPanel>
          <EventLog sim={sim} height={240} />
        </div>
      </div>
    </>
  );
}
