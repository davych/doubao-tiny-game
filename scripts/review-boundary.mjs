import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = '/home/user/Doubao/chats/38457624818583298/civ-sandbox';
const load = (n) => JSON.parse(readFileSync(join(root, 'data', `${n}.json`), 'utf8'));
const config = {
  axes: load('axes'), decisions: load('decisions'), rules: load('rules'),
  endings: load('endings'), events: load('events'),
};
const { CivEngine } = await import(join(root, 'js/sim/engine.js'));

const results = [];
const report = (id, title, status, detail) => results.push({ id, title, status, detail });

function stateFinite(snap) {
  const state = snap.state;
  const axesOk = Object.entries(state)
    .filter(([k]) => !['reach', 'traits', 'nodes', 'links', 'phase', 'routeAffinity', 'routePressure', 'routeTrail'].includes(k))
    .every(([, v]) => Number.isFinite(v));
  const reachOk = Number.isFinite(state.reach);
  const traitsOk = Object.values(state.traits ?? {}).every((v) => Number.isFinite(v));
  const nodesOk = (state.nodes ?? []).every((n) =>
    Object.values(n).filter((v) => typeof v === 'number').every((v) => Number.isFinite(v)),
  );
  const linksOk = (state.links ?? []).every((l) => Number.isFinite(l.flow) && l.flow >= 0 && l.flow <= 100);
  const sharesOk = snap.lineage.strains.every((strain) =>
    Object.values(strain.shares ?? {}).every((v) => Number.isFinite(v) && v >= 0 && v <= 100),
  );
  const pendingOk = snap.pendingEvents.every((p) => Number.isFinite(p.dueTurn));
  return axesOk && reachOk && traitsOk && nodesOk && linksOk && sharesOk && pendingOk;
}

function sharesSelfConsistent(snap) {
  for (const node of snap.state.nodes ?? []) {
    const nid = node.id;
    const sum = snap.lineage.strains.reduce((acc, strain) => acc + (strain.shares[nid] ?? 0), 0);
    if (sum < 0 || sum > 100) return false;
  }
  return true;
}

// B1. 钳制极端值（五轴 / reach / 特质 / 节点字段 / 份额 / 链路 flow）
{
  const e = new CivEngine(config, 1);
  for (const axis of Object.keys(e.state)) {
    if (!['reach', 'traits', 'nodes', 'links', 'phase'].includes(axis)) e.state[axis] = -999;
  }
  for (const tid of Object.keys(e.state.traits)) e.state.traits[tid] = -999;
  for (const node of e.state.nodes) {
    node.penetration = -999; node.openness = -999; node.resistance = -999;
  }
  const zeroDelta = {};
  for (const axis of Object.keys(e.state)) {
    if (!['reach', 'traits', 'nodes', 'links', 'phase'].includes(axis)) zeroDelta[axis] = 0;
  }
  e.applyEffects(zeroDelta);
  e.applyEffects({ prosperity: 50, tension: 50 });
  const allTraits = Object.fromEntries(Object.keys(e.state.traits).map((tid) => [tid, 0]));
  e.applyTraits(allTraits);
  e.applyTraits(Object.fromEntries(Object.keys(e.state.traits).map((tid) => [tid, 50])));
  const allNodeEffects = {};
  for (const node of e.state.nodes) {
    allNodeEffects[node.id] = { penetration: 0, openness: 0, resistance: 0 };
  }
  e.applyNodeEffects(allNodeEffects);
  for (const node of e.state.nodes) {
    allNodeEffects[node.id] = { penetration: 50, openness: 50, resistance: 50 };
  }
  e.applyNodeEffects(allNodeEffects);
  e.applyReach(-999);

  const axesOk = Object.entries(e.state)
    .filter(([k]) => !['reach', 'traits', 'nodes', 'links', 'phase', 'routeAffinity', 'routePressure', 'routeTrail'].includes(k))
    .every(([, v]) => v >= 0 && v <= 100 && Number.isFinite(v));
  const reachOk = e.state.reach >= 0 && e.state.reach <= 100;
  const traitsOk = Object.values(e.state.traits).every((v) => v >= 0 && v <= 100 && Number.isFinite(v));
  const nodesOk = e.state.nodes.every((n) =>
    ['penetration', 'openness', 'resistance'].every((f) => n[f] >= 0 && n[f] <= 100 && Number.isFinite(n[f])),
  );
  const sharesOk = e.lineage.strains.every((strain) =>
    Object.values(strain.shares ?? {}).every((v) => v >= 0 && v <= 100 && Number.isFinite(v)),
  );
  report('B1', '状态轴 / 扩散度 / 特质 / 节点 / 份额极端值钳制', axesOk && reachOk && traitsOk && nodesOk && sharesOk ? 'PASS' : 'FAIL',
    `axesOk=${axesOk} reachOk=${reachOk} traitsOk=${traitsOk} nodesOk=${nodesOk} sharesOk=${sharesOk}`);
}

