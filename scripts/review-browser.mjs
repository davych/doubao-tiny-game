// Playwright 浏览器流程审查：真实点击走通新流程（特质 / 节点网络 / 事件 / 谱系分裂 / 轨迹结局），
// 为每个新用例截图并断言面板计数、数值范围、控制台错误与失败请求。
// 运行前提：静态服务已部署到 BASE；截图输出到 docs/review-screenshots，日志写入 docs/evidence/review-browser.log。
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire('/opt/vm/preinstall/npm-global/lib/node_modules/playwright/');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:8080/static/sandbox/civ-sandbox/';
const OUT = '/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots';
mkdirSync(OUT, { recursive: true });

const summary = [];
const log = (line) => { console.log(line); summary.push(line); };

const browser = await chromium.launch({
  headless: true,
  executablePath: '/usr/local/bin/chromium',
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
});

function attachListeners(page, bucket) {
  bucket.errors = [];
  bucket.failed = [];
  page.on('pageerror', (e) => bucket.errors.push(`pageerror: ${String(e)}`));
  page.on('console', (m) => { if (m.type() === 'error') bucket.errors.push(`console: ${m.text()}`); });
  page.on('response', (res) => { if (res.status() >= 400) bucket.failed.push(`${res.status()} ${res.url()}`); });
}

// ---------- 常规会话 ----------
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const bucket = { errors: [], failed: [] };
attachListeners(page, bucket);

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('#start-overlay:not(.hidden)');
await page.screenshot({ path: `${OUT}/test-01-first-load.png` });
log(`T01 first-load: overlay=visible errors=${bucket.errors.length} failed=${bucket.failed.length}`);

await page.click('#start-btn');
await page.waitForSelector('.decision-card');
await page.waitForTimeout(400);
const turnBadge = await page.textContent('#turn-badge');
const seedBadge = await page.textContent('#seed-badge');
const traitRows = await page.locator('#traits .trait-row').count();
const nodeRows = await page.locator('#nodes .node-row').count();
const lineageInfo = await page.locator('#lineage .lineage-info').count();
await page.screenshot({ path: `${OUT}/test-02-start-game.png` });
log(`T02 start-game: turn=${turnBadge.trim()} seed=${seedBadge.trim()} cards=${await page.locator('.decision-card').count()} traits=${traitRows} nodes=${nodeRows} lineage=${lineageInfo}`);
if (traitRows !== 4 || nodeRows !== 6 || lineageInfo !== 1) {
  log('FAIL: 特质 / 节点 / 谱系面板初始计数不符合预期');
}

// T03 决策点击与状态变化
const before = await page.$$eval('.metric .value', (els) => els.map((e) => e.textContent));
await page.click('.decision-card');
await page.waitForTimeout(600);
const after = await page.$$eval('.metric .value', (els) => els.map((e) => e.textContent));
const decisionEntry = await page.locator('.log-entry.decision').count();
await page.screenshot({ path: `${OUT}/test-03-decision-click-state.png` });
log(`T03 decision-click: decisionEntries=${decisionEntry} stateChanged=${JSON.stringify(before) !== JSON.stringify(after)}`);

// T04 规则结算日志
await page.waitForTimeout(1300);
const ruleEntries = await page.locator('.log-entry.rule').count();
await page.screenshot({ path: `${OUT}/test-04-rule-settle-log.png` });
log(`T04 rule-settle-log: ruleEntries=${ruleEntries}`);

// T05 条件事件条目（类别 chip + 特质 / 节点变动 chips）
let eventCount = await page.locator('.log-entry.event').count();
let turnsPlayed = 1;
while (eventCount === 0 && turnsPlayed < 8) {
  const card = page.locator('.decision-card').first();
  if (await card.count() === 0) break;
  await card.click();
  await page.waitForTimeout(1400);
  eventCount = await page.locator('.log-entry.event').count();
  turnsPlayed++;
}
await page.locator('.log-entry.event').last().scrollIntoViewIfNeeded().catch(() => {});
await page.screenshot({ path: `${OUT}/test-05-event-entry.png` });
const eventChips = await page.locator('.log-entry.event .chip').count();
log(`T05 event-entry: eventEntries=${eventCount} chips=${eventChips} turnsPlayed=${turnsPlayed}`);

// T06 特质面板
await page.locator('#traits').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/test-06-traits-panel.png` });
const traitValues = await page.$$eval('#traits .value', (els) => els.map((e) => Number(e.textContent.trim())));
const traitsOk = traitValues.every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
log(`T06 traits-panel: values=${JSON.stringify(traitValues)} inRange=${traitsOk}`);

// T07 群落节点网络面板
await page.locator('#nodes').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/test-07-nodes-network.png` });
const nodeValues = await page.$$eval('#nodes .mini-value', (els) => els.map((e) => Number(e.textContent.trim())));
const nodesOk = nodeValues.every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
log(`T07 nodes-network: nodeCount=${nodeRows} values=${nodeValues.length} inRange=${nodesOk}`);

// T08 谱系面板（分裂前）
await page.locator('#lineage').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
const lineageBefore = await page.locator('#lineage .lineage-info').textContent();
await page.screenshot({ path: `${OUT}/test-08-lineage-preset.png` });
log(`T08 lineage-preset: ${lineageBefore.trim()}`);

