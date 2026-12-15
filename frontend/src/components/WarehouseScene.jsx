import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CELL_SHELF, CELL_STATION } from '../simPreview.js';

const STATE_COLORS = [
  0x64748b, // 0: IDLE
  0x22d3ee, // 1: TO_SHELF
  0xfbbf24, // 2: PICKING
  0xa78bfa, // 3: TO_STATION
  0x34d399, // 4: DELIVERING
];

function createFloorTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0e1e2b';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle epoxy concrete speckles
  for (let i = 0; i < 900; i++) {
    const x = (i * 73) % 256;
    const y = (i * 137) % 256;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Tile seam border
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 254, 254);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCardboardTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#c8833a';
  ctx.fillRect(0, 0, 128, 128);

  // Corrugated shading
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  for (let y = 0; y < 128; y += 8) {
    ctx.fillRect(0, y, 128, 2);
  }

  // Packing tape strip
  ctx.fillStyle = '#e7c99b';
  ctx.fillRect(54, 0, 20, 128);

  // Shipping barcode label
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(14, 18, 34, 24);
  ctx.fillStyle = '#0f172a';
  for (let x = 17; x < 45; x += 3) {
    ctx.fillRect(x, 22, (x % 2) + 1, 16);
  }

  ctx.strokeStyle = 'rgba(60,30,10,0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1, 1, 126, 126);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHazardTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, 0, 128, 128);

  ctx.fillStyle = '#111827';
  for (let i = -128; i < 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 16, 0);
    ctx.lineTo(i - 112, 128);
    ctx.lineTo(i - 128, 128);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildShelfRack(x, y, geos, mats) {
  const group = new THREE.Group();
  group.position.set(x, 0, y);

  // 4 steel uprights with base footplates
  const corners = [
    [-0.38, -0.38],
    [0.38, -0.38],
    [-0.38, 0.38],
    [0.38, 0.38],
  ];
  for (const [ox, oz] of corners) {
    const post = new THREE.Mesh(geos.post, mats.galvanized);
    post.position.set(ox, 1.02, oz);
    post.castShadow = true;
    group.add(post);
  }

  // 3 industrial rack levels (orange beams + wooden pallet + cargo boxes)
  const levels = [0.24, 0.9, 1.56];
  for (let i = 0; i < levels.length; i++) {
    const ly = levels[i];

    // Front & back safety-orange crossbeams
    const beamF = new THREE.Mesh(geos.beam, mats.rackOrange);
    beamF.position.set(0, ly, 0.38);
    const beamB = new THREE.Mesh(geos.beam, mats.rackOrange);
    beamB.position.set(0, ly, -0.38);
    group.add(beamF, beamB);

    // Wooden pallet deck
    const pallet = new THREE.Mesh(geos.pallet, mats.wood);
    pallet.position.set(0, ly + 0.03, 0);
    pallet.receiveShadow = true;
    group.add(pallet);

    // Cargo boxes on pallet
    const box1 = new THREE.Mesh(
      geos.crateMed,
      (x + y + i) % 3 === 0 ? mats.toteBlue : mats.cardboard
    );
    box1.position.set(-0.17, ly + 0.21, -0.08);
    box1.rotation.y = ((x + i) % 3) * 0.06 - 0.06;
    box1.castShadow = true;
    group.add(box1);

    if ((x * 3 + y + i) % 4 !== 0) {
      const box2 = new THREE.Mesh(
        geos.crateSmall,
        (x + i) % 2 === 0 ? mats.cardboard : mats.toteTeal
      );
      box2.position.set(0.18, ly + 0.17, 0.11);
      box2.castShadow = true;
      group.add(box2);
    }
  }

  return group;
}

