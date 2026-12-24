import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (n) => JSON.parse(readFileSync(join(root, 'data', `${n}.json`), 'utf8'));
const config = {
  axes: load('axes'),
  decisions: load('decisions'),
  rules: load('rules'),
  endings: load('endings'),
  events: load('events'),
};
const { CivEngine } = await import(join(root, 'js/sim/engine.js'));

function playout(engine) {
  while (!engine.isOver()) {
    const hand = engine.availableDecisions();
    const pick = hand[Math.floor(engine.rng() * hand.length)];
    engine.applyDecision(pick.id);
    engine.settle();
    if (!engine.isOver()) engine.advanceTurn();
  }
  return engine.evaluateEnding() ?? engine.fallbackEnding();
}

function snapshotFinite(snap) {
  const s = snap.state;
  const axesOk = Object.entries(s)
    .filter(([k]) => !['reach', 'traits', 'nodes'].includes(k))
    .every(([, v]) => Number.isFinite(v) && v >= 0 && v <= 100);
  const reachOk = Number.isFinite(s.reach) && s.reach >= 0 && s.reach <= 100;
  const traitsOk = Object.values(s.traits ?? {}).every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
  const nodesOk = (s.nodes ?? []).every((n) =>
    ['penetration', 'openness', 'resistance'].every((f) => Number.isFinite(n[f]) && n[f] >= 0 && n[f] <= 100),
  );
  return axesOk && reachOk && traitsOk && nodesOk;
}

let eventSeen = false;
for (let seed = 1; seed <= 5; seed++) {
  const engine = new CivEngine(config, seed);
  const ending = playout(engine);
  const snap = engine.snapshot();
  const finite = snapshotFinite(snap);
  eventSeen = eventSeen || snap.log.some((entry) => entry.type === 'event');
  const turnOk = snap.turn <= engine.totalTurns + 1;
  console.log(`seed=${seed} ending=${ending.id} turn=${snap.turn} finite=${finite} reach=${Math.round(snap.state.reach)} strains=${snap.lineage.strains.length}`);
  if (!ending || !finite || !turnOk) process.exit(1);
}

// 同 seed 复现：两轮快照（含谱系、历史、事件链）必须完全一致。
const a = new CivEngine(config, 20260101);
const b = new CivEngine(config, 20260101);
playout(a);
playout(b);
const snapA = JSON.stringify(a.snapshot());
const snapB = JSON.stringify(b.snapshot());
if (snapA !== snapB) {
  console.error('同 seed 快照不一致，谱系 / 历史 / 事件抽取不可复现');
  process.exit(1);
}
console.log('同 seed 复现断言通过（含 lineage / history / events）');

if (!eventSeen) {
  console.error('5 个 seed 内未触发任何事件，事件层未生效');
  process.exit(1);
}
console.log('事件触发断言通过');

// 事件条件门控：条件不满足的事件不得被抽中。
const blocked = {
  id: 'ev_blocked',
  title: '阻断事件',
  flavor: '条件门槛永远不满足。',
  category: 'spread',
  tag: 'trade',
  weight: 3,
  effects: { prosperity: 3, tension: -2 },
  conditions: { minTurn: 99 },
};
const gatedConfig = { ...config, events: { events: [blocked, ...config.events.events] } };
let blockedSeen = false;
for (let seed = 1; seed <= 8; seed++) {
  const engine = new CivEngine(gatedConfig, seed);
  playout(engine);
  if (engine.snapshot().log.some((entry) => entry.id === 'ev_blocked')) blockedSeen = true;
}
if (blockedSeen) {
  console.error('条件不满足的事件被错误抽中');
  process.exit(1);
}
console.log('事件条件门控断言通过');

// 强制分裂：适应性达标、回合 ≥2 后菌株数为 2，存在 strain 记录，历史快照携带 strainId。
const splitProbe = new CivEngine(config, 42);
splitProbe.turn = 2;
splitProbe.state.traits.adaptability = 90;
splitProbe.lineage.strains[0].traits.adaptability = 90;
splitProbe.settle();
const splitSnap = splitProbe.snapshot();
if (splitSnap.lineage.strains.length !== 2) {
  console.error(`分裂后菌株数应为 2，实际 ${splitSnap.lineage.strains.length}`);
  process.exit(1);
}
if (!splitSnap.log.some((entry) => entry.type === 'strain')) {
  console.error('缺少 strain 类型日志记录');
  process.exit(1);
}
const lastHistory = splitSnap.history[splitSnap.history.length - 1];
if (!lastHistory || !lastHistory.strainId) {
  console.error('历史快照未携带 strainId');
  process.exit(1);
}
console.log('谱系分裂断言通过（菌株数=2，strain 记录存在，history 含 strainId）');

// 结局条件定向验证：把状态推到每个结局条件区间，确认判定映射正确。
const probe = new CivEngine(config, 42);
for (const ending of config.endings.endings) {
  if (ending.condition.fallback) continue;
  const state = {};
  for (const axis of config.axes.axes) state[axis.id] = 50;
  state.reach = 30;
  for (const [axis, range] of Object.entries(ending.condition.all)) {
    state[axis] = range.min ?? range.max ?? 50;
  }
  probe.state = state;
  probe.ending = null;
  const matched = probe.evaluateEnding();
  if (matched.id !== ending.id) {
    console.error(`结局 ${ending.id} 条件未命中，实际 ${matched.id}`);
    process.exit(1);
  }
}
console.log('结局条件断言通过');
console.log('smoke test passed');
