import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Download, Play, XCircle } from 'lucide-react';
import { runBenchmark } from '../api.js';

export default function PerformanceLab({ engineStatus, onBenchmarkComplete }) {
  const [params, setParams] = useState({
    engines: 'both',
    width: 50,
    height: 50,
    robots: 250,
    orders: 2000,
    ticks: 350,
    seed: 42,
  });
  const [serialFraction, setSerialFraction] = useState(0.08);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);

  const handleChange = (key, val) => {
    setParams((prev) => ({ ...prev, [key]: val }));
  };

  const handleRun = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await runBenchmark({
        engines: params.engines,
        width: Number(params.width),
        height: Number(params.height),
        robots: Number(params.robots),
        orders: Number(params.orders),
        ticks: Number(params.ticks),
        seed: Number(params.seed),
      });
      setData(res);
      onBenchmarkComplete?.(res);
    } catch (err) {
      setError(err.message || 'Benchmark failed');
    } finally {
      setLoading(false);
    }
  };

  const chartRows = useMemo(() => {
    if (!data?.results) return [];
    const cRuns = data.results.c?.runs || [];
    const jRuns = data.results.java?.runs || [];
    const threadCounts = [1, 2, 4];
    return threadCounts.map((t) => {
      const c = cRuns.find((r) => r.threads === t);
      const j = jRuns.find((r) => r.threads === t);
      const amdahl = 1 / (serialFraction + (1 - serialFraction) / t);
      return {
        threads: `${t}T`,
        cTime: c ? Number(c.elapsedMs.toFixed(2)) : null,
        javaTime: j ? Number(j.elapsedMs.toFixed(2)) : null,
        cSpeedup: c ? Number(c.speedup.toFixed(3)) : null,
        javaSpeedup: j ? Number(j.speedup.toFixed(3)) : null,
        cEfficiency: c ? Number(c.efficiencyPct.toFixed(2)) : null,
        javaEfficiency: j ? Number(j.efficiencyPct.toFixed(2)) : null,
        amdahlMax: Number(amdahl.toFixed(3)),
      };
    });
  }, [data, serialFraction]);

  const exportJson = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `robo360way-benchmark-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const allRows = useMemo(() => {
    if (!data?.results) return [];
    const rows = [];
    for (const r of data.results.c?.runs || []) {
      rows.push({ lang: 'C (POSIX Pthreads)', ...r });
    }
    for (const r of data.results.java?.runs || []) {
      rows.push({ lang: 'Java (Java Threads)', ...r });
    }
    return rows;
  }, [data]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {error && <div className="error-banner">{error}</div>}

      <div className="card">
        <div className="card-header">
          <div>
            <div className="kicker">OS Chapter 4 Benchmark</div>
            <h3 className="card-title">Multithreading Configuration (Sequential vs 2-Thread vs 4-Thread)</h3>
          </div>
          <div className="btn-row">
            {data && (
              <button className="btn" onClick={exportJson}>
                <Download size={15} /> Export JSON
              </button>
            )}
            <button
              className="btn btn-primary"
              onClick={handleRun}
              disabled={loading || (!engineStatus?.c?.available && !engineStatus?.java?.available)}
            >
              <Play size={15} /> {loading ? 'Running Engines...' : 'Run Full Benchmark'}
            </button>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label>Target Engines</label>
            <select value={params.engines} onChange={(e) => handleChange('engines', e.target.value)}>
              <option value="both">Both (C + Java)</option>
              <option value="c">C Only (Pthreads)</option>
              <option value="java">Java Only (Threads)</option>
            </select>
          </div>
          <div className="field">
            <label>Grid Width</label>
            <input type="number" min={12} max={200} value={params.width} onChange={(e) => handleChange('width', e.target.value)} />
          </div>
          <div className="field">
            <label>Grid Height</label>
            <input type="number" min={12} max={200} value={params.height} onChange={(e) => handleChange('height', e.target.value)} />
          </div>
          <div className="field">
            <label>Robots</label>
            <input type="number" min={1} max={2000} value={params.robots} onChange={(e) => handleChange('robots', e.target.value)} />
          </div>
          <div className="field">
            <label>Orders</label>
            <input type="number" min={1} max={100000} value={params.orders} onChange={(e) => handleChange('orders', e.target.value)} />
          </div>
          <div className="field">
            <label>Max Ticks</label>
            <input type="number" min={1} max={10000} value={params.ticks} onChange={(e) => handleChange('ticks', e.target.value)} />
          </div>
          <div className="field">
            <label>Seed</label>
            <input type="number" min={0} value={params.seed} onChange={(e) => handleChange('seed', e.target.value)} />
          </div>
          <div className="field">
            <label>Amdahl Serial Fraction (s)</label>
            <input
              type="number"
              step="0.01"
              min={0.01}
              max={0.95}
              value={serialFraction}
              onChange={(e) => setSerialFraction(Number(e.target.value) || 0.08)}
            />
          </div>
        </div>
      </div>

      {data && (
        <>
          <div className="grid-3">
            <div className="card">
              <div className="kicker">Correctness Check</div>
              <div className="kpi-value" style={{ fontSize: 22 }}>
                {data.comparison ? (
                  data.comparison.crossLanguageChecksumMatch ? (
                    <span className="badge ok">
                      <CheckCircle2 size={15} /> C & Java Checksums Match
                    </span>
                  ) : (
                    <span className="badge err">
                      <XCircle size={15} /> Checksum Mismatch
                    </span>
                  )
                ) : (
                  <span className="badge ok">
                    <CheckCircle2 size={15} /> Single-Engine Verified
                  </span>
                )}
              </div>
              <div className="kpi-sub mono">
                Checksum: {data.comparison?.cChecksum || data.results.c?.runs?.[0]?.checksum || data.results.java?.runs?.[0]?.checksum}
              </div>
            </div>

            <div className="card">
              <div className="kicker">C vs Java Speed Ratio (4T)</div>
              <div className="kpi-value" style={{ color: 'var(--cyan)' }}>
                {data.comparison?.cVsJavaSpeedupByThreads?.['4']
                  ? `${data.comparison.cVsJavaSpeedupByThreads['4']}x`
                  : '—'}
              </div>
              <div className="kpi-sub">C (POSIX Pthreads) relative to Java Threads at 4 workers</div>
            </div>

            <div className="card">
              <div className="kicker">Amdahl Theoretical Max (4T)</div>
              <div className="kpi-value" style={{ color: 'var(--gold)' }}>
                {(1 / (serialFraction + (1 - serialFraction) / 4)).toFixed(3)}x
              </div>
              <div className="kpi-sub">
                Limit as N → ∞: {(1 / serialFraction).toFixed(2)}x (for s = {serialFraction})
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Measured Results Table</h3>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Implementation</th>
                    <th>Mode</th>
                    <th>Threads</th>
                    <th>Time (ms)</th>
                    <th>Speedup</th>
                    <th>Efficiency</th>
                    <th>Orders</th>
                    <th>Moves</th>
                    <th>Checksum</th>
                  </tr>
                </thead>
                <tbody>
                  {allRows.map((row, idx) => (
                    <tr key={idx}>
                      <td>{row.lang}</td>
                      <td>{row.mode === 'seq' ? 'Sequential' : 'Parallel'}</td>
                      <td>{row.threads}</td>
                      <td className="mono">{row.elapsedMs.toFixed(3)}</td>
                      <td className="mono" style={{ color: 'var(--cyan)' }}>{row.speedup.toFixed(3)}x</td>
                      <td className="mono" style={{ color: 'var(--green)' }}>{row.efficiencyPct.toFixed(2)}%</td>
                      <td>{row.completedOrders}</td>
                      <td>{row.totalMoves}</td>
                      <td className="mono">{row.checksum}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Execution Time (ms) — Lower is Better</h3>
              </div>
              <div style={{ width: '100%', height: 270 }}>
                <ResponsiveContainer>
                  <BarChart data={chartRows}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,190,210,0.16)" />
                    <XAxis dataKey="threads" stroke="#94b0c0" />
                    <YAxis stroke="#94b0c0" />
                    <Tooltip contentStyle={{ background: '#0b1824', border: '1px solid rgba(148,190,210,0.3)' }} />
                    <Legend />
                    <Bar dataKey="cTime" name="C (Pthreads)" fill="#fbbf24" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="javaTime" name="Java (Threads)" fill="#34d399" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Speedup vs Amdahl&apos;s Law</h3>
              </div>
              <div style={{ width: '100%', height: 270 }}>
                <ResponsiveContainer>
                  <LineChart data={chartRows}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,190,210,0.16)" />
                    <XAxis dataKey="threads" stroke="#94b0c0" />
                    <YAxis stroke="#94b0c0" />
                    <Tooltip contentStyle={{ background: '#0b1824', border: '1px solid rgba(148,190,210,0.3)' }} />
                    <Legend />
                    <Line type="monotone" dataKey="cSpeedup" name="C Speedup" stroke="#fbbf24" strokeWidth={2.5} />
                    <Line type="monotone" dataKey="javaSpeedup" name="Java Speedup" stroke="#34d399" strokeWidth={2.5} />
                    <Line type="monotone" dataKey="amdahlMax" name="Amdahl Limit" stroke="#67e8f9" strokeDasharray="5 5" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
