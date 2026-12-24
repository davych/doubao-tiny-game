import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (n) => JSON.parse(readFileSync(join(root, 'data', `${n}.json`), 'utf8'));
const config = {
  axes: load('axes'), decisions: load('decisions'), rules: load('rules'),
  endings: load('endings'), events: load('events'),
};
const { CivEngine } = await import(join(root, 'js/sim/engine.js'));

const endingTally = {};
const markerTally = {};
const eventTally = {};

for (let seed = 1; seed <= 400; seed++) {
  const engine = new CivEngine(config, seed);
  while (!engine.isOver()) {
    const hand = engine.availableDecisions();
    const pick = hand[Math.floor(engine.rng() * hand.length)];
    engine.applyDecision(pick.id);
    engine.settle();
    if (!engine.isOver()) engine.advanceTurn();
  }
  const ending = engine.evaluateEnding() ?? engine.fallbackEnding();
  endingTally[ending.id] = (endingTally[ending.id] ?? 0) + 1;

  const snap = engine.snapshot();
  for (const marker of snap.markers) markerTally[marker] = (markerTally[marker] ?? 0) + 1;
  for (const entry of snap.log) {
    if (entry.type === 'event') eventTally[entry.id] = (eventTally[entry.id] ?? 0) + 1;
  }
}

console.log('结局分布:', JSON.stringify(endingTally, null, 2));
console.log('轨迹标记分布:', JSON.stringify(markerTally, null, 2));
console.log('事件触发次数:', JSON.stringify(eventTally, null, 2));
