import { randomUUID } from 'node:crypto';
import {
  CLIENT_ROLES,
  ROBOT_MODES,
  createErrorPayload,
  parseMoveCommand,
  parseRawMessage,
} from './protocol.js';

const ZERO_MOTION = Object.freeze({
  angle: 0,
  speed: 0,
  rotation: 0,
  vx: 0,
  vy: 0,
  omega: 0,
});

function isMoving(motion) {
  return motion.speed !== 0 || motion.rotation !== 0;
}

/**
 * Core WebSocket controller for Robo360Way.
 * Routes validated 360-degree motion commands from operators to robots,
 * forwards robot telemetry to operators, and enforces safety failsafes.
 */
export class Robo360WayController {
  /**
   * @param {{ maxSpeed?: number, commandTimeoutMs?: number, logger?: Console }} [options]
   */
  constructor(options = {}) {
    this.maxSpeed = options.maxSpeed ?? 100;
    this.commandTimeoutMs = options.commandTimeoutMs ?? 3000;
    this.logger = options.logger ?? console;

    /** @type {Map<string, { id: string, role: 'operator' | 'robot', send: (data: object) => void, connectedAt: number }>} */
    this.clients = new Map();

    this.state = {
      project: 'Robo360Way',
      mode: 'manual',
      emergencyStop: false,
      motion: { ...ZERO_MOTION },
      telemetry: null,
      lastCommandAt: null,
    };

    /** @type {ReturnType<typeof setTimeout> | null} */
    this.watchdogTimer = null;
  }

  /**
   * Registers a connected client transport with the controller.
   * @param {{ id?: string, role?: string, send: (data: object) => void }} clientInput
   */
  addClient(clientInput) {
    const requestedId =
      typeof clientInput.id === 'string' && clientInput.id.trim()
        ? clientInput.id.trim().slice(0, 64)
        : randomUUID();

    const id = this.clients.has(requestedId) ? `${requestedId}-${randomUUID().slice(0, 6)}` : requestedId;
    const role = CLIENT_ROLES.has(clientInput.role) ? clientInput.role : 'operator';

    const client = {
      id,
      role,
      send: clientInput.send,
      connectedAt: Date.now(),
    };

    this.clients.set(id, client);

    this.safeSend(client, {
      type: 'welcome',
      project: this.state.project,
      clientId: client.id,
      role: client.role,
      state: this.getPublicState(),
      timestamp: Date.now(),
    });

    this.broadcastPresence('client_connected', client);
    return client;
  }

  /**
   * Removes a disconnected client and applies operator-disconnect failsafe if moving.
   * @param {string} clientId
   */
  removeClient(clientId) {
    const client = this.clients.get(clientId);
    if (!client) return;

    this.clients.delete(clientId);
    this.broadcastPresence('client_disconnected', client);

    if (client.role === 'operator' && this.countByRole('operator') === 0 && isMoving(this.state.motion)) {
      this.applyStop('operator_disconnected', 'system');
    }
  }

  /**
   * Handles a raw incoming WebSocket payload from a client.
   * @param {string} clientId
   * @param {string | Buffer} rawData
   */
  handleRawMessage(clientId, rawData) {
    const client = this.clients.get(clientId);
    if (!client) return;

    const parsed = parseRawMessage(rawData);
    if (!parsed.ok) {
      this.safeSend(client, createErrorPayload(parsed.code, parsed.error));
      return;
    }

    this.handleMessage(client, parsed.message);
  }

  /**
   * Dispatches a parsed protocol message.
   * @param {{ id: string, role: 'operator' | 'robot', send: (data: object) => void }} client
   * @param {Record<string, unknown>} msg
   */
  handleMessage(client, msg) {
    switch (msg.type) {
      case 'register':
        return this.handleRegister(client, msg);
      case 'move':
        return this.handleMove(client, msg);
      case 'stop':
        return this.handleStop(client);
      case 'emergency_stop':
        return this.handleEmergencyStop(client);
      case 'clear_emergency':
      case 'resume':
        return this.handleClearEmergency(client);
      case 'set_mode':
        return this.handleSetMode(client, msg);
      case 'telemetry':
        return this.handleTelemetry(client, msg);
      case 'keepalive':
        return this.handleKeepalive(client);
      case 'get_state':
        return this.safeSend(client, {
          type: 'state',
          state: this.getPublicState(),
          timestamp: Date.now(),
        });
      case 'ping':
        return this.safeSend(client, {
          type: 'pong',
          clientTimestamp: msg.timestamp ?? null,
          timestamp: Date.now(),
        });
      default:
        this.safeSend(
          client,
          createErrorPayload('UNKNOWN_TYPE', `Unsupported message type "${msg.type}".`)
        );
    }
  }

