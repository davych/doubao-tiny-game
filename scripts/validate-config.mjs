// 轻量配置校验：node scripts/validate-config.mjs
// 校验五轴 / 特质 / 节点 / 链路 / 阶段 / 路线 / 决策卡 / 规则卡 / 条件事件 / 结局的
// 引用完整性、条件区间、份额与数值范围；有错误退出码 1。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { KNOWN_MARKERS } from '../js/sim/engine.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => JSON.parse(readFileSync(join(root, 'data', name), 'utf8'));

const axes = read('axes.json');
const decisionsDoc = read('decisions.json');
const rulesDoc = read('rules.json');
const endingsDoc = read('endings.json');
const eventsDoc = read('events.json');

const errors = [];
const axisIds = new Set(axes.axes.map((a) => a.id));
const traitIds = new Set((axes.traits ?? []).map((t) => t.id));
const nodeIds = new Set((axes.nodes ?? []).map((n) => n.id));
const ruleTags = new Set(rulesDoc.rules.map((r) => r.tag));
const ruleIds = new Set(rulesDoc.rules.map((r) => r.id));
const CATEGORIES = new Set(['spread', 'mutation', 'counter', 'environment', 'opportunity']);
const NODE_FIELDS = new Set(['penetration', 'openness', 'resistance']);
const MARKER_SET = new Set(KNOWN_MARKERS);
const PHASE_IDS = new Set((axes.phases ?? []).map((p) => p.id));
const ROUTE_IDS = new Set(Object.keys(axes.routeModifiers ?? {}));
const EXPECTED_PHASES = ['latent', 'spread', 'confrontation', 'mature', 'decline'];
const EXPECTED_ROUTES = ['expansion', 'stealth', 'fortify', 'adapt', 'integrate'];

function finiteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function checkEffects(effects, where) {
  for (const [axis, delta] of Object.entries(effects ?? {})) {
    if (!axisIds.has(axis)) errors.push(`${where}: 未知状态轴 "${axis}"`);
    if (!finiteNumber(delta)) errors.push(`${where}: 效果数值非法 (${axis}=${delta})`);
    else if (Math.abs(delta) > 15) errors.push(`${where}: 单轴变动 ${delta} 超出 ±15 范围`);
  }
}

function checkTraitEffects(traitEffects, where) {
  for (const [tid, delta] of Object.entries(traitEffects ?? {})) {
    if (!traitIds.has(tid)) errors.push(`${where}: 未知特质 "${tid}"`);
    if (!finiteNumber(delta)) errors.push(`${where}: 特质数值非法 (${tid}=${delta})`);
    else if (Math.abs(delta) > 15) errors.push(`${where}: 特质变动 ${delta} 超出 ±15 范围`);
  }
}

function checkNodeEffects(nodeEffects, where) {
  for (const [nodeId, fields] of Object.entries(nodeEffects ?? {})) {
    if (!nodeIds.has(nodeId)) errors.push(`${where}: 未知节点 "${nodeId}"`);
    for (const [field, delta] of Object.entries(fields ?? {})) {
      if (!NODE_FIELDS.has(field)) errors.push(`${where}: 未知节点字段 "${field}"`);
      if (!finiteNumber(delta)) errors.push(`${where}: 节点数值非法 (${nodeId}.${field}=${delta})`);
      else if (Math.abs(delta) > 15) errors.push(`${where}: 节点变动 ${delta} 超出 ±15 范围`);
    }
  }
}

function checkReach(reach, where) {
  if (reach === undefined) return;
  if (!finiteNumber(reach)) {
    errors.push(`${where}: 扩散度数值非法 (reach=${reach})`);
  } else if (Math.abs(reach) > 10) {
    errors.push(`${where}: 扩散度变动 ${reach} 超出 ±10 范围`);
  }
}

function checkRange(range, where, label) {
  if (!range || typeof range !== 'object') {
    errors.push(`${where}: ${label} 区间非法`);
    return;
  }
  if (range.min !== undefined && (!finiteNumber(range.min) || range.min < 0 || range.min > 100)) {
    errors.push(`${where}: ${label} min 非法`);
  }
  if (range.max !== undefined && (!finiteNumber(range.max) || range.max < 0 || range.max > 100)) {
    errors.push(`${where}: ${label} max 非法`);
  }
  if (range.min !== undefined && range.max !== undefined && range.min > range.max) {
    errors.push(`${where}: ${label} 区间倒置`);
  }
}