// B2. 同 seed 复现（含谱系份额、链路、历史、事件链、pendingEvents）
{
  const a = new CivEngine(config, 777); const b = new CivEngine(config, 777);
  const play = (eng) => { while (!eng.isOver()) { const h = eng.availableDecisions(); eng.applyDecision(h[Math.floor(eng.rng() * h.length)].id); eng.settle(); if (!eng.isOver()) eng.advanceTurn(); } };
  play(a); play(b);
  const same = JSON.stringify(a.snapshot()) === JSON.stringify(b.snapshot());
  report('B2', '同 seed 快照（含 lineage shares / links / history / pendingEvents）可复现', same ? 'PASS' : 'FAIL', same ? '两轮快照完全一致' : '快照不一致');
}

// B3. 空事件池不崩溃、不产生事件
{
  const cfg = { ...config, events: { events: [] } };
  const e = new CivEngine(cfg, 9);
  let crashed = false;
  try { while (!e.isOver()) { const h = e.availableDecisions(); e.applyDecision(h[Math.floor(e.rng() * h.length)].id); e.settle(); if (!e.isOver()) e.advanceTurn(); } } catch (err) { crashed = true; }
  const evs = e.snapshot().log.filter((x) => x.type === 'event');
  report('B3', '空事件池不崩溃、不产生事件', !crashed && evs.length === 0 ? 'PASS' : 'FAIL',
    `crashed=${crashed} eventCount=${evs.length}`);
}

// B4. 零权重事件池返回 null（引擎内部边界）
{
  const cfg = { ...config, events: { events: [{ id: 'ev_zero', title: '零权', flavor: 'x', category: 'spread', tag: 'trade', weight: 0, effects: { prosperity: 3, tension: -2 } }] } };
  const e = new CivEngine(cfg, 3);
  e.axesCfg.eventChance = 1;
  let picked = null; let errMsg = '';
  try { picked = e._rollEvent(); } catch (err) { errMsg = String(err); }
  report('B4', '零权重事件池返回 null', picked === null && !errMsg ? 'PASS' : 'FAIL',
    errMsg ? `抛错: ${errMsg}` : `picked=${picked?.id ?? null}`);
}

// B5. 决策用尽 / 未知决策显式抛错
{
  const e = new CivEngine(config, 5);
  for (const d of e.availableDecisions()) e.applyDecision(d.id);
  const empty = e.availableDecisions().length === 0;
  let throws = false; let errMsg = '';
  try { e.applyDecision('d_market'); } catch (err) { throws = true; errMsg = err.message; }
  report('B5', '决策卡用尽后的行为', empty && throws ? 'PASS' : 'WARN',
    `剩余手牌=${e.availableDecisions().length}；对未知/已用尽决策显式抛错=${throws}（${errMsg || '未抛错'}，非静默损坏）`);
}

// B6. 结局条件重叠与命中顺序
{
  const overlap = [];
  for (const ending of config.endings.endings) {
    if (ending.condition.fallback) continue;
    const state = {};
    for (const axis of config.axes.axes) state[axis.id] = 50;
    state.phase = ending.condition.phase ?? 'latent';
    for (const [axis, range] of Object.entries(ending.condition.all)) state[axis] = range.min ?? range.max ?? 50;
    const e = new CivEngine(config, 1); e.state = state; e.ending = null;
    const matched = e.evaluateEnding();
    const others = config.endings.endings.filter((o) => !o.condition.fallback && o.id !== ending.id)
      .filter((o) => (o.condition.phase === undefined || o.condition.phase === state.phase))
      .filter((o) => Object.entries(o.condition.all).every(([axis, r]) => {
        const v = state[axis];
        return (r.min === undefined || v >= r.min) && (r.max === undefined || v <= r.max);
      }));
    if (others.length) overlap.push({ probe: ending.id, winner: matched.id, alsoMatch: others.map((o) => o.id) });
  }
  report('B6', '结局条件重叠与数组顺序优先', overlap.length === 0 ? 'PASS' : 'WARN',
    overlap.length ? `存在重叠，按数组顺序先登记者胜出：${JSON.stringify(overlap)}` : '各结局条件互不重叠');
}

// B7. 大样本对局稳定性（无崩溃 / 无 NaN / 份额自洽 / 回合不越界）
{
  let bad = 0; const tally = {};
  for (let seed = 1; seed <= 400; seed++) {
    const e = new CivEngine(config, seed);
    while (!e.isOver()) { const h = e.availableDecisions(); e.applyDecision(h[Math.floor(e.rng() * h.length)].id); e.settle(); if (!e.isOver()) e.advanceTurn(); }
    const ending = e.evaluateEnding() ?? e.fallbackEnding();
    const snap = e.snapshot();
    const finite = stateFinite(snap);
    const shareOk = sharesSelfConsistent(snap);
    tally[ending.id] = (tally[ending.id] ?? 0) + 1;
    if (!ending || !finite || !shareOk || snap.turn > e.totalTurns + 1) bad++;
  }
  report('B7', '400 局对局无崩溃 / 无 NaN / 份额自洽 / 回合不越界', bad === 0 ? 'PASS' : 'FAIL',
    `bad=${bad} tally=${JSON.stringify(tally)}`);
}

