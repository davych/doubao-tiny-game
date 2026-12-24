// 程序化 3D 沙盘场景（Three.js，无外部模型 / 贴图 / HDR / 字体；全部几何与粒子由代码生成）。
// 场景外观由五轴状态驱动：繁荣 → 塔楼与漂浮微粒；凝聚 → 中心纪念物与链路亮度；
// 稳定 → 建筑色调与相机抖动；韧性 → 全局护盾环与节点防御弧；紧张 → 余烬粒子与氛围色温。
// 结构：分层环形基座 + 点阵地面；六个群落节点簇（实例化塔楼 + 核心宝石 + 防御弧 + 轨道卫星）；
// CatmullRom 发光链路（TubeGeometry + 沿线脉冲光点）；常驻尘埃 / 繁荣微粒 / 紧张余烬 / 可回收爆发粒子池。
// 字段缺失时按默认值降级，不抛错；WebGL 不可用时降级为纯界面模式。
import * as THREE from '../../vendor/three.module.js';

const PALETTES = {
  gold: { bg: '#1c1708', fog: '#241d0c', light: '#ffe6b0' },
  green: { bg: '#0d1a12', fog: '#12241a', light: '#c8f0cf' },
  violet: { bg: '#171226', fog: '#1d1730', light: '#d9c8ff' },
  crimson: { bg: '#220f14', fog: '#2b1318', light: '#ffb0a0' },
  ash: { bg: '#171719', fog: '#1f1f22', light: '#d8d8dc' },
  neutral: { bg: '#10151f', fog: '#161d29', light: '#e8eef7' },
};

// 阶段氛围：底色 / 雾色 / 灯光倾向；结局调色板在此基础上覆盖。
const PHASE_ATMOS = {
  latent: { bg: '#161d29', fog: '#1d2635', light: '#cfe4ff' },
  spread: { bg: '#241a0e', fog: '#2b1f12', light: '#ffe0b0' },
  confrontation: { bg: '#220f14', fog: '#2b1318', light: '#ffb0a0' },
  mature: { bg: '#0d1a12', fog: '#12241a', light: '#c8f0cf' },
  decline: { bg: '#171719', fog: '#1f1f22', light: '#d8d8dc' },
};

const STRAIN_COLORS = ['#b48cf2', '#6db7f5'];
const LINK_ACTIVE_COLOR = '#5ec8c9';
const LINK_IDLE_COLOR = '#5a6472';
const TENSION_TINT = new THREE.Color('#2a1418');
const TENSION_LIGHT = new THREE.Color('#ff9a7a');

const NODE_RING_RADIUS = 5.0;
const TOWERS_PER_NODE = 5;
const NODE_COUNT = 6;

// 粒子数量上限（像素比另在构造函数中限制为 min(devicePixelRatio, 1.75)）。
const DUST_COUNT = 240;
const MOTE_COUNT = 120;
const EMBER_COUNT = 120;
const BURST_COUNT = 120;

function safeNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export class ThreeWorld {
  /** @param {HTMLElement} container 画布挂载容器 */
  constructor(container) {
    this.container = container;
    this.disposed = false;
    this.fallback = false;

    // 先探测 WebGL 上下文；不可用时降级为纯界面模式，不中断沙盘逻辑。
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) {
      this.fallback = true;
      const note = document.createElement('div');
      note.className = 'scene-fallback';
      note.textContent = '当前浏览器未启用 WebGL，三维场景不可用；沙盘推演与状态面板仍可正常使用。';
      container.appendChild(note);
      return;
    }

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTES.neutral.bg);
    this.scene.fog = new THREE.FogExp2(PALETTES.neutral.fog, 0.03);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    this.azimuth = 0.6;
    this.elevation = 0.34;
    this.radius = 17;
    this.shake = 0;

    // 复用的临时对象，避免每帧分配。
    this._tmpVec = new THREE.Vector3();
    this._tmpVec2 = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpMat4 = new THREE.Matrix4();
    this._tmpColorA = new THREE.Color();
    this._tmpColorB = new THREE.Color();

    this._initLights();
    this._initBase();
    this._initMonument();
    this._initNodes();
    this._initLinks();
    this._initParticles();

    this.target = {
      p: 0.5, c: 0.5, s: 0.5, r: 0.5, t: 0.5, re: 0.3, spread: 0.3,
      palette: 'neutral', phase: 'latent',
      nodes: [], links: [],
    };
    this.current = {
      p: 0.5, c: 0.5, s: 0.5, r: 0.5, t: 0.5, re: 0.3, spread: 0.3,
      phase: 'latent',
      nodes: [], links: [],
    };
    this.paletteColor = new THREE.Color(PALETTES.neutral.bg);
    this.fogColor = new THREE.Color(PALETTES.neutral.fog);
    this._prevTension = 0.5;
    this._prevPending = 0;
    this._idToIndex = new Map();
    this._linkKey = '';

    this.clock = new THREE.Clock();
    this._onResize = this._onResize.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    window.addEventListener('resize', this._onResize);
    container.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);

    this._onResize();
    this._loop = this._loop.bind(this);
    this.raf = requestAnimationFrame(this._loop);
  }

  // ---------------------------------------------------------------- 光照

  _initLights() {
    this.hemi = new THREE.HemisphereLight('#cfe4ff', '#3a332a', 0.85);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight('#fff2dd', 1.6);
    this.sun.position.set(6, 10, 4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.left = -10;
    this.sun.shadow.camera.right = 10;
    this.sun.shadow.camera.top = 10;
    this.sun.shadow.camera.bottom = -10;
    this.sun.shadow.camera.far = 30;
    this.scene.add(this.sun);

    this.rim = new THREE.DirectionalLight('#7aa6ff', 0.35);
    this.rim.position.set(-6, 4, -6);
    this.scene.add(this.rim);

    // 中心点光：凝聚度驱动亮度与色温，照亮纪念物与内圈链路。
    this.coreLight = new THREE.PointLight('#9fd8ff', 0.8, 14, 1.6);
    this.coreLight.position.set(0, 2.4, 0);
    this.scene.add(this.coreLight);
  }

  // ---------------------------------------------------------------- 分层基座

  _initBase() {
    this.baseGroup = new THREE.Group();
    this.scene.add(this.baseGroup);

    const stoneMat = new THREE.MeshStandardMaterial({ color: '#3d4656', roughness: 0.9, metalness: 0.15 });
    const stoneMat2 = new THREE.MeshStandardMaterial({ color: '#4a5568', roughness: 0.85, metalness: 0.18 });

    const tier1 = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.8, 0.5, 56), stoneMat);
    tier1.position.y = -0.25;
    tier1.receiveShadow = true;
    this.baseGroup.add(tier1);

    const tier2 = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.8, 0.4, 56), stoneMat2);
    tier2.position.y = 0.1;
    tier2.receiveShadow = true;
    this.baseGroup.add(tier2);

    const topDisc = new THREE.Mesh(
      new THREE.CircleGeometry(6.2, 56),
      new THREE.MeshStandardMaterial({ color: '#56627a', roughness: 0.8, metalness: 0.2 }),
    );
    topDisc.rotation.x = -Math.PI / 2;
    topDisc.position.y = 0.31;
    topDisc.receiveShadow = true;
    this.baseGroup.add(topDisc);

    // 边缘发光环（共享几何，材质随氛围色联动）。
    this.edgeRingMat = new THREE.MeshBasicMaterial({
      color: '#5ec8c9', transparent: true, opacity: 0.55, side: THREE.DoubleSide,
    });
    const ringOuter = new THREE.Mesh(new THREE.RingGeometry(7.2, 7.45, 64), this.edgeRingMat);
    ringOuter.rotation.x = -Math.PI / 2;
    ringOuter.position.y = 0.02;
    this.baseGroup.add(ringOuter);

    const ringInner = new THREE.Mesh(new THREE.RingGeometry(6.15, 6.32, 64), this.edgeRingMat);
    ringInner.rotation.x = -Math.PI / 2;
    ringInner.position.y = 0.33;
    this.baseGroup.add(ringInner);

    // 外围暗环（基座延伸，避免节点簇悬浮感）。
    const moat = new THREE.Mesh(
      new THREE.RingGeometry(7.8, 10.4, 64),
      new THREE.MeshStandardMaterial({ color: '#1d2a3a', roughness: 0.4, metalness: 0.3 }),
    );
    moat.rotation.x = -Math.PI / 2;
    moat.position.y = 0.01;
    this.baseGroup.add(moat);

    // 程序化地面点阵。
    const dotPos = new Float32Array(220 * 3);
    for (let i = 0; i < 220; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.sqrt(Math.random()) * 5.9;
      dotPos[i * 3] = Math.cos(angle) * radius;
      dotPos[i * 3 + 1] = 0.34;
      dotPos[i * 3 + 2] = Math.sin(angle) * radius;
    }
    const dotGeo = new THREE.BufferGeometry();
    dotGeo.setAttribute('position', new THREE.BufferAttribute(dotPos, 3));
    this.dotMat = new THREE.PointsMaterial({
      color: '#8fa8c8', size: 0.045, transparent: true, opacity: 0.5,
      depthWrite: false, sizeAttenuation: true,
    });
    this.dots = new THREE.Points(dotGeo, this.dotMat);
    this.baseGroup.add(this.dots);

    // 全局韧性护盾环（水平环绕整个沙盘）。
    this.shieldRing = new THREE.Mesh(
      new THREE.TorusGeometry(7.6, 0.045, 10, 80),
      new THREE.MeshBasicMaterial({
        color: '#b48cf2', transparent: true, opacity: 0.3, side: THREE.DoubleSide,
      }),
    );
    this.shieldRing.rotation.x = Math.PI / 2;
    this.shieldRing.position.y = 2.1;
    this.scene.add(this.shieldRing);
  }

  // ---------------------------------------------------------------- 中心纪念物（凝聚）

  _initMonument() {
    this.monument = new THREE.Group();
    this.scene.add(this.monument);

    this.monoMat = new THREE.MeshStandardMaterial({
      color: '#d8c9a6', roughness: 0.55, metalness: 0.2,
      emissive: '#7bd88f', emissiveIntensity: 0.4,
    });
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.15, 0.4, 14), this.monoMat);
    plinth.position.y = 0.5;
    plinth.castShadow = true;
    this.monument.add(plinth);

    this.monoCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 0), this.monoMat);
    this.monoCore.position.y = 1.35;
    this.monoCore.castShadow = true;
    this.monument.add(this.monoCore);

    this.monoTop = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.28, 0),
      new THREE.MeshStandardMaterial({
        color: '#e8ddc0', roughness: 0.4, emissive: '#9fe6b0', emissiveIntensity: 0.5,
      }),
    );
    this.monoTop.position.y = 2.35;
    this.monument.add(this.monoTop);
  }

  // ---------------------------------------------------------------- 节点簇（实例化塔楼）

  _initNodes() {
    this.nodeGroup = new THREE.Group();
    this.scene.add(this.nodeGroup);

    // 共享几何：塔楼八面体、核心二十面体、防御环、卫星小球。
    const towerGeo = new THREE.OctahedronGeometry(0.3, 0);
    this.towerMat = new THREE.MeshStandardMaterial({
      color: '#c9b48a', roughness: 0.6, metalness: 0.25,
      emissive: '#1a1408', emissiveIntensity: 0.25,
    });
    this.towers = new THREE.InstancedMesh(towerGeo, this.towerMat, NODE_COUNT * TOWERS_PER_NODE);
    this.towers.castShadow = true;
    this.nodeGroup.add(this.towers);

    const coreGeo = new THREE.IcosahedronGeometry(0.26, 0);
    const shieldGeo = new THREE.TorusGeometry(1, 0.045, 10, 40);
    const satGeo = new THREE.SphereGeometry(0.11, 14, 10);

    this.nodeMarkers = [];
    this.towerIndex = 0;

    for (let i = 0; i < NODE_COUNT; i += 1) {
      const angle = (i / NODE_COUNT) * Math.PI * 2 + Math.PI / 6;
      const x = Math.cos(angle) * NODE_RING_RADIUS;
      const z = Math.sin(angle) * NODE_RING_RADIUS;

      const group = new THREE.Group();
      group.position.set(x, 0.32, z);

      const coreMat = new THREE.MeshStandardMaterial({
        color: '#3d4a5e', roughness: 0.5, metalness: 0.3,
        emissive: '#5ec8c9', emissiveIntensity: 0.3,
      });
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.position.y = 1.0;
      core.castShadow = true;
      group.add(core);

      const shield = new THREE.Mesh(shieldGeo, new THREE.MeshBasicMaterial({
        color: '#8fa8ff', transparent: true, opacity: 0.25, side: THREE.DoubleSide,
      }));
      shield.rotation.x = Math.PI / 2;
      shield.position.y = 1.0;
      group.add(shield);

      // 轨道卫星组：菌株份额决定卫星大小 / 可见性 / 摆动弧长。
      const orbit = new THREE.Group();
      orbit.position.y = 1.95;
      const sat0 = new THREE.Mesh(satGeo, new THREE.MeshStandardMaterial({
        color: STRAIN_COLORS[0], roughness: 0.4, emissive: STRAIN_COLORS[0], emissiveIntensity: 0.5,
      }));
      const sat1 = new THREE.Mesh(satGeo, new THREE.MeshStandardMaterial({
        color: STRAIN_COLORS[1], roughness: 0.4, emissive: STRAIN_COLORS[1], emissiveIntensity: 0.5,
      }));
      orbit.add(sat0, sat1);
      group.add(orbit);

      this.nodeGroup.add(group);
      this.nodeMarkers.push({
        group, core, coreMat, shield, shieldMat: shield.material, orbit, sat0, sat1,
        towerStart: this.towerIndex, x, z,
        orbitAngle: Math.random() * Math.PI * 2,
        current: { penetration: 0.2, openness: 0.5, resistance: 0.4, share0: 1, share1: 0 },
      });
      this.towerIndex += TOWERS_PER_NODE;
    }

    // 稳定 / 不稳定建筑色调（全局共享，按 stability 插值）。
    this._bodyLow = new THREE.Color('#8a7f7a');
    this._bodyHigh = new THREE.Color('#c9b48a');
  }

  // ---------------------------------------------------------------- 发光链路

  _initLinks() {
    this.linkGroup = new THREE.Group();
    this.scene.add(this.linkGroup);
    this.linkEntries = [];
    this._pulseGeo = new THREE.OctahedronGeometry(0.09, 0);
    this._pulseMat = new THREE.MeshBasicMaterial({ color: LINK_ACTIVE_COLOR, transparent: true, opacity: 0.9 });
  }

  /** 链路几何仅在端点集合变化时重建；状态更新只改材质与脉冲位置。 */
  _buildLinks(links) {
    for (const entry of this.linkEntries) {
      this.linkGroup.remove(entry.mesh);
      this.linkGroup.remove(entry.pulse);
      entry.mesh.geometry.dispose();
      entry.mesh.material.dispose();
      entry.pulse.material.dispose();
    }
    this.linkEntries = [];

    const nodeById = (nodeId) => {
      const idx = this._idToIndex.get(nodeId);
      return idx === undefined ? null : this.nodeMarkers[idx];
    };

    for (const link of links ?? []) {
      const a = nodeById(link.from);
      const b = nodeById(link.to);
      if (!a || !b) continue;

      const start = this._tmpVec.set(a.x, 1.05, a.z);
      const end = this._tmpVec2.set(b.x, 1.05, b.z);
      const mid = new THREE.Vector3(
        (start.x + end.x) / 2,
        1.7,
        (start.z + end.z) / 2,
      );
      const curve = new THREE.CatmullRomCurve3([start.clone(), mid, end.clone()]);
      const geo = new THREE.TubeGeometry(curve, 24, 0.03, 8, false);
      const mat = new THREE.MeshBasicMaterial({
        color: LINK_IDLE_COLOR, transparent: true, opacity: 0.15,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      this.linkGroup.add(mesh);

      const pulse = new THREE.Mesh(this._pulseGeo, this._pulseMat.clone());
      pulse.visible = false;
      this.linkGroup.add(pulse);

      this.linkEntries.push({ mesh, mat, pulse, curve, from: link.from, to: link.to, t: Math.random() });
    }
  }

  // ---------------------------------------------------------------- 粒子系统

  _makePoints(count, color, size, opacity) {
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.sqrt(Math.random()) * 8;
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = Math.random() * 6;
      positions[i * 3 + 2] = Math.sin(angle) * radius;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color, size, transparent: true, opacity, depthWrite: false, sizeAttenuation: true,
    });
    const points = new THREE.Points(geo, mat);
    this.scene.add(points);
    return points;
  }

  _initParticles() {
    // 常驻环境尘埃；繁荣漂浮微粒；紧张上升余烬。
    this.dust = this._makePoints(DUST_COUNT, '#cfd8e6', 0.05, 0.5);
    this.motes = this._makePoints(MOTE_COUNT, '#a8e6a1', 0.07, 0);
    this.embers = this._makePoints(EMBER_COUNT, '#ff8a5c', 0.09, 0);

    // 爆发粒子池：固定缓冲，生命周期结束后回收，避免每帧 / 每事件新建对象。
    this.burstPositions = new Float32Array(BURST_COUNT * 3);
    this.burstVelocities = new Float32Array(BURST_COUNT * 3);
    this.burstLife = new Float32Array(BURST_COUNT);
    this.burstMaxLife = new Float32Array(BURST_COUNT);
    for (let i = 0; i < BURST_COUNT; i += 1) this.burstPositions[i * 3 + 1] = -50;
    const burstGeo = new THREE.BufferGeometry();
    burstGeo.setAttribute('position', new THREE.BufferAttribute(this.burstPositions, 3));
    this.burstMat = new THREE.PointsMaterial({
      color: '#ffd28a', size: 0.11, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    });
    this.burst = new THREE.Points(burstGeo, this.burstMat);
    this.scene.add(this.burst);
  }

  _spawnBurst(center, count) {
    let spawned = 0;
    for (let i = 0; i < BURST_COUNT && spawned < count; i += 1) {
      if (this.burstLife[i] > 0) continue;
      this.burstPositions[i * 3] = center.x;
      this.burstPositions[i * 3 + 1] = center.y;
      this.burstPositions[i * 3 + 2] = center.z;
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.8 + Math.random() * 1.6;
      this.burstVelocities[i * 3] = Math.cos(angle) * speed;
      this.burstVelocities[i * 3 + 1] = 0.6 + Math.random() * 1.4;
      this.burstVelocities[i * 3 + 2] = Math.sin(angle) * speed;
      this.burstMaxLife[i] = 0.8 + Math.random() * 0.7;
      this.burstLife[i] = this.burstMaxLife[i];
      spawned += 1;
    }
    this.burst.geometry.attributes.position.needsUpdate = true;
  }

  // ---------------------------------------------------------------- 对外契约：setState

  /**
   * @param {object} state 引擎状态；traits / nodes / links / phase / lineage 字段缺失时按默认值降级，不崩溃
   * @param {string} [palette] 结局调色板 id
   * @param {object} [lineage] 谱系（菌株份额）；可选
   */
  setState(state, palette, lineage) {
    if (this.fallback) return;
    const s = state ?? {};
    this.target.p = (s.prosperity ?? 50) / 100;
    this.target.c = (s.cohesion ?? 50) / 100;
    this.target.s = (s.stability ?? 50) / 100;
    this.target.r = (s.resilience ?? 50) / 100;
    this.target.t = (s.tension ?? 50) / 100;
    this.target.re = (s.reach ?? 30) / 100;
    this.target.spread = (s.traits?.spread ?? 30) / 100;
    this.target.phase = s.phase ?? 'latent';
    if (palette && PALETTES[palette]) this.target.palette = palette;

    // 节点：渗透度 / 开放度 / 阻力 + 菌株份额。
    const nodes = Array.isArray(s.nodes) ? s.nodes : [];
    const strains = Array.isArray(lineage?.strains) ? lineage.strains : [];
    this._idToIndex = new Map(nodes.map((n, i) => [n.id, i]));
    this.target.nodes = nodes.map((node) => {
      const penetration = safeNumber(node.penetration, 20) / 100;
      const openness = safeNumber(node.openness, 50) / 100;
      const resistance = safeNumber(node.resistance, 40) / 100;
      const shares = strains.map((strain) => safeNumber(strain.shares?.[node.id], 0) / 100);
      return { penetration, openness, resistance, share0: shares[0] ?? 1, share1: shares[1] ?? 0 };
    });

    // 链路：激活状态与流动强度。
    const links = Array.isArray(s.links) ? s.links : [];
    this.target.links = links.map((link) => ({
      active: !!link.active,
      flow: safeNumber(link.flow, 0) / 100,
    }));

    // 链路几何仅在端点集合变化时重建；状态更新只改材质。
    const linkKey = links.map((l) => `${l.from}:${l.to}`).join('|');
    if (linkKey !== this._linkKey) {
      this._linkKey = linkKey;
      this._buildLinks(links);
    }

    // 状态跳变检测：紧张度突变或待生效事件数增加 → 中心局部爆发一簇粒子。
    const pendingNow = Array.isArray(s.pendingEvents) ? s.pendingEvents.length : this._prevPending;
    const tensionJump = Math.abs(this.target.t - this._prevTension);
    if (tensionJump > 0.18 || pendingNow > this._prevPending) {
      this._spawnBurst(new THREE.Vector3(0, 1.4, 0), 26);
    }
    this._prevTension = this.target.t;
    this._prevPending = pendingNow;
  }

  // ---------------------------------------------------------------- 状态应用（插值）

  _applyState(dt) {
    const k = 1 - Math.exp(-dt * 3.2);
    for (const key of ['p', 'c', 's', 'r', 't', 're', 'spread']) {
      this.current[key] += (this.target[key] - this.current[key]) * k;
    }
    this.current.phase = this.target.phase;

    const { p, c, s, r, t, re } = this.current;

    // 纪念物体量与辉光（凝聚）；顶部悬浮体随繁荣轻微起伏。
    this.monument.scale.setScalar(0.6 + c * 0.8);
    this.monoMat.emissiveIntensity = 0.25 + c * 0.9;
    this.coreLight.intensity = 0.5 + c * 1.1;
    this.monoTop.rotation.y += dt * (0.6 + p * 0.6);

    // 全局护盾环（韧性）。
    this.shieldRing.material.opacity = r * 0.5;
    this.shieldRing.visible = this.shieldRing.material.opacity > 0.05;
    this.shieldRing.rotation.z += dt * 0.25;

    // 建筑色调随稳定度。
    this.towerMat.color.lerpColors(this._bodyLow, this._bodyHigh, s);

    this._applyNodes(k, dt);
    this._applyLinks(k, dt);

    // 粒子氛围可见性 / 透明度。
    this.embers.material.opacity = t * 0.9;
    this.embers.visible = this.embers.material.opacity > 0.05;
    this.motes.material.opacity = p * 0.7;
    this.motes.visible = this.motes.material.opacity > 0.05;

    // 色温与雾：阶段氛围为基底，紧张度推向暗红，再叠加结局调色板。
    const phaseAtmos = PHASE_ATMOS[this.target.phase] ?? PHASE_ATMOS.latent;
    const palette = PALETTES[this.target.palette] ?? PALETTES.neutral;
    this._tmpColorA.set(palette.bg);
    this._tmpColorB.set(palette.fog);
    if (!this.target.palette || this.target.palette === 'neutral') {
      this._tmpColorA.lerp(new THREE.Color(phaseAtmos.bg), 0.65);
      this._tmpColorB.lerp(new THREE.Color(phaseAtmos.fog), 0.65);
    }
    this.paletteColor.lerp(this._tmpColorA, k);
    this.fogColor.lerp(this._tmpColorB, k);
    this.scene.background.copy(this.paletteColor.clone().lerp(TENSION_TINT, t * 0.35));
    this.scene.fog.color.copy(this.fogColor.clone().lerp(TENSION_TINT, t * 0.35));
    this.sun.color.lerp(TENSION_LIGHT, t * 0.6);

    // 不稳定时的轻微抖动幅度。
    this.shake = (1 - s) * 0.12;
  }

  _applyNodes(k, dt) {
    const targetNodes = this.target.nodes ?? [];
    const { p } = this.current;

    for (let i = 0; i < this.nodeMarkers.length; i += 1) {
      const marker = this.nodeMarkers[i];
      const target = targetNodes[i];
      const cur = marker.current;
      if (target) {
        cur.penetration += (target.penetration - cur.penetration) * k;
        cur.openness += (target.openness - cur.openness) * k;
        cur.resistance += (target.resistance - cur.resistance) * k;
        cur.share0 += (target.share0 - cur.share0) * k;
        cur.share1 += (target.share1 - cur.share1) * k;
      }

      const pen = cur.penetration;
      const res = cur.resistance;
      const open = cur.openness;

      // 核心宝石：体量 / 辉光随渗透度。
      const coreScale = 0.7 + pen * 0.7;
      marker.core.scale.setScalar(coreScale);
      marker.coreMat.emissiveIntensity = 0.25 + pen * 0.8;
      marker.core.rotation.y += dt * 0.5;

      // 防御弧：半径 / 厚度 / 透明度随阻力；开放度略微外扩轨道。
      const shieldRadius = 0.55 + res * 0.35;
      marker.shield.scale.set(shieldRadius, shieldRadius, 0.6 + res * 0.8);
      marker.shieldMat.opacity = 0.12 + res * 0.5;
      marker.shield.rotation.z += dt * (0.3 + res * 0.4);

      // 实例化塔楼：数量 / 高度 / 缩放随渗透度，体量再受繁荣加成。
      const activeCount = Math.round(1 + pen * (TOWERS_PER_NODE - 1));
      for (let j = 0; j < TOWERS_PER_NODE; j += 1) {
        const idx = marker.towerStart + j;
        if (j >= activeCount) {
          this._tmpMat4.makeScale(0, 0, 0);
          this.towers.setMatrixAt(idx, this._tmpMat4);
          continue;
        }
        const towerAngle = (j / TOWERS_PER_NODE) * Math.PI * 2;
        const height = 0.5 + pen * 1.4 + p * 0.3;
        this._tmpVec.set(Math.cos(towerAngle) * 0.42, height / 2 + 0.05, Math.sin(towerAngle) * 0.42);
        this._tmpQuat.identity();
        this._tmpVec2.set(0.7, height, 0.7);
        this._tmpMat4.compose(this._tmpVec, this._tmpQuat, this._tmpVec2);
        this.towers.setMatrixAt(idx, this._tmpMat4);
      }
      this.towers.instanceMatrix.needsUpdate = true;

      // 轨道卫星：份额决定大小 / 可见性 / 摆动弧长；单株时仅显示对应卫星。
      const share0 = Math.max(0, Math.min(1, cur.share0));
      const share1 = Math.max(0, Math.min(1, cur.share1));
      const orbitRadius = 0.55 + open * 0.28;
      marker.orbitAngle += dt * (0.8 + open * 0.5);

      marker.sat0.visible = share0 > 0.03;
      marker.sat1.visible = share1 > 0.03;
      marker.sat0.scale.setScalar(0.5 + share0 * 0.9);
      marker.sat1.scale.setScalar(0.5 + share1 * 0.9);
      const arc0 = 0.6 + share0 * 1.4;
      const arc1 = 0.6 + share1 * 1.4;
      const a0 = marker.orbitAngle;
      const a1 = -marker.orbitAngle * 1.1;
      marker.sat0.position.set(Math.cos(a0) * orbitRadius, Math.sin(a0 * arc0) * 0.12, Math.sin(a0) * orbitRadius);
      marker.sat1.position.set(Math.cos(a1) * orbitRadius, Math.sin(a1 * arc1) * 0.12, Math.sin(a1) * orbitRadius);
    }
  }

  _applyLinks(k, dt) {
    const targetLinks = this.target.links ?? [];
    const spread = this.current.spread;
    this.linkEntries.forEach((entry, i) => {
      const target = targetLinks[i];
      if (!entry.current) entry.current = { active: false, flow: 0 };
      const cur = entry.current;
      if (target) {
        cur.flow += (target.flow - cur.flow) * k;
        cur.active = target.active;
      }
      const flow = cur.flow;
      const affinity = 0.85 + spread * 0.15;
      entry.mat.opacity = cur.active ? (0.18 + flow * 0.72) * affinity : 0.1;
      entry.mat.color.set(cur.active ? LINK_ACTIVE_COLOR : LINK_IDLE_COLOR);
      entry.mesh.visible = entry.mat.opacity > 0.04;

      // 沿线流动脉冲：激活链路推进光点，未激活隐藏。
      if (cur.active) {
        entry.t = (entry.t + dt * (0.25 + flow * 0.6)) % 1;
        const point = entry.curve.getPointAt(entry.t);
        entry.pulse.position.copy(point);
        entry.pulse.visible = true;
        entry.pulse.material.opacity = 0.5 + flow * 0.5;
      } else {
        entry.pulse.visible = false;
      }
    });
  }

  // ---------------------------------------------------------------- 相机 / 粒子动画

  _updateCamera(dt) {
    this.azimuth += dt * 0.08;
    const x = Math.cos(this.azimuth) * this.radius;
    const z = Math.sin(this.azimuth) * this.radius;
    const y = 4.2 + this.elevation * 4;
    const shake = this.shake || 0;
    this.camera.position.set(
      x + (Math.random() - 0.5) * shake,
      y + (Math.random() - 0.5) * shake,
      z + (Math.random() - 0.5) * shake,
    );
    this.camera.lookAt(0, 1.2, 0);
  }

  _updateParticles(dt) {
    const { re, p, t } = this.current;
    this.dust.rotation.y += dt * (0.05 + re * 0.08 + (this.current.spread ?? 0) * 0.06);
    this.motes.rotation.y -= dt * 0.04;

    if (this.motes.visible) {
      const pos = this.motes.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 1) {
        let y = pos.getY(i) + dt * (0.15 + (i % 4) * 0.05);
        if (y > 6) y = 0.2;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    }

    if (this.embers.visible) {
      const pos = this.embers.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 1) {
        let y = pos.getY(i) + dt * (0.6 + (i % 5) * 0.12);
        if (y > 6) y = 0;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    }

    // 爆发粒子：速度积分 + 轻微下坠；生命耗尽回收到 y=-50。
    let alive = false;
    for (let i = 0; i < BURST_COUNT; i += 1) {
      if (this.burstLife[i] <= 0) continue;
      this.burstLife[i] -= dt;
      if (this.burstLife[i] <= 0) {
        this.burstPositions[i * 3 + 1] = -50;
        continue;
      }
      alive = true;
      this.burstVelocities[i * 3 + 1] -= dt * 0.5;
      this.burstPositions[i * 3] += this.burstVelocities[i * 3] * dt;
      this.burstPositions[i * 3 + 1] += this.burstVelocities[i * 3 + 1] * dt;
      this.burstPositions[i * 3 + 2] += this.burstVelocities[i * 3 + 2] * dt;
    }
    if (alive) this.burst.geometry.attributes.position.needsUpdate = true;
    this.burstMat.opacity = Math.min(0.9, 0.3 + t * 0.6);
  }

  // ---------------------------------------------------------------- 主循环 / 交互 / 销毁

  _loop() {
    if (this.disposed) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this._applyState(dt);
    this._updateCamera(dt);
    this._updateParticles(dt);
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this._loop);
  }

  _onResize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _onPointerDown(event) {
    this.dragging = true;
    this.lastPointer = { x: event.clientX, y: event.clientY };
  }

  _onPointerMove(event) {
    if (!this.dragging || !this.lastPointer) return;
    const dx = event.clientX - this.lastPointer.x;
    const dy = event.clientY - this.lastPointer.y;
    this.azimuth -= dx * 0.005;
    this.elevation = Math.max(0.05, Math.min(0.8, this.elevation + dy * 0.003));
    this.lastPointer = { x: event.clientX, y: event.clientY };
  }

  _onPointerUp() {
    this.dragging = false;
    this.lastPointer = null;
  }

  dispose() {
    if (this.fallback) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this._onResize);
    this.container.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    this.scene.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach((m) => m.dispose());
      }
    });
    if (this._pulseMat) this._pulseMat.dispose();
    this.renderer.dispose();
  }
}
