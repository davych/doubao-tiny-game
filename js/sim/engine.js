// 文明走向沙盘 —— 模拟引擎
// 纯逻辑模块：状态推进、权重抽卡、扩散度权衡、条件事件抽取、谱系分裂、链路流动、
// 份额竞争、阶段判定、轨迹标记与结局判定；不依赖 DOM 与渲染层。
// 所有数值钳制在 0–100，同一 seed 下完整快照可复算复现。

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

/** 结局可引用的轨迹标记 id（确定性由状态与历史推出，不引入额外 rng） */
export const KNOWN_MARKERS = [
  'spreadDominant',
  'highPressureSplit',
  'resilientPersist',
  'stagnant',
  'peak',
  'split',
  'confrontationPressure',
  'matureSteady',
  'declining',
  'routeSpecialist',
  'broadReach',
];

function matchRange(value, range) {
  if (range.min !== undefined && value < range.min) return false;
  if (range.max !== undefined && value > range.max) return false;
  return true;
}

function matchCondition(state, condition) {
  for (const [axis, range] of Object.entries(condition ?? {})) {
    const value = state[axis];
    if (value === undefined) return false;
    if (!matchRange(value, range)) return false;
  }
  return true;
}

export class CivEngine {
  /**
   * @param {object} config
   * @param {object} config.axes      axes.json 内容（五轴 + traits + nodes + links + phases + routes）
   * @param {object} config.decisions decisions.json 内容
   * @param {object} config.rules      rules.json 内容
   * @param {object} config.endings    endings.json 内容
   * @param {object} [config.events]   events.json 内容（条件事件层）
   * @param {number} [seed]            随机种子，便于复算
   */
  constructor(config, seed) {
    this.axesCfg = config.axes;
    this.decisions = config.decisions.decisions;
    this.rules = config.rules.rules;
    this.endings = config.endings.endings;
    this.events = config.events?.events ?? [];

    this.traitMeta = this.axesCfg.traits ?? [];
    this.traitIds = new Set(this.traitMeta.map((t) => t.id));
    this.nodeMeta = this.axesCfg.nodes ?? [];
    this.nodeIds = new Set(this.nodeMeta.map((n) => n.id));
    this.axisIds = new Set(this.axesCfg.axes.map((a) => a.id));
    this.linkEdges = this.axesCfg.links ?? [];
    this.phaseMeta = this.axesCfg.phases ?? [];
    this.routeIds = new Set(Object.keys(this.axesCfg.routeModifiers ?? {}));

    this.reset(seed ?? (Date.now() % 2147483647));
  }

  reset(seed) {
    this.rng = mulberry32(seed >>> 0);
    this.seed = seed >>> 0;
    this.turn = 1;
    this.state = {};

    for (const axis of this.axesCfg.axes) {
      this.state[axis.id] = this.axesCfg.bounds.start;
    }

    const reachCfg = this.axesCfg.reach ?? { start: 30, min: 0, max: 100, spreadBoost: 0.3, regression: 0.1 };
    this.reachCfg = reachCfg;
    this.state.reach = clamp(reachCfg.start, reachCfg.min, reachCfg.max);

    // 四项抽象特质
    this.state.traits = {};
    for (const t of this.traitMeta) {
      this.state.traits[t.id] = clamp(t.start ?? 30, t.min ?? 0, t.max ?? 100);
    }

    // 六个抽象群落节点
    this.state.nodes = this.nodeMeta.map((n) => ({
      id: n.id,
      label: n.label,
      penetration: clamp(n.start?.penetration ?? 20, 0, 100),
      openness: clamp(n.start?.openness ?? 50, 0, 100),
      resistance: clamp(n.start?.resistance ?? 40, 0, 100),
    }));

    // 链路：激活状态与流动强度由引擎计算，配置仅声明端点
    this.state.links = this.linkEdges.map((edge) => ({
      from: edge.from,
      to: edge.to,
      active: false,
      flow: 0,
    }));

    // 阶段（settle 结束后由确定性状态推出；初始为 latent）
    this.state.phase = 'latent';

    // 谱系 / 菌株：初始 1 株，份额初始等于节点初始渗透度
    const initialTraits = { ...this.state.traits };
    const initialShares = {};
    for (const node of this.state.nodes) {
      initialShares[node.id] = clamp(node.penetration, 0, 100);
    }
    this.lineage = {
      strains: [
        {
          id: 'strain_1',
          label: '初代谱系',
          parentId: null,
          bornTurn: 1,
          traits: { ...initialTraits },
          modifiers: {},
          shares: initialShares,
        },
      ],
      current: 0,
    };

    // 路线长期倾向：选择某条路线后累积留存，不随回合偏置清空；驱动事件池倾向与结局条件。
    this.state.routeAffinity = {};
    for (const rid of this.routeIds) this.state.routeAffinity[rid] = 0;
    // 持续节点压力：路线选择留下的累计节点偏置，每回合按衰减系数回落。
    this.state.routePressure = { penetration: 0, openness: 0, resistance: 0 };
    // 上一轮决策的路线轨迹（供界面展示“选择—节点变化—后续事件”的因果线索，纯确定性记录）。
    this.state.routeTrail = null;

    this.history = [];
    this.remainingDecisions = [...this.decisions];
    this.log = [];
    this.ending = null;
    this.endingMarkers = [];
    this.pendingEvents = [];
    this.currentBias = { tags: {}, rules: {}, categories: {}, route: null, nodePressure: {} };
  }

