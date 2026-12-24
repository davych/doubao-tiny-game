// 轻量配置校验：node scripts/validate-config.mjs
// 校验决策卡 / 规则卡 / 结局 / 状态轴 / 衍变事件的引用完整性与数值范围。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => JSON.parse(readFileSync(join(root, 'data', name), 'utf8'));

const axes = read('axes.json');
const decisionsDoc = read('decisions.json');
const rulesDoc = read('rules.json');
const endingsDoc = read('endings.json');
const mutationsDoc = read('mutations.json');

const errors = [];
const axisIds = new Set(axes.axes.map((a) => a.id));
const ruleTags = new Set(rulesDoc.rules.map((r) => r.tag));
const ruleIds = new Set(rulesDoc.rules.map((r) => r.id));

function checkEffects(effects, where) {
  for (const [axis, delta] of Object.entries(effects ?? {})) {
    if (!axisIds.has(axis)) errors.push(`${where}: 未知状态轴 "${axis}"`);
    if (typeof delta !== 'number' || !Number.isFinite(delta)) errors.push(`${where}: 效果数值非法 (${axis}=${delta})`);
    if (Math.abs(delta) > 15) errors.push(`${where}: 单轴变动 ${delta} 超出 ±15 范围`);
  }
}

function checkReach(reach, where) {
  if (reach === undefined) return;
  if (typeof reach !== 'number' || !Number.isFinite(reach)) {
    errors.push(`${where}: 扩散度数值非法 (reach=${reach})`);
  } else if (Math.abs(reach) > 10) {
    errors.push(`${where}: 扩散度变动 ${reach} 超出 ±10 范围`);
  }
}

// 状态轴
if (axes.axes.length !== 5) errors.push(`状态轴数量应为 5，实际 ${axes.axes.length}`);
if (axes.bounds.start < axes.bounds.min || axes.bounds.start > axes.bounds.max) {
  errors.push('初始值超出 bounds 范围');
}

// 扩散度与衍变事件全局配置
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
if (axes.mutationChance !== undefined && (axes.mutationChance < 0 || axes.mutationChance > 1)) {
  errors.push('axes.mutationChance 应在 0–1 之间');
}

// 决策卡
const decisions = decisionsDoc.decisions;
if (decisions.length < 6 || decisions.length > 8) errors.push(`决策卡数量应在 6–8，实际 ${decisions.length}`);
const decisionIds = new Set();
for (const d of decisions) {
  if (decisionIds.has(d.id)) errors.push(`决策卡 id 重复: ${d.id}`);
  decisionIds.add(d.id);
  checkEffects(d.effects, `决策 ${d.id}`);
  checkReach(d.reach, `决策 ${d.id}`);
  for (const tag of Object.keys(d.bias?.tags ?? {})) {
    if (!ruleTags.has(tag)) errors.push(`决策 ${d.id}: 偏置标签 "${tag}" 未被任何规则使用`);
  }
  for (const rid of Object.keys(d.bias?.rules ?? {})) {
    if (!ruleIds.has(rid)) errors.push(`决策 ${d.id}: 偏置规则 "${rid}" 不存在`);
  }
}

// 规则卡
const rules = rulesDoc.rules;
if (rules.length < 12 || rules.length > 15) errors.push(`规则卡数量应在 12–15，实际 ${rules.length}`);
for (const r of rules) {
  if (!ruleTags.has(r.tag)) errors.push(`规则 ${r.id}: 标签 "${r.tag}" 未登记`);
  if (!(r.baseWeight > 0)) errors.push(`规则 ${r.id}: baseWeight 必须为正数`);
  checkEffects(r.effects, `规则 ${r.id}`);
  checkReach(r.reach, `规则 ${r.id}`);
}

// 衍变事件
const mutations = mutationsDoc.mutations ?? [];
if (mutations.length < 5 || mutations.length > 7) errors.push(`衍变事件数量应在 5–7，实际 ${mutations.length}`);
const mutationIds = new Set();
for (const m of mutations) {
  if (mutationIds.has(m.id)) errors.push(`衍变事件 id 重复: ${m.id}`);
  mutationIds.add(m.id);
  if (!ruleTags.has(m.tag)) errors.push(`衍变事件 ${m.id}: 标签 "${m.tag}" 未被任何规则使用`);
  if (!(m.weight > 0)) errors.push(`衍变事件 ${m.id}: weight 必须为正数`);
  checkEffects(m.effects, `衍变事件 ${m.id}`);
  checkReach(m.reach, `衍变事件 ${m.id}`);
  const deltas = Object.values(m.effects ?? {});
  const hasPositive = deltas.some((v) => v > 0);
  const hasNegative = deltas.some((v) => v < 0);
  if (!hasPositive || !hasNegative) {
    errors.push(`衍变事件 ${m.id}: 效果必须同时包含收益与代价（混合正负轴）`);
  }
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
}

if (errors.length > 0) {
  console.error('配置校验失败：');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('配置校验通过：');
console.log(`  状态轴 ${axes.axes.length} | 决策卡 ${decisions.length} | 规则卡 ${rules.length} | 衍变事件 ${mutations.length} | 结局 ${endings.length}`);
console.log(`  回合数 ${axes.turns} | 每回合结算规则 ${axes.rulesPerTurn} 张 | 衍变概率 ${axes.mutationChance}`);
