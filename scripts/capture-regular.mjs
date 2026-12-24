// 常规对局截图与边界审查 harness 截图：真实浏览器操作，输出到 docs/screenshots 与 docs/review-screenshots。
// 覆盖阶段 B 新面板：阶段横幅、链路面板、谱系份额、待生效事件、历史曲线在常规截图中可见。
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire('/opt/vm/preinstall/npm-global/lib/node_modules/playwright/');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:8080/static/sandbox/civ-sandbox/';
const ROOT = '/home/user/Doubao/chats/38457624818583298/civ-sandbox';
const DOCS = `${ROOT}/docs`;
mkdirSync(`${DOCS}/screenshots`, { recursive: true });
mkdirSync(`${DOCS}/review-screenshots`, { recursive: true });

const logLines = [];
const log = (line) => { console.log(line); logLines.push(line); };

const browser = await chromium.launch({
  headless: true,
  executablePath: '/usr/local/bin/chromium',
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
});

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('#start-overlay:not(.hidden)');
await page.screenshot({ path: `${DOCS}/screenshots/start-screen.png` });
log('regular start-screen: overlay visible, errors=0 pending');

await page.click('#start-btn');
await page.waitForSelector('.decision-card');
await page.waitForTimeout(400);
const handInfo = await page.evaluate(() => ({
  cards: document.querySelectorAll('.decision-card').length,
  traits: document.querySelectorAll('#traits .trait-row').length,
  nodes: document.querySelectorAll('#nodes .node-row').length,
  links: document.querySelectorAll('#links .link-row').length,
  banner: document.getElementById('phase-banner')?.textContent?.trim()?.length ?? 0,
}));
await page.screenshot({ path: `${DOCS}/screenshots/turn-1-hand.png` });
log(`regular turn-1-hand: cards=${handInfo.cards} traits=${handInfo.traits} nodes=${handInfo.nodes} links=${handInfo.links} bannerChars=${handInfo.banner}`);

await page.click('.decision-card');
await page.waitForTimeout(1400);
const playInfo = await page.evaluate(() => ({
  decisionEntries: document.querySelectorAll('.log-entry.decision').length,
  ruleEntries: document.querySelectorAll('.log-entry.rule').length,
  chartSvg: document.querySelectorAll('#history-chart svg').length,
  pendingRows: document.querySelectorAll('#pending-list .pending-row').length,
}));
await page.screenshot({ path: `${DOCS}/screenshots/turn-1-play.png` });
log(`regular turn-1-play: decisions=${playInfo.decisionEntries} rules=${playInfo.ruleEntries} chartSvg=${playInfo.chartSvg} pendingRows=${playInfo.pendingRows} errors=${errors.length}`);

// 边界钳制 harness（轴 / 扩散度 / 特质 / 节点字段 / 菌株份额）
await page.goto(`${BASE}docs/review-boundary.html`, { waitUntil: 'networkidle' });
await page.waitForSelector('#boundary-rows tr');
const rowCount = await page.locator('#boundary-rows tr').count();
const failCount = await page.locator('#boundary-rows tr:has-text("失败")').count();
await page.screenshot({ path: `${DOCS}/review-screenshots/test-16-boundary-clamp-harness.png` });
log(`harness rows=${rowCount} fails=${failCount} errors=${errors.length}`);

writeFileSync(`${ROOT}/docs/evidence/capture-regular.log`, logLines.join('\n') + '\n');
await browser.close();

if (failCount > 0 || errors.length > 0) {
  console.error(`常规截图审查异常：fails=${failCount} errors=${errors.length}`);
  process.exit(1);
}