  get totalTurns() {
    return this.axesCfg.turns;
  }

  get phase() {
    return this.state.phase;
  }

  getPhase() {
    return this.state.phase;
  }

  availableDecisions() {
    return [...this.remainingDecisions];
  }

  currentStrain() {
    return this.lineage.strains[this.lineage.current] ?? null;
  }

  _nodeById(id) {
    return (this.state.nodes ?? []).find((n) => n.id === id) ?? null;
  }

  /** 应用一张决策卡：路线修正为主（特质 / 节点压力 / 事件类别偏置），直接轴效果退为次要手段 */
  applyDecision(decisionId) {
    const decision = this.remainingDecisions.find((d) => d.id === decisionId);
    if (!decision) throw new Error(`决策卡不存在或已用尽: ${decisionId}`);
    this.remainingDecisions = this.remainingDecisions.filter((d) => d.id !== decisionId);

    const route = decision.route ?? null;
    const routeMod = (this.axesCfg.routeModifiers ?? {})[route] ?? {};

    // 路线：特质增减为主渠道
    this.applyTraits(routeMod.traitDeltas);
    // 路线：本轮节点压力偏向
    this.applyNodePressure(routeMod.nodePressure);
    // 直接轴效果（次要手段，保留向后兼容）
    this.applyEffects(decision.effects);
    this.applyReach(decision.reach ?? 0);
    this.applyTraits(decision.traitEffects);

    this.currentBias.route = route;
    this.currentBias.tags = { ...(decision.bias?.tags ?? {}) };
    this.currentBias.rules = { ...(decision.bias?.rules ?? {}) };
    this.currentBias.categories = { ...(routeMod.categoryBias ?? {}), ...(decision.bias?.categories ?? {}) };
    this.currentBias.nodePressure = { ...(routeMod.nodePressure ?? {}) };

    // 长期后果：路线倾向留存累积；节点压力累计进入持久压力层，逐回合衰减作用于节点。
    const legacyCfg = this.axesCfg.legacy ?? {};
    const gain = legacyCfg.affinityGain ?? 1;
    if (route) {
      this.state.routeAffinity[route] = (this.state.routeAffinity[route] ?? 0) + gain;
    }
    for (const [field, delta] of Object.entries(routeMod.nodePressure ?? {})) {
      if (!['penetration', 'openness', 'resistance'].includes(field)) continue;
      this.state.routePressure[field] = clamp((this.state.routePressure[field] ?? 0) + delta, -30, 30);
    }
    this.state.routeTrail = {
      route,
      turn: this.turn,
      decisionId: decision.id,
      title: decision.title,
    };

    const record = {
      type: 'decision',
      turn: this.turn,
      id: decision.id,
      title: decision.title,
      flavor: decision.flavor,
      route,
      effects: { ...decision.effects },
      traitEffects: { ...(decision.traitEffects ?? {}) },
      routeModifiers: {
        traitDeltas: { ...(routeMod.traitDeltas ?? {}) },
        nodePressure: { ...(routeMod.nodePressure ?? {}) },
        categoryBias: { ...(routeMod.categoryBias ?? {}) },
      },
      reach: decision.reach ?? 0,
    };
    this.log.push(record);
    return record;
  }

