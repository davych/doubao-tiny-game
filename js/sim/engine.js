// 文明走向沙盘 —— 模拟引擎
// 纯逻辑模块：状态推进、权重抽卡、扩散度权衡、条件事件抽取、谱系分裂、轨迹标记与结局判定；
// 不依赖 DOM 与渲染层。所有数值钳制在 0–100，同一 seed 下完整快照可复算复现。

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
];

function matchCondition(state, condition) {
  for (const [axis, range] of Object.entries(condition ?? {})) {
    const value = state[axis];
    if (value === undefined) return false;
    if (range.min !== undefined && value < range.min) return false;
    if (range.max !== undefined && value > range.max) return false;
  }
  return true;
}

export class CivEngine {
  /**
   * @param {object} config
   * @param {object} config.axes      axes.json 内容（五轴 + traits + nodes + strain）
   * @param {object} config.decisions  decisions.json 内容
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

    // 谱系 / 菌株：初始 1 株
    const initialTraits = { ...this.state.traits };
    this.lineage = {
      strains: [
        { id: 'strain_1', label: '初代谱系', parentId: null, bornTurn: 1, traits: { ...initialTraits }, modifiers: {} },
      ],
      current: 0,
    };

    this.history = [];
    this.remainingDecisions = [...this.decisions];
    this.log = [];
    this.ending = null;
    this.endingMarkers = [];
    this.currentBias = { tags: {}, rules: {}, categories: {} };
  }

  get totalTurns() {
    return this.axesCfg.turns;
  }

  availableDecisions() {
    return [...this.remainingDecisions];
  }

  currentStrain() {
    return this.lineage.strains[this.lineage.current] ?? null;
  }

  /** 应用一张决策卡：即时效果 + 特质变动 + 扩散度变动 + 本轮权重偏置 */
  applyDecision(decisionId) {
    const decision = this.remainingDecisions.find((d) => d.id === decisionId);
    if (!decision) throw new Error(`决策卡不存在或已用尽: ${decisionId}`);
    this.remainingDecisions = this.remainingDecisions.filter((d) => d.id !== decisionId);

    this.applyEffects(decision.effects);
    this.applyReach(decision.reach ?? 0);
    this.applyTraits(decision.traitEffects);

    this.currentBias.tags = { ...(decision.bias?.tags ?? {}) };
    this.currentBias.rules = { ...(decision.bias?.rules ?? {}) };
    this.currentBias.categories = { ...(decision.bias?.categories ?? {}) };

    const record = {
      type: 'decision',
      turn: this.turn,
      id: decision.id,
      title: decision.title,
      flavor: decision.flavor,
      effects: { ...decision.effects },
      traitEffects: { ...(decision.traitEffects ?? {}) },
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
    return Math.max(0, event.weight + categoryBias + tagBias);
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

    // 2. 节点传播阶段推进
    this._propagateNodes();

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

    // 6. 写入本回合历史快照
    this._recordHistory(records.filter((r) => r.type === 'event'));

    // 7. 清空本轮偏置
    this.currentBias = { tags: {}, rules: {}, categories: {} };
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

  /** 事件条件门控：回合区间、特质区间、tension 区间全部满足才可进入权重池 */
  _eventMatches(event) {
    const c = event.conditions ?? {};
    if (c.minTurn !== undefined && this.turn < c.minTurn) return false;
    if (c.maxTurn !== undefined && this.turn > c.maxTurn) return false;
    if (c.traits) {
      for (const [tid, range] of Object.entries(c.traits)) {
        const value = this.state.traits?.[tid];
        if (value === undefined) return false;
        if (range.min !== undefined && value < range.min) return false;
        if (range.max !== undefined && value > range.max) return false;
      }
    }
    if (c.tension) {
      const value = this.state.tension;
      if (value === undefined) return false;
      if (c.tension.min !== undefined && value < c.tension.min) return false;
      if (c.tension.max !== undefined && value > c.tension.max) return false;
    }
    return true;
  }

  /** 抽取一次条件事件；过滤后池空或总权重 ≤0 返回 null */
  _rollEvent() {
    const chance = this.axesCfg.eventChance ?? 1;
    if (this.events.length === 0 || chance <= 0 || this.rng() >= chance) return null;
    const pool = this.events.filter((e) => this._eventMatches(e));
    if (pool.length === 0) return null;

    const weights = pool.map((e) => this.eventWeight(e));
    const total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) return null;

    let roll = this.rng() * total;
    let idx = 0;
    for (; idx < pool.length; idx += 1) {
      roll -= weights[idx];
      if (roll <= 0) break;
    }
    idx = Math.min(idx, pool.length - 1);
    const event = pool[idx];

    this.applyEffects(event.effects);
    this.applyReach(event.reach ?? 0);
    this.applyTraits(event.traitEffects);
    this.applyNodeEffects(event.nodeEffects);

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
    };
    this.log.push(record);
    return record;
  }

  /** 谱系分裂：适应性达标、菌株数未超上限、回合 ≥2 时分裂第二株 */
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
    const strain = {
      id: `strain_${this.lineage.strains.length + 1}`,
      label: `分支谱系 ${this.lineage.strains.length}`,
      parentId: current.id,
      bornTurn: this.turn,
      traits: newTraits,
      modifiers,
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
    };
    this.log.push(record);
    return record;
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
      const node = (this.state.nodes ?? []).find((n) => n.id === nodeId);
      if (!node) continue;
      for (const [field, delta] of Object.entries(fields ?? {})) {
        if (!['penetration', 'openness', 'resistance'].includes(field)) continue;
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

    return [...markers];
  }

  _recordHistory(eventsThisTurn) {
    const current = this.currentStrain();
    this.history.push({
      turn: this.turn,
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
      strainId: current?.id ?? null,
      events: eventsThisTurn.map((e) => e.id),
      markers: this.computeMarkers(),
    });
  }

  evaluateEnding() {
    const markers = this.computeMarkers();
    for (const ending of this.endings) {
      if (ending.condition.fallback) continue;
      if (!matchCondition(this.state, ending.condition.all)) continue;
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
      ending: this.ending ? this.ending.id : null,
      markers,
      log: this.log.map((entry) => JSON.parse(JSON.stringify(entry))),
    };
  }
}