  handleRegister(client, msg) {
    if (!CLIENT_ROLES.has(msg.role)) {
      this.safeSend(
        client,
        createErrorPayload('INVALID_ROLE', 'role must be "operator" or "robot".')
      );
      return;
    }

    const previousRole = client.role;
    client.role = msg.role;

    if (typeof msg.clientId === 'string' && msg.clientId.trim()) {
      const nextId = msg.clientId.trim().slice(0, 64);
      if (nextId !== client.id && !this.clients.has(nextId)) {
        this.clients.delete(client.id);
        client.id = nextId;
        this.clients.set(client.id, client);
      }
    }

    this.safeSend(client, {
      type: 'registered',
      clientId: client.id,
      role: client.role,
      state: this.getPublicState(),
      timestamp: Date.now(),
    });

    if (previousRole !== client.role) {
      this.broadcastPresence('client_role_updated', client);
    }
  }

  handleMove(client, msg) {
    if (!this.requireOperator(client)) return;

    if (this.state.emergencyStop) {
      this.safeSend(
        client,
        createErrorPayload(
          'EMERGENCY_STOP_ACTIVE',
          'Emergency stop is active. Send "clear_emergency" before moving.'
        )
      );
      return;
    }

    if ((this.state.mode === 'autonomous' || this.state.mode === 'patrol') && msg.override !== true) {
      this.safeSend(
        client,
        createErrorPayload(
          'MODE_CONFLICT',
          `Cannot send manual move while in "${this.state.mode}" mode. Switch to "manual" or pass override: true.`
        )
      );
      return;
    }

    const result = parseMoveCommand(msg, this.maxSpeed);
    if (!result.ok) {
      this.safeSend(client, createErrorPayload(result.code, result.error));
      return;
    }

    this.state.mode = 'manual';
    this.state.motion = result.motion;
    this.state.lastCommandAt = Date.now();

    if (isMoving(result.motion)) {
      this.resetWatchdog();
    } else {
      this.clearWatchdog();
    }

    const robotsNotified = this.broadcastToRole('robot', {
      type: 'command',
      command: 'move',
      motion: this.state.motion,
      issuedBy: client.id,
      timestamp: this.state.lastCommandAt,
    });

    this.safeSend(client, {
      type: 'ack',
      action: 'move',
      motion: this.state.motion,
      robotsNotified,
      timestamp: this.state.lastCommandAt,
    });

    this.broadcastStateUpdate(client.id);
  }

  handleStop(client) {
    if (!this.requireOperator(client)) return;
    this.applyStop('operator_stop', client.id);
  }

  handleEmergencyStop(client) {
    if (!this.requireOperator(client)) return;

    this.clearWatchdog();
    this.state.emergencyStop = true;
    this.state.mode = 'idle';
    this.state.motion = { ...ZERO_MOTION };
    this.state.lastCommandAt = Date.now();

    const robotsNotified = this.broadcastToRole('robot', {
      type: 'command',
      command: 'emergency_stop',
      motion: this.state.motion,
      issuedBy: client.id,
      timestamp: this.state.lastCommandAt,
    });

    this.safeSend(client, {
      type: 'ack',
      action: 'emergency_stop',
      robotsNotified,
      timestamp: this.state.lastCommandAt,
    });

    this.broadcastStateUpdate(client.id);
  }

  handleClearEmergency(client) {
    if (!this.requireOperator(client)) return;

    this.state.emergencyStop = false;
    this.state.motion = { ...ZERO_MOTION };
    this.state.lastCommandAt = Date.now();

    this.broadcastToRole('robot', {
      type: 'command',
      command: 'clear_emergency',
      issuedBy: client.id,
      timestamp: this.state.lastCommandAt,
    });

    this.safeSend(client, {
      type: 'ack',
      action: 'clear_emergency',
      timestamp: this.state.lastCommandAt,
    });

    this.broadcastStateUpdate(client.id);
  }

  handleSetMode(client, msg) {
    if (!this.requireOperator(client)) return;

    if (this.state.emergencyStop) {
      this.safeSend(
        client,
        createErrorPayload(
          'EMERGENCY_STOP_ACTIVE',
          'Emergency stop is active. Send "clear_emergency" before changing mode.'
        )
      );
      return;
    }

    if (typeof msg.mode !== 'string' || !ROBOT_MODES.has(msg.mode.trim().toLowerCase())) {
      this.safeSend(
        client,
        createErrorPayload(
          'INVALID_MODE',
          `mode must be one of: ${Array.from(ROBOT_MODES).join(', ')}.`
        )
      );
      return;
    }

    const nextMode = msg.mode.trim().toLowerCase();
    this.state.mode = nextMode;
    this.state.lastCommandAt = Date.now();

    if (nextMode !== 'manual') {
      this.clearWatchdog();
      this.state.motion = { ...ZERO_MOTION };
    }

    const robotsNotified = this.broadcastToRole('robot', {
      type: 'command',
      command: 'set_mode',
      mode: nextMode,
      motion: this.state.motion,
      issuedBy: client.id,
      timestamp: this.state.lastCommandAt,
    });

    this.safeSend(client, {
      type: 'ack',
      action: 'set_mode',
      mode: nextMode,
      robotsNotified,
      timestamp: this.state.lastCommandAt,
    });

    this.broadcastStateUpdate(client.id);
  }