  ruleWeight(rule) {
    const tagBias = this.currentBias.tags[rule.tag] ?? 0;
    const ruleBias = this.currentBias.rules[rule.id] ?? 0;
    return Math.max(0.5, rule.baseWeight + tagBias + ruleBias);
  }

  eventWeight(event) {
    const categoryBias = this.currentBias.categories[event.category] ?? 0;
    const tagBias = this.currentBias.tags[event.tag] ?? 0;
    // 持久路线倾向：历史选择积累的路线类别偏置持续加权事件池，强度随倾向等级封顶。
    const legacyCfg = this.axesCfg.legacy ?? {};
    const bonusPer = legacyCfg.affinityBonusPer ?? 0.5;
    let affinityBonus = 0;
    for (const [rid, count] of Object.entries(this.state.routeAffinity ?? {})) {
      const catBias = this.axesCfg.routeModifiers?.[rid]?.categoryBias ?? {};
      affinityBonus += (catBias[event.category] ?? 0) * Math.min(count, 4) * bonusPer;
    }
    return Math.max(0, event.weight + categoryBias + tagBias + affinityBonus);
  }

  /** 持久压力逐回合衰减，避免路线选择造成单向累积失控。 */
  _decayPressure() {
    const decay = clamp(this.axesCfg.legacy?.pressureDecay ?? 0.15, 0, 1);
    for (const field of Object.keys(this.state.routePressure ?? {})) {
      const value = this.state.routePressure[field] ?? 0;
      this.state.routePressure[field] = Math.round(value * (1 - decay));
    }
  }

  /** 将残留持久压力作用到全部节点，体现路线选择对节点倾向的长期影响。 */
  _applyPersistentPressure() {
    const pressure = this.state.routePressure ?? {};
    for (const node of this.state.nodes ?? []) {
      for (const field of ['penetration', 'openness', 'resistance']) {
        const delta = Math.round(pressure[field] ?? 0);
        if (delta !== 0) node[field] = clamp(node[field] + delta, 0, 100);
      }
    }
  }

  /** 扩散度对规则效果幅度的双向放大：扩散越高，收益与代价同步被放大 */
  _spreadFactor() {
    const boost = this.reachCfg.spreadBoost ?? 0.3;
    const reachRatio = clamp(this.state.reach, this.reachCfg.min, this.reachCfg.max) / 100;
    return 1 + reachRatio * boost;
  }

  _amplify(effects) {
    const factor = this._spreadFactor();
    const scaled = {};
    for (const [axis, delta] of Object.entries(effects ?? {})) {
      scaled[axis] = Math.round(delta * factor);
    }
    return scaled;
  }

  /** 加权抽取；池空或总权重 ≤0 返回 null（不崩溃） */
  _pickWeighted(pool, weightOf) {
    if (pool.length === 0) return null;
    const weights = pool.map(weightOf);
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return null;
    let roll = this.rng() * total;
    let idx = 0;
    for (; idx < pool.length; idx += 1) {
      roll -= weights[idx];
      if (roll <= 0) break;
    }
    idx = Math.min(idx, pool.length - 1);
    return pool[idx];
  }