function buildPackingStation(x, y, geos, mats) {
  const group = new THREE.Group();
  group.position.set(x, 0, y);

  // Hazard-striped safety perimeter pad
  const pad = new THREE.Mesh(geos.hazardPad, mats.hazard);
  pad.position.set(0, 0.015, 0);
  pad.receiveShadow = true;
  group.add(pad);

  // Metallic dock platform
  const base = new THREE.Mesh(geos.stationBase, mats.stationBase);
  base.position.set(0, 0.08, 0);
  base.receiveShadow = true;
  group.add(base);

  // Conveyor rollers on platform
  for (let rz = -0.24; rz <= 0.24; rz += 0.12) {
    const roller = new THREE.Mesh(geos.roller, mats.galvanized);
    roller.rotation.z = Math.PI / 2;
    roller.position.set(0, 0.145, rz);
    group.add(roller);
  }

  // Overhead gantry scanner arch at front edge (-Z, facing incoming AGVs)
  const leftPillar = new THREE.Mesh(geos.archPillar, mats.darkSteel);
  leftPillar.position.set(-0.4, 0.62, -0.34);
  leftPillar.castShadow = true;
  const rightPillar = new THREE.Mesh(geos.archPillar, mats.darkSteel);
  rightPillar.position.set(0.4, 0.62, -0.34);
  rightPillar.castShadow = true;

  const topBar = new THREE.Mesh(geos.archTop, mats.stationGlow);
  topBar.position.set(0, 1.18, -0.34);

  // Operator kiosk monitor on right side
  const stand = new THREE.Mesh(geos.kioskStand, mats.darkSteel);
  stand.position.set(0.44, 0.42, 0.2);
  const screen = new THREE.Mesh(geos.kioskScreen, mats.screenGlow);
  screen.position.set(0.44, 0.82, 0.2);
  screen.rotation.x = 0.35;

  // Outgoing stacked parcel
  const parcel = new THREE.Mesh(geos.crateSmall, mats.cardboard);
  parcel.position.set(-0.24, 0.27, 0.24);
  parcel.castShadow = true;

  group.add(leftPillar, rightPillar, topBar, stand, screen, parcel);
  return group;
}

function buildAgvRobot(r, geos, mats) {
  const group = new THREE.Group();
  group.position.set(r.x, 0, r.y);
  group.userData = { robotId: r.id };

  // Lower chassis & side skirts
  const chassis = new THREE.Mesh(geos.chassis, mats.darkSteel);
  chassis.position.set(0, 0.145, 0);
  chassis.castShadow = true;
  chassis.userData = { robotId: r.id };
  group.add(chassis);

  // Upper beveled armor shell
  const shell = new THREE.Mesh(geos.shell, mats.robotBlue);
  shell.position.set(0, 0.23, 0);
  shell.castShadow = true;
  shell.userData = { robotId: r.id };
  group.add(shell);

  // Side cyan LED trim strips
  const sideLedL = new THREE.Mesh(geos.sideLed, mats.visor);
  sideLedL.position.set(-0.255, 0.22, 0);
  const sideLedR = new THREE.Mesh(geos.sideLed, mats.visor);
  sideLedR.position.set(0.255, 0.22, 0);
  group.add(sideLedL, sideLedR);

  // Yellow front/rear safety bumpers
  const bumperF = new THREE.Mesh(geos.bumper, mats.rackOrange);
  bumperF.position.set(0, 0.105, 0.385);
  const bumperB = new THREE.Mesh(geos.bumper, mats.rackOrange);
  bumperB.position.set(0, 0.105, -0.385);
  group.add(bumperF, bumperB);

  // Rear red brake/tail light bar
  const tailLight = new THREE.Mesh(geos.tailLight, mats.tailRed);
  tailLight.position.set(0, 0.21, -0.34);
  group.add(tailLight);

  // 4 high-segment wheels with rims (animated rotation)
  const wheels = [];
  const wheelPos = [
    [-0.315, 0.095, -0.22],
    [0.315, 0.095, -0.22],
    [-0.315, 0.095, 0.22],
    [0.315, 0.095, 0.22],
  ];
  for (const [wx, wy, wz] of wheelPos) {
    const wheelGroup = new THREE.Group();
    wheelGroup.position.set(wx, wy, wz);
    const tire = new THREE.Mesh(geos.wheel, mats.rubber);
    tire.rotation.z = Math.PI / 2;
    const hub = new THREE.Mesh(geos.hub, mats.galvanized);
    hub.rotation.z = Math.PI / 2;
    hub.position.x = wx > 0 ? 0.012 : -0.012;
    wheelGroup.add(tire, hub);
    group.add(wheelGroup);
    wheels.push(wheelGroup);
  }

  // Dual front LED headlights + spinning LiDAR turret + scan arc
  const visor = new THREE.Mesh(geos.visor, mats.visor);
  visor.position.set(0, 0.22, 0.365);

  const lidarBase = new THREE.Mesh(geos.lidarBase, mats.darkSteel);
  lidarBase.position.set(0, 0.305, 0.25);
  const lidarRing = new THREE.Mesh(geos.lidarRing, mats.visor);
  lidarRing.position.set(0, 0.335, 0.25);

  const scanArc = new THREE.Mesh(geos.scanArc, mats.scanArc);
  scanArc.rotation.x = -Math.PI / 2;
  scanArc.rotation.z = -Math.PI / 2 - Math.PI / 5;
  scanArc.position.set(0, 0.025, 0.36);
  group.add(visor, lidarBase, lidarRing, scanArc);

  // Hydraulic scissor-lift arms + platform + detailed cargo box
  const scissorArm = new THREE.Mesh(geos.scissor, mats.galvanized);
  scissorArm.position.set(0, 0.28, 0);
  group.add(scissorArm);

  const liftGroup = new THREE.Group();
  liftGroup.position.set(0, 0.31, 0);

  const deck = new THREE.Mesh(geos.deck, mats.galvanized);
  liftGroup.add(deck);

  const cargo = new THREE.Mesh(geos.carriedCrate, mats.cardboard);
  cargo.position.set(0, 0.21, 0);
  cargo.castShadow = true;
  cargo.visible = r.state === 3 || r.state === 4;
  cargo.userData = { robotId: r.id };
  liftGroup.add(cargo);
  group.add(liftGroup);

  // Rear status beacon
  const beaconMat = new THREE.MeshStandardMaterial({
    color: STATE_COLORS[r.state] || 0x22d3ee,
    emissive: STATE_COLORS[r.state] || 0x22d3ee,
    emissiveIntensity: 1.5,
  });
  const beacon = new THREE.Mesh(geos.beacon, beaconMat);
  beacon.position.set(0, 0.365, -0.27);
  group.add(beacon);

  return { group, liftGroup, scissorArm, cargo, beaconMat, scanArc, lidarRing, wheels, heading: 0 };
}

