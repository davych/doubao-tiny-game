// 应用入口：加载配置 → 组装引擎 / 场景 / 界面 → 驱动回合流程。
import { CivEngine } from './sim/engine.js';
import { WorldMap } from './map/world-map.js';
import { Interface } from './ui/interface.js';

const HISTORY_KEY = 'civ-sandbox-runs-v1';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function loadJson(name) {
  const res = await fetch(`./data/${name}.json`);
  if (!res.ok) throw new Error(`加载 data/${name}.json 失败：HTTP ${res.status}`);
  return res.json();
}

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveHistory(entry) {
  const list = loadHistory();
  list.push(entry);
  while (list.length > 12) list.shift();
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    /* 隐私模式等场景下忽略持久化失败 */
  }
  return list;
}

const refs = {
  turnBadge: document.getElementById('turn-badge'),
  seedBadge: document.getElementById('seed-badge'),
  phaseBanner: document.getElementById('phase-banner'),
  phaseChip: document.getElementById('phase-chip'),
  phaseLabel: document.getElementById('phase-label'),
  phaseDesc: document.getElementById('phase-desc'),
  decisionList: document.getElementById('decision-list'),
  dashboard: document.getElementById('dashboard'),
  traits: document.getElementById('traits'),
  nodes: document.getElementById('nodes'),
  links: document.getElementById('links'),
  lineage: document.getElementById('lineage'),
  pendingList: document.getElementById('pending-list'),
  historyChart: document.getElementById('history-chart'),
  log: document.getElementById('log'),
  situationPips: document.getElementById('situation-pips'),
  situationSummary: document.getElementById('situation-summary'),
  situationTrail: document.getElementById('situation-trail'),
  startOverlay: document.getElementById('start-overlay'),
  startBtn: document.getElementById('start-btn'),
  startHistory: document.getElementById('start-history'),
  endingOverlay: document.getElementById('ending-overlay'),
  endingTitle: document.getElementById('ending-title'),
  endingFlavor: document.getElementById('ending-flavor'),
  endingStats: document.getElementById('ending-stats'),
  endingMeta: document.getElementById('ending-meta'),
  endingHistory: document.getElementById('ending-history'),
  restartBtn: document.getElementById('restart-btn'),
  backBtn: document.getElementById('back-btn'),
};

async function boot() {
  const [axes, decisions, rules, endings, events] = await Promise.all(
    ['axes', 'decisions', 'rules', 'endings', 'events'].map(loadJson),
  );
  const config = { axes, decisions, rules, endings, events };

  const engine = new CivEngine(config);
  window.civEngine = engine; // 暴露给审查脚本做确定性状态检查与截图；不参与对局流程
  const world = new WorldMap(document.getElementById('scene'));
  const ui = new Interface(refs, axes, {
    onStart: startRun,
    onDecision: handleDecision,
  });
  window.civUi = ui; // 暴露给审查脚本刷新面板；不参与对局流程

  let running = false;

  function randomSeed() {
    return Math.floor(Math.random() * 2147483647);
  }

  function refreshState() {
    ui.updateDashboard(engine.state, engine.lineage);
    ui.renderPending(engine.pendingEvents);
    ui.renderHistoryChart(engine.history);
    world.setState(engine.state, null, engine.lineage);
  }

  function startRun() {
    engine.reset(randomSeed());
    ui.reset();
    ui.hideOverlays();
    ui.setSeed(engine.seed);
    ui.setTurn(engine.turn, engine.totalTurns);
    refreshState();
    renderDecisionHand();
  }

  function renderDecisionHand() {
    ui.setTurn(engine.turn, engine.totalTurns);
    ui.renderDecisions(engine.availableDecisions());
  }

  async function handleDecision(decisionId) {
    if (running) return;
    running = true;

    engine.applyDecision(decisionId);
    const decisionRecord = engine.log[engine.log.length - 1];
    ui.appendEntry(decisionRecord);
    refreshState();
    await delay(500);

    const records = engine.settle();
    for (const record of records) {
      ui.appendEntry(record);
      refreshState();
      await delay(550);
    }

    const ending = engine.evaluateEnding();
    if (ending) {
      finishRun(ending);
    } else if (engine.isOver()) {
      finishRun(engine.fallbackEnding());
    } else {
      engine.advanceTurn();
      renderDecisionHand();
    }
    running = false;
  }

  function finishRun(ending) {
    world.setState(engine.state, ending.palette, engine.lineage);
    const snapshot = engine.snapshot();
    const history = saveHistory({
      date: new Date().toISOString(),
      seed: snapshot.seed,
      endingId: ending.id,
      endingTitle: ending.title,
      turn: snapshot.turn,
      state: { ...snapshot.state },
    });
    ui.showEnding(ending, engine.state, history, engine.lineage, snapshot.markers, {
      phase: engine.state.phase,
      history: engine.history,
    });
  }

  ui.showStart(loadHistory());
}

boot().catch((error) => {
  console.error('启动失败：', error);
  refs.startOverlay.classList.remove('hidden');
  refs.startHistory.innerHTML = '';
  const empty = document.createElement('p');
  empty.className = 'history-empty';
  empty.textContent = `页面初始化失败：${error.message}`;
  refs.startHistory.appendChild(empty);
});