  settle() {
    const count = this.axesCfg.rulesPerTurn;
    const pool = [...this.rules];
    const records = [];

    // 0. 到期的链式事件：重新条件过滤后进入本轮加权抽取
    const followupRecord = this._settleDueFollowups();
    if (followupRecord) records.push(followupRecord);

    // 1. 规则结算
    for (let i = 0; i < count && pool.length > 0; i += 1) {
      const rule = this._pickWeighted(pool, (r) => this.ruleWeight(r));
      if (!rule) break;
      pool.splice(pool.indexOf(rule), 1);
      const amplified = this._amplify(rule.effects);
      this.applyEffects(amplified);
      this.applyReach(rule.reach ?? 0);
      this.applyTraits(rule.traitEffects);
      this.applyNodeEffects(rule.nodeEffects);
      const record = {
        type: 'rule',
        turn: this.turn,
        id: rule.id,
        title: rule.title,
        flavor: rule.flavor,
        tag: rule.tag,
        effects: amplified,
        baseEffects: { ...rule.effects },
        traitEffects: { ...(rule.traitEffects ?? {}) },
        nodeEffects: this._cloneNodeEffects(rule.nodeEffects),
        reach: rule.reach ?? 0,
        amplified: this._spreadFactor() > 1.05,
      };
      this.log.push(record);
      records.push(record);
    }

    // 2. 节点传播阶段推进（含链路渗透流动；路线持久压力衰减后作用于节点）
    this._propagateNodes();
    this._decayPressure();
    this._applyPersistentPressure();
    this._computeLinks();
    this._propagateLinks();

    // 3. 扩散度向中段回归，避免单向累积失控
    const regression = this.reachCfg.regression ?? 0.1;
    this.state.reach = clamp(
      this.state.reach + (50 - this.state.reach) * regression,
      this.reachCfg.min,
      this.reachCfg.max,
    );

    // 4. 条件过滤后的事件抽取
    const event = this._rollEvent();
    if (event) records.push(event);

    // 5. 谱系分裂判定
    const split = this._checkSplit();
    if (split) records.push(split);

    // 6. 菌株份额轻度竞争
    this._competeShares();

    // 7. 阶段判定（确定性，不引入额外随机数）
    this.state.phase = this._computePhase();

    // 8. 写入本回合历史快照
    this._recordHistory(records.filter((r) => r.type === 'event'));

    // 9. 清空本轮偏置
    this.currentBias = { tags: {}, rules: {}, categories: {}, route: null, nodePressure: {} };
    return records;
  }

  /** 节点传播：渗透度受 spread × openness 加成、resistance 抵消；开放度向 50 回归；阻力受 severity 轻微抬升 */
  _propagateNodes() {
    const traits = this.state.traits ?? {};
    const spread = traits.spread ?? 0;
    const severity = traits.severity ?? 0;
    for (const node of this.state.nodes ?? []) {
      const spreadBoost = Math.round((spread / 100) * (node.openness / 100) * 5);
      const resistOffset = Math.round((node.resistance / 100) * 3);
      node.penetration = clamp(node.penetration + spreadBoost - resistOffset, 0, 100);
      node.openness = clamp(Math.round(node.openness + (50 - node.openness) * 0.08), 0, 100);
      node.resistance = clamp(node.resistance + Math.round((severity / 100) * 2), 0, 100);
    }
  }

  /** 链路流动强度：两端渗透度差 × 平均开放度 × 传播性，钳制 0–100；达到阈值视为激活 */
  _computeLinks() {
    const linkCfg = this.axesCfg.linkFlow ?? { coefficient: 0.08, activeThreshold: 30 };
    const spread = this.state.traits?.spread ?? 0;
    for (const link of this.state.links ?? []) {
      const a = this._nodeById(link.from);
      const b = this._nodeById(link.to);
      if (!a || !b) {
        link.active = false;
        link.flow = 0;
        continue;
      }
      const gap = Math.abs(a.penetration - b.penetration);
      const opennessAvg = (a.openness + b.openness) / 2;
      const flow = clamp(Math.round((gap * opennessAvg) / 100 * (spread / 100) * 100), 0, 100);
      link.flow = flow;
      link.active = flow >= (linkCfg.activeThreshold ?? 30);
    }
  }

  /** 链路间渗透流动：高渗透节点沿链路向低渗透节点转移少量渗透度，幅度克制、边界内钳制 */
  _propagateLinks() {
    const coeff = this.axesCfg.linkFlow?.coefficient ?? 0.08;
    for (const link of this.state.links ?? []) {
      const a = this._nodeById(link.from);
      const b = this._nodeById(link.to);
      if (!a || !b || a.penetration === b.penetration) continue;
      const high = a.penetration > b.penetration ? a : b;
      const low = high === a ? b : a;
      const amount = Math.round(clamp(coeff, 0, 1) * link.flow);
      if (amount <= 0) continue;
      high.penetration = clamp(high.penetration - amount, 0, 100);
      low.penetration = clamp(low.penetration + amount, 0, 100);
    }
  }