export default function WarehouseScene({
  world,
  cameraMode = '3d',
  followRobotId = null,
  onSelectRobot,
  version = 0,
}) {
  const mountRef = useRef(null);
  const camRef = useRef(null);
  const followRef = useRef(followRobotId);
  const modeRef = useRef(cameraMode);
  const onSelectRef = useRef(onSelectRobot);

  useEffect(() => {
    followRef.current = followRobotId;
  }, [followRobotId]);

  useEffect(() => {
    onSelectRef.current = onSelectRobot;
  }, [onSelectRobot]);

  useEffect(() => {
    modeRef.current = cameraMode;
    camRef.current?.applyMode(cameraMode);
  }, [cameraMode]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || !world) return;

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 520;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060f18);
    scene.fog = new THREE.FogExp2(0x060f18, 0.0085);

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 240);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 2.6;
    controls.maxDistance = 70;

    const cx = (world.width - 1) / 2;
    const cz = (world.height - 1) / 2;

    const applyMode = (mode) => {
      const span = Math.max(world.width, world.height);
      if (mode === '2.5d') {
        controls.target.set(cx, 0.5, cz);
        camera.position.set(cx + span * 0.68, span * 0.78, cz + span * 0.68);
        controls.enableRotate = false;
      } else {
        controls.target.set(cx, 0.85, cz + 1);
        camera.position.set(cx + span * 0.34, span * 0.32, cz + span * 0.7);
        controls.enableRotate = true;
      }
      controls.update();
    };
    applyMode(modeRef.current);
    camRef.current = { applyMode };

    // Warehouse Studio Lighting
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0b1622, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.55);
    keyLight.position.set(cx + 14, 24, cz + 14);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 75;
    const d = Math.max(world.width, world.height) * 0.68;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    scene.add(keyLight);

    const cyanRim = new THREE.PointLight(0x38bdf8, 1.6, 55);
    cyanRim.position.set(cx - 10, 7, cz - 8);
    const amberRim = new THREE.PointLight(0xf59e0b, 0.9, 45);
    amberRim.position.set(cx + 10, 6, cz + 8);
    scene.add(cyanRim, amberRim);

    // Procedural Textures
    const floorTex = createFloorTexture();
    floorTex.repeat.set(world.width, world.height);
    const cardboardTex = createCardboardTexture();
    const hazardTex = createHazardTexture();

    // Polished Epoxy Floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(world.width + 2, world.height + 2),
      new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: 0.36,
        metalness: 0.22,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(cx, 0, cz);
    floor.receiveShadow = true;
    scene.add(floor);

    // Warehouse Perimeter Columns & Overhead Roof Trusses + High-Bay LEDs
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x0d1b28, roughness: 0.8, metalness: 0.25 });
    const trussMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.65 });
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x7dd3fc,
      emissiveIntensity: 1.4,
    });

    const colGeo = new THREE.BoxGeometry(0.35, 5.2, 0.35);
    for (let x = -1; x <= world.width; x += 6) {
      const colBack = new THREE.Mesh(colGeo, trussMat);
      colBack.position.set(x, 2.6, -1.2);
      scene.add(colBack);

      // Overhead truss beam
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, world.height + 2.4), trussMat);
      beam.position.set(x, 5.2, cz);
      scene.add(beam);

      // High-bay LED fixture
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 2.2), ledMat);
      led.position.set(x, 5.02, cz);
      scene.add(led);
    }

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(world.width + 4, 5.4, 0.25), wallMat);
    backWall.position.set(cx, 2.7, -1.35);
    scene.add(backWall);

    // Shared Geometries & PBR Materials
    const geos = {
      post: new THREE.BoxGeometry(0.065, 2.04, 0.065),
      beam: new THREE.BoxGeometry(0.84, 0.055, 0.055),
      pallet: new THREE.BoxGeometry(0.78, 0.045, 0.78),
      crateMed: new THREE.BoxGeometry(0.35, 0.31, 0.35),
      crateSmall: new THREE.BoxGeometry(0.29, 0.25, 0.29),
      hazardPad: new THREE.BoxGeometry(1.04, 0.03, 1.04),
      stationBase: new THREE.BoxGeometry(0.88, 0.11, 0.88),
      roller: new THREE.CylinderGeometry(0.032, 0.032, 0.68, 10),
      archPillar: new THREE.BoxGeometry(0.08, 1.12, 0.08),
      archTop: new THREE.BoxGeometry(0.88, 0.13, 0.14),
      kioskStand: new THREE.BoxGeometry(0.06, 0.72, 0.06),
      kioskScreen: new THREE.BoxGeometry(0.24, 0.16, 0.03),
      chassis: new THREE.BoxGeometry(0.56, 0.11, 0.74),
      shell: new THREE.BoxGeometry(0.5, 0.11, 0.66),
      sideLed: new THREE.BoxGeometry(0.018, 0.025, 0.44),
      bumper: new THREE.BoxGeometry(0.54, 0.055, 0.055),
      tailLight: new THREE.BoxGeometry(0.36, 0.04, 0.03),
      wheel: new THREE.CylinderGeometry(0.095, 0.095, 0.075, 24),
      hub: new THREE.CylinderGeometry(0.052, 0.052, 0.082, 18),
      visor: new THREE.BoxGeometry(0.42, 0.045, 0.04),
      lidarBase: new THREE.CylinderGeometry(0.062, 0.078, 0.055, 24),
      lidarRing: new THREE.CylinderGeometry(0.058, 0.058, 0.028, 24),
      scanArc: new THREE.RingGeometry(0.08, 0.95, 28, 1, 0, Math.PI / 2.5),
      scissor: new THREE.BoxGeometry(0.28, 0.06, 0.32),
      deck: new THREE.BoxGeometry(0.46, 0.045, 0.5),
      carriedCrate: new THREE.BoxGeometry(0.44, 0.36, 0.44),
      beacon: new THREE.SphereGeometry(0.07, 20, 20),
    };

    const mats = {
      galvanized: new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.75, roughness: 0.3 }),
      darkSteel: new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.65, roughness: 0.38 }),
      rackOrange: new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.45, metalness: 0.2 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x855e42, roughness: 0.88 }),
      cardboard: new THREE.MeshStandardMaterial({ map: cardboardTex, roughness: 0.72 }),
      toteBlue: new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4, metalness: 0.15 }),
      toteTeal: new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.4, metalness: 0.15 }),
      hazard: new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6 }),
      stationBase: new THREE.MeshStandardMaterial({ color: 0x064e3b, roughness: 0.4, metalness: 0.4 }),
      stationGlow: new THREE.MeshStandardMaterial({
        color: 0x34d399,
        emissive: 0x10b981,
        emissiveIntensity: 1.25,
      }),
      screenGlow: new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 1.2,
      }),
      robotBlue: new THREE.MeshStandardMaterial({ color: 0x2563eb, metalness: 0.45, roughness: 0.3 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x090d14, roughness: 0.92 }),
      visor: new THREE.MeshStandardMaterial({
        color: 0xa5f3fc,
        emissive: 0x22d3ee,
        emissiveIntensity: 1.6,
      }),
      tailRed: new THREE.MeshStandardMaterial({
        color: 0xf87171,
        emissive: 0xef4444,
        emissiveIntensity: 1.3,
      }),
      scanArc: new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
      }),
    };

    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const cell = world.grid[y * world.width + x];
        if (cell === CELL_SHELF) {
          scene.add(buildShelfRack(x, y, geos, mats));
        } else if (cell === CELL_STATION) {
          scene.add(buildPackingStation(x, y, geos, mats));
        }
      }
    }

    const robotActors = world.robots.map((r) => {
      const actor = buildAgvRobot(r, geos, mats);
      scene.add(actor.group);
      return actor;
    });

    // Target beacon + selection halo + full 3D waypoint path for followed robot
    const selectionHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.58, 32),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    selectionHalo.rotation.x = -Math.PI / 2;
    selectionHalo.position.y = 0.028;
    selectionHalo.visible = false;
    scene.add(selectionHalo);

    const targetRing = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.46, 28),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide })
    );
    targetRing.rotation.x = -Math.PI / 2;
    targetRing.position.y = 0.03;
    targetRing.visible = false;
    scene.add(targetRing);

    const MAX_PATH_PTS = 128;
    const pathGeo = new THREE.BufferGeometry();
    pathGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_PATH_PTS * 3), 3));
    pathGeo.setDrawRange(0, 0);
    const pathMat = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.92 });
    const pathLine = new THREE.Line(pathGeo, pathMat);
    pathLine.visible = false;
    scene.add(pathLine);

    // Click & hover raycasting for any robot in 3D
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const findHitRobot = (e) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(
        robotActors.map((a) => a.group),
        true
      );
      if (hits.length === 0) return null;
      let obj = hits[0].object;
      while (obj && obj.userData?.robotId === undefined) {
        obj = obj.parent;
      }
      return obj?.userData?.robotId ?? null;
    };

    const handlePointerMove = (e) => {
      const hitId = findHitRobot(e);
      renderer.domElement.style.cursor = hitId !== null ? 'pointer' : 'grab';
    };

    const handlePointerDown = (e) => {
      const hitId = findHitRobot(e);
      if (hitId !== null) {
        onSelectRef.current?.(hitId);
      }
    };
    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);

    let rafId = 0;
    let clock = 0;
    let prevTime = performance.now();
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min((now - prevTime) / 1000, 0.08);
      prevTime = now;
      clock += dt * 4.5;

      const posAlpha = 1 - Math.exp(-7.2 * dt);
      const rotAlpha = 1 - Math.exp(-10.5 * dt);

      for (let i = 0; i < world.robots.length; i++) {
        const r = world.robots[i];
        const a = robotActors[i];
        if (!a) continue;

        const dx = r.x - a.group.position.x;
        const dz = r.y - a.group.position.z;
        const stepX = dx * posAlpha;
        const stepZ = dz * posAlpha;
        a.group.position.x += stepX;
        a.group.position.z += stepZ;

        const dist = Math.hypot(stepX, stepZ);
        if (dist > 0.0005) {
          for (const w of a.wheels) {
            w.rotation.x += dist * 9.5;
          }
        }

        if (Math.abs(dx) > 0.015 || Math.abs(dz) > 0.015) {
          const targetAngle = Math.atan2(dx, dz);
          let diff = targetAngle - a.heading;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          a.heading += diff * rotAlpha;
          a.group.rotation.y = a.heading;
        }

        const carrying = r.state === 3 || r.state === 4;
        a.cargo.visible = carrying;
        a.scanArc.visible = r.state === 1 || r.state === 3;

        if (r.state === 2 || r.state === 4) {
          const liftY = 0.37 + Math.sin(clock * 2.2) * 0.065;
          a.liftGroup.position.y = liftY;
          a.scissorArm.scale.y = 1 + (liftY - 0.31) * 8;
        } else {
          a.liftGroup.position.y += (0.31 - a.liftGroup.position.y) * posAlpha;
          a.scissorArm.scale.y += (1 - a.scissorArm.scale.y) * posAlpha;
        }

        const c = STATE_COLORS[r.state] || 0x22d3ee;
        a.beaconMat.color.setHex(c);
        a.beaconMat.emissive.setHex(c);
      }

      const fid = followRef.current;
      if (fid !== null && fid >= 0 && fid < robotActors.length) {
        const actor = robotActors[fid];
        const r = world.robots[fid];
        const rx = actor.group.position.x;
        const rz = actor.group.position.z;

        // Selection halo under the tracked robot
        selectionHalo.visible = true;
        selectionHalo.position.set(rx, 0.028, rz);
        selectionHalo.scale.setScalar(1 + Math.sin(clock * 2.5) * 0.08);

        // Chase camera: ride smoothly behind & above the robot's heading
        const fwdX = Math.sin(actor.heading);
        const fwdZ = Math.cos(actor.heading);
        const camGoal = new THREE.Vector3(rx - fwdX * 3.6 + 0.9, 2.8, rz - fwdZ * 3.6 + 0.9);
        const lookGoal = new THREE.Vector3(rx + fwdX * 1.4, 0.45, rz + fwdZ * 1.4);
        controls.target.lerp(lookGoal, 1 - Math.exp(-5.0 * dt));
        camera.position.lerp(camGoal, 1 - Math.exp(-3.4 * dt));

        if (r && r.state !== 0) {
          const pts = world.getRobotPath(fid);
          targetRing.visible = true;
          targetRing.position.set(r.targetX, 0.03, r.targetY);
          targetRing.scale.setScalar(1 + Math.sin(clock * 2) * 0.14);
          const colorHex = STATE_COLORS[r.state] || 0x22d3ee;
          pathMat.color.setHex(colorHex);
          targetRing.material.color.setHex(colorHex);

          if (pts.length >= 2) {
            pathLine.visible = true;
            const posAttr = pathGeo.attributes.position;
            posAttr.setXYZ(0, rx, 0.09, rz);
            const count = Math.min(pts.length, MAX_PATH_PTS);
            for (let p = 1; p < count; p++) {
              posAttr.setXYZ(p, pts[p].x, 0.09, pts[p].y);
            }
            posAttr.needsUpdate = true;
            pathGeo.setDrawRange(0, count);
          } else {
            pathLine.visible = false;
          }
        } else {
          targetRing.visible = false;
          pathLine.visible = false;
        }
      } else {
        selectionHalo.visible = false;
        targetRing.visible = false;
        pathLine.visible = false;
      }

      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 520;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      controls.dispose();
      floorTex.dispose();
      cardboardTex.dispose();
      hazardTex.dispose();
      Object.values(geos).forEach((g) => g.dispose());
      Object.values(mats).forEach((m) => m.dispose());
      renderer.dispose();
      camRef.current = null;
    };
  }, [world, version]);

  return <div ref={mountRef} style={{ width: '100%', height: '100%' }} />;
}
