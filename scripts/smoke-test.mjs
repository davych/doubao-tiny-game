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

let assertions = 0;
function assert(cond, message) {
  assertions += 1;
  if (!cond) {
    console.error(`断言失败: ${message}`);
    process.exit(1);
  }
}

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
    .filter(([k]) => !['reach', 'traits', 'nodes', 'links', 'phase', 'routeAffinity', 'routePressure', 'routeTrail'].includes(k))
    .every(([, v]) => Number.isFinite(v) && v >= 0 && v <= 100);
  const reachOk = Number.isFinite(s.reach) && s.reach >= 0 && s.reach <= 100;
  const traitsOk = Object.values(s.traits ?? {}).every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
  const nodesOk = (s.nodes ?? []).every((n) =>
    ['penetration', 'openness', 'resistance'].every((f) => Number.isFinite(n[f]) && n[f] >= 0 && n[f] <= 100),
  );
  const linksOk = (s.links ?? []).every((l) =>
    typeof l.active === 'boolean' && Number.isFinite(l.flow) && l.flow >= 0 && l.flow <= 100,
  );
  const sharesOk = snap.lineage.strains.every((strain) =>
    Object.values(strain.shares ?? {}).every((v) => Number.isFinite(v) && v >= 0 && v <= 100),
  );
  const pendingOk = snap.pendingEvents.every((p) =>
    typeof p.parentEventId === 'string' && typeof p.eventId === 'string' && Number.isFinite(p.dueTurn),
  );
  return axesOk && reachOk && traitsOk && nodesOk && linksOk && sharesOk && pendingOk;
}

function sharesSelfConsistent(snap) {
  const nodeCount = snap.state.nodes.length;
  for (let i = 0; i < nodeCount; i += 1) {
    const nid = snap.state.nodes[i].id;
    const sum = snap.lineage.strains.reduce((acc, strain) => acc + (strain.shares[nid] ?? 0), 0);
    if (sum < 0 || sum > 100) return false;
  }
  return true;
}

let eventSeen = false;
let phaseTransitionSeen = false;
const phaseSetOverall = new Set();
for (let seed = 1; seed <= 5; seed++) {
  const engine = new CivEngine(config, seed);
  const ending = playout(engine);
  const snap = engine.snapshot();
  const finite = snapshotFinite(snap);
  eventSeen = eventSeen || snap.log.some((entry) => entry.type === 'event');
  const turnOk = snap.turn <= engine.totalTurns + 1;
  const shareOk = sharesSelfConsistent(snap);
  const phases = snap.history.map((h) => h.phase);
  phases.forEach((p) => phaseSetOverall.add(p));
  if (new Set(phases).size >= 2) phaseTransitionSeen = true;
  console.log(`seed=${seed} ending=${ending.id} turn=${snap.turn} finite=${finite} reach=${Math.round(snap.state.reach)} strains=${snap.lineage.strains.length} phases=${phases.join('>')}`);
  assert(ending, `seed ${seed}: 结局缺失`);
  assert(finite, `seed ${seed}: 快照存在 NaN / Infinity / 越界`);
  assert(turnOk, `seed ${seed}: 回合号越界`);
  assert(shareOk, `seed ${seed}: 节点份额总和不自洽`);
}

// 同 seed 复现：两轮快照（含谱系份额、链路、历史、事件链、pendingEvents）必须完全一致。
const a = new CivEngine(config, 20260101);
const b = new CivEngine(config, 20260101);
playout(a);
playout(b);
const snapA = JSON.stringify(a.snapshot());
const snapB = JSON.stringify(b.snapshot());
assert(snapA === snapB, '同 seed 快照不一致，谱系 / 链路 / 历史 / 事件抽取不可复现');
console.log(`同 seed 复现断言通过（含 lineage shares / links / history / pendingEvents）`);

assert(eventSeen, '5 个 seed 内未触发任何事件，事件层未生效');
console.log('事件触发断言通过');

