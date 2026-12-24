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
await page.screenshot({ path: `${OUT}/test-02-start-game.png` });
log(`T02 start-game: turn=${turnBadge.trim()} seed=${seedBadge.trim()} cards=${await page.locator('.decision-card').count()}`);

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

// T05 衍变事件触发（推进回合直到出现 mutation 条目）
let mutationCount = await page.locator('.log-entry.mutation').count();
let turnsPlayed = 1;
while (mutationCount === 0 && turnsPlayed < 8) {
  const card = page.locator('.decision-card').first();
  if (await card.count() === 0) break;
  await card.click();
  await page.waitForTimeout(1400);
  mutationCount = await page.locator('.log-entry.mutation').count();
  turnsPlayed++;
}
await page.locator('.log-entry.mutation').last().scrollIntoViewIfNeeded().catch(() => {});
await page.screenshot({ path: `${OUT}/test-05-mutation-event.png` });
log(`T05 mutation-event: mutationEntries=${mutationCount} turnsPlayed=${turnsPlayed}`);

// T06 扩散度芯片 / 放大标记
const reachChips = await page.locator('.chip.reach').count();
const amplified = await page.getByText('扩散放大').count();
await page.screenshot({ path: `${OUT}/test-06-reach-chip-amplify.png` });
log(`T06 reach-chip-amplify: reachChips=${reachChips} amplifiedMarkers=${amplified}`);

// T07 边界钳制（仪表盘数值 0–100）
const rawValues = await page.$$eval('.metric-head .value', (els) => els.map((e) => e.textContent.trim()));
const values = rawValues.map(Number);
const inRange = values.every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
await page.screenshot({ path: `${OUT}/test-07-boundary-clamp.png` });
log(`T07 boundary-clamp: raw=${JSON.stringify(rawValues)} values=${JSON.stringify(values)} inRange=${inRange}`);

// 打完整局，产出结局与历史
while (await page.locator('.decision-card').first().count() > 0) {
  await page.locator('.decision-card').first().click();
  await page.waitForTimeout(900);
  if (await page.locator('#ending-overlay:not(.hidden)').count() > 0) break;
}
await page.waitForSelector('#ending-overlay:not(.hidden)');
const endingTitle = (await page.textContent('#ending-title')).trim();
await page.screenshot({ path: `${OUT}/test-09-ending-fallback.png` });
log(`T09 ending-fallback: ending=${endingTitle}`);

// T08 重开与历史对比
const historyRows = await page.locator('#ending-history table.history tbody tr').count();
await page.click('#back-btn');
await page.waitForSelector('#start-overlay:not(.hidden)');
const startHistoryRows = await page.locator('#start-history table.history tbody tr').count();
await page.screenshot({ path: `${OUT}/test-08-restart-history.png` });
log(`T08 restart-history: endingHistoryRows=${historyRows} startHistoryRows=${startHistoryRows}`);

// T12 极端组合：重开后快速打完整局，观察不软锁 / 不崩溃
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
await page.screenshot({ path: `${OUT}/test-12-extreme-combination.png` });
log(`T12 extreme-combination: cardsPlayed=${guard} appAlive=${stillAlive} errors=${bucket.errors.length}`);

// ---------- T11 窄屏 ----------
const narrow = await browser.newContext({ viewport: { width: 420, height: 900 } });
const nPage = await narrow.newPage();
const nBucket = { errors: [], failed: [] };
attachListeners(nPage, nBucket);
await nPage.goto(BASE, { waitUntil: 'networkidle' });
await nPage.waitForSelector('#start-overlay:not(.hidden)');
await nPage.click('#start-btn');
await nPage.waitForSelector('.decision-card');
await nPage.waitForTimeout(400);
await nPage.screenshot({ path: `${OUT}/test-11-narrow-layout.png` });
log(`T11 narrow-layout: width=420 errors=${nBucket.errors.length}`);
await narrow.close();

// ---------- T10 WebGL 降级 ----------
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
await fPage.screenshot({ path: `${OUT}/test-10-webgl-fallback.png` });
log(`T10 webgl-fallback: fallbackNote=${fallbackNote} dashboardMetrics=${dashboardOk} errors=${fBucket.errors.length}`);
await fallback.close();

log(`SUMMARY_ERRORS main=${JSON.stringify(bucket.errors)} failed=${JSON.stringify(bucket.failed)}`);
writeFileSync('/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/evidence/review-browser.log', summary.join('\n') + '\n');
await browser.close();
