import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = (n) => JSON.parse(readFileSync(join(root, 'data', `${n}.json`), 'utf8'));
const config = { axes: load('axes'), decisions: load('decisions'), rules: load('rules'), endings: load('endings') };
const { CivEngine } = await import(join(root, 'js/sim/engine.js'));
const tally = {};
for (let seed = 1; seed <= 400; seed++) {
  const engine = new CivEngine(config, seed);
  while (!engine.isOver()) {
    const hand = engine.availableDecisions();
    const pick = hand[Math.floor(engine.rng() * hand.length)];
    engine.applyDecision(pick.id);
    engine.settle();
    if (!engine.isOver()) engine.advanceTurn();
  }
  const e = engine.evaluateEnding() ?? engine.fallbackEnding();
  tally[e.id] = (tally[e.id] ?? 0) + 1;
}
console.log(tally);