// 五轴
if (axes.axes.length !== 5) errors.push(`状态轴数量应为 5，实际 ${axes.axes.length}`);
if (axes.bounds.start < axes.bounds.min || axes.bounds.start > axes.bounds.max) {
  errors.push('初始值超出 bounds 范围');
}

// 扩散度配置
const reachCfg = axes.reach ?? {};
if (reachCfg.min === undefined || reachCfg.max === undefined || reachCfg.start === undefined) {
  errors.push('axes.reach 缺少 min / max / start 配置');
} else {
  if (!(reachCfg.min >= 0) || !(reachCfg.max <= 100) || reachCfg.min > reachCfg.max) {
    errors.push('axes.reach 边界非法：需满足 0 ≤ min ≤ max ≤ 100');
  }
  if (reachCfg.start < reachCfg.min || reachCfg.start > reachCfg.max) {
    errors.push('axes.reach.start 超出 min–max 范围');
  }
}
if (reachCfg.spreadBoost !== undefined && (reachCfg.spreadBoost < 0 || reachCfg.spreadBoost > 1)) {
  errors.push('axes.reach.spreadBoost 应在 0–1 之间');
}
if (reachCfg.regression !== undefined && (reachCfg.regression < 0 || reachCfg.regression > 1)) {
  errors.push('axes.reach.regression 应在 0–1 之间');
}
if (axes.eventChance !== undefined && (axes.eventChance < 0 || axes.eventChance > 1)) {
  errors.push('axes.eventChance 应在 0–1 之间');
}

// 特质：恰好 4 个已知 id
const EXPECTED_TRAITS = ['spread', 'concealment', 'severity', 'adaptability'];
if ((axes.traits ?? []).length !== 4) errors.push(`特质数量应为 4，实际 ${(axes.traits ?? []).length}`);
for (const tid of EXPECTED_TRAITS) {
  if (!traitIds.has(tid)) errors.push(`缺少特质定义: ${tid}`);
}
for (const trait of axes.traits ?? []) {
  if (!EXPECTED_TRAITS.includes(trait.id)) errors.push(`未知特质 id: ${trait.id}`);
  if (trait.min !== 0 || trait.max !== 100) errors.push(`特质 ${trait.id} 边界应为 0–100`);
  if (!finiteNumber(trait.start) || trait.start < trait.min || trait.start > trait.max) {
    errors.push(`特质 ${trait.id} 初始值非法`);
  }
}

// 节点：18–24 个代表性区域，start 字段齐全
const nodeCount = (axes.nodes ?? []).length;
if (nodeCount < 18 || nodeCount > 24) errors.push(`节点数量应在 18–24，实际 ${nodeCount}`);
for (const node of axes.nodes ?? []) {
  if (!/^n\d+$/.test(node.id)) errors.push(`节点 id 非法: ${node.id}`);
  const start = node.start ?? {};
  for (const field of NODE_FIELDS) {
    if (!finiteNumber(start[field])) errors.push(`节点 ${node.id} 缺少起始字段 ${field}`);
    else if (start[field] < 0 || start[field] > 100) errors.push(`节点 ${node.id}.${field} 超出 0–100`);
  }
}

// 链路：端点存在，无自环、无重复无向边（数量随节点规模配置）
const links = axes.links ?? [];
if (links.length < 1 || links.length > 60) errors.push(`链路数量应在 1–60，实际 ${links.length}`);
const linkPairs = new Set();
for (const link of links) {
  if (!nodeIds.has(link.from)) errors.push(`链路端点不存在: ${link.from}`);
  if (!nodeIds.has(link.to)) errors.push(`链路端点不存在: ${link.to}`);
  if (link.from === link.to) errors.push(`链路存在自环: ${link.from}`);
  const pair = [link.from, link.to].sort().join('~');
  if (linkPairs.has(pair)) errors.push(`链路重复: ${pair}`);
  linkPairs.add(pair);
}

// 阶段元数据：5 个已知 id，字段齐全
if ((axes.phases ?? []).length !== 5) errors.push(`阶段数量应为 5，实际 ${(axes.phases ?? []).length}`);
for (const pid of EXPECTED_PHASES) {
  if (!PHASE_IDS.has(pid)) errors.push(`缺少阶段定义: ${pid}`);
}
for (const phase of axes.phases ?? []) {
  if (!EXPECTED_PHASES.includes(phase.id)) errors.push(`未知阶段 id: ${phase.id}`);
  if (!phase.label || !phase.desc || !phase.color) errors.push(`阶段 ${phase.id} 缺少 label / desc / color`);
}
const phaseCfg = axes.phaseConfig ?? {};
for (const pid of phaseCfg.order ?? []) {
  if (!PHASE_IDS.has(pid)) errors.push(`phaseConfig.order 引用未知阶段: ${pid}`);
}
for (const [pid, cond] of Object.entries(phaseCfg.conditions ?? {})) {
  if (!PHASE_IDS.has(pid)) errors.push(`phaseConfig.conditions 引用未知阶段: ${pid}`);
  for (const [key, range] of Object.entries(cond)) {
    const known = key === 'avgPen' || traitIds.has(key) || axisIds.has(key);
    if (!known) errors.push(`阶段条件 ${pid} 引用未知指标: ${key}`);
    checkRange(range, `阶段 ${pid}`, key);
  }
}

