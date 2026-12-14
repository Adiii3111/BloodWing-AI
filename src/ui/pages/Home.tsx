// Overview: the idea in thirty seconds, one illustration and one call to action.

import { useEffect, useRef, useState } from 'react';

type Pt = { x: number; y: number };
const CENTER: Pt = { x: 128, y: 236 };
const HOSPITALS = [
  { x: 420, y: 104, label: 'Hospital A', appt: '09:30' },
  { x: 676, y: 84, label: 'Hospital B', appt: '10:00' },
  { x: 872, y: 236, label: 'Hospital C', appt: '10:30' },
  { x: 586, y: 350, label: 'Hospital D', appt: '11:00' },
];

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Position at fraction f ∈ [0,1] along a polyline, plus the number of vertices passed. */
function along(pts: Pt[], f: number): { p: Pt; passed: number } {
  const seg = pts.slice(1).map((b, i) => dist(pts[i], b));
  const total = seg.reduce((a, b) => a + b, 0);
  let d = Math.max(0, Math.min(1, f)) * total;
  for (let i = 0; i < seg.length; i++) {
    if (d <= seg[i]) {
      const k = seg[i] === 0 ? 0 : d / seg[i];
      return { p: { x: pts[i].x + (pts[i + 1].x - pts[i].x) * k, y: pts[i].y + (pts[i + 1].y - pts[i].y) * k }, passed: i };
    }
    d -= seg[i];
  }
  return { p: pts[pts.length - 1], passed: seg.length };
}

type Mode = 'milk' | 'direct';
const PERIOD = 10000;

function Drone({ gref }: { gref: (el: SVGGElement | null) => void }) {
  return (
    <g ref={gref} transform={`translate(${CENTER.x},${CENTER.y})`}>
      <circle r="17" fill="var(--crimson)" opacity="0.1" />
      <g stroke="var(--text)" strokeWidth="1.6" fill="none">
        <path d="M-7 -7L7 7M7 -7L-7 7" />
        <circle cx="-8" cy="-8" r="4" />
        <circle cx="8" cy="-8" r="4" />
        <circle cx="-8" cy="8" r="4" />
        <circle cx="8" cy="8" r="4" />
      </g>
      <rect x="-3.5" y="-3.5" width="7" height="7" rx="1.5" fill="var(--crimson)" />
    </g>
  );
}

