# 优化闭环 · 对抗审查准备简报

> 本文件供后续独立对抗审查会话使用：记录本轮变更范围、测试证据、部署状态与复现方式。原型为虚构抽象沙盘，不对应现实疾病、国家、政治或领导人。

## 1. 基线与保持不变的计数

| 项目 | 基线 | 本轮 |
| --- | --- | --- |
| 状态轴 | 5 | 5（未新增第六条状态轴；扩散度为辅助指标） |
| 决策卡 | 8 | 8 |
| 规则卡 | 14 | 14 |
| 结局 | 6 | 6 |
| 衍变事件 | — | 6（新增事件层，独立于规则卡计数） |

## 2. 本轮变更（参考传播扩散类策略游戏的抽象机制）

### 2.1 传播扩散：扩散度 reach（0–100，辅助指标）
- 配置：`data/axes.json` 中 `reach`（start/min/max/spreadBoost/regression）与 `mutationChance`。
- 往来型决策 / 规则抬升扩散度，收缩型压低；字段 `reach` 见 `data/decisions.json`、`data/rules.json`。
- 引擎：`js/sim/engine.js`
  - `applyReach()`：扩散度独立钳制在配置边界内；
  - `_spreadFactor()`：扩散度对规则效果幅度做双向放大（收益与代价同步放大，权衡点）；
  - 每回合扩散度向 50 中段回归（`regression`），避免单向累积失控。

### 2.2 随机衍变事件
- 配置：`data/mutations.json`（6 张），每张含 `weight`、`tag`、混合正负效果、可选 `reach`。
- 引擎 `_rollMutation()`：每回合按 `axes.mutationChance` 概率加权抽取一次；同 seed 下抽取序列可复现；事件记录类型 `mutation`。

### 2.3 收益与代价权衡
- 决策卡、规则卡、衍变事件均为混合正负效果；校验脚本强制衍变事件同时含正、负轴变动。
- 扩散度放大规则收益的同时也放大规则代价。

### 2.4 事件反馈
- 界面：`js/ui/interface.js` 区分决策 / 规则 / 衍变三类日志条目；扩散度变动芯片；「扩散放大」标记；仪表盘新增扩散度仪表。
- 场景：`js/scene/world.js` 纽带线亮度与粒子转速随扩散度联动；WebGL 不可用时保持原有降级。
- 配置加载：`js/main.js` 新增 `mutations.json` 读取并注入引擎配置。

## 3. 测试证据（`docs/evidence/`）

| 文件 | 内容 | 结果 |
| --- | --- | --- |
| `validate-config.log` | 配置引用完整性、数值范围、衍变事件混合正负校验 | 通过：5 轴 / 8 决策 / 14 规则 / 6 衍变 / 6 结局 |
| `smoke-test.log` | 5 个 seed 对局流程、状态与扩散度有限性、同 seed 快照复现、事件触发、结局条件定向断言 | `smoke test passed` |
| `tally.log` | 400 局随机策略结局分布统计（调参参考，非 CI 门禁） | 见日志；随机策略下分布偏共同体 / 中庸 |
| `deploy-check.log` | 部署后全部资源 HTTP 状态码 | 16 项资源全部 200 |

复现命令（项目根目录，无需 npm install）：

```bash
node scripts/validate-config.mjs
node scripts/smoke-test.mjs
node scripts/tally.mjs
```

## 4. 部署状态

- 源码根目录：`/home/user/Doubao/chats/38457624818583298/civ-sandbox`
- 静态部署路径：`/var/www/app/static/sandbox/civ-sandbox/`（已与源码 `rsync --delete` 同步，`diff -rq` 无差异）
- 访问入口：`http://127.0.0.1:8080/static/sandbox/civ-sandbox/`
- 已核验 200：`index.html`、`css/style.css`、`favicon.svg`、5 个 JSON（axes / decisions / rules / endings / mutations）、4 个 JS（main / engine / world / interface）、`vendor/three.module.js`、2 个脚本。
- 纯浏览器本地资源：无外部 CDN、模型、贴图或登录服务；未引入 npm 依赖。

## 5. 截图（`docs/screenshots/`）

- `start-screen.png`：开始覆盖层；
- `turn-1-hand.png`：开局决策手牌；
- `turn-1-play.png`：首回合结算后的对局状态（决策卡带扩散度芯片，场景随状态联动）。

## 6. 供对抗审查重点关注的边界

1. 扩散度放大系数 `spreadBoost` 与回归 `regression` 的数值是否会导致状态轴 clamped 后失真；
2. 衍变事件概率与权重在长时间对局中的分布是否可复现、是否存在空池 / 权重为零边界；
3. 决策卡用尽后 `availableDecisions()` 与 `remainingDecisions` 流程是否稳健；
4. 结局条件命中顺序（数组顺序）是否存在互相覆盖；
5. 无头 / 无 WebGL 降级路径下界面、仪表盘与日志是否完整可用；
6. 全部文案保持抽象，未出现现实疾病、地域、政体或领导人指向。