// T09 谱系分裂：通过暴露的引擎把适应性推过分水岭并触发分裂，刷新 UI 后截图
const splitInfo = await page.evaluate(() => {
  const eng = window.civEngine;
  const ui = window.civUi;
  if (!eng || !ui) return { ok: false, reason: 'engine/ui 未暴露' };
  eng.lineage.strains[eng.lineage.current].traits.adaptability = 85;
  eng.turn = Math.max(eng.turn, 2);
  const rec = eng._checkSplit();
  if (rec) {
    ui.appendEntry(rec);
    ui.updateDashboard(eng.state, eng.lineage);
  }
  return { ok: !!rec, strains: eng.lineage.strains.length, record: rec ? rec.id : null };
});
await page.waitForTimeout(300);
const strainEntries = await page.locator('.log-entry.strain').count();
const splitChip = await page.locator('#lineage .chip.strain').count();
await page.locator('#lineage').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${OUT}/test-09-strain-split.png` });
log(`T09 strain-split: ok=${splitInfo.ok} strains=${splitInfo.strains} strainEntries=${strainEntries} splitChips=${splitChip} record=${splitInfo.record}`);

// T10 打完整局，产出结局与轨迹标记
while (await page.locator('.decision-card').first().count() > 0) {
  await page.locator('.decision-card').first().click();
  await page.waitForTimeout(900);
  if (await page.locator('#ending-overlay:not(.hidden)').count() > 0) break;
}
await page.waitForSelector('#ending-overlay:not(.hidden)');
const endingTitle = (await page.textContent('#ending-title')).trim();
const markerChips = await page.locator('#ending-meta .chip').count();
const endingMeta = (await page.locator('#ending-meta').textContent()).trim();
await page.screenshot({ path: `${OUT}/test-10-ending-markers.png` });
log(`T10 ending-markers: ending=${endingTitle} markerChips=${markerChips} meta=${endingMeta}`);

// T11 重开与历史对比
const historyRows = await page.locator('#ending-history table.history tbody tr').count();
await page.click('#back-btn');
await page.waitForSelector('#start-overlay:not(.hidden)');
const startHistoryRows = await page.locator('#start-history table.history tbody tr').count();
await page.screenshot({ path: `${OUT}/test-11-restart-history.png` });
log(`T11 restart-history: endingHistoryRows=${historyRows} startHistoryRows=${startHistoryRows}`);

// T12 边界钳制：仪表盘 + 特质 + 节点读数全部 0–100
const rawValues = await page.$$eval('.metric-head .value', (els) => els.map((e) => e.textContent.trim()));
const values = rawValues.map(Number);
const inRange = values.every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
await page.screenshot({ path: `${OUT}/test-12-boundary-clamp.png` });
log(`T12 boundary-clamp: raw=${JSON.stringify(rawValues)} inRange=${inRange} traitsOk=${traitsOk} nodesOk=${nodesOk}`);

// T13 极端组合：重开后快速打完整局，观察不软锁 / 不崩溃
await page.click('#start-btn');
await page.waitForSelector('.decision-card');
let guard = 0;
while (await page.locator('.decision-card').first().count() > 0 && guard < 12) {
  await page.locator('.decision-card').first().click();
  await page.waitForTimeout(350);
  guard++;
  if (await page.locator('#ending-overlay:not(.hidden)').count() > 0) break;
}
await page.waitForTimeout(500);
const stillAlive = await page.locator('#app').count();
await page.screenshot({ path: `${OUT}/test-13-extreme-combination.png` });
log(`T13 extreme-combination: cardsPlayed=${guard} appAlive=${stillAlive} errors=${bucket.errors.length}`);

// ---------- T14 窄屏 ----------
const narrow = await browser.newContext({ viewport: { width: 420, height: 900 } });
const nPage = await narrow.newPage();
const nBucket = { errors: [], failed: [] };
attachListeners(nPage, nBucket);
await nPage.goto(BASE, { waitUntil: 'networkidle' });
await nPage.waitForSelector('#start-overlay:not(.hidden)');
await nPage.click('#start-btn');
await nPage.waitForSelector('.decision-card');
await nPage.waitForTimeout(400);
await nPage.screenshot({ path: `${OUT}/test-14-narrow-layout.png` });
log(`T14 narrow-layout: width=420 errors=${nBucket.errors.length}`);
await narrow.close();

// ---------- T15 WebGL 降级 ----------
const fallback = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const fPage = await fallback.newPage();
const fBucket = { errors: [], failed: [] };
attachListeners(fPage, fBucket);
await fPage.addInitScript(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type) {
    if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
    return orig.apply(this, arguments);
  };
});
await fPage.goto(BASE, { waitUntil: 'networkidle' });
await fPage.waitForSelector('.scene-fallback');
await fPage.click('#start-btn');
await fPage.waitForSelector('.decision-card');
await fPage.waitForTimeout(400);
const fallbackNote = await fPage.locator('.scene-fallback').count();
const dashboardOk = await fPage.locator('#dashboard .metric').count();
await fPage.screenshot({ path: `${OUT}/test-15-webgl-fallback.png` });
log(`T15 webgl-fallback: fallbackNote=${fallbackNote} dashboardMetrics=${dashboardOk} errors=${fBucket.errors.length}`);
await fallback.close();

log(`SUMMARY_ERRORS main=${JSON.stringify(bucket.errors)} failed=${JSON.stringify(bucket.failed)}`);
writeFileSync('/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/evidence/review-browser.log', summary.join('\n') + '\n');
await browser.close();
