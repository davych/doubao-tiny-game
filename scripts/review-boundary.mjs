import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = '/home/user/Doubao/chats/38457624818583298/civ-sandbox';
const load = (n) => JSON.parse(readFileSync(join(root, 'data', `${n}.json`), 'utf8'));
const config = {
  axes: load('axes'), decisions: load('decisions'), rules: load('rules'),
  endings: load('endings'), mutations: load('mutations'),
};
const { CivEngine } = await import(join(root, 'js/sim/engine.js'));

const results = [];
const report = (id, title, status, detail) => results.push({ id, title, status, detail });

// A. 钳制极端值
{
  const e = new CivEngine(config, 1);
  for (const axis of Object.keys(e.state)) { if (axis !== 'reach') e.state[axis] = -999; }
  // 对每个轴写入 0 增量，强制走一次钳制路径（正常对局所有变动均经 applyEffects）
  const zeroDelta = {};
  for (const axis of Object.keys(e.state)) { if (axis !== 'reach') zeroDelta[axis] = 0; }
  e.applyEffects(zeroDelta);
  e.applyEffects({ prosperity: 50, tension: 50 });
  e.applyReach(-999);
  const axesOk = Object.entries(e.state).filter(([k]) => k !== 'reach')
    .every(([, v]) => v >= 0 && v <= 100 && Number.isFinite(v));
  const reachOk = e.state.reach >= 0 && e.state.reach <= 100;
  report('B1', '状态轴与扩散度极端值钳制', axesOk && reachOk ? 'PASS' : 'FAIL',
    `axesOk=${axesOk} reachOk=${reachOk} reach=${e.state.reach}`);
}

// B. 同 seed 复现
{
  const a = new CivEngine(config, 777); const b = new CivEngine(config, 777);
  const play = (eng) => { while (!eng.isOver()) { const h = eng.availableDecisions(); eng.applyDecision(h[Math.floor(eng.rng() * h.length)].id); eng.settle(); if (!eng.isOver()) eng.advanceTurn(); } };
  play(a); play(b);
  const same = JSON.stringify(a.snapshot()) === JSON.stringify(b.snapshot());
  report('B2', '同 seed 快照（含衍变事件）可复现', same ? 'PASS' : 'FAIL', same ? '两轮快照完全一致' : '快照不一致');
}

// C. 空衍变事件池
{
  const cfg = { ...config, mutations: { mutations: [] } };
  const e = new CivEngine(cfg, 9);
  let crashed = false;
  try { while (!e.isOver()) { const h = e.availableDecisions(); e.applyDecision(h[Math.floor(e.rng() * h.length)].id); e.settle(); if (!e.isOver()) e.advanceTurn(); } } catch (err) { crashed = true; }
  const muts = e.snapshot().log.filter((x) => x.type === 'mutation');
  report('B3', '空衍变事件池不崩溃、不产生事件', !crashed && muts.length === 0 ? 'PASS' : 'FAIL',
    `crashed=${crashed} mutationCount=${muts.length}`);
}

// D. 零权重事件（校验脚本已拦截 weight<=0；探测引擎内部行为）
{
  const cfg = { ...config, axes: { ...config.axes }, mutations: { mutations: [{ id: 'm_zero', title: '零权', tag: 'trade', weight: 0, effects: { prosperity: 3, tension: -2 } }] } };
  const e = new CivEngine(cfg, 3);
  e.axesCfg.mutationChance = 1;
  let picked = null;
  try { picked = e._rollMutation(); } catch (err) { picked = { error: String(err) }; }
  report('B4', '零权重事件抽取（引擎内部边界）', picked && !picked.error ? 'WARN' : 'FAIL',
    picked?.error ? `抛错: ${picked.error}` : '权重 0 仍被选中（校验层已禁止 weight≤0，引擎未二次防护）');
}

// E. 决策用尽
{
  const e = new CivEngine(config, 5);
  for (const d of e.availableDecisions()) e.applyDecision(d.id);
  const empty = e.availableDecisions().length === 0;
  let throws = false; let errMsg = '';
  try { e.applyDecision('d_market'); } catch (err) { throws = true; errMsg = err.message; }
  report('B5', '决策卡用尽后的行为', empty && throws ? 'PASS' : 'WARN',
    `剩余手牌=${e.availableDecisions().length}；对未知/已用尽决策显式抛错=${throws}（${errMsg || '未抛错'}，非静默损坏）`);
}

// F. 结局条件重叠与命中顺序
{
  const overlap = [];
  for (const ending of config.endings.endings) {
    if (ending.condition.fallback) continue;
    const state = {};
    for (const axis of config.axes.axes) state[axis.id] = 50;
    for (const [axis, range] of Object.entries(ending.condition.all)) state[axis] = range.min ?? range.max ?? 50;
    const e = new CivEngine(config, 1); e.state = state; e.ending = null;
    const matched = e.evaluateEnding();
    const others = config.endings.endings.filter((o) => !o.condition.fallback && o.id !== ending.id)
      .filter((o) => Object.entries(o.condition.all).every(([axis, r]) => {
        const v = state[axis];
        return (r.min === undefined || v >= r.min) && (r.max === undefined || v <= r.max);
      }));
    if (others.length) overlap.push({ probe: ending.id, winner: matched.id, alsoMatch: others.map((o) => o.id) });
  }
  report('B6', '结局条件重叠与数组顺序优先', overlap.length === 0 ? 'PASS' : 'WARN',
    overlap.length ? `存在重叠，按数组顺序先登记者胜出：${JSON.stringify(overlap)}` : '各结局条件互不重叠');
}

// G. 大样本对局稳定性
{
  let bad = 0; const tally = {};
  for (let seed = 1; seed <= 400; seed++) {
    const e = new CivEngine(config, seed);
    while (!e.isOver()) { const h = e.availableDecisions(); e.applyDecision(h[Math.floor(e.rng() * h.length)].id); e.settle(); if (!e.isOver()) e.advanceTurn(); }
    const ending = e.evaluateEnding() ?? e.fallbackEnding();
    const snap = e.snapshot();
    const finite = Object.values(snap.state).every((v) => Number.isFinite(v));
    tally[ending.id] = (tally[ending.id] ?? 0) + 1;
    if (!ending || !finite || snap.turn > e.totalTurns + 1) bad++;
  }
  report('B7', '400 局对局无崩溃 / 无 NaN / 回合不越界', bad === 0 ? 'PASS' : 'FAIL',
    `bad=${bad} tally=${JSON.stringify(tally)}`);
}

for (const r of results) console.log(`${r.status}\t${r.id}\t${r.title}\t${r.detail}`);
const fails = results.filter((r) => r.status === 'FAIL');
process.exit(fails.length ? 1 : 0);
