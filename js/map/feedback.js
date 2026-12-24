// 节点反馈生成器（离线确定性规则层）。
// 纯函数：同一节点字段与全局状态输入恒定输出同一条反馈文案；不引入随机数、日期或外部服务，
// 不调用任何 LLM / API / CDN。文案保持抽象、中性、虚构策略隐喻，不对应现实国家、事件或群体。

function clamp0100(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

function band(value, low, mid) {
  if (value < low) return 'low';
  if (value < mid) return 'mid';
  return 'high';
}

const PENETRATION_TEXT = {
  low: '往来尚浅，影响力仍局限于局部范围',
  mid: '扩散稳步推进，与周边节点的往来逐渐增多',
  high: '渗透度居前，对相邻链路的带动作用明显',
};

const OPENNESS_TEXT = {
  low: '对外态度审慎，接纳外部变化需要时间',
  mid: '对外往来保持中性，开放度处于中段',
  high: '对外接纳度较高，新做法较易进入本地',
};

const RESISTANCE_TEXT = {
  low: '内部壁垒较弱，调整与回应的空间较大',
  mid: '壁垒处于常规水平，外部影响平稳传导',
  high: '内部壁垒较强，外部影响进入节奏偏慢',
};

/**
 * 依据节点三字段与全局上下文推导反馈基调（仅用于标记配色，不影响数值）。
 * @param {'low'|'mid'|'high'} pb 渗透度档位
 * @param {'low'|'mid'|'high'} ob 开放度档位
 * @param {'low'|'mid'|'high'} rb 阻力档位
 */
function deriveTone(pb, ob, rb) {
  if (pb === 'high' && rb === 'high') return 'strain';
  if (pb === 'high' && ob === 'high') return 'thrive';
  if (rb === 'high' || ob === 'low') return 'watch';
  return 'calm';
}

/**
 * 生成单个节点的确定性反馈描述。
 * @param {object} node 引擎节点：{ id, label, penetration, openness, resistance }
 * @param {object} ctx 全局上下文：{ strains?: Array<{ shares?: Record<string, number> }>, phase?: string }
 * @returns {{ tone: 'calm'|'watch'|'strain'|'thrive', text: string, fields: { penetration: number, openness: number, resistance: number } }}
 */
export function describeNode(node, ctx = {}) {
  const penetration = clamp0100(node.penetration);
  const openness = clamp0100(node.openness);
  const resistance = clamp0100(node.resistance);

  const pb = band(penetration, 30, 60);
  const ob = band(openness, 30, 60);
  const rb = band(resistance, 30, 60);

  const parts = [PENETRATION_TEXT[pb], OPENNESS_TEXT[ob], RESISTANCE_TEXT[rb]];

  // 谱系份额备注：双谱系并存时给出温和竞争提示；份额数值同样来自引擎，不做随机推断。
  const strains = Array.isArray(ctx.strains) ? ctx.strains : [];
  let shareNote = '';
  if (strains.length >= 2) {
    const shares = strains.map((strain) => clamp0100(strain.shares?.[node.id] ?? 0));
    const gap = Math.abs((shares[0] ?? 0) - (shares[1] ?? 0));
    shareNote = gap > 25 ? '双谱系并存，份额差距较为明显' : '双谱系并存，份额处于温和竞争状态';
  }

  const tone = deriveTone(pb, ob, rb);
  const text = shareNote ? `${parts.join('；')}；${shareNote}` : parts.join('；');

  return {
    tone,
    text,
    fields: { penetration, openness, resistance },
  };
}

/** 反馈基调对应的语义标签（供图例与面板展示，文案保持抽象）。 */
export const TONE_LABELS = {
  calm: '平稳',
  watch: '审慎',
  strain: '承压',
  thrive: '活跃',
};
