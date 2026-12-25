// 界面层：DOM 渲染与交互事件；不包含模拟逻辑。
const FIELD_LABELS = { penetration: '渗透', openness: '开放', resistance: '阻力' };
const FIELD_COLORS = { penetration: '#f5a851', openness: '#6db7f5', resistance: '#b48cf2' };
const CATEGORY_LABELS = {
  spread: '传播',
  mutation: '变异',
  counter: '反制',
  environment: '环境',
  opportunity: '机会',
};

// 路线 id → 中文标签与展示色；id 必须与 axes.routeModifiers 的键一致。
const ROUTE_LABELS = {
  expansion: '拓展',
  stealth: '潜行',
  fortify: '固守',
  adapt: '应变',
  integrate: '融合',
};
const ROUTE_COLORS = {
  expansion: '#f5c451',
  stealth: '#8fa3c7',
  fortify: '#6db7f5',
  adapt: '#6dd3a8',
  integrate: '#b48cf2',
};

// 阶段兜底文案（axes.phases 缺失或未知 id 时使用）。
const PHASE_FALLBACK = { label: '阶段', desc: '当前阶段信息暂不可用。', color: '#9aa7b8' };

function finiteNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export class Interface {
  /**
   * @param {object} refs  DOM 元素集合
   * @param {object} axesCfg axes.json 内容（axes / traits / nodes / phases / routes）
   * @param {object} callbacks { onStart(): void, onDecision(id: string): void }
   */
  constructor(refs, axesCfg, callbacks) {
    this.refs = refs;
    this.axisMeta = axesCfg.axes ?? [];
    this.traitMeta = axesCfg.traits ?? [];
    this.nodeMeta = axesCfg.nodes ?? [];
    this.phaseMeta = axesCfg.phases ?? [];
    this.callbacks = callbacks;

    this.axisById = Object.fromEntries(this.axisMeta.map((a) => [a.id, a]));
    this.traitById = Object.fromEntries(this.traitMeta.map((t) => [t.id, t]));
    this.nodeById = Object.fromEntries(this.nodeMeta.map((n) => [n.id, n]));
    this.phaseById = Object.fromEntries(this.phaseMeta.map((p) => [p.id, p]));
    this.picked = false;

    refs.startBtn.addEventListener('click', () => this.callbacks.onStart());
    refs.restartBtn.addEventListener('click', () => this.callbacks.onStart());
    refs.backBtn.addEventListener('click', () => this.showStart(this.lastHistory ?? []));
  }

  setTurn(turn, total) {
    this.refs.turnBadge.textContent = `${turn} / ${total}`;
  }

  setSeed(seed) {
    this.refs.seedBadge.textContent = String(seed);
  }

  reset() {
    this.picked = false;
    this.refs.decisionList.innerHTML = '';
    this.refs.log.innerHTML = '';
    this.refs.links.innerHTML = '';
    this.refs.pendingList.innerHTML = '';
    this.refs.historyChart.innerHTML = '';
    const fresh = this.freshState();
    this.updateDashboard(fresh, { strains: [{ id: 'strain_1', label: '初代谱系', traits: fresh.traits }], current: 0 });
    this.renderPhaseBanner(fresh.phase);
    this.renderPending([]);
    this.renderHistoryChart([]);
  }

  freshState() {
    const state = {};
    for (const axis of this.axisMeta) state[axis.id] = 50;
    state.reach = 30;
    state.phase = 'latent';
    state.traits = {};
    for (const trait of this.traitMeta) state.traits[trait.id] = trait.start ?? 30;
    state.nodes = this.nodeMeta.map((n) => ({
      id: n.id,
      label: n.label,
      penetration: n.start?.penetration ?? 20,
      openness: n.start?.openness ?? 50,
      resistance: n.start?.resistance ?? 40,
    }));
    state.links = [];
    return state;
  }

  /* ---------- 决策手牌 ---------- */

  renderDecisions(decisions) {
    this.picked = false;
    const list = this.refs.decisionList;
    list.innerHTML = '';
    for (const decision of decisions) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'decision-card';
      card.dataset.id = decision.id;

      const head = document.createElement('div');
      head.className = 'card-head';
      const title = document.createElement('h3');
      title.textContent = decision.title;
      head.appendChild(title);
      const routeChip = this._routeChip(decision.route);
      if (routeChip) head.appendChild(routeChip);

      const flavor = document.createElement('p');
      flavor.className = 'flavor';
      flavor.textContent = decision.flavor;

      // 卡片主信息：核心倾向一句话；完整数值收进折叠区，避免开局铺满次要数字。
      const outcome = document.createElement('p');
      outcome.className = 'card-outcome';
      outcome.textContent = this._outcomeLine(decision);

      const details = document.createElement('details');
      details.className = 'card-details';
      const summary = document.createElement('summary');
      summary.textContent = '详细数值';
      const chips = this._effectChips(decision.effects);
      chips.append(...this._traitChips(decision.traitEffects));
      const reachChip = this._reachChip(decision.reach);
      if (reachChip) chips.appendChild(reachChip);
      details.append(summary, chips);
      // 展开折叠区不触发选卡。
      details.addEventListener('click', (event) => event.stopPropagation());

      card.append(head, flavor, outcome, details);
      card.addEventListener('click', () => {
        if (this.picked) return;
        this.picked = true;
        card.classList.add('selected');
        this.lockDecisions();
        this.callbacks.onDecision(decision.id);
      });
      list.appendChild(card);
    }
  }

  /** 由决策效果提炼一句主要倾向（最高收益轴 / 最高代价轴），次要数值不进入卡片主视图。 */
  _outcomeLine(decision) {
    const effects = Object.entries(decision.effects ?? {});
    const pos = effects.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
    const neg = effects.filter(([, v]) => v < 0).sort((a, b) => a[1] - b[1])[0];
    const parts = [];
    if (pos) parts.push(`${this.axisById[pos[0]]?.label ?? pos[0]} ↑`);
    if (neg) parts.push(`${this.axisById[neg[0]]?.label ?? neg[0]} ↓`);
    if (!parts.length) {
      const trait = Object.entries(decision.traitEffects ?? {})[0];
      if (trait) parts.push(`${this.traitById[trait[0]]?.label ?? trait[0]} ${trait[1] > 0 ? '↑' : '↓'}`);
    }
    return parts.length ? `倾向：${parts.join(' · ')}` : '权衡各类状态走向';
  }

  lockDecisions() {
    this.refs.decisionList.querySelectorAll('.decision-card').forEach((card) => {
      card.classList.add('disabled');
    });
  }

  _routeChip(route) {
    if (!route) return null;
    const chip = document.createElement('span');
    chip.className = 'route-chip';
    chip.textContent = ROUTE_LABELS[route] ?? route;
    chip.style.backgroundColor = ROUTE_COLORS[route] ?? '#8fa3c7';
    chip.dataset.route = route;
    return chip;
  }

  _effectChips(effects) {
    const wrap = document.createElement('div');
    wrap.className = 'chips';
    for (const [axis, delta] of Object.entries(effects ?? {})) {
      const meta = this.axisById[axis];
      const chip = document.createElement('span');
      chip.className = `chip ${delta > 0 ? 'pos' : 'neg'}`;
      chip.textContent = `${meta ? meta.label : axis} ${delta > 0 ? '+' : ''}${delta}`;
      wrap.appendChild(chip);
    }
    return wrap;
  }

  _traitChips(traitEffects) {
    const chips = [];
    for (const [tid, delta] of Object.entries(traitEffects ?? {})) {
      const meta = this.traitById[tid];
      const chip = document.createElement('span');
      chip.className = `chip trait ${delta > 0 ? 'pos' : 'neg'}`;
      chip.style.color = meta?.color;
      chip.textContent = `${meta ? meta.label : tid} ${delta > 0 ? '+' : ''}${delta}`;
      chips.push(chip);
    }
    return chips;
  }

  _nodeChips(nodeEffects) {
    const chips = [];
    for (const [nodeId, fields] of Object.entries(nodeEffects ?? {})) {
      const node = this.nodeById[nodeId];
      for (const [field, delta] of Object.entries(fields ?? {})) {
        const chip = document.createElement('span');
        chip.className = `chip node ${delta > 0 ? 'pos' : 'neg'}`;
        chip.textContent = `${node ? node.label : nodeId}·${FIELD_LABELS[field] ?? field} ${delta > 0 ? '+' : ''}${delta}`;
        chips.push(chip);
      }
    }
    return chips;
  }

  _reachChip(reach) {
    if (reach === undefined || reach === 0) return null;
    const chip = document.createElement('span');
    chip.className = `chip reach ${reach > 0 ? 'pos' : 'neg'}`;
    chip.textContent = `扩散 ${reach > 0 ? '+' : ''}${reach}`;
    return chip;
  }

  /* ---------- 结算日志 ---------- */

  appendEntry(record) {
    if (!record) return;
    const entry = document.createElement('div');
    entry.className = `log-entry ${record.type ?? 'rule'}`;

    const head = document.createElement('div');
    head.className = 'log-title';
    const title = document.createElement('span');
    title.textContent = record.title ?? record.id ?? '条目';
    const tag = document.createElement('span');
    tag.className = 'chip tag';

    if (record.type === 'decision') {
      const routeChip = this._routeChip(record.route);
      if (routeChip) head.append(title, routeChip);
      else head.append(title, tag);
    } else if (record.type === 'strain') {
      tag.textContent = '谱系';
      head.append(title, tag);
    } else if (record.type === 'event') {
      tag.textContent = CATEGORY_LABELS[record.category] ?? record.category ?? '事件';
      head.append(title, tag);
    } else {
      tag.textContent = record.tag ?? '规则';
      head.append(title, tag);
    }

    const flavor = document.createElement('p');
    flavor.className = 'log-flavor';
    flavor.textContent = record.flavor ?? '';

    const chips = this._effectChips(record.effects);
    chips.append(...this._traitChips(record.traitEffects));
    chips.append(...this._nodeChips(record.nodeEffects));
    const reachChip = this._reachChip(record.reach);
    if (reachChip) chips.appendChild(reachChip);
    if (record.amplified) {
      const note = document.createElement('span');
      note.className = 'chip tag';
      note.textContent = '扩散放大';
      chips.appendChild(note);
    }
    if (record.type === 'event' && record.chained) {
      const chain = document.createElement('span');
      chain.className = 'chip chain-chip';
      chain.textContent = '链式';
      chips.appendChild(chain);
      if (record.chainParent) {
        const parent = document.createElement('span');
        parent.className = 'chip tag';
        parent.textContent = `父事件 ${record.chainParent}`;
        chips.appendChild(parent);
      }
    }

    entry.append(head, flavor, chips);
    this.refs.log.appendChild(entry);
    this.refs.log.scrollTop = this.refs.log.scrollHeight;
  }

  /* ---------- 仪表盘与联动渲染 ---------- */

  updateDashboard(state, lineage) {
    this.renderSummary(state, lineage);
    const dashboard = this.refs.dashboard;
    dashboard.innerHTML = '';
    for (const axis of this.axisMeta) {
      const value = Math.round(finiteNumber(state[axis.id], 0));
      const metric = document.createElement('div');
      metric.className = 'metric';

      const head = document.createElement('div');
      head.className = 'metric-head';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = axis.label;
      const val = document.createElement('span');
      val.className = 'value';
      val.textContent = `${value}`;
      head.append(label, val);

      const bar = document.createElement('div');
      bar.className = 'bar';
      const fill = document.createElement('div');
      fill.className = 'bar-fill';
      fill.style.width = `${value}%`;
      fill.style.backgroundColor = axis.color;
      bar.appendChild(fill);

      metric.append(head, bar);
      dashboard.appendChild(metric);
    }

    // 扩散度：非状态轴的辅助权衡指标 0–100
    const reach = Math.round(finiteNumber(state.reach, 30));
    const reachMetric = document.createElement('div');
    reachMetric.className = 'metric reach-metric';
    const reachHead = document.createElement('div');
    reachHead.className = 'metric-head';
    const reachLabel = document.createElement('span');
    reachLabel.className = 'label';
    reachLabel.textContent = '扩散度';
    const reachVal = document.createElement('span');
    reachVal.className = 'value';
    reachVal.textContent = `${reach}`;
    reachHead.append(reachLabel, reachVal);
    const reachBar = document.createElement('div');
    reachBar.className = 'bar';
    const reachFill = document.createElement('div');
    reachFill.className = 'bar-fill';
    reachFill.style.width = `${reach}%`;
    reachFill.style.backgroundColor = '#5ec8c9';
    reachBar.appendChild(reachFill);
    reachMetric.append(reachHead, reachBar);
    dashboard.appendChild(reachMetric);

    this.renderTraits(state.traits);
    this.renderNodes(state.nodes);
    this.renderLinks(state.links);
    this.renderLineage(lineage);
    this.renderPhaseBanner(state.phase);
  }

  /** 精简局势条：五轴小色块 + 一句概要 + 路线延续线索；详细数值留在折叠面板内。 */
  renderSummary(state, lineage) {
    const pips = this.refs.situationPips;
    const summary = this.refs.situationSummary;
    const trail = this.refs.situationTrail;
    if (!pips || !summary) return;
    pips.innerHTML = '';
    for (const axis of this.axisMeta) {
      const value = Math.round(finiteNumber(state[axis.id], 50));
      const pip = document.createElement('span');
      pip.className = 'pip';
      pip.style.setProperty('--pip-color', axis.color);
      pip.title = `${axis.label} ${value}`;
      const fill = document.createElement('span');
      fill.className = 'pip-fill';
      fill.style.width = `${value}%`;
      pip.appendChild(fill);
      pips.appendChild(pip);
    }

    const entries = this.axisMeta.map((axis) => ({
      label: axis.label,
      value: finiteNumber(state[axis.id], 50),
    }));
    const high = [...entries].sort((a, b) => b.value - a.value)[0];
    const low = [...entries].sort((a, b) => a.value - b.value)[0];
    let headline = '局势平稳';
    if (high && high.value >= 65) headline = `${high.label} 相对突出`;
    else if (low && low.value <= 35) headline = `${low.label} 相对薄弱`;
    summary.textContent = headline;

    const affinity = state.routeAffinity ?? {};
    const topRoute = Object.entries(affinity).sort((a, b) => b[1] - a[1])[0];
    trail.textContent = topRoute && topRoute[1] > 0
      ? `延续路线：${ROUTE_LABELS[topRoute[0]] ?? topRoute[0]} ×${topRoute[1]}`
      : '';
  }

  renderTraits(traits) {
    const container = this.refs.traits;
    container.innerHTML = '';
    for (const trait of this.traitMeta) {
      const value = Math.round(finiteNumber(traits?.[trait.id], trait.start ?? 30));
      const row = document.createElement('div');
      row.className = 'trait-row';
      const head = document.createElement('div');
      head.className = 'metric-head';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = trait.label;
      const val = document.createElement('span');
      val.className = 'value';
      val.textContent = `${value}`;
      head.append(label, val);
      const bar = document.createElement('div');
      bar.className = 'bar mini';
      const fill = document.createElement('div');
      fill.className = 'bar-fill';
      fill.style.width = `${value}%`;
      fill.style.backgroundColor = trait.color;
      bar.appendChild(fill);
      row.append(head, bar);
      container.appendChild(row);
    }
  }

  renderNodes(nodes) {
    const container = this.refs.nodes;
    container.innerHTML = '';
    const list = nodes ?? [];
    if (list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'pending-empty';
      empty.textContent = '暂无国家节点。';
      container.appendChild(empty);
      return;
    }
    for (const node of list) {
      const row = document.createElement('div');
      row.className = 'node-row';
      const head = document.createElement('div');
      head.className = 'node-head';
      head.textContent = node.label ?? node.id ?? '节点';
      row.appendChild(head);
      for (const field of ['penetration', 'openness', 'resistance']) {
        const value = Math.round(finiteNumber(node[field], 0));
        const mini = document.createElement('div');
        mini.className = 'mini-bar';
        const label = document.createElement('span');
        label.className = 'mini-label';
        label.textContent = FIELD_LABELS[field];
        const bar = document.createElement('div');
        bar.className = 'bar mini';
        const fill = document.createElement('div');
        fill.className = 'bar-fill';
        fill.style.width = `${value}%`;
        fill.style.backgroundColor = FIELD_COLORS[field];
        bar.appendChild(fill);
        const val = document.createElement('span');
        val.className = 'mini-value';
        val.textContent = `${value}`;
        mini.append(label, bar, val);
        row.appendChild(mini);
      }
      container.appendChild(row);
    }
  }

  renderLinks(links) {
    const container = this.refs.links;
    container.innerHTML = '';
    const list = links ?? [];
    if (list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'pending-empty';
      empty.textContent = '暂无链路。';
      container.appendChild(empty);
      return;
    }
    for (const link of list) {
      const row = document.createElement('div');
      row.className = `link-row${link.active ? '' : ' inactive'}`;
      const fromLabel = this.nodeById[link.from]?.label ?? link.from ?? '–';
      const toLabel = this.nodeById[link.to]?.label ?? link.to ?? '–';
      const endpoints = document.createElement('span');
      endpoints.className = 'link-endpoints';
      endpoints.textContent = `${fromLabel} ↔ ${toLabel}`;

      const bar = document.createElement('div');
      bar.className = 'bar mini';
      const fill = document.createElement('div');
      fill.className = 'bar-fill';
      const flow = Math.round(finiteNumber(link.flow, 0));
      fill.style.width = `${flow}%`;
      fill.style.backgroundColor = link.active ? '#5ec8c9' : '#5a6472';
      bar.appendChild(fill);

      const flowValue = document.createElement('span');
      flowValue.className = 'link-flow-value';
      flowValue.textContent = `${flow}`;

      const state = document.createElement('span');
      state.className = 'link-state';
      state.textContent = link.active ? '通' : '断';

      row.append(endpoints, bar, flowValue, state);
      container.appendChild(row);
    }
  }

  renderLineage(lineage) {
    const container = this.refs.lineage;
    container.innerHTML = '';
    if (!lineage || !Array.isArray(lineage.strains) || lineage.strains.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'pending-empty';
      empty.textContent = '暂无谱系分支。';
      container.appendChild(empty);
      return;
    }
    const current = lineage.strains[lineage.current] ?? lineage.strains[0];
    const info = document.createElement('div');
    info.className = 'lineage-info';
    info.textContent = `当前：${current?.label ?? '–'} · 分支数 ${lineage.strains.length}`;
    container.appendChild(info);

    const chips = document.createElement('div');
    chips.className = 'chips';
    if (lineage.strains.length >= 2) {
      const split = document.createElement('span');
      split.className = 'chip strain';
      split.textContent = '已分裂';
      chips.appendChild(split);
    }
    if (current?.parentId) {
      const parent = document.createElement('span');
      parent.className = 'chip tag';
      parent.textContent = `源自 ${current.parentId}`;
      chips.appendChild(parent);
    }
    container.appendChild(chips);

    this.renderShares(lineage, this.nodeMeta);
  }

  renderShares(lineage, nodes) {
    if (!lineage || !Array.isArray(lineage.strains)) return;
    const nodeList = nodes ?? this.nodeMeta;
    lineage.strains.forEach((strain, index) => {
      const card = document.createElement('div');
      card.className = `strain-card${index === lineage.current ? ' current' : ''}`;

      const head = document.createElement('div');
      head.className = 'strain-head';
      const name = document.createElement('span');
      name.className = 'strain-name';
      name.textContent = strain.label ?? strain.id ?? '分支';
      const idChip = document.createElement('span');
      idChip.className = 'chip tag';
      idChip.textContent = strain.id ?? '';
      head.append(name, idChip);

      const meta = document.createElement('div');
      meta.className = 'strain-meta';
      const parentText = strain.parentId ? `源自 ${strain.parentId} · ` : '';
      meta.textContent = `${parentText}出生回合 ${strain.bornTurn ?? '–'}`;

      const traitSummary = this._traitSummary(strain.traits);
      if (traitSummary) meta.appendChild(document.createTextNode(` · ${traitSummary}`));

      card.append(head, meta);

      const shares = strain.shares ?? {};
      for (const node of nodeList) {
        const share = Math.round(finiteNumber(shares[node.id], 0));
        const row = document.createElement('div');
        row.className = 'share-row';
        const label = document.createElement('span');
        label.className = 'share-label';
        label.textContent = node.label ?? node.id;
        const bar = document.createElement('div');
        bar.className = 'bar mini';
        const fill = document.createElement('div');
        fill.className = 'bar-fill';
        fill.style.width = `${share}%`;
        fill.style.backgroundColor = index === 0 ? '#b48cf2' : '#6db7f5';
        bar.appendChild(fill);
        const value = document.createElement('span');
        value.className = 'share-value';
        value.textContent = `${share}`;
        row.append(label, bar, value);
        card.appendChild(row);
      }
      this.refs.lineage.appendChild(card);
    });
  }

  _traitSummary(traits) {
    const entries = Object.entries(traits ?? {});
    if (entries.length === 0) return '';
    return entries
      .map(([tid, value]) => `${this.traitById[tid]?.label ?? tid} ${Math.round(finiteNumber(value, 0))}`)
      .join(' · ');
  }

  /* ---------- 阶段横幅 ---------- */

  renderPhaseBanner(phaseId) {
    const meta = this.phaseById[phaseId] ?? PHASE_FALLBACK;
    const chip = this.refs.phaseChip;
    const label = this.refs.phaseLabel;
    const desc = this.refs.phaseDesc;
    chip.textContent = meta.label ?? '阶段';
    chip.style.backgroundColor = meta.color ?? PHASE_FALLBACK.color;
    chip.style.color = '#14100a';
    label.textContent = meta.label ?? '阶段';
    desc.textContent = meta.desc ?? PHASE_FALLBACK.desc;
    this.refs.phaseBanner?.style.setProperty('border-color', meta.color ?? PHASE_FALLBACK.color);
  }

  /* ---------- 待生效链式事件 ---------- */

  renderPending(pendingEvents) {
    const container = this.refs.pendingList;
    container.innerHTML = '';
    const list = pendingEvents ?? [];
    if (list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'pending-empty';
      empty.textContent = '当前没有待生效的链式事件。';
      container.appendChild(empty);
      return;
    }
    for (const pending of list) {
      const row = document.createElement('div');
      row.className = 'pending-row';
      const due = document.createElement('span');
      due.className = 'pending-due';
      due.textContent = `第 ${pending.dueTurn ?? '–'} 回合`;
      const event = document.createElement('span');
      event.className = 'pending-event';
      event.textContent = pending.eventId ?? '事件';
      const parent = document.createElement('span');
      parent.className = 'pending-parent';
      parent.textContent = pending.parentEventId ? `父 ${pending.parentEventId}` : '';
      row.append(due, event, parent);
      container.appendChild(row);
    }
  }

  /* ---------- 历史曲线 ---------- */

  renderHistoryChart(history) {
    const container = this.refs.historyChart;
    container.innerHTML = '';
    const list = Array.isArray(history) ? history : [];
    if (list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'chart-empty';
      empty.textContent = '暂无历史回合记录，曲线将在第一轮结算后生成。';
      container.appendChild(empty);
      return;
    }

    const W = 280;
    const H = 132;
    const padX = 14;
    const padY = 12;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', '五轴历史趋势折线图');

    const maxIndex = Math.max(0, list.length - 1);
    const xAt = (i) => padX + (i / Math.max(1, maxIndex)) * (W - padX * 2);
    const yAt = (v) => padY + (1 - finiteNumber(v, 50) / 100) * (H - padY * 2);

    // 横向参考网格
    for (const ratio of [0.25, 0.5, 0.75]) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', padX);
      line.setAttribute('x2', W - padX);
      line.setAttribute('y1', padY + ratio * (H - padY * 2));
      line.setAttribute('y2', line.getAttribute('y1'));
      line.setAttribute('stroke', 'rgba(255,255,255,0.08)');
      line.setAttribute('stroke-width', '1');
      svg.appendChild(line);
    }

    for (const axis of this.axisMeta) {
      const points = list.map((entry, i) => {
        const value = finiteNumber(entry.axes?.[axis.id], 50);
        return `${xAt(i).toFixed(1)},${yAt(value).toFixed(1)}`;
      }).join(' ');
      const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      polyline.setAttribute('points', points);
      polyline.setAttribute('fill', 'none');
      polyline.setAttribute('stroke', axis.color);
      polyline.setAttribute('stroke-width', '2');
      polyline.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(polyline);
    }

    // 回合刻度
    list.forEach((entry, i) => {
      if (i !== 0 && i !== maxIndex) return;
      const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      label.setAttribute('x', xAt(i));
      label.setAttribute('y', H - 2);
      label.setAttribute('font-size', '9');
      label.setAttribute('fill', '#9aa7b8');
      label.setAttribute('text-anchor', i === 0 ? 'start' : 'end');
      label.textContent = `T${entry.turn ?? i + 1}`;
      svg.appendChild(label);
    });

    container.appendChild(svg);

    const legend = document.createElement('div');
    legend.className = 'chart-legend';
    for (const axis of this.axisMeta) {
      const item = document.createElement('span');
      item.className = 'legend-item';
      const swatch = document.createElement('span');
      swatch.className = 'legend-swatch';
      swatch.style.backgroundColor = axis.color;
      const name = document.createElement('span');
      name.textContent = axis.label;
      item.append(swatch, name);
      legend.appendChild(item);
    }
    container.appendChild(legend);
  }

  /* ---------- 覆盖层 ---------- */

  showStart(history) {
    this.lastHistory = history;
    this.refs.startOverlay.classList.remove('hidden');
    this.refs.endingOverlay.classList.add('hidden');
    this.renderHistory(this.refs.startHistory, history);
  }

  showEnding(ending, state, history, lineage, markers, extras) {
    this.lastHistory = history;
    this.refs.startOverlay.classList.add('hidden');
    this.refs.endingOverlay.classList.remove('hidden');
    this.refs.endingTitle.textContent = ending.title ?? '结局';
    this.refs.endingFlavor.textContent = ending.flavor ?? '';

    const stats = this.refs.endingStats;
    stats.innerHTML = '';
    for (const axis of this.axisMeta) {
      const cell = document.createElement('div');
      cell.className = 'stat-cell';
      const label = document.createElement('div');
      label.className = 'stat-label';
      label.textContent = axis.label;
      const value = document.createElement('div');
      value.className = 'stat-value';
      value.style.color = axis.color;
      value.textContent = Math.round(finiteNumber(state[axis.id], 0));
      cell.append(label, value);
      stats.appendChild(cell);
    }

    const meta = this.refs.endingMeta;
    meta.innerHTML = '';
    const strainCount = lineage?.strains?.length ?? 1;

    const phaseMeta = this.phaseById[extras?.phase] ?? null;
    const phaseLine = document.createElement('div');
    phaseLine.className = 'lineage-info';
    phaseLine.textContent = `结束阶段：${phaseMeta?.label ?? extras?.phase ?? '–'} · 分支数 ${strainCount}`;
    meta.appendChild(phaseLine);

    const chips = document.createElement('div');
    chips.className = 'chips';
    if (phaseMeta) {
      const phaseChip = document.createElement('span');
      phaseChip.className = 'chip tag';
      phaseChip.textContent = phaseMeta.label;
      chips.appendChild(phaseChip);
    }
    for (const marker of markers ?? []) {
      const chip = document.createElement('span');
      chip.className = 'chip strain';
      chip.textContent = marker;
      chips.appendChild(chip);
    }

    // 路线分布统计（来自历史快照）
    const routeCount = new Map();
    for (const entry of extras?.history ?? []) {
      if (!entry.route) continue;
      routeCount.set(entry.route, (routeCount.get(entry.route) ?? 0) + 1);
    }
    for (const [route, count] of routeCount) {
      const chip = document.createElement('span');
      chip.className = 'chip tag';
      chip.textContent = `${ROUTE_LABELS[route] ?? route} ×${count}`;
      chips.appendChild(chip);
    }
    meta.appendChild(chips);

    this.renderHistory(this.refs.endingHistory, history);
  }

  hideOverlays() {
    this.refs.startOverlay.classList.add('hidden');
    this.refs.endingOverlay.classList.add('hidden');
  }

  renderHistory(container, history) {
    container.innerHTML = '';
    const title = document.createElement('h3');
    title.textContent = '历史路径对比';
    container.appendChild(title);

    if (!history || history.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'history-empty';
      empty.textContent = '暂无记录，完成一局后可在此对比不同走向。';
      container.appendChild(empty);
      return;
    }

    const table = document.createElement('table');
    table.className = 'history';
    const head = document.createElement('thead');
    const headRow = document.createElement('tr');
    ['#', '结局', ...this.axisMeta.map((a) => a.label), '回合'].forEach((text) => {
      const th = document.createElement('th');
      th.textContent = text;
      headRow.appendChild(th);
    });
    head.appendChild(headRow);
    table.appendChild(head);

    const body = document.createElement('tbody');
    [...history].reverse().forEach((entry, index) => {
      const row = document.createElement('tr');
      const cells = [
        String(index + 1),
        entry.endingTitle ?? '–',
        ...this.axisMeta.map((a) => String(Math.round(finiteNumber(entry.state?.[a.id], 0)))),
        String(entry.turn ?? '–'),
      ];
      cells.forEach((text) => {
        const td = document.createElement('td');
        td.textContent = text;
        row.appendChild(td);
      });
      body.appendChild(row);
    });
    table.appendChild(body);
    container.appendChild(table);
  }
}
