// Playwright 浏览器流程审查：真实点击走通阶段模型 / 路线 / 节点网络 / 链路 / 谱系分裂 /
// 份额竞争 / 链式事件 / 历史曲线；为每个用例截图并断言面板计数、数值范围、阶段横幅、
// 待生效事件、历史曲线、控制台错误与失败请求。
// 运行前提：静态服务已部署到 BASE；截图输出到 docs/review-screenshots，日志写入 docs/evidence/review-browser.log。
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire('/opt/vm/preinstall/npm-global/lib/node_modules/playwright/');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:8080/static/sandbox/civ-sandbox/';
const ROOT = '/home/user/Doubao/chats/38457624818583298/civ-sandbox';
const OUT = `${ROOT}/docs/review-screenshots`;
mkdirSync(OUT, { recursive: true });

const summary = [];
const failures = [];
const log = (line) => { console.log(line); summary.push(line); };
const fail = (line) => { log(`FAIL: ${line}`); failures.push(line); };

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

// 折叠面板：审查截图按需展开对应分区；DOM 计数与选择器契约不变。
async function openPanel(page, panelId) {
  await page.evaluate((pid) => {
    const el = document.getElementById(pid);
    if (el && el.tagName === 'DETAILS') el.open = true;
  }, panelId);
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
if (bucket.errors.length > 0) fail(`T01 page/console errors: ${JSON.stringify(bucket.errors)}`);
if (bucket.failed.length > 0) fail(`T01 failed responses: ${JSON.stringify(bucket.failed)}`);

await page.click('#start-btn');
await page.waitForSelector('.decision-card');
await page.waitForTimeout(400);

// T02 开局手牌：决策卡（≤12）、特质 4 行、节点 6 行、谱系面板就位、阶段横幅可见
const turnBadge = (await page.textContent('#turn-badge')).trim();
const seedBadge = (await page.textContent('#seed-badge')).trim();
const cardCount = await page.locator('.decision-card').count();
const traitRows = await page.locator('#traits .trait-row').count();
const nodeRows = await page.locator('#nodes .node-row').count();
const nodeCountCfg = await page.evaluate(() => window.civEngine?.axesCfg?.nodes?.length ?? 0);
const lineageInfo = await page.locator('#lineage .lineage-info').count();
const bannerVisible = await page.locator('#phase-banner').isVisible();
await page.screenshot({ path: `${OUT}/test-02-start-game.png` });
log(`T02 start-game: turn=${turnBadge} seed=${seedBadge} cards=${cardCount} traits=${traitRows} nodes=${nodeRows} nodesCfg=${nodeCountCfg} lineage=${lineageInfo} banner=${bannerVisible}`);
if (!(cardCount >= 1 && cardCount <= 12)) fail(`T02 决策卡数量 ${cardCount} 不在 1–12`);
if (traitRows !== 4) fail(`T02 特质行数 ${traitRows} ≠ 4`);
if (nodeRows !== nodeCountCfg) fail(`T02 节点行数 ${nodeRows} ≠ 配置 ${nodeCountCfg}`);
if (lineageInfo !== 1) fail(`T02 谱系信息行数 ${lineageInfo} ≠ 1`);
if (!bannerVisible) fail('T02 阶段横幅不可见');

// T03 决策点击：仪表盘数值变化、decision 日志条目、决策卡路线 badge
const before = await page.$$eval('.metric .value', (els) => els.map((e) => e.textContent));
const routeBadgeBefore = await page.locator('.decision-card .route-chip').count();
await page.click('.decision-card');
await page.waitForTimeout(600);
const after = await page.$$eval('.metric .value', (els) => els.map((e) => e.textContent));
const decisionEntry = await page.locator('.log-entry.decision').count();
const routeBadgeAfter = await page.locator('.decision-card .route-chip').count();
await page.screenshot({ path: `${OUT}/test-03-decision-click-state.png` });
const stateChanged = JSON.stringify(before) !== JSON.stringify(after);
log(`T03 decision-click: decisionEntries=${decisionEntry} stateChanged=${stateChanged} routeBadges=${routeBadgeAfter}`);
if (decisionEntry < 1) fail('T03 未写入 decision 日志条目');
if (!stateChanged) fail('T03 仪表盘数值点击后未变化');
if (routeBadgeAfter < 1) fail('T03 决策卡缺少路线 badge');
void routeBadgeBefore;

// T04 规则结算日志条目与变动 chips
await page.waitForTimeout(1300);
await openPanel(page, 'log-panel');
const ruleEntries = await page.locator('.log-entry.rule').count();
const ruleChips = await page.locator('.log-entry.rule .chip').count();
await page.screenshot({ path: `${OUT}/test-04-rule-settle-log.png` });
log(`T04 rule-settle-log: ruleEntries=${ruleEntries} chips=${ruleChips}`);
if (ruleEntries < 1) fail('T04 缺少规则结算日志条目');

// T05 条件事件条目：类别 chip、特质/节点变动 chips；链式则断言 chained 标记与 chainParent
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
const lastEvent = page.locator('.log-entry.event').last();
await lastEvent.scrollIntoViewIfNeeded().catch(() => {});
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/test-05-event-entry.png` });
const eventChips = await lastEvent.locator('.chip').count();
const eventCategory = await lastEvent.locator('.chip.tag').first().textContent().catch(() => null);
const chained = await lastEvent.locator('.chain-chip').count();
const chainParent = await lastEvent.locator('.chip.tag', { hasText: '父事件' }).count();
const eventInfo = await lastEvent.evaluate((el) => {
  const entry = el;
  return { chained: entry.dataset?.chained ?? null };
}).catch(() => ({}));
log(`T05 event-entry: eventEntries=${eventCount} chips=${eventChips} category=${(eventCategory ?? '').trim()} chained=${chained} chainParent=${chainParent} turnsPlayed=${turnsPlayed} info=${JSON.stringify(eventInfo)}`);
if (eventCount < 1) fail('T05 对局中未出现事件条目');
if (eventCount >= 1) {
  if (eventChips < 1) fail('T05 事件条目缺少变动 chips');
  const engineChained = await page.evaluate(() => {
    const eng = window.civEngine;
    const rec = eng?.log?.find((r) => r.type === 'event' && r.chained);
    return rec ? { chained: true, chainParent: rec.chainParent } : null;
  });
  if (engineChained) {
    if (chained < 1) fail('T05 链式事件缺少 chained 标记 chip');
    if (chainParent < 1) fail('T05 链式事件缺少 chainParent 父事件 chip');
  }
}

// T06 特质面板：四条数值 0–100
await openPanel(page, 'traits-panel');
await page.locator('#traits').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/test-06-traits-panel.png` });
const traitValues = await page.$$eval('#traits .value', (els) => els.map((e) => Number(e.textContent.trim())));
const traitsOk = traitValues.length === 4 && traitValues.every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
log(`T06 traits-panel: values=${JSON.stringify(traitValues)} inRange=${traitsOk}`);
if (!traitsOk) fail(`T06 特质数值越界或非有限: ${JSON.stringify(traitValues)}`);