// 路线修正表：5 条路线，特质 / 节点字段 / 类别偏置合法
for (const rid of EXPECTED_ROUTES) {
  if (!ROUTE_IDS.has(rid)) errors.push(`缺少路线定义: ${rid}`);
}
for (const [rid, mod] of Object.entries(axes.routeModifiers ?? {})) {
  if (!EXPECTED_ROUTES.includes(rid)) errors.push(`未知路线 id: ${rid}`);
  checkTraitEffects(mod.traitDeltas, `路线 ${rid}`);
  for (const [field, delta] of Object.entries(mod.nodePressure ?? {})) {
    if (!NODE_FIELDS.has(field)) errors.push(`路线 ${rid}: 未知节点压力字段 "${field}"`);
    if (!finiteNumber(delta) || Math.abs(delta) > 10) errors.push(`路线 ${rid}: 节点压力 ${field}=${delta} 非法`);
  }
  for (const cat of Object.keys(mod.categoryBias ?? {})) {
    if (!CATEGORIES.has(cat)) errors.push(`路线 ${rid}: 未知事件类别偏置 "${cat}"`);
  }
}

// 链路流动 / 竞争 / followup 系数区间
const linkCfg = axes.linkFlow ?? {};
if (linkCfg.coefficient !== undefined && (linkCfg.coefficient < 0 || linkCfg.coefficient > 1)) {
  errors.push('axes.linkFlow.coefficient 应在 0–1 之间');
}
if (linkCfg.activeThreshold !== undefined && (linkCfg.activeThreshold < 0 || linkCfg.activeThreshold > 100)) {
  errors.push('axes.linkFlow.activeThreshold 应在 0–100 之间');
}
const compCfg = axes.competition ?? {};
if (compCfg.strength !== undefined && (compCfg.strength < 0 || compCfg.strength > 1)) {
  errors.push('axes.competition.strength 应在 0–1 之间');
}
const followCfg = axes.followup ?? {};
if (followCfg.defaultDelayTurns !== undefined && (!finiteNumber(followCfg.defaultDelayTurns) || followCfg.defaultDelayTurns < 1)) {
  errors.push('axes.followup.defaultDelayTurns 应为 ≥1 的整数');
}

// 谱系配置
const strainCfg = axes.strain ?? {};
if (strainCfg.splitAdaptability !== undefined && (strainCfg.splitAdaptability < 0 || strainCfg.splitAdaptability > 100)) {
  errors.push('axes.strain.splitAdaptability 应在 0–100 之间');
}
if (strainCfg.maxStrains !== undefined && (!(strainCfg.maxStrains >= 1) || strainCfg.maxStrains > 6)) {
  errors.push('axes.strain.maxStrains 应在 1–6 之间');
}

// 长期路线倾向配置
const legacyCfg = axes.legacy ?? {};
if (legacyCfg.affinityGain !== undefined && (!finiteNumber(legacyCfg.affinityGain) || legacyCfg.affinityGain < 0 || legacyCfg.affinityGain > 5)) {
  errors.push('axes.legacy.affinityGain 应在 0–5 之间');
}
if (legacyCfg.pressureDecay !== undefined && (!finiteNumber(legacyCfg.pressureDecay) || legacyCfg.pressureDecay < 0 || legacyCfg.pressureDecay > 1)) {
  errors.push('axes.legacy.pressureDecay 应在 0–1 之间');
}
if (legacyCfg.affinityBonusPer !== undefined && (!finiteNumber(legacyCfg.affinityBonusPer) || legacyCfg.affinityBonusPer < 0 || legacyCfg.affinityBonusPer > 2)) {
  errors.push('axes.legacy.affinityBonusPer 应在 0–2 之间');
}