  /** 事件条件门控：回合区间、特质区间、tension、阶段、节点区间、菌株数量/特质区间全部满足才可进入权重池 */
  _eventMatches(event) {
    const c = event.conditions ?? {};
    if (c.minTurn !== undefined && this.turn < c.minTurn) return false;
    if (c.maxTurn !== undefined && this.turn > c.maxTurn) return false;

    if (c.traits) {
      for (const [tid, range] of Object.entries(c.traits)) {
        const value = this.state.traits?.[tid];
        if (value === undefined) return false;
        if (!matchRange(value, range)) return false;
      }
    }
    if (c.tension) {
      const value = this.state.tension;
      if (value === undefined) return false;
      if (!matchRange(value, c.tension)) return false;
    }
    if (c.phase !== undefined) {
      const wanted = Array.isArray(c.phase) ? c.phase : [c.phase];
      if (!wanted.includes(this.state.phase)) return false;
    }
    if (c.nodes) {
      for (const [nodeId, fields] of Object.entries(c.nodes)) {
        const node = this._nodeById(nodeId);
        if (!node) return false;
        for (const [field, range] of Object.entries(fields)) {
          if (!['penetration', 'openness', 'resistance'].includes(field)) return false;
          if (!matchRange(node[field], range)) return false;
        }
      }
    }
    if (c.strains) {
      const count = this.lineage.strains.length;
      if (c.strains.count) {
        if (!matchRange(count, c.strains.count)) return false;
      }
      if (c.strains.traits) {
        const current = this.currentStrain();
        for (const [tid, range] of Object.entries(c.strains.traits)) {
          const value = current?.traits?.[tid];
          if (value === undefined) return false;
          if (!matchRange(value, range)) return false;
        }
      }
    }
    if (c.routes) {
      const affinity = this.state.routeAffinity ?? {};
      for (const [rid, range] of Object.entries(c.routes)) {
        if (!this.routeIds.has(rid)) return false;
        if (!matchRange(affinity[rid] ?? 0, range)) return false;
      }
    }
    return true;
  }

  /** 抽取一次条件事件；过滤后池空或总权重 ≤0 返回 null */
  _rollEvent() {
    const chance = this.axesCfg.eventChance ?? 1;
    if (this.events.length === 0 || chance <= 0 || this.rng() >= chance) return null;
    const pool = this.events.filter((e) => this._eventMatches(e));
    if (pool.length === 0) return null;

    const event = this._pickWeighted(pool, (e) => this.eventWeight(e));
    if (!event) return null;
    return this._settleEvent(event, {});
  }

  /** 结算一张事件：应用效果、登记 followup 预约、写入日志；链式标记由调用方提供 */
  _settleEvent(event, chainMeta) {
    this.applyEffects(event.effects);
    this.applyReach(event.reach ?? 0);
    this.applyTraits(event.traitEffects);
    this.applyNodeEffects(event.nodeEffects);

    if (event.followup?.eventId) {
      const delay = event.followup.delayTurns ?? this.axesCfg.followup?.defaultDelayTurns ?? 1;
      const dueTurn = this.turn + Math.max(1, Math.round(delay));
      this.pendingEvents.push({ parentEventId: event.id, eventId: event.followup.eventId, dueTurn });
    }

    const record = {
      type: 'event',
      turn: this.turn,
      id: event.id,
      title: event.title,
      flavor: event.flavor,
      category: event.category,
      tag: event.tag,
      effects: { ...event.effects },
      traitEffects: { ...(event.traitEffects ?? {}) },
      nodeEffects: this._cloneNodeEffects(event.nodeEffects),
      reach: event.reach ?? 0,
      chained: chainMeta.chained ?? false,
      chainParent: chainMeta.chainParent ?? null,
    };
    this.log.push(record);
    return record;
  }