// T07 节点网络面板：每节点三字段 0–100；链路面板 #links 条目数 = 配置 links 数
await openPanel(page, 'nodes-panel');
await page.locator('#nodes').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/test-07-nodes-network.png` });
const nodeValues = await page.$$eval('#nodes .mini-value', (els) => els.map((e) => Number(e.textContent.trim())));
const nodesOk = nodeValues.length === nodeCountCfg * 3 && nodeValues.every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
const linkRows = await page.locator('#links .link-row').count();
const linkConfigCount = await page.evaluate(() => window.civEngine?.axesCfg?.links?.length ?? 9);
const linkDetail = await page.$$eval('#links .link-row', (rows) => rows.map((row) => ({
  endpoints: row.querySelector('.link-endpoints')?.textContent?.trim() ?? '',
  active: row.querySelector('.link-state')?.textContent?.trim() ?? '',
  flow: Number(row.querySelector('.link-flow-value')?.textContent?.trim() ?? 'NaN'),
})));
const linksOk = linkRows === linkConfigCount && linkDetail.every((l) => Number.isFinite(l.flow) && l.flow >= 0 && l.flow <= 100 && l.endpoints.length > 0);
// 地图场景：配置节点标记就位，每个节点带本地规则生成的确定性反馈文案（存入 dataset.feedback）。
const mapNodeCount = await page.locator('.map-node').count();
const mapFeedback = await page.$$eval('.map-node', (els) => els.map((el) => el.dataset.feedback ?? ''));
const mapOk = mapNodeCount === nodeCountCfg && mapFeedback.length === nodeCountCfg && mapFeedback.every((text) => text.length > 0);
log(`T07 nodes-network: nodeCount=${nodeRows} nodeValues=${nodeValues.length} inRange=${nodesOk} links=${linkRows} linksConfig=${linkConfigCount} linksOk=${linksOk} mapNodes=${mapNodeCount} mapFeedback=${mapFeedback.length} mapOk=${mapOk}`);
if (!nodesOk) fail(`T07 节点数值越界或非有限: ${JSON.stringify(nodeValues)}`);
if (linkRows !== linkConfigCount) fail(`T07 链路条目数 ${linkRows} ≠ 配置 ${linkConfigCount}`);
if (!linksOk) fail(`T07 链路条目缺少端点 / 状态 / 合法 flow: ${JSON.stringify(linkDetail)}`);
if (!mapOk) fail(`T07 地图节点或反馈文案缺失: nodes=${mapNodeCount} feedback=${JSON.stringify(mapFeedback)}`);

// T08 谱系面板（分裂前）：初代单分支
await openPanel(page, 'lineage-panel');
await page.locator('#lineage').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
const lineageBefore = (await page.locator('#lineage .lineage-info').textContent()).trim();
const strainCardsBefore = await page.locator('#lineage .strain-card').count();
await page.screenshot({ path: `${OUT}/test-08-lineage-preset.png` });
log(`T08 lineage-preset: info=${lineageBefore} strainCards=${strainCardsBefore}`);
if (strainCardsBefore !== 1) fail(`T08 分裂前分支卡片数 ${strainCardsBefore} ≠ 1`);

// T09 谱系分裂：复用 _checkSplit() 探针；分支数 2、strain 日志条目、份额存在且无负值、节点份额自洽
const splitInfo = await page.evaluate(() => {
  const eng = window.civEngine;
  const ui = window.civUi;
  if (!eng || !ui) return { ok: false, reason: 'engine/ui 未暴露' };
  eng.turn = Math.max(eng.turn, 2);
  eng.lineage.strains[eng.lineage.current].traits.adaptability = 85;
  const rec = eng._checkSplit();
  if (rec) {
    ui.appendEntry(rec);
    ui.updateDashboard(eng.state, eng.lineage);
  }
  const nodeShares = eng.state.nodes.map((n) => ({
    node: n.id,
    shares: eng.lineage.strains.map((strain) => strain.shares[n.id] ?? 0),
  }));
  const shareSelfConsistent = nodeShares.every((row) => {
    const sum = row.shares.reduce((a, b) => a + b, 0);
    return row.shares.every((v) => Number.isFinite(v) && v >= 0 && v <= 100) && sum >= 0 && sum <= 100;
  });
  return {
    ok: !!rec,
    strains: eng.lineage.strains.length,
    record: rec ? rec.id : null,
    shares: nodeShares,
    shareSelfConsistent,
  };
});
await page.waitForTimeout(300);
const strainEntries = await page.locator('.log-entry.strain').count();
const splitChip = await page.locator('#lineage .chip.strain').count();
const shareRows = await page.locator('#lineage .share-row').count();
await page.locator('#lineage').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${OUT}/test-09-strain-split.png` });
log(`T09 strain-split: ok=${splitInfo.ok} strains=${splitInfo.strains} strainEntries=${strainEntries} splitChips=${splitChip} shareRows=${shareRows} shareSelfConsistent=${splitInfo.shareSelfConsistent} record=${splitInfo.record}`);
if (!splitInfo.ok) fail('T09 _checkSplit 未返回分裂记录');
if (splitInfo.strains !== 2) fail(`T09 分裂后菌株数 ${splitInfo.strains} ≠ 2`);
if (strainEntries < 1) fail('T09 缺少 strain 类型日志记录');
if (!splitInfo.shareSelfConsistent) fail(`T09 份额存在负值 / 越界 / 节点总和不自洽: ${JSON.stringify(splitInfo.shares)}`);
if (shareRows !== nodeCountCfg * 2) fail(`T09 份额行 ${shareRows} ≠ ${nodeCountCfg * 2}（2 株 × ${nodeCountCfg} 节点）`);

