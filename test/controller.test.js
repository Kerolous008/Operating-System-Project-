import test from 'node:test';
import assert from 'node:assert/strict';
import { Robo360WayController } from '../src/controller.js';
import { computeMotionVector, normalizeAngle, parseMoveCommand, parseRawMessage } from '../src/protocol.js';

function createMockClient(controller, { id, role } = {}) {
  const sent = [];
  const client = controller.addClient({
    id,
    role,
    send: (payload) => sent.push(payload),
  });
  return { client, sent };
}

test('normalizeAngle wraps positive and negative angles into [0, 360)', () => {
  assert.equal(normalizeAngle(0), 0);
  assert.equal(normalizeAngle(360), 0);
  assert.equal(normalizeAngle(450), 90);
  assert.equal(normalizeAngle(-90), 270);
});

test('computeMotionVector maps 360-degree headings accurately', () => {
  assert.deepEqual(computeMotionVector({ angle: 0, speed: 100, rotation: 0 }), {
    vx: 0,
    vy: 1,
    omega: 0,
  });
  assert.deepEqual(computeMotionVector({ angle: 90, speed: 50, rotation: 0 }), {
    vx: 0.5,
    vy: 0,
    omega: 0,
  });
  assert.deepEqual(computeMotionVector({ angle: 180, speed: 100, rotation: -50 }), {
    vx: 0,
    vy: -1,
    omega: -0.5,
  });
});

test('parseMoveCommand supports named directions and clamps to maxSpeed', () => {
  const forward = parseMoveCommand({ direction: 'forward', speed: 80 }, 60);
  assert.equal(forward.ok, true);
  assert.deepEqual(forward.motion, {
    angle: 0,
    speed: 60,
    rotation: 0,
    vx: 0,
    vy: 0.6,
    omega: 0,
  });

  const spin = parseMoveCommand({ direction: 'rotate_ccw', speed: 40 }, 100);
  assert.equal(spin.ok, true);
  assert.deepEqual(spin.motion, {
    angle: 0,
    speed: 0,
    rotation: -40,
    vx: 0,
    vy: 0,
    omega: -0.4,
  });
});

test('parseRawMessage rejects malformed JSON and missing type', () => {
  assert.equal(parseRawMessage('{bad json').ok, false);
  assert.equal(parseRawMessage('{"speed":50}').ok, false);
  assert.equal(parseRawMessage('{"type":"MOVE","speed":50}').message.type, 'move');
});

test('controller routes move commands to robots and telemetry to operators', () => {
  const controller = new Robo360WayController({ commandTimeoutMs: 0 });
  const operator = createMockClient(controller, { id: 'op-1', role: 'operator' });
  const robot = createMockClient(controller, { id: 'robo-1', role: 'robot' });

  controller.handleRawMessage(
    operator.client.id,
    JSON.stringify({ type: 'move', angle: 90, speed: 75 })
  );

  const robotCommand = robot.sent.find((m) => m.type === 'command' && m.command === 'move');
  assert.ok(robotCommand);
  assert.equal(robotCommand.motion.angle, 90);
  assert.equal(robotCommand.motion.speed, 75);
  assert.equal(robotCommand.motion.vx, 0.75);

  controller.handleRawMessage(
    robot.client.id,
    JSON.stringify({ type: 'telemetry', data: { battery: 88, heading: 92 } })
  );

  const telemetryMsg = operator.sent.find((m) => m.type === 'telemetry');
  assert.ok(telemetryMsg);
  assert.equal(telemetryMsg.robotId, 'robo-1');
  assert.deepEqual(telemetryMsg.data, { battery: 88, heading: 92 });

  controller.dispose();
});

test('emergency_stop blocks movement until clear_emergency is sent', () => {
  const controller = new Robo360WayController({ commandTimeoutMs: 0 });
  const operator = createMockClient(controller, { id: 'op-1', role: 'operator' });
  const robot = createMockClient(controller, { id: 'robo-1', role: 'robot' });

  controller.handleRawMessage(operator.client.id, JSON.stringify({ type: 'emergency_stop' }));
  assert.equal(controller.state.emergencyStop, true);
  assert.equal(controller.state.mode, 'idle');

  controller.handleRawMessage(
    operator.client.id,
    JSON.stringify({ type: 'move', angle: 0, speed: 50 })
  );
  const blockedErr = operator.sent.find((m) => m.type === 'error' && m.code === 'EMERGENCY_STOP_ACTIVE');
  assert.ok(blockedErr);

  controller.handleRawMessage(operator.client.id, JSON.stringify({ type: 'clear_emergency' }));
  assert.equal(controller.state.emergencyStop, false);

  controller.handleRawMessage(
    operator.client.id,
    JSON.stringify({ type: 'move', angle: 0, speed: 50 })
  );
  const resumedMove = robot.sent.find((m) => m.type === 'command' && m.command === 'move');
  assert.ok(resumedMove);
  assert.equal(resumedMove.motion.speed, 50);

  controller.dispose();
});

test('controller stops robot automatically when last operator disconnects while moving', () => {
  const controller = new Robo360WayController({ commandTimeoutMs: 0 });
  const operator = createMockClient(controller, { id: 'op-1', role: 'operator' });
  const robot = createMockClient(controller, { id: 'robo-1', role: 'robot' });

  controller.handleRawMessage(
    operator.client.id,
    JSON.stringify({ type: 'move', direction: 'forward', speed: 60 })
  );
  controller.removeClient(operator.client.id);

  const stopCmd = robot.sent.find((m) => m.type === 'command' && m.command === 'stop');
  assert.ok(stopCmd);
  assert.equal(stopCmd.reason, 'operator_disconnected');
  assert.equal(controller.state.motion.speed, 0);

  controller.dispose();
});
