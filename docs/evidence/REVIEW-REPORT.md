# 文明走向沙盘 · 独立对抗审查报告

## 1. 审查结论

**总体结论：通过（PASS），附 4 项低优先级内部加固项与 2 项观察级建议；未发现阻断原型预览的缺陷。**

浏览器主流程、引擎冒烟、数值边界钳制、同 seed 复现、空事件池、部署资源、WebGL 降级、窄屏布局与快速连续操作均未观察到崩溃、NaN、软锁或致命控制台错误。12 个浏览器对抗用例全部 PASS；Node 侧 7 项边界探测中 5 项 PASS、2 项 WARN（正常 UI 流程不可达的纵深防御缺口）。

审查立场：外部审查者视角，业务源码本轮默认未改动；所有发现仅记录复现步骤、严重级别与影响，不做修复实现。

原型为虚构抽象沙盘，不对应现实疾病、国家、政治事件或领导人。

## 2. 审查环境与证据清单

- 项目根目录：`/home/user/Doubao/chats/38457624818583298/civ-sandbox`
- 部署入口：`http://127.0.0.1:8080/static/sandbox/civ-sandbox/`
- 运行时：Node v22.24.0；无头 Chromium 146 + Playwright；纯浏览器静态资源，无 CDN、外部登录或 npm 运行依赖。
- 证据日志（均位于 `docs/evidence/`）：

| 日志 | 内容 | 绝对路径 |
|---|---|---|
| `review-validate-config.log` | 配置完整性与数值范围校验 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/evidence/review-validate-config.log` |
| `review-smoke-test.log` | 多 seed 对局、有限性、复现、事件触发与结局断言 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/evidence/review-smoke-test.log` |
| `review-boundary.log` | Node 侧边界与 400 局稳定性探测 B1–B7 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/evidence/review-boundary.log` |
| `review-tally.log` | 旧随机结局分布脚本输出（**未接入衍变事件配置，仅历史参考**） | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/evidence/review-tally.log` |
| `review-browser.log` | 浏览器流程断言、控制台错误与失败请求记录 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/evidence/review-browser.log` |
| `review-deploy-check.log` | 部署资源 HTTP 状态码 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/evidence/review-deploy-check.log` |

- 审查脚本（只读构造引擎 / 驱动浏览器，不修改业务源码）：
  - `scripts/review-boundary.mjs`：Node 侧边界与大样本稳定性审查。
  - `scripts/review-browser.mjs`：Playwright 浏览器流程截图与断言。
- 截图目录：`docs/review-screenshots/`（旧图位于 `docs/screenshots/`，本轮未复用）。

## 3. Node 自动化结果

### 3.1 配置校验：PASS

`review-validate-config.log`：状态轴 5、决策卡 8、规则卡 14、衍变事件 6、结局 6；回合数 8，每回合结算 2 张规则，衍变概率 0.35。

### 3.2 引擎冒烟：PASS

`review-smoke-test.log`：5 个 seed 对局全部有限；同 seed 快照复现断言通过；衍变事件触发断言通过；结局条件断言通过；最终输出 `smoke test passed`。

### 3.3 Node 边界与稳定性探测

| 编号 | 审查项 | 结论 | 严重级别 | 运行时现象与证据摘要 |
|---|---|---|---|---|
| B1 | 状态轴与扩散度极端值钳制 | PASS | — | 五轴与扩散度承受 ±999/±1000 冲击后均保持有限且处于 0–100；`axesOk=true reachOk=true`。 |
| B2 | 同 seed 快照（含衍变事件）可复现 | PASS | — | 两轮同 seed 完整对局快照 JSON 完全一致。 |
| B3 | 空衍变事件池不崩溃、不产生事件 | PASS | — | `crashed=false`，`mutationCount=0`。 |
| B4 | 零权重事件抽取（引擎内部边界） | WARN | 低 | 配置校验层已拒绝 `weight≤0`；绕过校验直接调用 `_rollMutation` 时，权重 0 的项仍可能被选中。见缺陷 P3-2。 |
| B5 | 决策卡用尽后的行为 | WARN | 低 | 手牌剩余为 0；引擎未对“已用尽但按原 ID 再次提交”做显式成员校验，未抛明确错误。当前 UI 流程不会触发该路径。见缺陷 P3-3。 |
| B6 | 结局条件重叠与数组顺序优先 | PASS | — | 各结局条件互不重叠，未观察到顺序优先冲突。 |
| B7 | 400 局对局无崩溃 / 无 NaN / 回合不越界 | PASS | — | `bad=0`；分布 `e_common=225、e_balanced=152、e_standoff=18、e_steadfast=4、e_peak=1、e_fracture=0`（含衍变事件配置的随机策略样本）。 |