// T10 打完整局：结局覆盖层、标题、标记 chips、分支数、结束阶段与路线统计
while (await page.locator('.decision-card').first().count() > 0) {
  await page.locator('.decision-card').first().click();
  await page.waitForTimeout(900);
  if (await page.locator('#ending-overlay:not(.hidden)').count() > 0) break;
}
await page.waitForSelector('#ending-overlay:not(.hidden)');
const endingTitle = (await page.textContent('#ending-title')).trim();
const markerChips = await page.locator('#ending-meta .chip').count();
const endingMeta = (await page.locator('#ending-meta').textContent()).trim();
const endingStats = await page.locator('#ending-stats .stat-cell').count();
await page.screenshot({ path: `${OUT}/test-10-ending-markers.png` });
log(`T10 ending-markers: ending=${endingTitle} markerChips=${markerChips} statCells=${endingStats} meta=${endingMeta}`);
if (!endingTitle || endingTitle === '–') fail('T10 结局标题缺失');
if (endingStats !== 5) fail(`T10 结局统计单元格 ${endingStats} ≠ 5（五轴）`);
if (!/分支数\s*\d/.test(endingMeta)) fail('T10 结局元信息缺少分支数');

// T11 重开后历史对比表行正常
const historyRows = await page.locator('#ending-history table.history tbody tr').count();
await page.click('#back-btn');
await page.waitForSelector('#start-overlay:not(.hidden)');
const startHistoryRows = await page.locator('#start-history table.history tbody tr').count();
await page.screenshot({ path: `${OUT}/test-11-restart-history.png` });
log(`T11 restart-history: endingHistoryRows=${historyRows} startHistoryRows=${startHistoryRows}`);
if (historyRows < 1) fail('T11 结局历史对比表无数据行');