  /** 到期链式事件：条件过滤后加权抽取一张；不满足条件则跳过，不留悬空记录 */
  _settleDueFollowups() {
    const due = this.pendingEvents.filter((p) => p.dueTurn <= this.turn);
    this.pendingEvents = this.pendingEvents.filter((p) => p.dueTurn > this.turn);
    if (due.length === 0) return null;

    const pool = [];
    for (const pending of due) {
      const event = this.events.find((e) => e.id === pending.eventId);
      if (!event || !this._eventMatches(event)) continue;
      pool.push({ event, parentEventId: pending.parentEventId });
    }
    if (pool.length === 0) return null;

    const picked = this._pickWeighted(pool, (entry) => this.eventWeight(entry.event));
    if (!picked) return null;
    return this._settleEvent(picked.event, { chained: true, chainParent: picked.parentEventId });
  }

  /** 谱系分裂：适应性达标、菌株数未超上限、回合 ≥2 时分裂第二株；分裂继承份额并套用继承修正 */
  _checkSplit() {
    const strainCfg = this.axesCfg.strain ?? { splitAdaptability: 70, maxStrains: 2, inheritModifiers: { adaptability: -8, spread: 5 } };
    const maxStrains = strainCfg.maxStrains ?? 2;
    if (this.lineage.strains.length >= maxStrains) return null;
    if (this.turn < 2) return null;

    const current = this.currentStrain();
    const adaptability = current?.traits?.adaptability ?? 0;
    if (adaptability < (strainCfg.splitAdaptability ?? 70)) return null;

    const modifiers = { ...(strainCfg.inheritModifiers ?? {}) };
    const newTraits = {};
    for (const [tid, value] of Object.entries(current.traits)) {
      newTraits[tid] = clamp(value + (modifiers[tid] ?? 0), 0, 100);
    }

    // 份额继承：父株与子株各持每个节点既有份额的一半，边界内钳制
    const childShares = {};
    for (const nid of Object.keys(current.shares ?? {})) {
      const half = Math.round((current.shares[nid] ?? 0) / 2);
      childShares[nid] = clamp(half, 0, 100);
      current.shares[nid] = clamp((current.shares[nid] ?? 0) - half, 0, 100);
    }

    const strain = {
      id: `strain_${this.lineage.strains.length + 1}`,
      label: `分支谱系 ${this.lineage.strains.length}`,
      parentId: current.id,
      bornTurn: this.turn,
      traits: newTraits,
      modifiers,
      shares: childShares,
    };
    this.lineage.strains.push(strain);
    this.lineage.current = this.lineage.strains.length - 1;
    this.applyTraits(modifiers);

    const record = {
      type: 'strain',
      turn: this.turn,
      id: strain.id,
      title: strain.label,
      flavor: '谱系在适应性达到门槛后分裂出一支新的分支。',
      parentId: current.id,
      bornTurn: strain.bornTurn,
      modifiers: { ...modifiers },
      traits: { ...newTraits },
      shares: { ...childShares },
    };
    this.log.push(record);
    return record;
  }

  /** 份额竞争：同一节点两株并存时，份额较低者被小幅压缩，较高者相应获得；节点份额总和自洽、不越界 */
  _competeShares() {
    const strength = this.axesCfg.competition?.strength ?? 0.06;
    const strains = this.lineage.strains;
    if (strains.length < 2) return;
    for (const node of this.state.nodes ?? []) {
      const nid = node.id;
      const entries = strains.map((strain) => ({
        strain,
        share: clamp(strain.shares[nid] ?? 0, 0, 100),
      }));
      entries.sort((x, y) => y.share - x.share);
      const top = entries[0];
      const bottom = entries[entries.length - 1];
      if (top.strain === bottom.strain) continue;
      const gap = top.share - bottom.share;
      if (gap <= 0) continue;
      const transfer = clamp(Math.round(strength * gap), 0, 100);
      if (transfer <= 0) continue;
      bottom.share = clamp(bottom.share - transfer, 0, 100);
      top.share = clamp(top.share + transfer, 0, 100);

      let sum = entries.reduce((acc, entry) => acc + entry.share, 0);
      if (sum > 100) {
        const scale = 100 / sum;
        for (const entry of entries) entry.share = clamp(Math.round(entry.share * scale), 0, 100);
      }
      for (const entry of entries) {
        entry.strain.shares[nid] = entry.share;
      }
    }
  }

