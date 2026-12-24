// 轻量配置校验：node scripts/validate-config.mjs
// 校验五轴 / 特质 / 节点 / 决策卡 / 规则卡 / 条件事件 / 结局的引用完整性与数值范围。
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

// 节点：恰好 6 个，start 字段齐全
if ((axes.nodes ?? []).length !== 6) errors.push(`节点数量应为 6，实际 ${(axes.nodes ?? []).length}`);
for (const node of axes.nodes ?? []) {
  if (!/^n[1-6]$/.test(node.id)) errors.push(`节点 id 非法: ${node.id}`);
  const start = node.start ?? {};
  for (const field of NODE_FIELDS) {
    if (!finiteNumber(start[field])) errors.push(`节点 ${node.id} 缺少起始字段 ${field}`);
    else if (start[field] < 0 || start[field] > 100) errors.push(`节点 ${node.id}.${field} 超出 0–100`);
  }
}

// 谱系配置
const strainCfg = axes.strain ?? {};
if (strainCfg.splitAdaptability !== undefined && (strainCfg.splitAdaptability < 0 || strainCfg.splitAdaptability > 100)) {
  errors.push('axes.strain.splitAdaptability 应在 0–100 之间');
}
if (strainCfg.maxStrains !== undefined && (!(strainCfg.maxStrains >= 1) || strainCfg.maxStrains > 6)) {
  errors.push('axes.strain.maxStrains 应在 1–6 之间');
}

// 决策卡
const decisions = decisionsDoc.decisions;
if (decisions.length < 6 || decisions.length > 8) errors.push(`决策卡数量应在 6–8，实际 ${decisions.length}`);
const decisionIds = new Set();
for (const d of decisions) {
  if (decisionIds.has(d.id)) errors.push(`决策卡 id 重复: ${d.id}`);
  decisionIds.add(d.id);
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
if (events.length < 16 || events.length > 20) errors.push(`事件数量应在 16–20，实际 ${events.length}`);
const categoryCount = {};
const eventIds = new Set();
for (const ev of events) {
  if (eventIds.has(ev.id)) errors.push(`事件 id 重复: ${ev.id}`);
  eventIds.add(ev.id);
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

  const c = ev.conditions ?? {};
  if (c.minTurn !== undefined && (!finiteNumber(c.minTurn) || c.minTurn < 1)) errors.push(`事件 ${ev.id}: minTurn 非法`);
  if (c.maxTurn !== undefined && (!finiteNumber(c.maxTurn) || c.maxTurn > axes.turns)) errors.push(`事件 ${ev.id}: maxTurn 非法`);
  if (c.minTurn !== undefined && c.maxTurn !== undefined && c.minTurn > c.maxTurn) errors.push(`事件 ${ev.id}: minTurn 大于 maxTurn`);
  if (c.traits) {
    for (const [tid, range] of Object.entries(c.traits)) {
      if (!traitIds.has(tid)) errors.push(`事件 ${ev.id}: 条件引用未知特质 "${tid}"`);
      if (range.min !== undefined && (range.min < 0 || range.min > 100)) errors.push(`事件 ${ev.id}: 特质条件 min 非法`);
      if (range.max !== undefined && (range.max < 0 || range.max > 100)) errors.push(`事件 ${ev.id}: 特质条件 max 非法`);
      if (range.min !== undefined && range.max !== undefined && range.min > range.max) errors.push(`事件 ${ev.id}: 特质条件区间倒置`);
    }
  }
  if (c.tension) {
    if (c.tension.min !== undefined && (c.tension.min < 0 || c.tension.min > 100)) errors.push(`事件 ${ev.id}: tension 条件 min 非法`);
    if (c.tension.max !== undefined && (c.tension.max < 0 || c.tension.max > 100)) errors.push(`事件 ${ev.id}: tension 条件 max 非法`);
    if (c.tension.min !== undefined && c.tension.max !== undefined && c.tension.min > c.tension.max) errors.push(`事件 ${ev.id}: tension 条件区间倒置`);
  }
}
for (const cat of CATEGORIES) {
  if (!categoryCount[cat]) errors.push(`事件类别缺少卡片: ${cat}`);
}

// 结局
const endings = endingsDoc.endings;
if (endings.length < 5 || endings.length > 6) errors.push(`结局数量应在 5–6，实际 ${endings.length}`);
const fallbackCount = endings.filter((e) => e.condition.fallback).length;
if (fallbackCount !== 1) errors.push(`兜底结局应有且仅有 1 个，实际 ${fallbackCount}`);
for (const e of endings) {
  if (e.condition.fallback) continue;
  for (const axis of Object.keys(e.condition.all ?? {})) {
    if (!axisIds.has(axis)) errors.push(`结局 ${e.id}: 未知状态轴 "${axis}"`);
  }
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
console.log(`  状态轴 ${axes.axes.length} | 特质 ${(axes.traits ?? []).length} | 节点 ${(axes.nodes ?? []).length} | 决策卡 ${decisions.length} | 规则卡 ${rules.length} | 事件 ${events.length} | 结局 ${endings.length}`);
console.log(`  回合数 ${axes.turns} | 每回合结算规则 ${axes.rulesPerTurn} 张 | 事件概率 ${axes.eventChance ?? 1}`);
console.log(`  事件类别分布 ${JSON.stringify(categoryCount)}`);