// T12 边界钳制：仪表盘 + 特质 + 节点读数全部 0–100、无 NaN
await openPanel(page, 'dashboard-panel');
const dashboardRaw = await page.$$eval('#dashboard .metric .value', (els) => els.map((e) => e.textContent.trim()));
const dashboardValues = dashboardRaw.map(Number);
const dashboardOk = dashboardValues.every((v) => Number.isFinite(v) && v >= 0 && v <= 100);
await page.screenshot({ path: `${OUT}/test-12-boundary-clamp.png` });
log(`T12 boundary-clamp: dashboard=${JSON.stringify(dashboardRaw)} inRange=${dashboardOk} traitsOk=${traitsOk} nodesOk=${nodesOk}`);
if (!dashboardOk) fail(`T12 仪表盘读数越界 / NaN: ${JSON.stringify(dashboardRaw)}`);
if (!traitsOk) fail('T12 特质读数越界 / NaN');
if (!nodesOk) fail('T12 节点读数越界 / NaN');

// T13 极端组合连续对局不崩溃、不软锁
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
if (stillAlive !== 1) fail('T13 主界面元素丢失，可能崩溃');
if (bucket.errors.length > 0) fail(`T13 运行期错误: ${JSON.stringify(bucket.errors)}`);

// T16 阶段横幅特写：#phase-banner 文案 / 颜色随 phase
const phaseInfo = await page.evaluate(() => {
  const eng = window.civEngine;
  const label = document.getElementById('phase-label')?.textContent?.trim() ?? '';
  const desc = document.getElementById('phase-desc')?.textContent?.trim() ?? '';
  const chip = document.getElementById('phase-chip');
  const banner = document.getElementById('phase-banner');
  return {
    phase: eng?.state?.phase ?? null,
    label,
    desc,
    chipColor: chip?.style?.backgroundColor ?? '',
    bannerBorder: banner?.style?.borderColor ?? '',
  };
});
await page.locator('#phase-banner').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/test-17-phase-banner.png` });
const phaseBannerOk = !!phaseInfo.phase && phaseInfo.label.length > 0 && phaseInfo.desc.length > 0
  && phaseInfo.chipColor.length > 0 && phaseInfo.bannerBorder.length > 0;
log(`T16 phase-banner: ${JSON.stringify(phaseInfo)} bannerOk=${phaseBannerOk}`);
if (!phaseBannerOk) fail(`T16 阶段横幅文案 / 颜色未渲染: ${JSON.stringify(phaseInfo)}`);

// T17 待生效链式事件面板 #pending-list：引擎探针注入一条 pending 后刷新面板
const pendingInfo = await page.evaluate(() => {
  const eng = window.civEngine;
  const ui = window.civUi;
  if (!eng || !ui) return { ok: false };
  eng.pendingEvents = [{ parentEventId: 'ev_spread_routes', eventId: 'ev_spread_word', dueTurn: Math.max(eng.turn + 1, 2) }];
  ui.renderPending(eng.pendingEvents);
  const rows = document.querySelectorAll('#pending-list .pending-row');
  const first = rows[0];
  return {
    ok: true,
    rowCount: rows.length,
    due: first?.querySelector('.pending-due')?.textContent?.trim() ?? '',
    event: first?.querySelector('.pending-event')?.textContent?.trim() ?? '',
    parent: first?.querySelector('.pending-parent')?.textContent?.trim() ?? '',
  };
});
await openPanel(page, 'pending-panel');
await page.locator('#pending-panel').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/test-18-pending-list.png` });
const pendingOk = pendingInfo.ok && pendingInfo.rowCount === 1 && pendingInfo.event.length > 0 && pendingInfo.parent.includes('ev_spread_routes');
log(`T17 pending-list: ${JSON.stringify(pendingInfo)} pendingOk=${pendingOk}`);
if (!pendingOk) fail(`T17 待生效事件面板未正确渲染: ${JSON.stringify(pendingInfo)}`);