function checkRouteRanges(routes, where) {
  for (const [rid, range] of Object.entries(routes ?? {})) {
    if (!ROUTE_IDS.has(rid)) errors.push(`${where}: 未知路线 "${rid}"`);
    checkRange(range, where, `路线 ${rid} 选择次数`);
  }
}

// 决策卡：10–12 张，route 合法
const decisions = decisionsDoc.decisions;
if (decisions.length < 10 || decisions.length > 12) errors.push(`决策卡数量应在 10–12，实际 ${decisions.length}`);
const decisionIds = new Set();
const routeCount = {};
for (const d of decisions) {
  if (decisionIds.has(d.id)) errors.push(`决策卡 id 重复: ${d.id}`);
  decisionIds.add(d.id);
  if (!ROUTE_IDS.has(d.route)) errors.push(`决策 ${d.id}: 未知路线 "${d.route}"`);
  routeCount[d.route] = (routeCount[d.route] ?? 0) + 1;
  checkEffects(d.effects, `决策 ${d.id}`);
  checkTraitEffects(d.traitEffects, `决策 ${d.id}`);
  checkReach(d.reach, `决策 ${d.id}`);
  for (const tag of Object.keys(d.bias?.tags ?? {})) {
    if (!ruleTags.has(tag)) errors.push(`决策 ${d.id}: 偏置标签 "${tag}" 未被任何规则使用`);
  }
  for (const rid of Object.keys(d.bias?.rules ?? {})) {
    if (!ruleIds.has(rid)) errors.push(`决策 ${d.id}: 偏置规则 "${rid}" 不存在`);
  }
  for (const cat of Object.keys(d.bias?.categories ?? {})) {
    if (!CATEGORIES.has(cat)) errors.push(`决策 ${d.id}: 未知事件类别偏置 "${cat}"`);
  }
}

// 规则卡
const rules = rulesDoc.rules;
if (rules.length < 12 || rules.length > 15) errors.push(`规则卡数量应在 12–15，实际 ${rules.length}`);
for (const r of rules) {
  if (!ruleTags.has(r.tag)) errors.push(`规则 ${r.id}: 标签 "${r.tag}" 未登记`);
  if (!(r.baseWeight > 0)) errors.push(`规则 ${r.id}: baseWeight 必须为正数`);
  checkEffects(r.effects, `规则 ${r.id}`);
  checkTraitEffects(r.traitEffects, `规则 ${r.id}`);
  checkNodeEffects(r.nodeEffects, `规则 ${r.id}`);
  checkReach(r.reach, `规则 ${r.id}`);
}

