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
  mutations: load('mutations'),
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

let mutationSeen = false;
for (let seed = 1; seed <= 5; seed++) {
  const engine = new CivEngine(config, seed);
  const ending = playout(engine);
  const snap = engine.snapshot();
  const reach = snap.state.reach;
  const axisFinite = Object.entries(snap.state)
    .filter(([axis]) => axis !== 'reach')
    .every(([, v]) => Number.isFinite(v) && v >= 0 && v <= 100);
  const reachFinite = Number.isFinite(reach) && reach >= 0 && reach <= 100;
  mutationSeen = mutationSeen || snap.log.some((entry) => entry.type === 'mutation');
  console.log(`seed=${seed} ending=${ending.id} turn=${snap.turn} finite=${axisFinite && reachFinite} reach=${Math.round(reach)} state=`, snap.state);
  if (!ending || !axisFinite || !reachFinite) process.exit(1);
}

// 同 seed 复现：两轮快照（含衍变事件记录）必须完全一致。
const a = new CivEngine(config, 20260101);
const b = new CivEngine(config, 20260101);
playout(a);
playout(b);
const snapA = JSON.stringify(a.snapshot());
const snapB = JSON.stringify(b.snapshot());
if (snapA !== snapB) {
  console.error('同 seed 快照不一致，衍变事件抽取不可复现');
  process.exit(1);
}
console.log('同 seed 复现断言通过');

if (!mutationSeen) {
  console.error('5 个 seed 内未触发任何衍变事件，事件层未生效');
  process.exit(1);
}
console.log('衍变事件触发断言通过');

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
