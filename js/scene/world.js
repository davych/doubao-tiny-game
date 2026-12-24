// 程序化 3D 沙盘场景（Three.js，无外部模型 / 贴图，全部几何与粒子由代码生成）。
// 场景外观由五轴状态驱动：繁荣 → 建筑与植被；凝聚 → 纽带与中心纪念物；
// 稳定 → 建筑色调与抖动；韧性 → 护盾环；紧张 → 余烬粒子与氛围色温。
// 扩展：环形群落节点（体量随渗透度、双色帽表达菌株份额）、链路线段（亮度随流动强度）、
// 阶段氛围底色与雾色；字段缺失时按默认值降级，不抛错。
import * as THREE from '../../vendor/three.module.js';

const PALETTES = {
  gold: { bg: '#1c1708', fog: '#241d0c', light: '#ffe6b0' },
  green: { bg: '#0d1a12', fog: '#12241a', light: '#c8f0cf' },
  violet: { bg: '#171226', fog: '#1d1730', light: '#d9c8ff' },
  crimson: { bg: '#220f14', fog: '#2b1318', light: '#ffb0a0' },
  ash: { bg: '#171719', fog: '#1f1f22', light: '#d8d8dc' },
  neutral: { bg: '#10151f', fog: '#161d29', light: '#e8eef7' },
};

// 阶段氛围：底色 / 雾色 / 灯光倾向；结局调色板仍会在此基础上覆盖。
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

const BUILDING_SLOTS = [
  [-2.6, -1.4], [-1.2, -2.4], [0.4, -2.6], [2.0, -1.8],
  [2.6, -0.2], [1.8, 1.4], [0.2, 2.2], [-1.6, 2.0],
  [-2.8, 0.6], [-0.6, 0.4], [1.0, 0.2], [-2.0, -0.4],
];