// T18 历史曲线 #history-chart：SVG 含 polyline（或 path）
const chartInfo = await page.evaluate(() => {
  const container = document.getElementById('history-chart');
  const svg = container?.querySelector('svg');
  const polylines = svg ? svg.querySelectorAll('polyline').length : 0;
  const paths = svg ? svg.querySelectorAll('path').length : 0;
  return { hasSvg: !!svg, polylines, paths, historyLen: window.civEngine?.history?.length ?? 0 };
});
await openPanel(page, 'history-panel');
await page.locator('#history-panel').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/test-19-history-chart.png` });
const chartOk = chartInfo.hasSvg && (chartInfo.polylines > 0 || chartInfo.paths > 0) && chartInfo.historyLen >= 1;
log(`T18 history-chart: ${JSON.stringify(chartInfo)} chartOk=${chartOk}`);
if (!chartOk) fail(`T18 历史曲线 SVG / 折线缺失: ${JSON.stringify(chartInfo)}`);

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
const narrowMetrics = await nPage.evaluate(() => ({
  scrollWidth: document.documentElement.scrollWidth,
  clientWidth: document.documentElement.clientWidth,
  panels: document.querySelectorAll('.panel').length,
}));
const narrowOk = narrowMetrics.scrollWidth <= narrowMetrics.clientWidth + 16;
await nPage.screenshot({ path: `${OUT}/test-14-narrow-layout.png` });
log(`T14 narrow-layout: width=420 scrollWidth=${narrowMetrics.scrollWidth} clientWidth=${narrowMetrics.clientWidth} panels=${narrowMetrics.panels} noOverflow=${narrowOk} errors=${nBucket.errors.length}`);
if (!narrowOk) fail(`T14 窄屏横向溢出: scrollWidth=${narrowMetrics.scrollWidth} > clientWidth=${narrowMetrics.clientWidth}`);
if (nBucket.errors.length > 0) fail(`T14 窄屏错误: ${JSON.stringify(nBucket.errors)}`);
await narrow.close();

// ---------- T15 无 WebGL 环境下的地图降级 ----------
// 地图场景为纯 SVG / DOM，不依赖 WebGL；本用例在禁用 WebGL 的环境下确认地图与状态面板照常渲染。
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
await fPage.waitForSelector('#scene svg');
await fPage.click('#start-btn');
await fPage.waitForSelector('.decision-card');
await fPage.waitForTimeout(400);
const mapSvg = await fPage.locator('#scene svg').count();
const fallbackMapNodes = await fPage.locator('.map-node').count();
const fallbackCfgCount = await fPage.evaluate(() => window.civEngine?.axesCfg?.nodes?.length ?? 0);
const fallbackNote = await fPage.locator('.scene-fallback').count();
const fallbackMetrics = await fPage.locator('#dashboard .metric').count();
await fPage.screenshot({ path: `${OUT}/test-15-webgl-fallback.png` });
log(`T15 webgl-fallback: mapSvg=${mapSvg} mapNodes=${fallbackMapNodes} fallbackCfg=${fallbackCfgCount} fallbackNote=${fallbackNote} dashboardMetrics=${fallbackMetrics} errors=${fBucket.errors.length}`);
if (mapSvg < 1) fail('T15 无 WebGL 环境下地图 SVG 未渲染');
if (fallbackMapNodes !== fallbackCfgCount) fail(`T15 降级路径地图节点数 ${fallbackMapNodes} ≠ 配置 ${fallbackCfgCount}`);
if (fallbackMetrics < 5) fail(`T15 降级后仪表盘指标渲染不全: ${fallbackMetrics}`);
if (fBucket.errors.length > 0) fail(`T15 降级路径错误: ${JSON.stringify(fBucket.errors)}`);
await fallback.close();

log(`SUMMARY_ERRORS main=${JSON.stringify(bucket.errors)} failed=${JSON.stringify(bucket.failed)}`);
log(`SUMMARY_FAILURES count=${failures.length}`);
writeFileSync(`${ROOT}/docs/evidence/review-browser.log`, summary.join('\n') + '\n');
await browser.close();

if (failures.length > 0) {
  console.error(`审查失败 ${failures.length} 项：`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