// 阶段转移：常规对局之外，专用探针把状态推到对抗阶段，确认阶段判定可切换。
const phaseProbe = new CivEngine(config, 7);
phaseProbe.state.tension = 72;
phaseProbe.state.traits.severity = 50;
phaseProbe.settle();
const phaseProbeSnap = phaseProbe.snapshot();
const lastPhase = phaseProbeSnap.history[phaseProbeSnap.history.length - 1]?.phase;
assert(lastPhase === 'confrontation', `阶段判定未切到 confrontation，实际 ${lastPhase}`);
if (phaseSetOverall.size >= 2) phaseTransitionSeen = true;
assert(phaseTransitionSeen, '对局过程中未出现阶段转移');
console.log(`阶段判定与转移断言通过（出现阶段: ${[...phaseSetOverall].join(',')} / 探针 confrontation）`);

// 决策路线：日志条目与历史快照都携带 route，且与决策卡一致。
const routeProbe = new CivEngine(config, 11);
const hand = routeProbe.availableDecisions();
const picked = hand[0];
const decisionRecord = routeProbe.applyDecision(picked.id);
routeProbe.settle();
const routeSnap = routeProbe.snapshot();
assert(decisionRecord.route === picked.route, '决策日志条目 route 与决策卡不一致');
assert(routeSnap.history[routeSnap.history.length - 1].route === picked.route, '历史快照未记录本轮路线');
console.log(`决策路线断言通过（route=${picked.route}）`);

// 长期路线倾向：affinity 随决策累积并在 settle 后留存；路线门槛事件按 affinity 门控；新轨迹标记可推出。
const legacyProbe = new CivEngine(config, 21);
const legacyPick = legacyProbe.availableDecisions()[0];
legacyProbe.applyDecision(legacyPick.id);
const affinityBefore = { ...legacyProbe.state.routeAffinity };
legacyProbe.settle();
const affinityAfter = legacyProbe.state.routeAffinity;
assert(affinityAfter[legacyPick.route] === affinityBefore[legacyPick.route], '路线倾向在 settle 后被清空，未长期留存');
assert(Object.values(affinityAfter).every((v) => Number.isFinite(v) && v >= 0), '路线倾向存在非有限或负值');
assert(Number.isFinite(legacyProbe.state.routePressure.openness) && Number.isFinite(legacyProbe.state.routePressure.penetration), '持久压力字段存在非有限值');

const adaptEvent = legacyProbe.events.find((e) => e.id === 'ev_rare_specialist');
assert(adaptEvent, '路线门槛事件 ev_rare_specialist 未载入配置');
legacyProbe.turn = 3;
legacyProbe.state.traits.adaptability = 50;
legacyProbe.state.routeAffinity.adapt = 1;
const blockedMatch = legacyProbe._eventMatches(adaptEvent);
legacyProbe.state.routeAffinity.adapt = 2;
const openedMatch = legacyProbe._eventMatches(adaptEvent);
assert(!blockedMatch && openedMatch, '路线门槛事件条件未按 affinity 正确门控');

legacyProbe.state.routeAffinity = { expansion: 3, stealth: 0, fortify: 0, adapt: 0, integrate: 0 };
assert(legacyProbe.computeMarkers().includes('routeSpecialist'), 'routeSpecialist 标记未在单一路线高倾向时出现');
legacyProbe.state.routeAffinity = { expansion: 1, stealth: 1, fortify: 1, adapt: 0, integrate: 0 };
assert(legacyProbe.computeMarkers().includes('broadReach'), 'broadReach 标记未在三条路线并进时出现');
console.log('长期路线倾向 / 路线门槛事件 / 路线轨迹标记断言通过');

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
assert(!blockedSeen, '条件不满足的事件被错误抽中');
console.log('事件条件门控断言通过');

