import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Cpu,
  Gauge,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Zap,
} from 'lucide-react';
import { getEngines, getStatus, getWebSocketUrl, runEngine } from './api.js';
import { createVisualSimulation, STATE_NAMES } from './simPreview.js';
import WarehouseScene from './components/WarehouseScene.jsx';
import PerformanceLab from './components/PerformanceLab.jsx';
import FleetControl from './components/FleetControl.jsx';

const TABS = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'studio', label: '3D / 2.5D Studio', icon: Box },
  { id: 'lab', label: 'Performance Lab', icon: Gauge },
  { id: 'fleet', label: 'Fleet & WS Control', icon: Radio },
];

export default function App() {
  const [tab, setTab] = useState('overview');
  const [engineStatus, setEngineStatus] = useState(null);
  const [controllerState, setControllerState] = useState(null);
  const [wsState, setWsState] = useState('disconnected');
  const [telemetry, setTelemetry] = useState(null);
  const [logs, setLogs] = useState([]);
  const [lastBench, setLastBench] = useState(null);

  // Studio simulation state
  const [studioCfg, setStudioCfg] = useState({
    width: 24,
    height: 20,
    robots: 16,
    orders: 120,
    seed: 42,
  });
  const [world, setWorld] = useState(() => createVisualSimulation(studioCfg));
  const [worldVersion, setWorldVersion] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speedMul, setSpeedMul] = useState(1);
  const [cameraMode, setCameraMode] = useState('3d');
  const [followRobotId, setFollowRobotId] = useState(null);
  const [tickSnap, setTickSnap] = useState({ tick: 0, completed: 0, moves: 0, waits: 0 });
  const [studioEngineRun, setStudioEngineRun] = useState(null);
  const [studioLoading, setStudioLoading] = useState(false);

  const wsRef = useRef(null);

  const pushLog = (message, kind = 'info') => {
    const time = new Date().toLocaleTimeString();
    setLogs((prev) => [{ time, message, kind }, ...prev].slice(0, 40));
  };

  const refreshBackend = async () => {
    try {
      const [eng, st] = await Promise.all([getEngines(), getStatus()]);
      setEngineStatus(eng.engines);
      setControllerState(st);
    } catch (err) {
      pushLog(`Backend check failed: ${err.message}`, 'err');
    }
  };

  useEffect(() => {
    refreshBackend();
  }, []);

  // WebSocket live connection
  useEffect(() => {
    let closedByUser = false;
    let reconnectTimer = null;

    const connect = () => {
      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        setWsState('connected');
        pushLog('Connected to Robo360Way WebSocket controller', 'ok');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'welcome' || msg.type === 'state' || msg.type === 'state_update') {
            if (msg.state) setControllerState(msg.state);
          } else if (msg.type === 'telemetry') {
            setTelemetry(msg);
          } else if (msg.type === 'engine_run_result') {
            pushLog(
              `Engine ${msg.result?.engine} (${msg.result?.mode}, ${msg.result?.threads}T) finished in ${msg.result?.elapsedMs?.toFixed(2)} ms`,
              'ok'
            );
          } else if (msg.type === 'benchmark_result') {
            setLastBench(msg);
            pushLog('Full C vs Java benchmark completed', 'ok');
          } else if (msg.type === 'error') {
            pushLog(`WS Error [${msg.code}]: ${msg.message}`, 'err');
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        setWsState('disconnected');
        if (!closedByUser) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
    };

    connect();
    return () => {
      closedByUser = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  // Studio simulation loop
  useEffect(() => {
    if (!playing || !world) return;
    const intervalMs = Math.max(60, Math.round(420 / speedMul));
    const timer = setInterval(() => {
      if (!world.done) {
        world.step();
        setTickSnap({
          tick: world.tick,
          completed: world.completedOrders,
          moves: world.totalMoves,
          waits: world.totalWaits,
        });
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [playing, speedMul, world]);

  const resetStudio = (nextCfg = studioCfg) => {
    const w = createVisualSimulation(nextCfg);
    setWorld(w);
    setWorldVersion((v) => v + 1);
    setTickSnap({ tick: 0, completed: 0, moves: 0, waits: 0 });
    setStudioEngineRun(null);
  };

  const runRealEngineFromStudio = async (engine, mode, threads) => {
    setStudioLoading(true);
    try {
      const res = await runEngine({
        engine,
        mode,
        threads,
        width: Number(studioCfg.width),
        height: Number(studioCfg.height),
        robots: Number(studioCfg.robots),
        orders: Number(studioCfg.orders),
        ticks: 500,
        seed: Number(studioCfg.seed),
      });
      setStudioEngineRun(res.result);
      pushLog(
        `Studio ran ${res.result.engine} (${mode}, ${threads}T): ${res.result.elapsedMs.toFixed(3)} ms, checksum ${res.result.checksum}`,
        'ok'
      );
    } catch (err) {
      pushLog(`Engine run error: ${err.message}`, 'err');
    } finally {
      setStudioLoading(false);
    }
  };

  const sendWs = (payload) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    } else {
      pushLog('WebSocket is not connected', 'err');
    }
  };

  const activeTitle = TABS.find((t) => t.id === tab)?.label || 'Overview';

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-kicker">OS · Multithreading Lab</div>
          <div className="brand-title">
            Robo360<span>Way</span>
          </div>
          <div className="brand-sub">Autonomous Warehouse Simulator</div>
        </div>

        <nav className="nav-list">
          {TABS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-btn ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={17} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="kicker">System Status</div>
          <div className="status-row">
            <span>
              <span className={`dot ${wsState === 'connected' ? 'ok' : 'err'}`} />
              Controller WS
            </span>
            <span>{wsState === 'connected' ? 'Online' : 'Offline'}</span>
          </div>
          <div className="status-row">
            <span>
              <span className={`dot ${engineStatus?.c?.available ? 'ok' : 'warn'}`} />
              C Engine
            </span>
            <span>{engineStatus?.c?.available ? 'Ready' : 'Missing'}</span>
          </div>
          <div className="status-row">
            <span>
              <span className={`dot ${engineStatus?.java?.available ? 'ok' : 'warn'}`} />
              Java Engine
            </span>
            <span>{engineStatus?.java?.available ? 'Ready' : 'Missing'}</span>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <h1 className="page-title">{activeTitle}</h1>
            <p className="page-desc">
              Robo360Way — 3D/2.5D Warehouse Fleet Visualization & C (Pthreads) vs Java (Threads) Benchmark
            </p>
          </div>
          <div className="btn-row">
            <button className="btn" onClick={refreshBackend}>
              <RefreshCw size={14} /> Refresh Status
            </button>
            <button className="btn btn-primary" onClick={() => setTab('lab')}>
              <Zap size={14} /> Open Benchmark Lab
            </button>
          </div>
        </header>

        {tab === 'overview' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="grid-4">
              <div className="card">
                <div className="kicker">C Engine (Pthreads)</div>
                <div className="kpi-value" style={{ color: engineStatus?.c?.available ? 'var(--green)' : 'var(--gold)' }}>
                  {engineStatus?.c?.available ? 'READY' : 'NOT BUILT'}
                </div>
                <div className="kpi-sub mono">Engnins/C/nexus_engine</div>
              </div>
              <div className="card">
                <div className="kicker">Java Engine (Threads)</div>
                <div className="kpi-value" style={{ color: engineStatus?.java?.available ? 'var(--green)' : 'var(--gold)' }}>
                  {engineStatus?.java?.available ? 'READY' : 'NOT BUILT'}
                </div>
                <div className="kpi-sub mono">Engnins/Java/NexusEngine</div>
              </div>
              <div className="card">
                <div className="kicker">Live Studio Fleet</div>
                <div className="kpi-value" style={{ color: 'var(--cyan)' }}>
                  {world.robots.length} Robots
                </div>
                <div className="kpi-sub">
                  {tickSnap.completed} / {world.orders.length} orders completed
                </div>
              </div>
              <div className="card">
                <div className="kicker">Last Parity Check</div>
                <div className="kpi-value" style={{ color: lastBench?.comparison?.crossLanguageChecksumMatch ? 'var(--green)' : 'var(--muted)' }}>
                  {lastBench?.comparison
                    ? lastBench.comparison.crossLanguageChecksumMatch
                      ? 'PASS'
                      : 'FAIL'
                    : 'PENDING'}
                </div>
                <div className="kpi-sub">Run Benchmark Lab to verify</div>
              </div>
            </div>

            <div className="grid-2">
              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">Quick Launch</h3>
                </div>
                <p style={{ color: 'var(--muted)', fontSize: 14, marginTop: 0 }}>
                  Explore the 3D autonomous warehouse in <strong>3D / 2.5D Studio</strong>, measure sequential vs
                  2-thread vs 4-thread performance in <strong>Performance Lab</strong>, or send live 360° commands in{' '}
                  <strong>Fleet & WS Control</strong>.
                </p>
                <div className="btn-row">
                  <button className="btn btn-primary" onClick={() => setTab('studio')}>
                    <Box size={15} /> Launch 3D Studio
                  </button>
                  <button className="btn" onClick={() => setTab('lab')}>
                    <Cpu size={15} /> Run C vs Java Benchmark
                  </button>
                  <button className="btn" onClick={() => setTab('fleet')}>
                    <Radio size={15} /> WebSocket Control
                  </button>
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">Activity Log</h3>
                </div>
                <div className="log-list">
                  {logs.length === 0 ? (
                    <div className="log-item" style={{ color: 'var(--muted)' }}>
                      No events recorded yet.
                    </div>
                  ) : (
                    logs.map((item, idx) => (
                      <div key={idx} className="log-item">
                        <span className="log-time">{item.time}</span>
                        <span style={{ color: item.kind === 'err' ? 'var(--red)' : item.kind === 'ok' ? 'var(--green)' : 'var(--text)' }}>
                          {item.message}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'studio' && (
          <div className="studio-layout">
            <div>
              <div className="canvas-box">
                <WarehouseScene
                  world={world}
                  cameraMode={cameraMode}
                  followRobotId={followRobotId}
                  onSelectRobot={(id) => {
                    setCameraMode('3d');
                    setFollowRobotId(id);
                  }}
                  version={worldVersion}
                />
                <div className="canvas-overlay">
                  <div className="canvas-pill">
                    <strong>Tick:</strong> {tickSnap.tick} &nbsp;|&nbsp; <strong>Orders:</strong>{' '}
                    {tickSnap.completed}/{world.orders.length} &nbsp;|&nbsp; <strong>Moves:</strong>{' '}
                    {tickSnap.moves}
                  </div>
                  <div className="btn-row" style={{ pointerEvents: 'auto' }}>
                    <button
                      className={`btn ${followRobotId !== null ? 'btn-primary' : ''}`}
                      onClick={() => {
                        setCameraMode('3d');
                        setFollowRobotId((id) => (id === null ? 0 : null));
                      }}
                    >
                      {followRobotId !== null ? `Tracking AGV #${followRobotId}` : 'Click Robot or Follow #0'}
                    </button>
                    <button
                      className="btn"
                      onClick={() => {
                        setFollowRobotId(null);
                        setCameraMode((m) => (m === '3d' ? '2.5d' : '3d'));
                      }}
                    >
                      Camera: {cameraMode === '3d' ? '3D Orbit' : '2.5D Iso'}
                    </button>
                  </div>
                </div>

                {followRobotId !== null && world.robots[followRobotId] && (() => {
                  const r = world.robots[followRobotId];
                  const ord = r.orderId >= 0 ? world.orders[r.orderId] : null;
                  return (
                    <div className="inspector-hud">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <div>
                          <div className="kicker">Live AGV Chase</div>
                          <strong style={{ fontSize: 15 }}>AGV #{r.id}</strong>{' '}
                          <span className="badge ok" style={{ marginLeft: 4 }}>{STATE_NAMES[r.state]}</span>
                        </div>
                        <div className="btn-row">
                          <button
                            className="btn"
                            style={{ padding: '4px 8px', fontSize: 11 }}
                            onClick={() => setFollowRobotId((id) => (id + 1) % world.robots.length)}
                          >
                            Next
                          </button>
                          <button
                            className="btn btn-danger"
                            style={{ padding: '4px 8px', fontSize: 11 }}
                            onClick={() => setFollowRobotId(null)}
                          >
                            Exit
                          </button>
                        </div>
                      </div>

                      <div className="mono" style={{ color: 'var(--muted)', marginBottom: 8 }}>
                        Pos: ({r.x}, {r.y}) → Target: ({r.targetX}, {r.targetY}) | Done: {r.completed}
                      </div>

                      {ord ? (
                        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <strong className="mono" style={{ color: 'var(--cyan)' }}>{ord.trackingCode}</strong>
                            <span className={`badge ${ord.priority === 'EXPRESS' ? 'warn' : ord.priority === 'FRAGILE' ? 'err' : 'ok'}`}>
                              {ord.priority}
                            </span>
                          </div>
                          <div style={{ marginTop: 4 }}>
                            <strong>{ord.itemName}</strong> <span className="mono" style={{ color: 'var(--muted)' }}>({ord.sku})</span>
                          </div>
                          <div style={{ color: 'var(--muted)', marginTop: 2 }}>
                            Weight: <strong>{ord.weightKg} kg</strong> &nbsp;|&nbsp; Route: ({ord.pickX},{ord.pickY}) → {ord.stationLabel}
                          </div>
                          <div className="progress-steps">
                            <div className={`step-bar ${r.state > 1 ? 'done' : r.state === 1 ? 'active' : ''}`} title="To Shelf" />
                            <div className={`step-bar ${r.state > 2 ? 'done' : r.state === 2 ? 'active' : ''}`} title="Picking" />
                            <div className={`step-bar ${r.state > 3 ? 'done' : r.state === 3 ? 'active' : ''}`} title="To Station" />
                            <div className={`step-bar ${r.state === 4 ? 'active' : ''}`} title="Delivering" />
                          </div>
                        </div>
                      ) : (
                        <div style={{ color: 'var(--muted)', borderTop: '1px solid var(--line)', paddingTop: 6 }}>
                          Awaiting next package assignment...
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="legend">
                <span className="legend-item"><span className="swatch" style={{ background: '#22d3ee' }} /> To Shelf</span>
                <span className="legend-item"><span className="swatch" style={{ background: '#fbbf24' }} /> Picking</span>
                <span className="legend-item"><span className="swatch" style={{ background: '#a78bfa' }} /> To Station</span>
                <span className="legend-item"><span className="swatch" style={{ background: '#34d399' }} /> Delivering</span>
                <span className="legend-item"><span className="swatch" style={{ background: '#64748b' }} /> Idle</span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">Playback Controls</h3>
                </div>
                <div className="btn-row" style={{ marginBottom: 12 }}>
                  <button className="btn btn-primary" onClick={() => setPlaying((p) => !p)}>
                    {playing ? <Pause size={15} /> : <Play size={15} />}
                    {playing ? 'Pause' : 'Start'}
                  </button>
                  <button className="btn" onClick={() => resetStudio()}>
                    <RotateCcw size={15} /> Reset
                  </button>
                </div>
                <div className="btn-row">
                  {[0.5, 1, 2, 4].map((s) => (
                    <button
                      key={s}
                      className={`btn ${speedMul === s ? 'btn-primary' : ''}`}
                      onClick={() => setSpeedMul(s)}
                    >
                      ×{s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">Scenario Setup</h3>
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label>Robots</label>
                    <input
                      type="number"
                      min={2}
                      max={80}
                      value={studioCfg.robots}
                      onChange={(e) => setStudioCfg((c) => ({ ...c, robots: Number(e.target.value) || 16 }))}
                    />
                  </div>
                  <div className="field">
                    <label>Orders</label>
                    <input
                      type="number"
                      min={10}
                      max={1000}
                      value={studioCfg.orders}
                      onChange={(e) => setStudioCfg((c) => ({ ...c, orders: Number(e.target.value) || 120 }))}
                    />
                  </div>
                  <div className="field">
                    <label>Seed</label>
                    <input
                      type="number"
                      min={0}
                      value={studioCfg.seed}
                      onChange={(e) => setStudioCfg((c) => ({ ...c, seed: Number(e.target.value) || 42 }))}
                    />
                  </div>
                </div>
                <button className="btn" style={{ marginTop: 12, width: '100%', justifyContent: 'center' }} onClick={() => resetStudio(studioCfg)}>
                  Apply & Rebuild Scene
                </button>
              </div>

              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">Run on Real Engine</h3>
                </div>
                <div className="btn-row">
                  <button className="btn" disabled={studioLoading} onClick={() => runRealEngineFromStudio('c', 'par', 4)}>
                    C (4T)
                  </button>
                  <button className="btn" disabled={studioLoading} onClick={() => runRealEngineFromStudio('java', 'par', 4)}>
                    Java (4T)
                  </button>
                </div>
                {studioEngineRun && (
                  <div className="log-item mono" style={{ marginTop: 10 }}>
                    {studioEngineRun.engine}: {studioEngineRun.elapsedMs.toFixed(3)} ms | Orders:{' '}
                    {studioEngineRun.completedOrders} | {studioEngineRun.checksum}
                  </div>
                )}
              </div>

              <div className="card">
                <div className="card-header">
                  <h3 className="card-title">Fleet Sample</h3>
                </div>
                <div className="log-list" style={{ maxHeight: 150 }}>
                  {world.robots.slice(0, 8).map((r) => (
                    <div
                      key={r.id}
                      className="log-item mono"
                      style={{ cursor: 'pointer', borderColor: followRobotId === r.id ? 'var(--cyan)' : undefined }}
                      onClick={() => {
                        setCameraMode('3d');
                        setFollowRobotId(r.id);
                      }}
                    >
                      R#{r.id} ({r.x},{r.y}) — {STATE_NAMES[r.state]} | Done: {r.completed}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'lab' && (
          <PerformanceLab
            engineStatus={engineStatus}
            onBenchmarkComplete={(res) => {
              setLastBench(res);
              pushLog('Benchmark completed via Performance Lab', 'ok');
            }}
          />
        )}

        {tab === 'fleet' && (
          <FleetControl
            wsState={wsState}
            controllerState={controllerState}
            telemetry={telemetry}
            onSendWs={sendWs}
          />
        )}
      </main>
    </div>
  );
}
