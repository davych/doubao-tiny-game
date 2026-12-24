// 常规对局截图与边界审查 harness 截图：真实浏览器操作，输出到 docs/screenshots 与 docs/review-screenshots。
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire('/opt/vm/preinstall/npm-global/lib/node_modules/playwright/');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:8080/static/sandbox/civ-sandbox/';
const ROOT = '/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs';
mkdirSync(`${ROOT}/screenshots`, { recursive: true });
mkdirSync(`${ROOT}/review-screenshots`, { recursive: true });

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
await page.screenshot({ path: `${ROOT}/screenshots/start-screen.png` });

await page.click('#start-btn');
await page.waitForSelector('.decision-card');
await page.waitForTimeout(400);
await page.screenshot({ path: `${ROOT}/screenshots/turn-1-hand.png` });

await page.click('.decision-card');
await page.waitForTimeout(1400);
await page.screenshot({ path: `${ROOT}/screenshots/turn-1-play.png` });

// 边界钳制 harness（特质 / 节点 / 轴 / 扩散度）
await page.goto(`${BASE}docs/review-boundary.html`, { waitUntil: 'networkidle' });
await page.waitForSelector('#boundary-rows tr');
const rowCount = await page.locator('#boundary-rows tr').count();
const failCount = await page.locator('#boundary-rows tr:has-text("失败")').count();
await page.screenshot({ path: `${ROOT}/review-screenshots/test-16-boundary-clamp-harness.png` });
console.log(`harness rows=${rowCount} fails=${failCount} errors=${errors.length}`, errors.length ? errors : '');

await browser.close();
