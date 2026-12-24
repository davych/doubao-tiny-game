// 文明走向沙盘 —— 模拟引擎
// 纯逻辑模块：状态推进、权重抽卡、扩散度权衡、衍变事件抽取、结局判定；不依赖 DOM 与渲染层。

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

function matchCondition(state, condition) {
  for (const [axis, range] of Object.entries(condition)) {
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
   * @param {object} config.axes      axes.json 内容
   * @param {object} config.decisions  decisions.json 内容
   * @param {object} config.rules      rules.json 内容
   * @param {object} config.endings    endings.json 内容
   * @param {object} [config.mutations] mutations.json 内容（衍变事件层）
   * @param {number} [seed]            随机种子，便于复算
   */
  constructor(config, seed) {
    this.axesCfg = config.axes;
    this.decisions = config.decisions.decisions;
    this.rules = config.rules.rules;
    this.endings = config.endings.endings;
    this.mutations = config.mutations?.mutations ?? [];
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
    this.remainingDecisions = [...this.decisions];
    this.log = [];
    this.ending = null;
    this.currentBias = { tags: {}, rules: {} };
  }

  get totalTurns() {
    return this.axesCfg.turns;
  }

  availableDecisions() {
    return [...this.remainingDecisions];
  }

  /** 应用一张决策卡：即时效果 + 扩散度变动 + 本轮规则权重偏置 */
  applyDecision(decisionId) {
    const decision = this.decisions.find((d) => d.id === decisionId);
    if (!decision) throw new Error(`未知决策卡: ${decisionId}`);
    this.remainingDecisions = this.remainingDecisions.filter((d) => d.id !== decisionId);
    this.applyEffects(decision.effects);
    this.applyReach(decision.reach ?? 0);
    this.currentBias.tags = { ...(decision.bias?.tags ?? {}) };
    this.currentBias.rules = { ...(decision.bias?.rules ?? {}) };
    const record = {
      type: 'decision',
      turn: this.turn,
      id: decision.id,
      title: decision.title,
      flavor: decision.flavor,
      effects: { ...decision.effects },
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

  _pickWeighted(pool, weightOf) {
    const weights = pool.map(weightOf);
    const total = weights.reduce((a, b) => a + b, 0);
    let roll = this.rng() * total;
    let idx = 0;
    for (; idx < pool.length; idx += 1) {
      roll -= weights[idx];
      if (roll <= 0) break;
    }
    idx = Math.min(idx, pool.length - 1);
    return pool[idx];
  }

  /** 本轮规则结算：按权重不放回抽取 rulesPerTurn 张，随后按概率抽取一次衍变事件 */
  settle() {
    const count = this.axesCfg.rulesPerTurn;
    const pool = [...this.rules];
    const records = [];
    for (let i = 0; i < count && pool.length > 0; i += 1) {
      const rule = this._pickWeighted(pool, (r) => this.ruleWeight(r));
      pool.splice(pool.indexOf(rule), 1);
      const amplified = this._amplify(rule.effects);
      this.applyEffects(amplified);
      this.applyReach(rule.reach ?? 0);
      const record = {
        type: 'rule',
        turn: this.turn,
        id: rule.id,
        title: rule.title,
        flavor: rule.flavor,
        tag: rule.tag,
        effects: amplified,
        baseEffects: { ...rule.effects },
        reach: rule.reach ?? 0,
        amplified: this._spreadFactor() > 1.05,
      };
      this.log.push(record);
      records.push(record);
    }

    // 扩散度向中段回归，避免单向累积失控
    const regression = this.reachCfg.regression ?? 0.1;
    this.state.reach = clamp(
      this.state.reach + (50 - this.state.reach) * regression,
      this.reachCfg.min,
      this.reachCfg.max,
    );

    const mutation = this._rollMutation();
    if (mutation) records.push(mutation);

    this.currentBias = { tags: {}, rules: {} };
    return records;
  }

  /** 概率抽取一次衍变事件；返回记录或 null（同一 seed 下可复现） */
  _rollMutation() {
    const chance = this.axesCfg.mutationChance ?? 0;
    if (this.mutations.length === 0 || chance <= 0 || this.rng() >= chance) return null;
    const mutation = this._pickWeighted(this.mutations, (m) => m.weight);
    this.applyEffects(mutation.effects);
    this.applyReach(mutation.reach ?? 0);
    const record = {
      type: 'mutation',
      turn: this.turn,
      id: mutation.id,
      title: mutation.title,
      flavor: mutation.flavor,
      tag: mutation.tag,
      effects: { ...mutation.effects },
      reach: mutation.reach ?? 0,
    };
    this.log.push(record);
    return record;
  }

  applyEffects(effects) {
    const { min, max } = this.axesCfg.bounds;
    for (const [axis, delta] of Object.entries(effects ?? {})) {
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

  evaluateEnding() {
    for (const ending of this.endings) {
      if (ending.condition.fallback) continue;
      if (matchCondition(this.state, ending.condition.all)) {
        this.ending = ending;
        return ending;
      }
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
    return {
      seed: this.seed,
      turn: this.turn,
      state: { ...this.state },
      ending: this.ending ? this.ending.id : null,
      log: this.log.map((entry) => ({ ...entry, effects: { ...entry.effects } })),
    };
  }
}