// B8. 分裂不超过 maxStrains
{
  const maxStrains = config.axes.strain.maxStrains ?? 2;
  let over = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const e = new CivEngine(config, seed);
    while (!e.isOver()) {
      const h = e.availableDecisions();
      e.applyDecision(h[Math.floor(e.rng() * h.length)].id);
      e.state.traits.adaptability = Math.max(e.state.traits.adaptability, 80);
      e.lineage.strains[e.lineage.current].traits.adaptability = 80;
      e.settle();
      if (!e.isOver()) e.advanceTurn();
    }
    if (e.lineage.strains.length > maxStrains) over++;
  }
  report('B8', '谱系分裂不超过 maxStrains', over === 0 ? 'PASS' : 'FAIL', `over=${over} maxStrains=${maxStrains}`);
}

// B9. 条件门控事件不被抽取
{
  const blocked = {
    id: 'ev_blocked', title: '阻断', flavor: 'x', category: 'spread', tag: 'trade', weight: 3,
    effects: { prosperity: 3, tension: -2 }, conditions: { minTurn: 99 },
  };
  const gated = { ...config, events: { events: [blocked, ...config.events.events] } };
  let blockedSeen = false;
  for (let seed = 1; seed <= 50; seed++) {
    const e = new CivEngine(gated, seed);
    while (!e.isOver()) { const h = e.availableDecisions(); e.applyDecision(h[Math.floor(e.rng() * h.length)].id); e.settle(); if (!e.isOver()) e.advanceTurn(); }
    if (e.snapshot().log.some((x) => x.id === 'ev_blocked')) blockedSeen = true;
  }
  report('B9', '条件不满足的事件不进入抽取池', !blockedSeen ? 'PASS' : 'FAIL', `blockedSeen=${blockedSeen}`);
}

// B10. history 长度与回合结算次数一致
{
  const e = new CivEngine(config, 11);
  let settles = 0;
  while (!e.isOver()) {
    const h = e.availableDecisions();
    e.applyDecision(h[Math.floor(e.rng() * h.length)].id);
    e.settle(); settles++;
    if (!e.isOver()) e.advanceTurn();
  }
  const histLen = e.snapshot().history.length;
  report('B10', 'history 长度与回合结算次数一致', histLen === settles ? 'PASS' : 'FAIL',
    `history=${histLen} settles=${settles}`);
}

// B11. 极端决策组合连续对局不崩溃（每局依次打出全部决策卡，强制高分适应性触发分裂）
{
  let crashed = false; let bad = 0;
  const eventIds = new Set(config.events.events.map((e) => e.id));
  for (let seed = 1; seed <= 30; seed++) {
    const e = new CivEngine(config, seed * 13);
    try {
      while (!e.isOver()) {
        const h = e.availableDecisions();
        const pick = h[seed % h.length];
        e.applyDecision(pick.id);
        e.state.traits.adaptability = Math.max(e.state.traits.adaptability, 80);
        e.lineage.strains[e.lineage.current].traits.adaptability = 80;
        e.settle();
        if (!e.isOver()) e.advanceTurn();
      }
      const snap = e.snapshot();
      if (!stateFinite(snap) || !sharesSelfConsistent(snap)) bad++;
      for (const p of snap.pendingEvents) {
        if (!eventIds.has(p.eventId)) bad++;
      }
    } catch (err) {
      crashed = true;
      console.error(err);
    }
  }
  report('B11', '极端决策组合连续对局不崩溃 / 无 NaN / pending 引用合法', !crashed && bad === 0 ? 'PASS' : 'FAIL',
    `crashed=${crashed} bad=${bad}`);
}

// B12. 份额边界：无负值、无越界、节点总和 ≤100（含分裂后竞争回合）
{
  let bad = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const e = new CivEngine(config, seed * 7);
    while (!e.isOver()) {
      const h = e.availableDecisions();
      e.applyDecision(h[Math.floor(e.rng() * h.length)].id);
      e.state.traits.adaptability = Math.max(e.state.traits.adaptability, 80);
      e.lineage.strains[e.lineage.current].traits.adaptability = 80;
      e.settle();
      if (!e.isOver()) e.advanceTurn();
    }
    const snap = e.snapshot();
    if (!sharesSelfConsistent(snap)) bad++;
  }
  report('B12', '菌株份额竞争后无负值 / 越界 / 节点总和自洽', bad === 0 ? 'PASS' : 'FAIL', `bad=${bad}`);
}

for (const r of results) console.log(`${r.status}\t${r.id}\t${r.title}\t${r.detail}`);
const fails = results.filter((r) => r.status === 'FAIL');
process.exit(fails.length ? 1 : 0);
