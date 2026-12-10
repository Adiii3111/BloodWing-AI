import { useMemo } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../state/store';
import { NetworkMap } from '../components/NetworkMap';
import { SimControls } from '../components/SimControls';
import { Badge, ChartPanel, Meter, PageHead, Panel, Stat } from '../components/ui';
import { droneBattery, liveStats } from '../live';
import { deliveryWindow } from '../../engine/sim/jit';
import { clock, fmt, minutes, simTime } from '../format';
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
  const upcoming = [...sim.appts.values()]
    .filter((a) => a.status === 'scheduled' && a.time > sim.now && a.time < sim.now + 1440)
    .sort((x, y) => x.time - y.time)
    .slice(0, 12)
    .map((a) => {
      const w = deliveryWindow(a.time, config.params);
      const d = [...sim.deliveries.values()].reverse().find((x) => x.apptId === a.id && x.status !== 'cancelled');
      const onHand = [...sim.inventory.units.values()].filter((u) => u.apptId === a.id && (u.status === 'at-hospital' || u.status === 'allocated')).length >= a.units;
      const status = onHand ? 'on hand' : d?.status === 'delivered' ? 'delivered' : d?.status === 'in-transit' ? 'in transit' : d && w.latest < sim.now ? 'at risk' : d ? 'reserved' : sim.scenario.strategy === 'replenishment' ? 'hospital stock' : a.confirmAt > sim.now ? 'not yet confirmed' : 'awaiting stock';
      return { a, w, d, status };
    });
  const alerts = sim.log.filter((e) => e.severity !== 'info').slice(-60).reverse();
  void tick;
  return (
    <>
      <PageHead eyebrow="Live operations" title="Live operations" lede="Every vehicle position, counter and log line below is read from the running discrete-event model state — nothing is animated independently." />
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
                      <th style={{ width: 90 }}>Battery</th>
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
                          <td>
                            {v.mode === 'drone' ? (
                              (() => {
                                const b = droneBattery(sim, v.id);
                                return (
                                  <div title={`${fmt(b.pct, 0)}% · ${b.state}`}>
                                    <Meter value={b.pct} color={b.pct < config.params.drone.reservePct + 10 ? 'var(--amber)' : b.state === 'charging' ? 'var(--green)' : 'var(--cyan)'} />
                                    <div className="tiny dim mono">
                                      {fmt(b.pct, 0)}% {b.state === 'charging' ? '↑' : b.state === 'flying' ? '↓' : ''}
                                    </div>
                                  </div>
                                );
                              })()
                            ) : (
                              <span className="tiny dim">fuel</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {sim.vehicles.length === 0 && (
                      <tr>
                        <td colSpan={4} className="dim">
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
          <Panel title="Upcoming transfusions — delivery deadlines" flush>
            <div className="table-wrap" style={{ maxHeight: 300 }}>
              <table className="t">
                <thead>
                  <tr>
                    <th>Appt</th>
                    <th>Hospital</th>
                    <th className="num">Units</th>
                    <th className="num">Transfusion in</th>
                    <th className="num">Deadline in</th>
                    <th>Blood status</th>
                  </tr>
                </thead>
                <tbody>
                  {upcoming.map(({ a, w, status }) => (
                    <tr key={a.id}>
                      <td className="mono">#{a.id}</td>
                      <td>{a.hospitalId}</td>
                      <td className="num">{a.units}</td>
                      <td className="num">{minutes(a.time - sim.now)}</td>
                      <td className="num" style={{ color: w.latest - sim.now < 0 && status !== 'on hand' && status !== 'delivered' ? 'var(--crimson)' : undefined }}>
                        {status === 'on hand' || status === 'delivered' ? 'met' : w.latest - sim.now >= 0 ? minutes(w.latest - sim.now) : 'missed'}
                      </td>
                      <td>
                        <Badge tone={status === 'delivered' || status === 'on hand' ? 'green' : status === 'in transit' ? 'cyan' : status === 'at risk' ? 'crimson' : undefined}>{status}</Badge>
                      </td>
                    </tr>
                  ))}
                  {upcoming.length === 0 && (
                    <tr>
                      <td colSpan={6} className="dim">
                        No scheduled transfusions in the next 24 h.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="Operational alerts" flush>
            <div className="log" style={{ maxHeight: 300 }}>
              {alerts.map((e, i) => (
                <div className="log-row" key={i}>
                  <span className="t">{simTime(e.t)}</span>
                  <span className={`sev-${e.severity}`}>{e.severity === 'warn' ? '!' : '‼'}</span>
                  <span>{e.text}</span>
                </div>
              ))}
              {alerts.length === 0 && <div className="empty">No warnings or alerts so far.</div>}
            </div>
          </Panel>
        </div>
        <div className="grid g2">
          <ChartPanel title="Inventory position over time" filename="inventory-position">
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={series} margin={{ top: 6, right: 8, left: -10, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" type="number" domain={[0, config.params.sim.horizonDays]} tickFormatter={(d: number) => `D${Math.floor(d) + 1}`} />
                <YAxis />
                <Tooltip labelFormatter={(d: number) => simTime(d * 1440)} formatter={(v: number) => fmt(v, 0)} />
                <Area dataKey="centerAvailable" name="Center available" stroke="var(--muted)" fill="var(--muted)" fillOpacity={0.12} isAnimationActive={false} />
                <Area dataKey="hospitalStock" name="Hospital stock" stroke="var(--crimson)" fill="var(--crimson)" fillOpacity={0.15} isAnimationActive={false} />
                <Area dataKey="inTransit" name="In transit" stroke="var(--cyan)" fill="var(--cyan)" fillOpacity={0.15} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </ChartPanel>
          <EventLog sim={sim} height={240} />
        </div>
      </div>
    </>
  );
}
