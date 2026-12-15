import { useState } from 'react';
import { OctagonAlert, RotateCcw, Send, Wifi, WifiOff } from 'lucide-react';

const MODES = ['manual', 'autonomous', 'patrol', 'idle'];

export default function FleetControl({ wsState, controllerState, telemetry, onSendWs }) {
  const [angle, setAngle] = useState(0);
  const [speed, setSpeed] = useState(60);
  const [rotation, setRotation] = useState(0);

  const sendDirection = (direction) => {
    onSendWs({ type: 'move', direction, speed: Number(speed) });
  };

  const sendPolar = (e) => {
    e.preventDefault();
    onSendWs({
      type: 'move',
      angle: Number(angle),
      speed: Number(speed),
      rotation: Number(rotation),
    });
  };

  return (
    <div className="grid-2">
      <div className="card">
        <div className="card-header">
          <div>
            <div className="kicker">Robo360Way WebSocket</div>
            <h3 className="card-title">360° Omnidirectional Control</h3>
          </div>
          <span className={`badge ${wsState === 'connected' ? 'ok' : 'err'}`}>
            {wsState === 'connected' ? <Wifi size={14} /> : <WifiOff size={14} />}
            {wsState === 'connected' ? 'WS Connected' : 'Disconnected'}
          </span>
        </div>

        <div className="btn-row" style={{ marginBottom: 16 }}>
          {MODES.map((m) => (
            <button
              key={m}
              className={`btn ${controllerState?.mode === m ? 'btn-primary' : ''}`}
              onClick={() => onSendWs({ type: 'set_mode', mode: m })}
            >
              Mode: {m}
            </button>
          ))}
        </div>

        <div className="dpad-grid" style={{ marginBottom: 18 }}>
          <button className="dpad-btn" onClick={() => sendDirection('forward_left')}>NW</button>
          <button className="dpad-btn" onClick={() => sendDirection('forward')}>FWD</button>
          <button className="dpad-btn" onClick={() => sendDirection('forward_right')}>NE</button>
          <button className="dpad-btn" onClick={() => sendDirection('left')}>LEFT</button>
          <button className="dpad-btn" onClick={() => onSendWs({ type: 'stop' })}>STOP</button>
          <button className="dpad-btn" onClick={() => sendDirection('right')}>RIGHT</button>
          <button className="dpad-btn" onClick={() => sendDirection('rotate_ccw')}>CCW</button>
          <button className="dpad-btn" onClick={() => sendDirection('backward')}>BACK</button>
          <button className="dpad-btn" onClick={() => sendDirection('rotate_cw')}>CW</button>
        </div>

        <form onSubmit={sendPolar} className="form-grid" style={{ marginBottom: 14 }}>
          <div className="field">
            <label>Angle (0–359°)</label>
            <input type="number" min={0} max={359} value={angle} onChange={(e) => setAngle(e.target.value)} />
          </div>
          <div className="field">
            <label>Speed (0–100)</label>
            <input type="number" min={0} max={100} value={speed} onChange={(e) => setSpeed(e.target.value)} />
          </div>
          <div className="field">
            <label>Rotation (-100–100)</label>
            <input type="number" min={-100} max={100} value={rotation} onChange={(e) => setRotation(e.target.value)} />
          </div>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary">
              <Send size={14} /> Send Polar
            </button>
          </div>
        </form>

        <div className="btn-row">
          <button className="btn btn-danger" onClick={() => onSendWs({ type: 'emergency_stop' })}>
            <OctagonAlert size={15} /> Emergency Stop
          </button>
          <button className="btn btn-success" onClick={() => onSendWs({ type: 'clear_emergency' })}>
            <RotateCcw size={15} /> Clear Emergency
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">Live Controller State & Telemetry</h3>
        </div>
        <div className="grid-2" style={{ marginBottom: 14 }}>
          <div className="log-item">
            <div className="kicker">Motion Vector</div>
            <div className="mono" style={{ marginTop: 6 }}>
              vx: {controllerState?.motion?.vx ?? 0} | vy: {controllerState?.motion?.vy ?? 0} | ω:{' '}
              {controllerState?.motion?.omega ?? 0}
            </div>
          </div>
          <div className="log-item">
            <div className="kicker">Connected Clients</div>
            <div className="mono" style={{ marginTop: 6 }}>
              Operators: {controllerState?.clients?.operators ?? 0} | Robots:{' '}
              {controllerState?.clients?.robots ?? 0}
            </div>
          </div>
        </div>

        <div className="log-item" style={{ marginBottom: 12 }}>
          <div className="kicker">Safety Status</div>
          <div style={{ marginTop: 6 }}>
            Emergency Stop:{' '}
            <strong style={{ color: controllerState?.emergencyStop ? 'var(--red)' : 'var(--green)' }}>
              {controllerState?.emergencyStop ? 'ACTIVE' : 'CLEAR'}
            </strong>{' '}
            | Mode: <strong>{controllerState?.mode || 'manual'}</strong>
          </div>
        </div>

        <div className="log-item">
          <div className="kicker">Latest Robot Telemetry</div>
          <pre className="mono" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--cyan)', whiteSpace: 'pre-wrap' }}>
            {telemetry ? JSON.stringify(telemetry, null, 2) : 'Waiting for robot telemetry...'}
          </pre>
        </div>
      </div>
    </div>
  );
}
