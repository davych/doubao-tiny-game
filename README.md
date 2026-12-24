# 文明走向沙盘（Civ Sandbox）

纯浏览器运行的卡牌驱动涌现式沙盘原型：决策卡调整规则与事件触发权重，规则卡按概率随机结算，
推动五条状态轴、四项抽象特质、六个群落节点与谱系走向不同结局；另有扩散度权衡指标、条件事件层与轨迹标记；
Three.js 程序化三维场景随状态实时变化。无外部模型、贴图或登录服务。

## 本轮扩展（特质 / 节点网络 / 条件事件 / 谱系分裂 / 轨迹标记）

全部命名与文案保持抽象虚构，不对应现实疾病、病原体、国家、政治、领导人或公共卫生事件；传播、变异、分裂仅作为抽象策略隐喻。

- **四项抽象特质 traits（0–100，初始 30）**：传播性 `spread`、隐蔽性 `concealment`、烈度 `severity`、适应性 `adaptability`。特质由决策、规则与事件的 `traitEffects` 推动，每回合参与节点传播计算。
- **轻量节点网络 nodes（恰好 6 个抽象群落）**：每个节点记录渗透度 `penetration`、开放度 `openness`、阻力 `resistance`（均 0–100）。每回合传播阶段：渗透度受传播性与开放度加成、被阻力抵消；开放度向中段 50 回归；阻力受烈度轻微抬升。
- **条件事件卡组 events（五类）**：传播 `spread` / 变异 `mutation` / 反制 `counter` / 环境 `environment` / 机会 `opportunity`。抽取前先按回合区间、特质区间、紧张度区间过滤；过滤后池空或总权重 ≤0 则本回合不触发事件，不崩溃。事件记录类型为 `event`，携带类别、标签、五轴效果、特质变动与节点变动。
- **谱系 / 分支 lineage**：初始 1 支；当前分支适应性达到阈值（`axes.strain.splitAdaptability`，默认 70）、分支数未超上限（`maxStrains`，默认 2）且回合 ≥2 时分裂第二支，继承特质并套用 `inheritModifiers`；分裂写入 `strain` 类型日志，历史快照记录 `strainId` 与分裂标记。
- **轨迹标记 markers**：由确定性状态与历史推出，不引入额外随机数；覆盖 `spreadDominant` 扩散主导、`highPressureSplit` 高压分裂、`resilientPersist` 韧性存续、`stagnant` 停滞、`peak` 峰值、`split` 分裂。结局可通过可选 `markers` 字段要求同时具备若干标记（all-of）；命中结局与兜底结局都会挂载计算出的标记。

## 游戏规则

- **对局目标**：共 8 个回合；玩家每回合选择一张决策卡，观察五轴、特质、节点网络、谱系与规则事件如何把沙盘推向不同结局。本原型没有单一胜利条件，冲突只是高成本破坏性分支。
- **核心状态轴**：繁荣、凝聚、稳定、韧性、紧张，取值 0–100；扩散度 `reach` 是辅助权衡指标，不是第六条状态轴。
- **决策卡**：每回合选择一张；卡片直接改变五轴、特质与扩散度，并按标签、规则、事件类别调整本轮权重偏置。
- **规则卡**：按权重抽取结算；效果写入状态轴，可附带特质与节点变动。扩散度会同时放大收益与代价，避免单向累积。
- **条件事件**：每回合在规则结算、节点传播与扩散度回归之后抽取；事件同时包含收益与代价，并写入结算记录。
- **谱系分裂**：适应性达标后自动分裂；分支数受 `maxStrains` 上限约束，不会超出。
- **结局判定**：6 种结局由状态阈值触发；可重开新局，并在历史记录中对比不同决策路径。
- **截图与审查材料**：常规对局截图见 `docs/screenshots/`；对抗审查截图见 `docs/review-screenshots/`；审查结论与日志见 `docs/evidence/`。

## 运行方式