const NODE_RING_RADIUS = 4.9;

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
    this.scene.fog = new THREE.Fog(PALETTES.neutral.fog, 14, 34);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    this.azimuth = 0.6;
    this.elevation = 0.34;
    this.radius = 17;

    this._initLights();
    this._initIsland();
    this._initCity();
    this._initNetwork();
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
  }

  _initIsland() {
    this.island = new THREE.Group();
    this.scene.add(this.island);

    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(7, 5.4, 1.4, 48),
      new THREE.MeshStandardMaterial({ color: '#46533f', roughness: 0.95 }),
    );
    base.position.y = -0.7;
    base.receiveShadow = true;
    this.island.add(base);

    const top = new THREE.Mesh(
      new THREE.CircleGeometry(7, 48),
      new THREE.MeshStandardMaterial({ color: '#6b7d5a', roughness: 0.9 }),
    );
    top.rotation.x = -Math.PI / 2;
    top.position.y = 0.01;
    top.receiveShadow = true;
    this.island.add(top);

    const water = new THREE.Mesh(
      new THREE.RingGeometry(7.2, 10.6, 64),
      new THREE.MeshStandardMaterial({ color: '#22364a', roughness: 0.35, metalness: 0.25 }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.02;
    this.island.add(water);

    // 外围低多边形丘陵
    const hillMat = new THREE.MeshStandardMaterial({ color: '#55665a', roughness: 1 });
    for (let i = 0; i < 7; i += 1) {
      const angle = (i / 7) * Math.PI * 2;
      const h = 1.1 + (i % 3) * 0.5;
      const hill = new THREE.Mesh(new THREE.ConeGeometry(1.1, h, 7), hillMat);
      hill.position.set(Math.cos(angle) * 5.7, h / 2 - 0.1, Math.sin(angle) * 5.7);
      hill.castShadow = true;
      this.island.add(hill);
    }
  }

  _initCity() {
    this.city = new THREE.Group();
    this.island.add(this.city);

    this.buildings = [];
    const unstable = new THREE.Color('#8a7f7a');
    const stable = new THREE.Color('#c9b48a');
    for (let i = 0; i < BUILDING_SLOTS.length; i += 1) {
      const [x, z] = BUILDING_SLOTS[i];
      const mat = new THREE.MeshStandardMaterial({
        color: stable.clone(),
        roughness: 0.8,
        emissive: '#1a1408',
        emissiveIntensity: 0.2,
      });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1, 0.9), mat);
      body.position.set(x, 0.5, z);
      body.castShadow = true;
      body.receiveShadow = true;
      this.city.add(body);
      this.buildings.push({ mesh: body, mat, unstable, stable, x, z });
    }

    // 中心纪念物：凝聚度驱动体量与辉光
    this.monument = new THREE.Group();
    const monoMat = new THREE.MeshStandardMaterial({
      color: '#d8c9a6',
      roughness: 0.55,
      emissive: '#7bd88f',
      emissiveIntensity: 0.4,
    });
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 0.4, 12), monoMat);
    plinth.position.y = 0.2;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.34, 1.6, 10), monoMat);
    column.position.y = 1.2;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.7, 10), monoMat);
    cap.position.y = 2.35;
    this.monument.add(plinth, column, cap);
    this.monument.position.set(0, 0, 0);
    this.city.add(this.monument);
    this.monoMat = monoMat;

    // 建筑之间的纽带线（凝聚度）
    const linkPositions = [];
    for (let i = 0; i < BUILDING_SLOTS.length - 1; i += 1) {
      const [x1, z1] = BUILDING_SLOTS[i];
      const [x2, z2] = BUILDING_SLOTS[i + 1];
      linkPositions.push(x1, 1.1, z1, x2, 1.1, z2);
    }
    const linkGeo = new THREE.BufferGeometry();
    linkGeo.setAttribute('position', new THREE.Float32BufferAttribute(linkPositions, 3));
    this.linkMat = new THREE.LineBasicMaterial({ color: '#7bd88f', transparent: true, opacity: 0.6 });
    this.links = new THREE.LineSegments(linkGeo, this.linkMat);
    this.city.add(this.links);

    // 韧性护盾环
    this.shield = new THREE.Mesh(
      new THREE.TorusGeometry(7.7, 0.05, 8, 72),
      new THREE.MeshBasicMaterial({ color: '#b48cf2', transparent: true, opacity: 0.3, side: THREE.DoubleSide }),
    );
    this.shield.rotation.x = Math.PI / 2;
    this.shield.position.y = 1.6;
    this.scene.add(this.shield);

    // 植被：繁荣 / 凝聚驱动可见数量
    this.trees = [];
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#6b4f35', roughness: 1 });
    const leafMat = new THREE.MeshStandardMaterial({ color: '#4f8a5e', roughness: 1 });
    for (let i = 0; i < 10; i += 1) {
      const angle = (i / 10) * Math.PI * 2 + 0.3;
      const radius = 4.4 + (i % 2) * 0.8;
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.5, 6), trunkMat);
      trunk.position.y = 0.25;
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.8, 7), leafMat);
      leaf.position.y = 0.85;
      tree.add(trunk, leaf);
      tree.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      this.island.add(tree);
      this.trees.push(tree);
    }
  }

  /** 环形群落节点 + 链路线段；与城市建筑分层摆放，避免穿插。 */
  _initNetwork() {
    this.network = new THREE.Group();
    this.island.add(this.network);

    this.nodeMarkers = [];
    const bodyLow = new THREE.Color('#3d4a5e');
    const bodyHigh = new THREE.Color('#f5a851');

    for (let i = 0; i < 6; i += 1) {
      const angle = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const x = Math.cos(angle) * NODE_RING_RADIUS;
      const z = Math.sin(angle) * NODE_RING_RADIUS;

      const group = new THREE.Group();
      group.position.set(x, 0, z);

      const bodyMat = new THREE.MeshStandardMaterial({
        color: bodyLow.clone(),
        roughness: 0.6,
        emissive: '#1a1408',
        emissiveIntensity: 0.25,
      });
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.34, 18, 14), bodyMat);
      body.position.y = 0.85;
      body.castShadow = true;
      group.add(body);

      // 菌株份额双色帽：下层株 0，上层株 1；单株时仅显示下层。
      const capGroup = new THREE.Group();
      capGroup.position.y = 1.32;
      const cap0Mat = new THREE.MeshStandardMaterial({ color: STRAIN_COLORS[0], roughness: 0.55 });
      const cap1Mat = new THREE.MeshStandardMaterial({ color: STRAIN_COLORS[1], roughness: 0.55 });
      const cap0 = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.1, 12), cap0Mat);
      const cap1 = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.1, 12), cap1Mat);
      cap1.position.y = 0.1;
      capGroup.add(cap0, cap1);
      group.add(capGroup);

      this.network.add(group);
      this.nodeMarkers.push({ group, body, bodyMat, bodyLow, bodyHigh, cap0, cap1, cap0Mat, cap1Mat, x, z });
    }

    // 链路：每条独立 Line，便于按 flow 调透明度与颜色。
    this.linkLines = [];
  }

  _buildLinkLines(links) {
    // 清理旧线段
    for (const entry of this.linkLines) {
      this.network.remove(entry.line);
      entry.line.geometry.dispose();
      entry.line.material.dispose();
    }
    this.linkLines = [];

    const nodeByIndex = this.nodeMarkers;
    const nodePos = (nodeId) => {
      const idx = this._nodeIndexById?.(nodeId);
      return idx === undefined ? null : nodeByIndex[idx];
    };

    for (const link of links ?? []) {
      const a = nodePos(link.from);
      const b = nodePos(link.to);
      if (!a || !b) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([
        a.x, 0.95, a.z,
        b.x, 0.95, b.z,
      ], 3));
      const mat = new THREE.LineBasicMaterial({
        color: LINK_ACTIVE_COLOR, transparent: true, opacity: 0.4,
      });
      const line = new THREE.Line(geo, mat);
      this.network.add(line);
      this.linkLines.push({ line, mat, from: link.from, to: link.to });
    }
  }

  _nodeIndexById(nodeId) {
    // 节点顺序与 state.nodes 数组顺序一致；id 兜底按位置索引。
    if (!this._idToIndex) this._idToIndex = new Map();
    if (this._idToIndex.has(nodeId)) return this._idToIndex.get(nodeId);
    return undefined;
  }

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
    this.dust = this._makePoints(260, '#cfd8e6', 0.05, 0.5);
    this.embers = this._makePoints(140, '#ff8a5c', 0.09, 0);
    this.motes = this._makePoints(120, '#a8e6a1', 0.07, 0);
  }

  /**
   * @param {object} state 引擎状态；新增 traits / nodes / links / phase / lineage 字段缺失时按默认值降级，不崩溃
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

    // 节点：渗透度 + 菌株份额
    const nodes = Array.isArray(s.nodes) ? s.nodes : [];
    const strains = Array.isArray(lineage?.strains) ? lineage.strains : [];
    this._idToIndex = new Map(nodes.map((n, i) => [n.id, i]));
    this.target.nodes = nodes.map((node, i) => {
      const penetration = safeNumber(node.penetration, 20) / 100;
      const shares = strains.map((strain) => safeNumber(strain.shares?.[node.id], 0) / 100);
      return { index: i, penetration, share0: shares[0] ?? 1, share1: shares[1] ?? 0 };
    });

    // 链路：激活状态与流动强度
    const links = Array.isArray(s.links) ? s.links : [];
    this.target.links = links.map((link) => ({
      active: !!link.active,
      flow: safeNumber(link.flow, 0) / 100,
    }));

    // 链路几何仅在端点集合变化时重建；状态更新只改材质。
    const linkKey = links.map((l) => `${l.from}:${l.to}`).join('|');
    if (linkKey !== this._linkKey) {
      this._linkKey = linkKey;
      this._buildLinkLines(links);
    }
  }

  _applyState(dt) {
    const k = 1 - Math.exp(-dt * 3.2);
    for (const key of ['p', 'c', 's', 'r', 't', 're', 'spread', 'phase']) {
      this.current[key] += (this.target[key] - this.current[key]) * k;
    }
    const { p, c, s, r, t, re } = this.current;

    // 建筑：数量与体量随繁荣；色调随稳定
    const visibleCount = Math.round(4 + p * (this.buildings.length - 4));
    this.buildings.forEach((building, i) => {
      building.mesh.visible = i < visibleCount;
      building.mesh.scale.y = 0.6 + p * 0.7;
      building.mat.color.lerpColors(building.unstable, building.stable, s);
    });

    // 纪念物与纽带（纽带亮度同时受凝聚与扩散度影响）
    this.monument.scale.setScalar(0.6 + c * 0.8);
    this.monoMat.emissiveIntensity = 0.25 + c * 0.9;
    const linkOpacity = c * 0.75 + re * 0.25;
    this.linkMat.opacity = linkOpacity;
    this.links.visible = linkOpacity > 0.05;

    // 护盾环
    this.shield.material.opacity = r * 0.5;
    this.shield.visible = this.shield.material.opacity > 0.05;
    this.shield.rotation.z += dt * 0.25;

    // 植被
    const treeCount = Math.round(3 + (p * 0.5 + c * 0.5) * (this.trees.length - 3));
    this.trees.forEach((tree, i) => { tree.visible = i < treeCount; });

    // 节点网络：体量 / 颜色随渗透度；双色帽表达份额
    this._applyNodes(k);
    this._applyLinks(k);

    // 粒子氛围
    this.embers.material.opacity = t * 0.9;
    this.embers.visible = this.embers.material.opacity > 0.05;
    this.motes.material.opacity = p * 0.7;
    this.motes.visible = this.motes.material.opacity > 0.05;

    // 色温与雾：阶段氛围为基底，紧张度推向暗红，再叠加结局调色板
    const phaseAtmos = PHASE_ATMOS[this.target.phase] ?? PHASE_ATMOS.latent;
    const palette = PALETTES[this.target.palette] ?? PALETTES.neutral;
    const baseBg = new THREE.Color(palette.bg);
    const baseFog = new THREE.Color(palette.fog);
    if (!this.target.palette || this.target.palette === 'neutral') {
      baseBg.lerp(new THREE.Color(phaseAtmos.bg), 0.65);
      baseFog.lerp(new THREE.Color(phaseAtmos.fog), 0.65);
    }
    this.paletteColor.lerp(baseBg, k);
    this.fogColor.lerp(baseFog, k);
    const tensionTint = new THREE.Color('#2a1418');
    const bg = this.paletteColor.clone().lerp(tensionTint, t * 0.35);
    const fog = this.fogColor.clone().lerp(tensionTint, t * 0.35);
    this.scene.background.copy(bg);
    this.scene.fog.color.copy(fog);
    this.sun.color.lerp(new THREE.Color('#ff9a7a'), t * 0.6);

    // 不稳定时的轻微抖动
    this.shake = (1 - s) * 0.12;
  }

  _applyNodes(k) {
    const targetNodes = this.target.nodes ?? [];
    this.nodeMarkers.forEach((marker, i) => {
      const target = targetNodes[i];
      const current = this.current.nodes[i] ?? { penetration: 0.2, share0: 1, share1: 0 };
      if (target) {
        current.penetration += (target.penetration - current.penetration) * k;
        current.share0 += (target.share0 - current.share0) * k;
        current.share1 += (target.share1 - current.share1) * k;
      }
      this.current.nodes[i] = current;

      const pen = current.penetration;
      const scale = 0.7 + pen * 0.7;
      marker.body.scale.setScalar(scale);
      marker.bodyMat.color.lerpColors(marker.bodyLow, marker.bodyHigh, pen);

      const share0 = Math.max(0, Math.min(1, current.share0));
      const share1 = Math.max(0, Math.min(1, current.share1));
      marker.cap0.scale.y = Math.max(0.05, share0);
      marker.cap1.scale.y = Math.max(0.05, share1);
      marker.cap1.visible = share1 > 0.03;
      marker.cap0.visible = share0 > 0.03;
    });
  }

  _applyLinks(k) {
    const targetLinks = this.target.links ?? [];
    this.linkLines.forEach((entry, i) => {
      const target = targetLinks[i];
      const current = this.current.links[i] ?? { active: false, flow: 0 };
      if (target) {
        current.flow += (target.flow - current.flow) * k;
        current.active = target.active;
      }
      this.current.links[i] = current;

      const flow = current.flow;
      const opacity = current.active ? 0.18 + flow * 0.72 : 0.1;
      entry.mat.opacity = opacity;
      entry.mat.color.set(current.active ? LINK_ACTIVE_COLOR : LINK_IDLE_COLOR);
      entry.line.visible = opacity > 0.04;
    });
  }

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
    this.dust.rotation.y += dt * (0.05 + this.current.re * 0.08 + (this.current.spread ?? 0) * 0.06);
    this.motes.rotation.y -= dt * 0.04;
    if (this.embers.visible) {
      const pos = this.embers.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 1) {
        let y = pos.getY(i) + dt * (0.6 + (i % 5) * 0.12);
        if (y > 6) y = 0;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    }
  }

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
    this.renderer.dispose();
  }
}