  applyEffects(effects) {
    const { min, max } = this.axesCfg.bounds;
    for (const [axis, delta] of Object.entries(effects ?? {})) {
      if (!this.axisIds.has(axis)) continue; // 校验层拦截；运行时不新建非法状态字段
      this.state[axis] = clamp((this.state[axis] ?? 0) + delta, min, max);
    }
  }

  applyReach(delta) {
    this.state.reach = clamp(
      (this.state.reach ?? this.reachCfg.start) + delta,
      this.reachCfg.min,
      this.reachCfg.max,
    );
  }

  applyTraits(traitEffects) {
    for (const [tid, delta] of Object.entries(traitEffects ?? {})) {
      if (!this.traitIds.has(tid)) continue;
      this.state.traits[tid] = clamp((this.state.traits[tid] ?? 0) + delta, 0, 100);
    }
  }

  applyNodeEffects(nodeEffects) {
    for (const [nodeId, fields] of Object.entries(nodeEffects ?? {})) {
      const node = this._nodeById(nodeId);
      if (!node) continue;
      for (const [field, delta] of Object.entries(fields ?? {})) {
        if (!['penetration', 'openness', 'resistance'].includes(field)) continue;
        node[field] = clamp((node[field] ?? 0) + delta, 0, 100);
      }
    }
  }

  /** 路线节点压力偏向：nodePressure 为字段级全局偏置，作用于全部节点的对应字段，钳制 0–100 */
  applyNodePressure(nodePressure) {
    for (const [field, delta] of Object.entries(nodePressure ?? {})) {
      if (!['penetration', 'openness', 'resistance'].includes(field)) continue;
      for (const node of this.state.nodes ?? []) {
        node[field] = clamp((node[field] ?? 0) + delta, 0, 100);
      }
    }
  }

  _cloneNodeEffects(nodeEffects) {
    if (!nodeEffects) return {};
    const out = {};
    for (const [nodeId, fields] of Object.entries(nodeEffects)) {
      out[nodeId] = { ...fields };
    }
    return out;
  }

  /** 阶段判定：按 phaseConfig.order 的固定优先级，由确定性状态（平均渗透度、轴、特质）推出；latent 为兜底 */
  _computePhase() {
    const cfg = this.axesCfg.phaseConfig ?? { order: ['latent'], conditions: {} };
    const conds = cfg.conditions ?? {};
    const avgPen = this._averagePenetration();
    for (const pid of cfg.order ?? []) {
      const cond = conds[pid];
      if (!cond) continue;
      if (this._phaseMatches(cond, avgPen)) return pid;
    }
    return 'latent';
  }

  _averagePenetration() {
    const nodes = this.state.nodes ?? [];
    if (nodes.length === 0) return 0;
    return nodes.reduce((sum, n) => sum + n.penetration, 0) / nodes.length;
  }

  _phaseMatches(cond, avgPen) {
    for (const [key, range] of Object.entries(cond)) {
      let value;
      if (key === 'avgPen') value = avgPen;
      else if (this.state.traits && key in this.state.traits) value = this.state.traits[key];
      else value = this.state[key];
      if (value === undefined) return false;
      if (!matchRange(value, range)) return false;
    }
    return true;
  }