// 强制分裂：适应性达标、回合 ≥2 后菌株数为 2，存在 strain 记录，历史快照携带 strainId 与份额。
const splitProbe = new CivEngine(config, 42);
splitProbe.turn = 2;
splitProbe.state.traits.adaptability = 90;
splitProbe.lineage.strains[0].traits.adaptability = 90;
splitProbe.settle();
const splitSnap = splitProbe.snapshot();
assert(splitSnap.lineage.strains.length === 2, `分裂后菌株数应为 2，实际 ${splitSnap.lineage.strains.length}`);
assert(splitSnap.log.some((entry) => entry.type === 'strain'), '缺少 strain 类型日志记录');
const lastHistory = splitSnap.history[splitSnap.history.length - 1];
assert(lastHistory && lastHistory.strainId, '历史快照未携带 strainId');
assert(sharesSelfConsistent(splitSnap), '分裂后节点份额总和不自洽');
const splitSharesOk = splitSnap.lineage.strains.every((strain) =>
  Object.values(strain.shares ?? {}).every((v) => v >= 0 && v <= 100 && Number.isFinite(v)),
);
assert(splitSharesOk, '分裂后份额存在负值 / 越界 / NaN');
console.log('谱系分裂与份额断言通过（菌株数=2，strain 记录存在，history 含 strainId，份额合法）');

// 链路快照：9 条边，flow 0–100，active 为布尔值。
const linkProbe = new CivEngine(config, 5);
linkProbe.settle();
const linkSnap = linkProbe.snapshot();
assert(linkSnap.state.links.length === config.axes.links.length, '链路数量与配置不一致');
assert(linkSnap.state.links.every((l) => Number.isFinite(l.flow) && l.flow >= 0 && l.flow <= 100), '链路 flow 越界或 NaN');
console.log('链路快照断言通过');

// followup 链式事件：条件满足则结算并携带 chainParent；条件不满足则跳过、不留悬空记录。
const skipProbe = new CivEngine(config, 3);
skipProbe.pendingEvents = [{ parentEventId: 'ev_env_harvest', eventId: 'ev_opp_learning', dueTurn: 1 }];
const skipped = skipProbe._settleDueFollowups();
assert(skipped === null, '条件不满足的链式事件被错误结算');
assert(skipProbe.pendingEvents.length === 0, '被跳过的链式事件残留为悬空记录');
console.log('链式事件条件跳过断言通过');

const chainProbe = new CivEngine(config, 4);
chainProbe.turn = 2;
chainProbe.pendingEvents = [{ parentEventId: 'ev_spread_routes', eventId: 'ev_opp_learning', dueTurn: 2 }];
const chained = chainProbe._settleDueFollowups();
assert(chained && chained.type === 'event' && chained.chained === true, '链式事件未携带链式标记');
assert(chained && chained.chainParent === 'ev_spread_routes', '链式事件未记录父事件 id');
console.log('链式事件结算断言通过（chainParent 与 chained 标记存在）');

// 结局条件定向验证：把状态推到每个结局条件区间；需要阶段的结局同步设置阶段。
const probe = new CivEngine(config, 42);
for (const ending of config.endings.endings) {
  if (ending.condition.fallback) continue;
  const state = {};
  for (const axis of config.axes.axes) state[axis.id] = 50;
  state.reach = 30;
  state.phase = ending.condition.phase ?? 'latent';
  state.routeAffinity = {};
  for (const [axis, range] of Object.entries(ending.condition.all)) {
    state[axis] = range.min ?? range.max ?? 50;
  }
  for (const [rid, range] of Object.entries(ending.condition.routes ?? {})) {
    state.routeAffinity[rid] = range.min ?? 1;
  }
  probe.state = state;
  probe.ending = null;
  const matched = probe.evaluateEnding();
  assert(matched && matched.id === ending.id, `结局 ${ending.id} 条件未命中，实际 ${matched?.id}`);
}
console.log('结局条件断言通过');

console.log(`smoke test passed（${assertions} 条断言）`);