> 分布说明：B7 使用 `review-boundary.mjs` 加载了 `mutations.json`；`review-tally.log` 来自旧 `scripts/tally.mjs`，其配置未包含衍变事件（见 P3-1），两份分布不可直接互相比对。B7 分布仅反映随机策略样本，不等同人工策略或最终平衡结论。

### 3.4 部署资源：PASS

`review-deploy-check.log`：index、样式、favicon、5 份 JSON、4 份 JS、本地 Three.js 共 13 项资源均返回 HTTP 200。

## 4. 浏览器对抗用例结果

`review-browser.log` 汇总：主流程 `SUMMARY_ERRORS main=[] failed=[]`，即无页面错误、无控制台错误、无失败请求。严重级别列：PASS 用例为「—（无缺陷）」。

| 编号 | 审查场景 | 结论 | 严重级别 | 页面现象（断言证据） | 截图绝对路径 |
|---|---|---|---|---|---|
| T01 | 首屏资源加载与无致命控制台错误 | PASS | — | 开始覆盖层可见；`errors=0 failed=0`。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-01-first-load.png` |
| T02 | 开始对局 | PASS | — | 回合 1/8，seed=8892656，决策卡 8 张，三维场景与手牌正常渲染。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-02-start-game.png` |
| T03 | 决策点击与状态变化 | PASS | — | 决策日志条目 1 条；仪表盘状态点击前后发生变化（`stateChanged=true`）。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-03-decision-click-state.png` |
| T04 | 规则结算日志 | PASS | — | 规则结算日志条目 2 条；截图为结算后的手牌界面。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-04-rule-settle-log.png` |
| T05 | 衍变事件触发 | PASS | — | 出现 1 条衍变日志（`mutationEntries=1`，第 4 回合触发），事件反馈含扩散度芯片。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-05-mutation-event.png` |
| T06 | 扩散度芯片 / 放大标记 | PASS | — | 扩散度芯片 14 个，扩散放大标记 6 个。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-06-reach-chip-amplify.png` |
| T07 | 0–100 边界钳制（仪表盘读数） | PASS | — | 仪表盘读数 `58 / 55 / 53 / 69 / 84 / 34`，全部有限且处于 0–100（`inRange=true`）。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-07-boundary-clamp.png` |
| T08 | 重开与历史对比 | PASS | — | 结局页历史 1 行，返回首页后历史仍为 1 行（`endingHistoryRows=1 startHistoryRows=1`）。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-08-restart-history.png` |
| T09 | 结局 / fallback 流程 | PASS | — | 命中结局「坚韧自治」；五轴统计 56 / 60 / 50 / 97 / 90，历史行可见，结局覆盖层正常弹出。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-09-ending-fallback.png` |
| T10 | WebGL fallback 降级 | PASS | — | 强制 WebGL 上下文返回 null 后，降级提示 1 个，仪表盘指标 6 个，决策手牌可用，`errors=0`。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-10-webgl-fallback.png` |
| T11 | 窄屏布局（420px） | PASS | 观察 | 420×900 纵向堆叠布局加载与开局正常，`errors=0`；顶栏文字在极窄宽度下存在换行（外观备注，不影响功能）。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-11-narrow-layout.png` |
| T12 | 极端决策组合：不软锁 / 不崩溃 | PASS | — | 12 次快速连续点击后应用存活（`appAlive=1`），`errors=0`，未观察到软锁或回合越界。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-12-extreme-combination.png` |
| T13 | 显式越界钳制审查页（附加 harness 证据） | PASS | — | `docs/review-boundary.html` 直接构造引擎：五轴与扩散度分别承受 +1000 / −1000，12 项检查全部钳制通过。 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-13-boundary-clamp-harness.png` |

## 5. 缺陷与加固建议（按优先级）

严重级别定义：**严重**（阻断流程 / 数据损坏）、**中等**（正常流程可触发的功能缺陷）、**低**（仅绕过 UI 或校验层的内部路径可达）、**观察**（覆盖缺口、平衡或体验建议，非运行故障）。本轮无严重 / 中等项。

### P3-1：旧 `tally.mjs` 未接入衍变事件配置 —— 观察（测试覆盖缺口）

- **复现步骤**：运行 `node scripts/tally.mjs`；其 `config` 仅加载 `axes / decisions / rules / endings`，未加载 `mutations.json`。
- **影响**：`review-tally.log` 的 400 局分布不含衍变事件效果，只能作为历史参考，不能代表含衍变事件的完整平衡。业务引擎本身无崩溃。
- **建议**：后续在配置中补入 `mutations: load('mutations')`，再作为平衡统计基线。

### P3-2：零权重事件缺少引擎内部二次防护 —— 低

- **复现步骤**：绕过配置校验，构造 `weight: 0` 的衍变事件并直接调用引擎 `_rollMutation()`；B4 探测显示该项仍被选中。
- **影响**：正常配置流程被 `validate-config.mjs` 拦截，不可达；仅当外部代码绕过校验直接驱动引擎时可能抽到零权重项。
- **建议**：引擎内部在总权重 `<= 0` 时返回 `null`，避免异常抽卡。

### P3-3：决策卡用尽后的提交边界可再收紧 —— 低

- **复现步骤**：打完手牌后，对已用尽的决策 ID 再次调用 `applyDecision(id)`；B5 探测显示引擎未检查该卡是否仍在 `remainingDecisions` 中，也未抛出明确错误。
- **影响**：UI 手牌为空后不再渲染可点击卡片，正常流程不可达；风险仅限程序化绕过 UI 的内部调用。
- **建议**：补充成员校验并抛出明确错误，使非法调用显式失败而非静默继续。

### P3-4：未知状态轴的运行时防御纵深 —— 低

- **复现步骤**：配置校验会拦截未知轴；但 `applyEffects` 运行时会为未知键新建状态字段。
- **影响**：校验层已覆盖正常配置入口；该缺口仅在校验被绕过时暴露。
- **建议**：引擎侧同样拒绝未知轴，保证“配置错误不进入运行时状态”。

### P3-5：结局可达性需要后续人工调参 —— 观察（平衡）

- **现象**：B7 随机样本中 `e_peak`、`e_steadfast` 很少，`e_fracture` 未出现。
- **影响**：可玩性与平衡观察，不是运行故障；随机策略样本也不能代表人工策略分布。
- **建议**：后续结合人工策略对局调整规则权重、事件概率或结局阈值。

### P3-6：种子仅展示，暂不支持手动输入 —— 观察（体验增强）

- **现象**：顶栏展示 seed，Node 快照可复现；当前 UI 没有手动输入种子的入口。
- **影响**：不影响对局闭环；如需调试或分享同一对局，缺少入口。
- **建议**：后续增加种子输入框。

## 6. 复现命令

在项目根目录 `/home/user/Doubao/chats/38457624818583298/civ-sandbox` 执行：

```bash
node scripts/validate-config.mjs
node scripts/smoke-test.mjs
node scripts/tally.mjs
node scripts/review-boundary.mjs
node scripts/review-browser.mjs
```

- `review-boundary.mjs` 输出 B1–B7 边界探测结果（重定向至 `docs/evidence/review-boundary.log`）。
- `review-browser.mjs` 依赖已部署的 8080 静态入口；浏览器截图输出到 `docs/review-screenshots/`，断言日志写入 `docs/evidence/review-browser.log`。

## 7. 审查边界

- 本轮覆盖：流程闭环、数值钳制、随机复现、日志反馈、结局与历史、降级路径、窄屏布局、快速连续操作稳定性。
- 未覆盖：性能压测、多浏览器兼容性矩阵、存档持久化深度测试、人工策略平衡性对战；本轮未修改游戏数值设计与业务源码。
- 未发现需要阻断当前原型预览的缺陷。

## 附录 A：截图清单（按测试顺序，本地绝对路径 + 测试名称）

| 顺序 | 测试名称 | 截图绝对路径 |
|---|---|---|
| 1 | T01 首屏资源加载与无致命控制台错误 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-01-first-load.png` |
| 2 | T02 开始对局 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-02-start-game.png` |
| 3 | T03 决策点击与状态变化 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-03-decision-click-state.png` |
| 4 | T04 规则结算日志 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-04-rule-settle-log.png` |
| 5 | T05 衍变事件触发 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-05-mutation-event.png` |
| 6 | T06 扩散度芯片 / 放大标记 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-06-reach-chip-amplify.png` |
| 7 | T07 0–100 边界钳制 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-07-boundary-clamp.png` |
| 8 | T08 重开与历史对比 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-08-restart-history.png` |
| 9 | T09 结局 / fallback 流程 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-09-ending-fallback.png` |
| 10 | T10 WebGL fallback 降级 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-10-webgl-fallback.png` |
| 11 | T11 窄屏布局 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-11-narrow-layout.png` |
| 12 | T12 极端决策组合不软锁 / 不崩溃 | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-12-extreme-combination.png` |
| 13 | T13 显式越界钳制审查页（附加 harness 证据） | `/home/user/Doubao/chats/38457624818583298/civ-sandbox/docs/review-screenshots/test-13-boundary-clamp-harness.png` |