  handleTelemetry(client, msg) {
    if (client.role !== 'robot') {
      this.safeSend(
        client,
        createErrorPayload('FORBIDDEN_ROLE', 'Only clients registered as "robot" can publish telemetry.')
      );
      return;
    }

    const data =
      msg.data && typeof msg.data === 'object' && !Array.isArray(msg.data)
        ? msg.data
        : extractTelemetryFields(msg);

    const timestamp = Date.now();
    this.state.telemetry = {
      ...data,
      robotId: client.id,
      updatedAt: timestamp,
    };

    this.broadcastToRole('operator', {
      type: 'telemetry',
      robotId: client.id,
      data,
      timestamp,
    });
  }

  handleKeepalive(client) {
    if (!this.requireOperator(client)) return;
    if (isMoving(this.state.motion) && this.state.mode === 'manual') {
      this.resetWatchdog();
    }
    this.safeSend(client, {
      type: 'keepalive_ack',
      timestamp: Date.now(),
    });
  }

  /**
   * Stops all motion and notifies robots & operators.
   * @param {string} reason
   * @param {string} issuedBy
   */
  applyStop(reason, issuedBy) {
    this.clearWatchdog();
    this.state.motion = { ...ZERO_MOTION };
    this.state.lastCommandAt = Date.now();

    const robotsNotified = this.broadcastToRole('robot', {
      type: 'command',
      command: 'stop',
      reason,
      motion: this.state.motion,
      issuedBy,
      timestamp: this.state.lastCommandAt,
    });

    this.broadcastToRole('operator', {
      type: 'stop_notice',
      reason,
      issuedBy,
      robotsNotified,
      timestamp: this.state.lastCommandAt,
    });

    this.broadcastStateUpdate(issuedBy);
  }

  requireOperator(client) {
    if (client.role !== 'operator') {
      this.safeSend(
        client,
        createErrorPayload('FORBIDDEN_ROLE', 'Only "operator" clients can issue control commands.')
      );
      return false;
    }
    return true;
  }

  resetWatchdog() {
    this.clearWatchdog();
    if (this.commandTimeoutMs <= 0) return;

    this.watchdogTimer = setTimeout(() => {
      this.watchdogTimer = null;
      if (isMoving(this.state.motion) && this.state.mode === 'manual') {
        this.applyStop('command_timeout', 'watchdog');
      }
    }, this.commandTimeoutMs);

    this.watchdogTimer.unref?.();
  }

  clearWatchdog() {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  countByRole(role) {
    let count = 0;
    for (const client of this.clients.values()) {
      if (client.role === role) count += 1;
    }
    return count;
  }

  getPublicState() {
    return {
      project: this.state.project,
      mode: this.state.mode,
      emergencyStop: this.state.emergencyStop,
      motion: { ...this.state.motion },
      telemetry: this.state.telemetry ? { ...this.state.telemetry } : null,
      lastCommandAt: this.state.lastCommandAt,
      clients: {
        total: this.clients.size,
        operators: this.countByRole('operator'),
        robots: this.countByRole('robot'),
      },
    };
  }

  broadcastStateUpdate(triggeredBy) {
    this.broadcastAll({
      type: 'state_update',
      triggeredBy,
      state: this.getPublicState(),
      timestamp: Date.now(),
    });
  }

  broadcastPresence(event, client) {
    const payload = {
      type: event,
      clientId: client.id,
      role: client.role,
      clients: {
        total: this.clients.size,
        operators: this.countByRole('operator'),
        robots: this.countByRole('robot'),
      },
      timestamp: Date.now(),
    };
    for (const other of this.clients.values()) {
      if (other.id !== client.id) {
        this.safeSend(other, payload);
      }
    }
  }

  broadcastToRole(role, payload) {
    let delivered = 0;
    for (const client of this.clients.values()) {
      if (client.role === role) {
        if (this.safeSend(client, payload)) {
          delivered += 1;
        }
      }
    }
    return delivered;
  }

  broadcastAll(payload) {
    for (const client of this.clients.values()) {
      this.safeSend(client, payload);
    }
  }

  safeSend(client, payload) {
    try {
      client.send(payload);
      return true;
    } catch (err) {
      this.logger?.error?.(`[Robo360Way] Failed to send to ${client.id}:`, err);
      return false;
    }
  }

  /**
   * Stops timers and clears connected client registry during shutdown.
   */
  dispose() {
    this.clearWatchdog();
    this.clients.clear();
  }
}

function extractTelemetryFields(msg) {
  const { type: _type, ...rest } = msg;
  return rest;
}
