const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

export const CELL_EMPTY = 0;
export const CELL_SHELF = 1;
export const CELL_STATION = 2;

export const STATE_NAMES = ['IDLE', 'TO_SHELF', 'PICKING', 'TO_STATION', 'DELIVERING'];

function nextRand(state) {
  let z = (state[0] = (state[0] + 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn);
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
  return (z ^ (z >> 31n)) & 0xffffffffffffffffn;
}

function randBound(state, bound) {
  return Number(nextRand(state) % BigInt(bound));
}

export function createVisualSimulation({
  width = 24,
  height = 20,
  numRobots = 16,
  numOrders = 120,
  seed = 42,
} = {}) {
  const gridSize = width * height;
  const grid = new Int32Array(gridSize);
  const occupied = new Int32Array(gridSize).fill(-1);
  const nextOccupied = new Int32Array(gridSize).fill(-1);

  const stations = [];
  for (let x = 2; x < width - 1; x += 4) {
    grid[(height - 1) * width + x] = CELL_STATION;
    stations.push({ x, y: height - 1 });
  }
  if (stations.length === 0) {
    grid[(height - 1) * width + 1] = CELL_STATION;
    stations.push({ x: 1, y: height - 1 });
  }

  for (let y = 2; y <= height - 4; y++) {
    if ((y - 2) % 3 !== 2) {
      for (let x = 2; x <= width - 3; x++) {
        if ((x - 2) % 4 !== 3) {
          grid[y * width + x] = CELL_SHELF;
        }
      }
    }
  }

  const pickPoints = [];
  const emptyCells = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (grid[idx] === CELL_EMPTY) {
        emptyCells.push({ x, y });
      } else if (grid[idx] === CELL_SHELF) {
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d];
          const ny = y + DY[d];
          if (nx >= 0 && nx < width && ny >= 0 && ny < height && grid[ny * width + nx] === CELL_EMPTY) {
            pickPoints.push({ x: nx, y: ny });
            break;
          }
        }
      }
    }
  }

  const rng = [BigInt(seed)];
  const actualRobots = Math.min(numRobots, emptyCells.length);
  const robots = [];

  for (let i = 0; i < actualRobots; i++) {
    const j = i + randBound(rng, emptyCells.length - i);
    const tmp = emptyCells[i];
    emptyCells[i] = emptyCells[j];
    emptyCells[j] = tmp;

    const r = {
      id: i,
      x: emptyCells[i].x,
      y: emptyCells[i].y,
      targetX: emptyCells[i].x,
      targetY: emptyCells[i].y,
      propX: emptyCells[i].x,
      propY: emptyCells[i].y,
      waitTicks: 0,
      orderId: -1,
      state: 0,
      moves: 0,
      waits: 0,
      completed: 0,
    };
    robots.push(r);
    occupied[r.y * width + r.x] = i;
  }

  const ITEM_CATALOG = [
    { sku: 'SRV-402', name: 'Brushless Servo Kit', weight: 4.2, priority: 'EXPRESS' },
    { sku: 'LDR-880', name: '360° LiDAR Module', weight: 1.9, priority: 'FRAGILE' },
    { sku: 'PCB-215', name: 'Motion Controller Board', weight: 1.4, priority: 'EXPRESS' },
    { sku: 'BAT-910', name: 'LiFePO4 Power Pack', weight: 11.6, priority: 'STANDARD' },
    { sku: 'OPT-330', name: 'Barcode Vision Sensor', weight: 2.7, priority: 'FRAGILE' },
    { sku: 'HYD-518', name: 'Hydraulic Actuator', weight: 8.5, priority: 'STANDARD' },
  ];

  const orders = [];
  for (let i = 0; i < numOrders; i++) {
    const p = pickPoints[randBound(rng, pickPoints.length)];
    const st = stations[randBound(rng, stations.length)];
    const item = ITEM_CATALOG[randBound(rng, ITEM_CATALOG.length)];
    const stIdx = stations.findIndex((s) => s.x === st.x && s.y === st.y);
    orders.push({
      id: i,
      trackingCode: `PKG-${String(1000 + i).padStart(4, '0')}`,
      sku: item.sku,
      itemName: item.name,
      weightKg: item.weight,
      priority: item.priority,
      pickX: p.x,
      pickY: p.y,
      stationX: st.x,
      stationY: st.y - 1,
      stationLabel: `Dock #${stIdx >= 0 ? stIdx + 1 : 1}`,
    });
  }

  let nextOrderIdx = 0;
  for (let i = 0; i < robots.length && nextOrderIdx < orders.length; i++) {
    const oid = nextOrderIdx++;
    robots[i].orderId = oid;
    robots[i].targetX = orders[oid].pickX;
    robots[i].targetY = orders[oid].pickY;
    robots[i].state = 1;
  }

  const visited = new Int32Array(gridSize);
  const queue = new Int32Array(gridSize);
  const firstDir = new Int32Array(gridSize);
  let stamp = 1;

  function bfsStep(sx, sy, tx, ty, ignoreOccupied) {
    if (sx === tx && sy === ty) return { x: sx, y: sy };
    const startIdx = sy * width + sx;
    const targetIdx = ty * width + tx;
    stamp += 1;
    let head = 0;
    let tail = 0;
    visited[startIdx] = stamp;
    firstDir[startIdx] = -1;
    queue[tail++] = startIdx;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % width;
      const cy = Math.floor(cur / width);
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX[d];
        const ny = cy + DY[d];
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nidx = ny * width + nx;
        if (visited[nidx] === stamp || grid[nidx] !== CELL_EMPTY) continue;
        if (!ignoreOccupied && nidx !== targetIdx && occupied[nidx] !== -1) continue;

        visited[nidx] = stamp;
        const fdir = firstDir[cur] === -1 ? d : firstDir[cur];
        firstDir[nidx] = fdir;
        if (nidx === targetIdx) {
          return { x: sx + DX[fdir], y: sy + DY[fdir] };
        }
        queue[tail++] = nidx;
      }
    }
    return null;
  }

  function computeFullPath(sx, sy, tx, ty) {
    if (sx === tx && sy === ty) return [{ x: sx, y: sy }];
    const startIdx = sy * width + sx;
    const targetIdx = ty * width + tx;
    const parent = new Int32Array(gridSize).fill(-1);
    stamp += 1;
    let head = 0;
    let tail = 0;
    visited[startIdx] = stamp;
    queue[tail++] = startIdx;

    let found = false;
    while (head < tail) {
      const cur = queue[head++];
      if (cur === targetIdx) {
        found = true;
        break;
      }
      const cx = cur % width;
      const cy = Math.floor(cur / width);
      for (let d = 0; d < 4; d++) {
        const nx = cx + DX[d];
        const ny = cy + DY[d];
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nidx = ny * width + nx;
        if (visited[nidx] === stamp || grid[nidx] !== CELL_EMPTY) continue;
        visited[nidx] = stamp;
        parent[nidx] = cur;
        queue[tail++] = nidx;
      }
    }

    if (!found) return [{ x: sx, y: sy }, { x: tx, y: ty }];
    const pts = [];
    let cur = targetIdx;
    while (cur !== -1) {
      pts.push({ x: cur % width, y: Math.floor(cur / width) });
      if (cur === startIdx) break;
      cur = parent[cur];
    }
    return pts.reverse();
  }

  const world = {
    width,
    height,
    grid,
    stations,
    robots,
    orders,
    tick: 0,
    completedOrders: 0,
    totalMoves: 0,
    totalWaits: 0,
    done: false,
    getRobotPath(robotId) {
      const r = robots[robotId];
      if (!r || r.state === 0) return [];
      return computeFullPath(r.x, r.y, r.targetX, r.targetY);
    },
    step() {
      if (world.done) return;
      for (const r of robots) {
        if (r.state === 1 || r.state === 3) {
          if (r.x === r.targetX && r.y === r.targetY) {
            r.propX = r.x;
            r.propY = r.y;
          } else {
            const next = bfsStep(r.x, r.y, r.targetX, r.targetY, false) || bfsStep(r.x, r.y, r.targetX, r.targetY, true);
            r.propX = next ? next.x : r.x;
            r.propY = next ? next.y : r.y;
          }
        } else {
          r.propX = r.x;
          r.propY = r.y;
        }
      }

      nextOccupied.fill(-1);
      for (let i = 0; i < robots.length; i++) {
        const r = robots[i];
        const curIdx = r.y * width + r.x;
        const propIdx = r.propY * width + r.propX;
        if (r.propX === r.x && r.propY === r.y) {
          nextOccupied[curIdx] = i;
        } else if (occupied[propIdx] === -1 && nextOccupied[propIdx] === -1) {
          r.x = r.propX;
          r.y = r.propY;
          r.moves += 1;
          world.totalMoves += 1;
          nextOccupied[propIdx] = i;
        } else {
          r.waits += 1;
          world.totalWaits += 1;
          nextOccupied[curIdx] = i;
        }
      }

      for (const r of robots) {
        if (r.state === 1 && r.x === r.targetX && r.y === r.targetY) {
          r.state = 2;
          r.waitTicks = 2;
        } else if (r.state === 2) {
          if (r.waitTicks > 0) r.waitTicks -= 1;
          if (r.waitTicks === 0) {
            const ord = orders[r.orderId];
            r.targetX = ord.stationX;
            r.targetY = ord.stationY;
            r.state = 3;
          }
        } else if (r.state === 3 && r.x === r.targetX && r.y === r.targetY) {
          r.state = 4;
          r.waitTicks = 2;
        } else if (r.state === 4) {
          if (r.waitTicks > 0) r.waitTicks -= 1;
          if (r.waitTicks === 0) {
            r.completed += 1;
            world.completedOrders += 1;
            r.orderId = -1;
            r.state = 0;
          }
        }

        if (r.state === 0 && nextOrderIdx < orders.length) {
          const oid = nextOrderIdx++;
          r.orderId = oid;
          r.targetX = orders[oid].pickX;
          r.targetY = orders[oid].pickY;
          r.state = 1;
        }
      }

      occupied.set(nextOccupied);
      world.tick += 1;
      if (world.completedOrders >= orders.length) {
        world.done = true;
      }
    },
  };

  return world;
}