在项目目录下启动任意静态文件服务即可（无需 npm install）：

```bash
cd civ-sandbox
python3 -m http.server 8137 --bind 0.0.0.0
# 浏览器打开 http://127.0.0.1:8137/
```

> 必须通过 HTTP 访问（页面用 `fetch` 读取 JSON 配置）；直接双击 `index.html`（file://）无法加载配置。无头浏览器未启用 WebGL 时，会自动降级为可用的 UI、引擎和状态面板。

## 玩法流程

1. 开始一局 → 每回合从决策卡中选择一张；决策即时产生五轴、特质与扩散度变动，并影响本轮规则与事件的触发权重。
2. 规则卡按权重不放回抽取结算，效果写入五轴；效果幅度受当前扩散度双向放大。
3. 节点网络进入传播阶段；扩散度向中段回归；随后按条件过滤抽取一次事件；最后判定谱系分裂并写入本回合历史快照。
4. 结算后三维场景外观随状态变化；回合结束或条件满足时判定结局，可重开并在历史记录中对比路径。
5. 随机种子记录在顶栏，同一 seed 下抽卡、事件、谱系与历史快照可复算复现。

## 目录结构

```
civ-sandbox/
├── index.html                # 页面骨架与覆盖层（开始 / 结局），含特质、节点网络、谱系面板占位
├── css/style.css             # 界面样式（五轴条、特质条、节点行、类别 / 分支 chip、日志条目样式）
├── data/                     # 配置与逻辑分离：规则、决策、结局、状态轴、特质、节点、条件事件
│   ├── axes.json             # 五轴定义、回合数、扩散度配置、traits(4)、nodes(6)、strain 分裂配置
│   ├── decisions.json         # 决策卡（8 张）：五轴效果 + 特质变动 + 扩散度 + 标签 / 规则 / 类别权重偏置
│   ├── rules.json            # 规则卡（14 张）：标签、基础权重、扩散度、五轴效果，可选 traitEffects / nodeEffects
│   ├── events.json           # 条件事件（20 张，五类均衡）：权重、条件门槛、混合正负效果、特质 / 节点变动
│   └── endings.json          # 结局（6 种）：阈值条件、场景调色板，可选 markers 标记要求
├── js/
│   ├── main.js               # 入口：加载配置、组装引擎 / 场景 / 界面、回合流程，传递 lineage / history / nodes / traits
│   ├── sim/engine.js         # 模拟引擎：状态推进、加权抽卡、事件过滤、谱系分裂、轨迹标记、结局判定（纯逻辑，无 DOM）
│   ├── scene/world.js         # Three.js 场景：程序化几何、光照、粒子、状态联动；WebGL 不可用时降级
│   └── ui/interface.js        # DOM 渲染与交互事件（不含模拟逻辑）：仪表盘、特质条、节点行、谱系、日志 chips
├── vendor/three.module.js    # 本地内置 Three.js r160（离线可用，无 CDN 依赖）
└── scripts/
    ├── validate-config.mjs   # 配置完整性、引用关系与数值范围校验（特质 / 节点 / 事件条件 / 标记 id）
    ├── smoke-test.mjs        # 多 seed 流程冒烟：有限值、同 seed 快照复现、事件门控、谱系分裂、结局条件断言
    ├── review-boundary.mjs    # 边界钳制、复现、空池 / 零权重、决策用尽、400 局稳定性、分裂上限、历史长度审查
    ├── review-browser.mjs     # Playwright 浏览器流程截图与断言（15 个用例，日志见 docs/evidence/review-browser.log）
    ├── capture-regular.mjs    # 常规对局截图与边界审查 harness 截图（真实浏览器操作）
    └── tally.mjs             # 随机对局结局、轨迹标记与事件触发次数分布统计（已接入事件配置）
```

## 校验脚本