function Illustration() {
  const [mode, setMode] = useState<Mode>('milk');
  const [served, setServed] = useState<boolean[]>([false, false, false, false]);
  const drones = useRef<(SVGGElement | null)[]>([]);
  const servedRef = useRef(served);
  servedRef.current = served;

  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const milk = [CENTER, ...HOSPITALS, CENTER];
    const place = (i: number, p: Pt, visible = true) => {
      const g = drones.current[i];
      if (!g) return;
      g.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
      g.style.opacity = visible ? '1' : '0';
    };
    const frame = (t: number) => {
      const cyc = (t % PERIOD) / PERIOD;
      const next = [false, false, false, false];
      if (mode === 'milk') {
        const f = Math.min(1, cyc / 0.82);
        const { p, passed } = along(milk, f);
        place(0, p);
        for (let i = 1; i < 4; i++) place(i, CENTER, false);
        for (let h = 0; h < 4; h++) next[h] = passed > h || (cyc >= 0.82);
      } else {
        for (let i = 0; i < 4; i++) {
          const start = i * 0.16;
          const f = (cyc - start) / 0.36;
          const route = [CENTER, HOSPITALS[i], CENTER];
          if (f <= 0) place(i, CENTER, i === 0);
          else if (f >= 1) place(i, CENTER, false);
          else place(i, along(route, f).p);
          next[i] = f >= 0.5;
        }
      }
      if (next.some((v, i) => v !== servedRef.current[i])) setServed(next);
    };
    if (reduce) {
      frame(PERIOD * 0.3);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const loop = (now: number) => {
      frame(now - t0);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [mode]);

  const milkPath = [CENTER, ...HOSPITALS, CENTER].map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
  return (
    <div className="illus">
      <div className="illus-frame">
        <div className="illus-bar">
          <div className="illus-caption">
            {mode === 'milk' ? (
              <>
                <b style={{ color: 'var(--text)' }}>Milk run.</b> One drone leaves the regional blood center, visits several hospitals in a planned order, and returns to base. Each delivery arrives shortly before that hospital’s scheduled transfusion.
              </>
            ) : (
              <>
                <b style={{ color: 'var(--text)' }}>One trip per hospital.</b> Each delivery is a separate out-and-back flight. Simple to plan, but every hospital needs its own trip.
              </>
            )}
          </div>
          <div className="seg" role="group" aria-label="Delivery pattern">
            <button className={mode === 'milk' ? 'on' : ''} onClick={() => setMode('milk')} aria-pressed={mode === 'milk'}>
              Milk run
            </button>
            <button className={mode === 'direct' ? 'on' : ''} onClick={() => setMode('direct')} aria-pressed={mode === 'direct'}>
              One trip each
            </button>
          </div>
        </div>
        <svg viewBox="0 0 1000 420" role="img" aria-label={mode === 'milk' ? 'Animated diagram: one drone visits four hospitals in sequence and returns to the regional blood center.' : 'Animated diagram: four separate drone trips, one to each hospital.'}>
          <defs>
            <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="1" fill="var(--line-2)" />
            </pattern>
          </defs>
          <rect x="0" y="0" width="1000" height="420" rx="14" fill="url(#grid)" opacity="0.7" />
          {mode === 'milk' ? (
            <path d={milkPath} fill="none" stroke="var(--crimson)" strokeWidth="2" strokeDasharray="2 7" strokeLinecap="round" />
          ) : (
            HOSPITALS.map((h, i) => <line key={i} x1={CENTER.x} y1={CENTER.y} x2={h.x} y2={h.y} stroke="var(--crimson)" strokeWidth="2" strokeDasharray="2 7" strokeLinecap="round" />)
          )}
          {/* Regional blood center */}
          <g transform={`translate(${CENTER.x},${CENTER.y})`}>
            <rect x="-30" y="-30" width="60" height="60" rx="14" fill="var(--crimson)" />
            <path d="M0 -15c6 8 10 13 10 18.5a10 10 0 1 1-20 0C-10 -2 -6 -7 0 -15z" fill="#fff" />
            <text y="54" textAnchor="middle" fontSize="15" fontWeight="600" fill="var(--text)">
              Regional blood center
            </text>
            <text y="73" textAnchor="middle" fontSize="13" fill="var(--muted)">
              blood reserved per appointment
            </text>
          </g>
          {HOSPITALS.map((h, i) => (
            <g key={i} transform={`translate(${h.x},${h.y})`}>
              <circle r="27" fill="var(--panel)" stroke={served[i] ? 'var(--crimson)' : 'var(--line-2)'} strokeWidth="2" style={{ transition: 'stroke 0.3s' }} />
              <path d="M-4 -12h8v8h8v8h-8v8h-8v-8h-8v-8h8z" fill={served[i] ? 'var(--crimson)' : 'var(--dim)'} style={{ transition: 'fill 0.3s' }} />
              <text y="48" textAnchor="middle" fontSize="15" fontWeight="600" fill="var(--text)">
                {h.label}
              </text>
              <text y="67" textAnchor="middle" fontSize="13" fill={served[i] ? 'var(--crimson)' : 'var(--muted)'}>
                {served[i] ? `Blood ready · transfusion ${h.appt}` : `Transfusion at ${h.appt}`}
              </text>
            </g>
          ))}
          {[0, 1, 2, 3].map((i) => (
            <Drone key={i} gref={(el) => (drones.current[i] = el)} />
          ))}
        </svg>
      </div>
      <p className="tiny dim" style={{ textAlign: 'center', marginTop: 10 }}>
        Schematic illustration, not a map or a result. Whether consolidating deliveries saves time, cost or emissions is exactly what the simulation tests.
      </p>
    </div>
  );
}

export function Home() {
  return (
    <main>
      <section className="hero wrap">
        <div className="eyebrow">Academic research project</div>
        <h1 className="display">
          The right blood. <em>At the right time.</em>
        </h1>
        <p className="lede">BloodWing AI explores whether scheduled patient transfusions can be supported more efficiently through just-in-time blood delivery, drones, and intelligent multi-hospital routing.</p>
        <div className="hero-actions">
          <a className="btn primary lg" href="#/simulation">
            Start Simulation
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </a>
          <a className="text-link" href="#/research/methodology">
            How the research works
          </a>
        </div>
      </section>

      <Illustration />

      <section className="how" aria-label="How it works">
        <div className="how-step">
          <div className="n">1</div>
          <h3>The problem</h3>
          <p>Patients with chronic conditions such as thalassemia or sickle cell disease receive red-cell transfusions on a schedule. Hospitals often hold extra stock for them, and some of it expires.</p>
        </div>
        <div className="how-step">
          <div className="n">2</div>
          <h3>Just in time</h3>
          <p>Because these appointments are known in advance, the regional blood center can set matched units aside and time each delivery backward from the transfusion.</p>
        </div>
        <div className="how-step">
          <div className="n">3</div>
          <h3>Drones and milk runs</h3>
          <p>Drones could carry those units, and one flight could serve several hospitals in a row. Vans remain the backup when drones cannot fly.</p>
        </div>
        <div className="how-step">
          <div className="n">4</div>
          <h3>Test it fairly</h3>
          <p>A simulation compares each strategy with traditional ground delivery on identical patients, blood supply and conditions, then reports what actually changes.</p>
        </div>
      </section>

      <section className="home-note">
        <p>
          A research project by <b style={{ color: 'var(--text)' }}>Aditya Kadlabal Sripad</b> and <b style={{ color: 'var(--text)' }}>Hiranmai Devarasetty</b>, with Professor Tugce Martagan as a proposed faculty collaborator, subject to her agreement. It builds on a WSC 2026 paper by Krithik Reddy Chilkuri, Aditya Kadlabal Sripad and Tugce Martagan.
        </p>
        <p className="small dim">
          Scope: tertiary hospitals, scheduled transfusions and red blood cells. Emergency transfusions are out of scope, and hospitals would still keep their own safety stock. All data are synthetic, drone routes are hypothetical, and the model makes no assumption that drones are cheaper, greener or more reliable.
        </p>
      </section>
    </main>
  );
}