// 条件事件
const events = eventsDoc.events ?? [];
if (events.length < 16 || events.length > 24) errors.push(`事件数量应在 16–24，实际 ${events.length}`);
const categoryCount = {};
const eventIds = new Set(events.map((e) => e.id));
for (const ev of events) {
  if (!CATEGORIES.has(ev.category)) errors.push(`事件 ${ev.id}: 非法类别 "${ev.category}"`);
  categoryCount[ev.category] = (categoryCount[ev.category] ?? 0) + 1;
  if (!ruleTags.has(ev.tag)) errors.push(`事件 ${ev.id}: 标签 "${ev.tag}" 未被任何规则使用`);
  if (!(ev.weight > 0)) errors.push(`事件 ${ev.id}: weight 必须为正数`);
  checkEffects(ev.effects, `事件 ${ev.id}`);
  checkTraitEffects(ev.traitEffects, `事件 ${ev.id}`);
  checkNodeEffects(ev.nodeEffects, `事件 ${ev.id}`);
  checkReach(ev.reach, `事件 ${ev.id}`);

  const deltas = Object.values(ev.effects ?? {});
  if (!deltas.some((v) => v > 0) || !deltas.some((v) => v < 0)) {
    errors.push(`事件 ${ev.id}: 效果必须同时包含收益与代价（混合正负轴）`);
  }

  // followup：目标事件存在，延迟 ≥1
  if (ev.followup) {
    if (!eventIds.has(ev.followup.eventId)) errors.push(`事件 ${ev.id}: followup 目标不存在 "${ev.followup.eventId}"`);
    const delay = ev.followup.delayTurns ?? followCfg.defaultDelayTurns ?? 1;
    if (!finiteNumber(delay) || delay < 1 || delay > axes.turns) errors.push(`事件 ${ev.id}: followup delayTurns 非法`);
  }

  const c = ev.conditions ?? {};
  if (c.minTurn !== undefined && (!finiteNumber(c.minTurn) || c.minTurn < 1)) errors.push(`事件 ${ev.id}: minTurn 非法`);
  if (c.maxTurn !== undefined && (!finiteNumber(c.maxTurn) || c.maxTurn > axes.turns)) errors.push(`事件 ${ev.id}: maxTurn 非法`);
  if (c.minTurn !== undefined && c.maxTurn !== undefined && c.minTurn > c.maxTurn) errors.push(`事件 ${ev.id}: minTurn 大于 maxTurn`);
  if (c.traits) {
    for (const [tid, range] of Object.entries(c.traits)) {
      if (!traitIds.has(tid)) errors.push(`事件 ${ev.id}: 条件引用未知特质 "${tid}"`);
      checkRange(range, `事件 ${ev.id}`, `特质 ${tid}`);
    }
  }
  if (c.tension) checkRange(c.tension, `事件 ${ev.id}`, 'tension');
  if (c.phase !== undefined) {
    const wanted = Array.isArray(c.phase) ? c.phase : [c.phase];
    for (const pid of wanted) {
      if (!PHASE_IDS.has(pid)) errors.push(`事件 ${ev.id}: 条件引用未知阶段 "${pid}"`);
    }
  }
  if (c.nodes) {
    for (const [nodeId, fields] of Object.entries(c.nodes)) {
      if (!nodeIds.has(nodeId)) errors.push(`事件 ${ev.id}: 条件引用未知节点 "${nodeId}"`);
      for (const [field, range] of Object.entries(fields)) {
        if (!NODE_FIELDS.has(field)) errors.push(`事件 ${ev.id}: 条件引用未知节点字段 "${field}"`);
        checkRange(range, `事件 ${ev.id}`, `节点 ${nodeId}.${field}`);
      }
    }
  }
  if (c.strains) {
    if (c.strains.count) checkRange(c.strains.count, `事件 ${ev.id}`, '菌株数量');
    if (c.strains.traits) {
      for (const [tid, range] of Object.entries(c.strains.traits)) {
        if (!traitIds.has(tid)) errors.push(`事件 ${ev.id}: 菌株条件引用未知特质 "${tid}"`);
        checkRange(range, `事件 ${ev.id}`, `菌株特质 ${tid}`);
      }
    }
  }
  if (c.routes) checkRouteRanges(c.routes, `事件 ${ev.id}`);
}
for (const cat of CATEGORIES) {
  if (!categoryCount[cat]) errors.push(`事件类别缺少卡片: ${cat}`);
}

// 结局：phase 引用合法、轴合法、标记合法
const endings = endingsDoc.endings;
if (endings.length < 5 || endings.length > 6) errors.push(`结局数量应在 5–6，实际 ${endings.length}`);
const fallbackCount = endings.filter((e) => e.condition.fallback).length;
if (fallbackCount !== 1) errors.push(`兜底结局应有且仅有 1 个，实际 ${fallbackCount}`);
for (const e of endings) {
  if (e.condition.fallback) continue;
  if (e.condition.phase !== undefined) {
    const wanted = Array.isArray(e.condition.phase) ? e.condition.phase : [e.condition.phase];
    for (const pid of wanted) {
      if (!PHASE_IDS.has(pid)) errors.push(`结局 ${e.id}: 条件引用未知阶段 "${pid}"`);
    }
  }
  for (const axis of Object.keys(e.condition.all ?? {})) {
    if (!axisIds.has(axis)) errors.push(`结局 ${e.id}: 未知状态轴 "${axis}"`);
  }
  if (e.condition.routes) checkRouteRanges(e.condition.routes, `结局 ${e.id}`);
  for (const marker of e.markers ?? []) {
    if (!MARKER_SET.has(marker)) errors.push(`结局 ${e.id}: 未知轨迹标记 "${marker}"`);
  }
}

if (errors.length > 0) {
  console.error('配置校验失败：');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('配置校验通过：');
console.log(`  状态轴 ${axes.axes.length} | 特质 ${(axes.traits ?? []).length} | 节点 ${(axes.nodes ?? []).length} | 链路 ${links.length} | 阶段 ${(axes.phases ?? []).length} | 路线 ${Object.keys(axes.routeModifiers ?? {}).length}`);
console.log(`  决策卡 ${decisions.length}（路线分布 ${JSON.stringify(routeCount)}）| 规则卡 ${rules.length} | 事件 ${events.length} | 结局 ${endings.length}`);
console.log(`  回合数 ${axes.turns} | 每回合结算规则 ${axes.rulesPerTurn} 张 | 事件概率 ${axes.eventChance ?? 1}`);
console.log(`  事件类别分布 ${JSON.stringify(categoryCount)}`);
