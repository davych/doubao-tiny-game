// 界面层：DOM 渲染与交互事件；不包含模拟逻辑。
export class Interface {
  /**
   * @param {object} refs  DOM 元素集合
   * @param {object} axisMeta axes.json 的 axes 数组
   * @param {object} callbacks { onStart(): void, onDecision(id: string): void }
   */
  constructor(refs, axisMeta, callbacks) {
    this.refs = refs;
    this.axisMeta = axisMeta;
    this.callbacks = callbacks;
    this.axisById = Object.fromEntries(axisMeta.map((a) => [a.id, a]));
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
    this.updateDashboard(this.freshState());
  }

  freshState() {
    const state = {};
    for (const axis of this.axisMeta) state[axis.id] = 50;
    state.reach = 30;
    return state;
  }

  renderDecisions(decisions) {
    this.picked = false;
    const list = this.refs.decisionList;
    list.innerHTML = '';
    for (const decision of decisions) {
      const card = document.createElement('div');
      card.className = 'decision-card';
      card.dataset.id = decision.id;

      const title = document.createElement('h3');
      title.textContent = decision.title;
      const flavor = document.createElement('p');
      flavor.className = 'flavor';
      flavor.textContent = decision.flavor;
      const chips = this._effectChips(decision.effects);
      const reachChip = this._reachChip(decision.reach);
      if (reachChip) chips.appendChild(reachChip);

      card.append(title, flavor, chips);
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

  lockDecisions() {
    this.refs.decisionList.querySelectorAll('.decision-card').forEach((card) => {
      card.classList.add('disabled');
    });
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

  _reachChip(reach) {
    if (reach === undefined || reach === 0) return null;
    const chip = document.createElement('span');
    chip.className = `chip reach ${reach > 0 ? 'pos' : 'neg'}`;
    chip.textContent = `扩散 ${reach > 0 ? '+' : ''}${reach}`;
    return chip;
  }

  appendEntry(record) {
    const entry = document.createElement('div');
    entry.className = `log-entry ${record.type}`;

    const head = document.createElement('div');
    head.className = 'log-title';
    const title = document.createElement('span');
    title.textContent = record.title;
    const tag = document.createElement('span');
    tag.className = 'chip tag';
    tag.textContent = record.type === 'decision' ? '决策' : record.type === 'mutation' ? '衍变' : record.tag;
    head.append(title, tag);

    const flavor = document.createElement('p');
    flavor.className = 'log-flavor';
    flavor.textContent = record.flavor;

    const chips = this._effectChips(record.effects);
    const reachChip = this._reachChip(record.reach);
    if (reachChip) chips.appendChild(reachChip);
    if (record.amplified) {
      const note = document.createElement('span');
      note.className = 'chip tag';
      note.textContent = '扩散放大';
      chips.appendChild(note);
    }

    entry.append(head, flavor, chips);
    this.refs.log.appendChild(entry);
    this.refs.log.scrollTop = this.refs.log.scrollHeight;
  }

  updateDashboard(state) {
    const dashboard = this.refs.dashboard;
    dashboard.innerHTML = '';
    for (const axis of this.axisMeta) {
      const value = Math.round(state[axis.id] ?? 0);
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
    const reach = Math.round(state.reach ?? 30);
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
  }

  showStart(history) {
    this.lastHistory = history;
    this.refs.startOverlay.classList.remove('hidden');
    this.refs.endingOverlay.classList.add('hidden');
    this.renderHistory(this.refs.startHistory, history);
  }

  showEnding(ending, state, history) {
    this.lastHistory = history;
    this.refs.startOverlay.classList.add('hidden');
    this.refs.endingOverlay.classList.remove('hidden');
    this.refs.endingTitle.textContent = ending.title;
    this.refs.endingFlavor.textContent = ending.flavor;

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
      value.textContent = Math.round(state[axis.id] ?? 0);
      cell.append(label, value);
      stats.appendChild(cell);
    }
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
        entry.endingTitle,
        ...this.axisMeta.map((a) => String(Math.round(entry.state[a.id] ?? 0))),
        String(entry.turn),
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
