// 世界地图场景层（纯 SVG / DOM，无 WebGL、无外部模型、贴图或 CDN）。
// 对外契约：构造函数接收容器，setState(state, palette, lineage) 接收引擎状态与谱系；
// 本模块只负责呈现，不包含任何模拟逻辑。
//
// 地图边界说明：画面只绘制简化大陆轮廓与经纬网格，不绘制任何国家边界、岛屿归属线或国界；
// 节点为中性区域示意定位，经纬度仅作位置参考，不对应现实疆域、领土主张或政治实体。
import { describeNode, TONE_LABELS } from './feedback.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const W = 1000;
const H = 500;

// 节点示意坐标（抽象定位，非现实疆域边界）。
const NODE_GEO = {
  n1: { lon: -102, lat: 38 },
  n2: { lon: -58, lat: -14 },
  n3: { lon: 22, lat: 6 },
  n4: { lon: 18, lat: 51 },
  n5: { lon: 108, lat: 34 },
  n6: { lon: 134, lat: -24 },
};

// 阶段氛围：海洋底色与陆地倾向；结局调色板在此基础上覆盖。
const PHASE_ATMOS = {
  latent: { bg: '#161d29', land: '#22303f' },
  spread: { bg: '#241a0e', land: '#3a2c18' },
  confrontation: { bg: '#220f14', land: '#3d1c22' },
  mature: { bg: '#0d1a12', land: '#1d3527' },
  decline: { bg: '#171719', land: '#2b2b2e' },
};

const PALETTE_BG = {
  gold: '#1c1708',
  green: '#0d1a12',
  violet: '#171226',
  crimson: '#220f14',
  ash: '#171719',
  neutral: '#10151f',
};

const TONE_COLORS = {
  calm: '#6db7f5',
  watch: '#8fa3c7',
  strain: '#ef6f6f',
  thrive: '#7bd88f',
};

const LINK_ACTIVE_COLOR = '#5ec8c9';
const LINK_IDLE_COLOR = '#5a6472';

// 简化大陆轮廓：低多边形经纬度环（[lon, lat]），仅勾勒大洲外形，不含任何国界、省界或岛屿主张。
// 投影沿用等经纬度矩形；轮廓为示意级简化，保证大洲位置与比例可辨认即可。
const CONTINENT_RINGS = [
  {
    id: 'north-america',
    points: [
      [-168, 66], [-150, 70], [-130, 71], [-105, 71], [-85, 68], [-68, 60], [-58, 52],
      [-66, 45], [-75, 38], [-81, 30], [-90, 22], [-97, 17], [-88, 13], [-80, 9],
      [-84, 15], [-92, 18], [-105, 23], [-115, 30], [-124, 39], [-128, 52], [-145, 59], [-160, 62],
    ],
  },
  {
    id: 'south-america',
    points: [
      [-79, 9], [-72, 11], [-61, 8], [-50, 2], [-42, -5], [-35, -10], [-39, -20],
      [-48, -28], [-58, -38], [-66, -52], [-72, -54], [-74, -44], [-72, -30], [-78, -18], [-80, -6],
    ],
  },
  {
    id: 'africa',
    points: [
      [-17, 15], [-10, 28], [-5, 35], [10, 37], [25, 32], [33, 30], [43, 12], [51, 10],
      [42, -12], [33, -26], [20, -35], [12, -30], [8, -15], [-5, 5], [-15, 5],
    ],
  },
  {
    id: 'europe',
    points: [
      [-10, 37], [-9, 43], [-2, 48], [5, 51], [12, 55], [18, 58], [15, 66], [24, 70],
      [30, 62], [38, 56], [30, 45], [20, 40], [10, 38], [0, 38],
    ],
  },
  {
    id: 'asia',
    points: [
      [30, 58], [45, 66], [70, 72], [100, 72], [135, 68], [160, 62], [170, 55], [155, 45],
      [140, 38], [122, 30], [110, 20], [105, 10], [96, 14], [88, 22], [80, 8], [72, 20],
      [60, 25], [52, 22], [45, 30], [35, 38], [30, 45],
    ],
  },
  {
    id: 'oceania',
    points: [
      [113, -22], [122, -17], [135, -12], [146, -18], [153, -28], [148, -38],
      [135, -35], [122, -33], [114, -30],
    ],
  },
];

function project(lon, lat) {
  return {
    x: ((lon + 180) / 360) * W,
    y: ((90 - lat) / 180) * H,
  };
}

/** 将经纬度环转换为 SVG 闭合多边形路径。 */
function ringToPath(points) {
  const pts = points.map(([lon, lat]) => project(lon, lat));
  const head = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  const rest = pts.slice(1).map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  return `${head} ${rest} Z`;
}

function finiteNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export class WorldMap {
  /** @param {HTMLElement} container 画布挂载容器 */
  constructor(container) {
    this.container = container;
    this.disposed = false;
    this.fallback = false;
    this.selectedId = null;
    this._idToGeo = new Map(Object.entries(NODE_GEO).map(([id, geo]) => [id, geo]));

    let svg = null;
    try {
      svg = document.createElementNS(SVG_NS, 'svg');
      if (!svg || typeof svg.createSVGRect !== 'function') throw new Error('SVG 不可用');
    } catch {
      svg = null;
    }

    if (!svg) {
      this.fallback = true;
      const note = document.createElement('div');
      note.className = 'scene-fallback';
      note.textContent = '当前浏览器不支持 SVG 渲染，地图场景不可用；沙盘推演与状态面板仍可正常使用。';
      container.appendChild(note);
      return;
    }

    this.svg = svg;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '简化世界地图：六个区域节点及其链路示意');
    svg.classList.add('world-map');

    this._buildBase();
    this.linkGroup = this._createGroup('map-links');
    this.nodeGroup = this._createGroup('map-nodes');
    svg.appendChild(this.linkGroup);
    svg.appendChild(this.nodeGroup);
    container.appendChild(svg);

    // 节点详情浮层（HTML 覆盖在 SVG 之上，展示选中节点的字段与完整反馈）。
    this.detail = document.createElement('div');
    this.detail.className = 'map-detail';
    this.detail.setAttribute('aria-live', 'polite');
    container.appendChild(this.detail);

    this.legend = document.createElement('div');
    this.legend.className = 'map-legend';
    this.legend.innerHTML = [
      '<span class="legend-item"><span class="legend-swatch core"></span>节点体量 · 渗透度</span>',
      '<span class="legend-item"><span class="legend-swatch ring"></span>外环 · 阻力</span>',
      '<span class="legend-item"><span class="legend-swatch link"></span>链路 · 流动强度</span>',
      ...Object.entries(TONE_LABELS).map(
        ([tone, label]) =>
          `<span class="legend-item"><span class="legend-swatch tone" style="background:${TONE_COLORS[tone]}"></span>${label}</span>`,
      ),
    ].join('');
    container.appendChild(this.legend);

    this._linkKey = '';
    this._nodeKey = '';
    this.target = { nodes: [], links: [], strains: [], phase: 'latent', palette: 'neutral' };

    this._onNodeClick = (event) => {
      const group = event.target.closest('.map-node');
      if (!group) return;
      this.selectedId = group.dataset.nodeId;
      this._renderDetail();
      this._refreshSelection();
    };
    this.nodeGroup.addEventListener('click', this._onNodeClick);

    this._onResize = () => this._refreshSize();
    window.addEventListener('resize', this._onResize);
  }

  _createGroup(cls) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.classList.add(cls);
    return g;
  }

  _buildBase() {
    this.ocean = document.createElementNS(SVG_NS, 'rect');
    this.ocean.setAttribute('x', 0);
    this.ocean.setAttribute('y', 0);
    this.ocean.setAttribute('width', W);
    this.ocean.setAttribute('height', H);
    this.ocean.classList.add('map-ocean');
    this.svg.appendChild(this.ocean);

    // 经纬网格（每 30° 一条），仅作定位参考，不构成国界。
    const grid = this._createGroup('map-grid');
    for (let lon = -150; lon <= 150; lon += 30) {
      const p = project(lon, 0);
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', p.x);
      line.setAttribute('x2', p.x);
      line.setAttribute('y1', 0);
      line.setAttribute('y2', H);
      line.classList.add('grid-line');
      grid.appendChild(line);
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const p = project(0, lat);
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', 0);
      line.setAttribute('x2', W);
      line.setAttribute('y1', p.y);
      line.setAttribute('y2', p.y);
      line.classList.add('grid-line');
      grid.appendChild(line);
    }
    this.svg.appendChild(grid);

    this.landGroup = this._createGroup('map-land');
    for (const continent of CONTINENT_RINGS) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', ringToPath(continent.points));
      path.setAttribute('data-continent', continent.id);
      path.classList.add('land-mass');
      this.landGroup.appendChild(path);
    }
    this.svg.appendChild(this.landGroup);
  }

  /**
   * 对外契约：接收引擎状态、结局调色板与谱系。字段缺失时按默认值降级，不抛错。
   * @param {object} state 引擎状态
   * @param {string} [palette] 结局调色板 id
   * @param {object} [lineage] 谱系（菌株份额）
   */
  setState(state, palette, lineage) {
    if (this.fallback || this.disposed) return;
    const s = state ?? {};
    const strains = Array.isArray(lineage?.strains) ? lineage.strains : [];

    this.target.nodes = (Array.isArray(s.nodes) ? s.nodes : []).map((node) => ({
      id: node.id,
      label: node.label ?? node.id ?? '节点',
      penetration: finiteNumber(node.penetration, 20),
      openness: finiteNumber(node.openness, 50),
      resistance: finiteNumber(node.resistance, 40),
    }));
    this.target.links = (Array.isArray(s.links) ? s.links : []).map((link) => ({
      from: link.from,
      to: link.to,
      active: !!link.active,
      flow: finiteNumber(link.flow, 0),
    }));
    this.target.strains = strains;
    this.target.phase = s.phase ?? 'latent';
    if (palette) this.target.palette = palette;

    if (!this.selectedId || !this.target.nodes.some((n) => n.id === this.selectedId)) {
      this.selectedId = this.target.nodes[0]?.id ?? null;
    }

    this._renderAtmosphere();
    this._renderLinks();
    this._renderNodes();
    this._renderDetail();
    this._refreshSelection();
  }

  _renderAtmosphere() {
    const phaseAtmos = PHASE_ATMOS[this.target.phase] ?? PHASE_ATMOS.latent;
    const paletteBg = PALETTE_BG[this.target.palette] ?? null;
    this.ocean.setAttribute('fill', paletteBg ?? phaseAtmos.bg);
    const landColor = phaseAtmos.land;
    this.landGroup.querySelectorAll('.land-mass').forEach((mass) => mass.setAttribute('fill', landColor));
  }

  _geoOf(nodeId) {
    return this._idToGeo.get(nodeId) ?? null;
  }

  _renderLinks() {
    const linkKey = this.target.links.map((l) => `${l.from}:${l.to}`).join('|');
    if (linkKey === this._linkKey) {
      // 几何不变，只更新样式。
      this._styleLinks();
      return;
    }
    this._linkKey = linkKey;
    this.linkGroup.innerHTML = '';

    const posOf = (nodeId) => {
      const geo = this._geoOf(nodeId);
      return geo ? project(geo.lon, geo.lat) : null;
    };

    for (const link of this.target.links) {
      const a = posOf(link.from);
      const b = posOf(link.to);
      if (!a || !b) continue;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const bow = 14;
      const cx = mx + (-dy / len) * bow;
      const cy = my + (dx / len) * bow;

      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
      path.classList.add('map-link');
      path.dataset.from = link.from;
      path.dataset.to = link.to;
      this.linkGroup.appendChild(path);
    }
    this._styleLinks();
  }

  _styleLinks() {
    const paths = this.linkGroup.querySelectorAll('.map-link');
    paths.forEach((path, i) => {
      const link = this.target.links[i];
      if (!link) return;
      const flow = Math.min(100, Math.max(0, link.flow)) / 100;
      path.setAttribute('stroke', link.active ? LINK_ACTIVE_COLOR : LINK_IDLE_COLOR);
      path.setAttribute('stroke-opacity', link.active ? (0.2 + flow * 0.7) : 0.14);
      path.setAttribute('stroke-width', link.active ? 2.4 : 1.4);
    });
  }

  _renderNodes() {
    const nodeKey = this.target.nodes.map((n) => n.id).join('|');
    if (nodeKey === this._nodeKey) {
      this._styleNodes();
      return;
    }
    this._nodeKey = nodeKey;
    this.nodeGroup.innerHTML = '';

    for (const node of this.target.nodes) {
      const geo = this._geoOf(node.id);
      if (!geo) continue;
      const pos = project(geo.lon, geo.lat);

      const group = document.createElementNS(SVG_NS, 'g');
      group.classList.add('map-node');
      group.dataset.nodeId = node.id;
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', `${node.label} 节点反馈`);
      group.setAttribute('transform', `translate(${pos.x.toFixed(1)} ${pos.y.toFixed(1)})`);

      const ring = document.createElementNS(SVG_NS, 'circle');
      ring.classList.add('node-ring');
      const core = document.createElementNS(SVG_NS, 'circle');
      core.classList.add('node-core');
      const shareDot = document.createElementNS(SVG_NS, 'circle');
      shareDot.classList.add('node-share');
      const label = document.createElementNS(SVG_NS, 'text');
      label.classList.add('node-label');
      label.setAttribute('y', '-22');
      const feedback = document.createElementNS(SVG_NS, 'text');
      feedback.classList.add('node-feedback');
      feedback.setAttribute('y', '30');

      group.append(ring, core, shareDot, label, feedback);
      this.nodeGroup.appendChild(group);
    }
    this._styleNodes();
  }

  _nodeFeedback(node) {
    return describeNode(node, { strains: this.target.strains, phase: this.target.phase });
  }

  _styleNodes() {
    const groups = this.nodeGroup.querySelectorAll('.map-node');
    groups.forEach((group) => {
      const node = this.target.nodes.find((n) => n.id === group.dataset.nodeId);
      if (!node) return;
      const feedback = this._nodeFeedback(node);
      const ring = group.querySelector('.node-ring');
      const core = group.querySelector('.node-core');
      const shareDot = group.querySelector('.node-share');
      const label = group.querySelector('.node-label');
      const caption = group.querySelector('.node-feedback');

      const penetration = node.penetration / 100;
      const openness = node.openness / 100;
      const resistance = node.resistance / 100;

      const coreR = 7 + penetration * 9;
      const ringR = 11 + resistance * 7;
      ring.setAttribute('r', ringR.toFixed(1));
      ring.setAttribute('stroke', TONE_COLORS[feedback.tone]);
      core.setAttribute('r', coreR.toFixed(1));
      core.setAttribute('fill', TONE_COLORS[feedback.tone]);
      core.setAttribute('fill-opacity', (0.55 + penetration * 0.45).toFixed(2));

      // 第二谱系份额指示点：份额极低时隐藏。
      const shares = this.target.strains.map((strain) => finiteNumber(strain.shares?.[node.id], 0));
      const share1 = (shares[1] ?? 0) / 100;
      if (share1 > 0.03) {
        shareDot.setAttribute('cx', (coreR + 3).toFixed(1));
        shareDot.setAttribute('cy', (-(coreR + 3)).toFixed(1));
        shareDot.setAttribute('r', (3 + share1 * 3).toFixed(1));
        shareDot.style.display = '';
      } else {
        shareDot.style.display = 'none';
      }

      label.textContent = node.label;

      // 反馈文案按分号拆行，最多两行；完整文案放入 title 与详情浮层。
      const clauses = feedback.text.split('；');
      const line1 = truncate(clauses[0] ?? '', 22);
      const line2 = truncate(clauses.slice(1).join('；'), 22);
      caption.innerHTML = '';
      const t1 = document.createElementNS(SVG_NS, 'tspan');
      t1.setAttribute('x', 0);
      t1.setAttribute('dy', '0');
      t1.textContent = line1;
      caption.appendChild(t1);
      if (line2) {
        const t2 = document.createElementNS(SVG_NS, 'tspan');
        t2.setAttribute('x', 0);
        t2.setAttribute('dy', '12');
        t2.textContent = line2;
        caption.appendChild(t2);
      }

      group.dataset.tone = feedback.tone;
      group.dataset.feedback = feedback.text;

      const title = group.querySelector('title');
      if (!title) {
        const titleEl = document.createElementNS(SVG_NS, 'title');
        group.appendChild(titleEl);
      }
      group.querySelector('title').textContent = `${node.label}：${feedback.text}`;
    });
  }

  _refreshSelection() {
    const groups = this.nodeGroup.querySelectorAll('.map-node');
    groups.forEach((group) => {
      group.classList.toggle('selected', group.dataset.nodeId === this.selectedId);
    });
  }

  _renderDetail() {
    if (this.fallback || !this.detail) return;
    const node = this.target.nodes.find((n) => n.id === this.selectedId);
    if (!node) {
      this.detail.innerHTML = '';
      return;
    }
    const feedback = this._nodeFeedback(node);
    const fieldRows = ['penetration', 'openness', 'resistance']
      .map((field) => {
        const labels = { penetration: '渗透', openness: '开放', resistance: '阻力' };
        const value = feedback.fields[field];
        return `
          <div class="detail-field">
            <span class="detail-label">${labels[field]}</span>
            <div class="bar mini"><div class="bar-fill" style="width:${value}%"></div></div>
            <span class="detail-value">${value}</span>
          </div>`;
      })
      .join('');

    this.detail.innerHTML = `
      <div class="detail-head">
        <span class="detail-title">${node.label}</span>
        <span class="detail-tone" style="color:${TONE_COLORS[feedback.tone]}">${TONE_LABELS[feedback.tone]}</span>
      </div>
      <div class="detail-fields">${fieldRows}</div>
      <p class="detail-feedback">${feedback.text}</p>`;
  }

  _refreshSize() {
    // viewBox 自适应缩放，无需主动设置像素尺寸；保留钩子供后续扩展。
  }

  dispose() {
    this.disposed = true;
    if (this.fallback) return;
    window.removeEventListener('resize', this._onResize);
    this.nodeGroup.removeEventListener('click', this._onNodeClick);
    this.container.innerHTML = '';
  }
}