```bash
node scripts/validate-config.mjs   # 配置引用、数量、条件区间与数值范围校验
node scripts/smoke-test.mjs        # 多 seed 流程 + 复现 + 门控 + 分裂 + 结局条件断言
node scripts/review-boundary.mjs   # 边界钳制、复现与大样本稳定性（FAIL 时退出码 1）
node scripts/tally.mjs             # 结局 / 标记 / 事件分布统计（调参用）
node scripts/review-browser.mjs    # Playwright 浏览器流程断言与审查截图（需静态服务已部署）
node scripts/capture-regular.mjs   # 常规对局截图与边界审查 harness 截图（需静态服务已部署）
```

四个脚本的运行输出分别记录在 `docs/evidence/`：`validate-config.log`、`smoke-test.log`、`review-boundary.log`、`tally.log`；旧的 `review-*.log` 审查记录保持不动。

## 截图索引

### 常规对局截图 `docs/screenshots/`

| 文件 | 画面内容 |
|---|---|
| `start-screen.png` | 开局覆盖层：标题、说明与开始按钮，三维沙盘尚未进入对局 |
| `turn-1-hand.png` | 第一回合决策手牌：八张决策卡及其五轴、特质、扩散度变动 chips |
| `turn-1-play.png` | 决策点击后的手牌与状态面板，特质变动 chips 与卡片效果可见 |

### 浏览器审查截图 `docs/review-screenshots/`

| 文件 | 审查用例 | 画面内容 |
|---|---|---|
| `test-01-first-load.png` | T01 | 首次加载：覆盖层可见，无页面错误与失败请求 |
| `test-02-start-game.png` | T02 | 开局手牌：决策卡、四特质、六节点、初代谱系面板就位 |
| `test-03-decision-click-state.png` | T03 | 点击决策卡后状态发生变化，决策日志条目写入 |
| `test-04-rule-settle-log.png` | T04 | 规则结算日志条目与规则变动 chips |
| `test-05-event-entry.png` | T05 | 条件事件条目：类别 chip、特质变动与节点变动 chips |
| `test-06-traits-panel.png` | T06 | 抽象特质面板：传播性、隐蔽性、烈度、适应性四条进度条，数值在 0–100 |
| `test-07-nodes-network.png` | T07 | 群落网络面板：六个群落各含渗透度、开放度、阻力三条迷你进度条 |
| `test-08-lineage-preset.png` | T08 | 分裂前谱系面板：初代谱系、分支数 1 |
| `test-09-strain-split.png` | T09 | 谱系分裂：分支数 2、已分裂标记、源自初代与 strain 日志条目 |
| `test-10-ending-markers.png` | T10 | 结局覆盖层：五轴统计、分支数、轨迹标记 chips 与历史记录 |
| `test-11-restart-history.png` | T11 | 重开新局后历史记录重置，流程可复现 |
| `test-12-boundary-clamp.png` | T12 | 界面状态极端操作后数值仍被钳制在 0–100 |
| `test-13-extreme-combination.png` | T13 | 连续多次极端决策组合对局存活，无崩溃、无 NaN |
| `test-14-narrow-layout.png` | T14 | 窄屏（420px）布局自适应，面板不溢出 |
| `test-15-webgl-fallback.png` | T15 | WebGL 不可用时降级路径：UI、仪表盘与状态面板照常渲染 |
| `test-16-boundary-clamp-harness.png` | Harness | 边界审查页：五轴、扩散度、四特质、六节点字段极端值钳制全部通过 |

## 设计边界

- 内容保持抽象：虚构群落与策略走向，不对应现实国家、领导人或政体，不做现实政治评价；传播、变异、分裂机制为抽象策略概念，不指向现实疾病、病原体、传播模型或公共卫生事件。
- 冲突只是高成本破坏性分支，不是胜利条件；结局为多种定性走向之一。
- 场景几何、材质、粒子全部由代码生成；如浏览器性能不足，渲染层已限制像素比与粒子规模，优先保证可流畅预览。
- 纯浏览器本地资源：无外部 CDN、模型、贴图、登录服务；不引入 npm 依赖。