  /** 轨迹标记：仅由确定性状态与历史推出，不引入额外 rng */
  computeMarkers() {
    const markers = new Set();
    const strains = this.lineage?.strains ?? [];
    const traits = this.state.traits ?? {};
    const nodes = this.state.nodes ?? [];

    if (strains.length >= 2) markers.add('split');

    const splitThisTurn = this.log.some((x) => x.type === 'strain' && x.turn === this.turn);
    if (splitThisTurn && (this.state.tension ?? 0) >= 60) markers.add('highPressureSplit');

    const traitEntries = Object.entries(traits);
    if (traitEntries.length) {
      const highest = traitEntries.sort((a, b) => b[1] - a[1])[0];
      if (highest[0] === 'spread' && (this.state.reach ?? 0) >= 60) markers.add('spreadDominant');
    }

    if ((this.state.resilience ?? 0) >= 65 && (this.state.tension ?? 0) >= 40) markers.add('resilientPersist');

    const avgPen = nodes.length ? nodes.reduce((sum, n) => sum + n.penetration, 0) / nodes.length : 0;
    if (avgPen < 35 && (this.state.prosperity ?? 0) < 45) markers.add('stagnant');

    if (
      (this.state.prosperity ?? 0) >= 70 &&
      (this.state.cohesion ?? 0) >= 55 &&
      (this.state.stability ?? 0) >= 55 &&
      (this.state.tension ?? 0) <= 45
    ) {
      markers.add('peak');
    }

    if (this.state.phase === 'confrontation' && (this.state.tension ?? 0) >= 60) markers.add('confrontationPressure');
    if (this.state.phase === 'mature') markers.add('matureSteady');
    if (this.state.phase === 'decline') markers.add('declining');

    const affinityEntries = Object.entries(this.state.routeAffinity ?? {});
    if (affinityEntries.some(([, count]) => count >= 3)) markers.add('routeSpecialist');
    const distinctRoutes = affinityEntries.filter(([, count]) => count > 0).length;
    if (distinctRoutes >= 3) markers.add('broadReach');

    return [...markers];
  }

  _recordHistory(eventsThisTurn) {
    const current = this.currentStrain();
    const sharesSnapshot = {};
    for (const strain of this.lineage.strains) {
      sharesSnapshot[strain.id] = { ...(strain.shares ?? {}) };
    }
    this.history.push({
      turn: this.turn,
      phase: this.state.phase,
      route: this.currentBias.route,
      axes: {
        prosperity: this.state.prosperity,
        cohesion: this.state.cohesion,
        stability: this.state.stability,
        resilience: this.state.resilience,
        tension: this.state.tension,
      },
      reach: this.state.reach,
      traits: { ...(this.state.traits ?? {}) },
      nodes: (this.state.nodes ?? []).map((n) => ({ ...n })),
      links: (this.state.links ?? []).map((l) => ({ ...l })),
      shares: sharesSnapshot,
      strainId: current?.id ?? null,
      events: eventsThisTurn.map((e) => e.id),
      markers: this.computeMarkers(),
      routeAffinity: { ...(this.state.routeAffinity ?? {}) },
      routePressure: { ...(this.state.routePressure ?? {}) },
      routeTrail: this.state.routeTrail,
    });
  }

  evaluateEnding() {
    const markers = this.computeMarkers();
    for (const ending of this.endings) {
      if (ending.condition.fallback) continue;
      if (ending.condition.phase !== undefined) {
        const wanted = Array.isArray(ending.condition.phase) ? ending.condition.phase : [ending.condition.phase];
        if (!wanted.includes(this.state.phase)) continue;
      }
      if (!matchCondition(this.state, ending.condition.all)) continue;
      if (ending.condition.routes) {
        const affinity = this.state.routeAffinity ?? {};
        const routesOk = Object.entries(ending.condition.routes).every(([rid, range]) =>
          this.routeIds.has(rid) && matchRange(affinity[rid] ?? 0, range),
        );
        if (!routesOk) continue;
      }
      if (ending.markers && ending.markers.length > 0) {
        const ok = ending.markers.every((mk) => markers.includes(mk));
        if (!ok) continue;
      }
      this.ending = ending;
      this.endingMarkers = markers;
      return ending;
    }
    return null;
  }

  fallbackEnding() {
    return this.endings.find((e) => e.condition.fallback) ?? null;
  }

  advanceTurn() {
    this.turn += 1;
  }

  isOver() {
    return this.ending !== null || this.turn > this.totalTurns;
  }

  snapshot() {
    const markers = this.computeMarkers();
    return {
      seed: this.seed,
      turn: this.turn,
      state: JSON.parse(JSON.stringify(this.state)),
      lineage: JSON.parse(JSON.stringify(this.lineage)),
      history: JSON.parse(JSON.stringify(this.history)),
      pendingEvents: JSON.parse(JSON.stringify(this.pendingEvents)),
      currentBias: JSON.parse(JSON.stringify(this.currentBias)),
      ending: this.ending ? this.ending.id : null,
      markers,
      log: this.log.map((entry) => JSON.parse(JSON.stringify(entry))),
    };
  }
}
