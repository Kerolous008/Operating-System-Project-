export const CLIENT_ROLES = new Set(['operator', 'robot']);
export const ROBOT_MODES = new Set(['idle', 'manual', 'autonomous', 'patrol']);

const DIRECTION_ANGLES = {
  forward: 0,
  forward_right: 45,
  right: 90,
  backward_right: 135,
  backward: 180,
  backward_left: 225,
  left: 270,
  forward_left: 315,
};

const ROTATION_SIGNS = {
  rotate_cw: 1,
  rotate_ccw: -1,
};

function round4(value) {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/**
 * Normalizes an angle in degrees into [0, 360).
 * @param {number} angle
 * @returns {number}
 */
export function normalizeAngle(angle) {
  const mod = ((angle % 360) + 360) % 360;
  return round4(mod === 360 ? 0 : mod);
}

/**
 * Converts polar 360-degree motion (angle + speed + rotation) into normalized
 * omnidirectional vector components:
 *   0° = forward (+vy), 90° = right (+vx), 180° = backward (-vy), 270° = left (-vx).
 * @param {{ angle: number, speed: number, rotation: number }} motion
 */
export function computeMotionVector({ angle, speed, rotation }) {
  const radians = (angle * Math.PI) / 180;
  const speedRatio = speed / 100;
  return {
    vx: round4(Math.sin(radians) * speedRatio),
    vy: round4(Math.cos(radians) * speedRatio),
    omega: round4(rotation / 100),
  };
}

/**
 * Builds a structured protocol error object.
 * @param {string} code
 * @param {string} message
 */
export function createErrorPayload(code, message) {
  return {
    type: 'error',
    code,
    message,
    timestamp: Date.now(),
  };
}

function validateFiniteNumber(value, fieldName, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { error: `${fieldName} must be a finite number.` };
  }
  if (value < min || value > max) {
    return { error: `${fieldName} must be between ${min} and ${max}.` };
  }
  return { value };
}

/**
 * Validates and normalizes a `move` payload for Robo360Way.
 * Supports either polar (`angle`, `speed`, `rotation`) or named `direction`.
 * @param {Record<string, unknown>} msg
 * @param {number} [maxSpeed]
 */
export function parseMoveCommand(msg, maxSpeed = 100) {
  let angle = 0;
  let speed = 0;
  let rotation = 0;

  if (msg.direction !== undefined) {
    if (typeof msg.direction !== 'string') {
      return { ok: false, code: 'INVALID_DIRECTION', error: 'direction must be a string.' };
    }
    const dir = msg.direction.trim().toLowerCase();

    if (dir === 'stop') {
      return {
        ok: true,
        motion: { angle: 0, speed: 0, rotation: 0, vx: 0, vy: 0, omega: 0 },
      };
    }

    if (dir in ROTATION_SIGNS) {
      const sign = ROTATION_SIGNS[dir];
      const mag = msg.rotation !== undefined ? msg.rotation : msg.speed !== undefined ? msg.speed : 50;
      const check = validateFiniteNumber(mag, 'rotation/speed', -100, 100);
      if (check.error) {
        return { ok: false, code: 'INVALID_ROTATION', error: check.error };
      }
      rotation = clamp(Math.abs(check.value), 0, maxSpeed) * sign;
      const vector = computeMotionVector({ angle: 0, speed: 0, rotation });
      return { ok: true, motion: { angle: 0, speed: 0, rotation, ...vector } };
    }

    if (!(dir in DIRECTION_ANGLES)) {
      return {
        ok: false,
        code: 'INVALID_DIRECTION',
        error: `Unsupported direction "${msg.direction}".`,
      };
    }

    angle = DIRECTION_ANGLES[dir];
    const rawSpeed = msg.speed !== undefined ? msg.speed : 50;
    const speedCheck = validateFiniteNumber(rawSpeed, 'speed', 0, 100);
    if (speedCheck.error) {
      return { ok: false, code: 'INVALID_SPEED', error: speedCheck.error };
    }
    speed = clamp(speedCheck.value, 0, maxSpeed);
  } else {
    if (msg.angle !== undefined) {
      const angleCheck = validateFiniteNumber(msg.angle, 'angle', -3600, 3600);
      if (angleCheck.error) {
        return { ok: false, code: 'INVALID_ANGLE', error: angleCheck.error };
      }
      angle = normalizeAngle(angleCheck.value);
    }

    const rawSpeed = msg.speed !== undefined ? msg.speed : msg.angle !== undefined ? 50 : 0;
    const speedCheck = validateFiniteNumber(rawSpeed, 'speed', 0, 100);
    if (speedCheck.error) {
      return { ok: false, code: 'INVALID_SPEED', error: speedCheck.error };
    }
    speed = clamp(speedCheck.value, 0, maxSpeed);
  }

  if (msg.rotation !== undefined) {
    const rotCheck = validateFiniteNumber(msg.rotation, 'rotation', -100, 100);
    if (rotCheck.error) {
      return { ok: false, code: 'INVALID_ROTATION', error: rotCheck.error };
    }
    rotation = clamp(rotCheck.value, -maxSpeed, maxSpeed);
  }

  const vector = computeMotionVector({ angle, speed, rotation });
  return {
    ok: true,
    motion: { angle, speed, rotation, ...vector },
  };
}

/**
 * Parses a raw JSON WebSocket message string into a validated envelope.
 * @param {string | Buffer} rawData
 */
export function parseRawMessage(rawData) {
  let parsed;
  try {
    const text = typeof rawData === 'string' ? rawData : rawData.toString('utf8');
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      code: 'INVALID_JSON',
      error: 'Message must be valid JSON.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      code: 'INVALID_PAYLOAD',
      error: 'Message payload must be a JSON object.',
    };
  }

  if (typeof parsed.type !== 'string' || !parsed.type.trim()) {
    return {
      ok: false,
      code: 'MISSING_TYPE',
      error: 'Message must include a non-empty string "type" field.',
    };
  }

  return {
    ok: true,
    message: { ...parsed, type: parsed.type.trim().toLowerCase() },
  };
}
