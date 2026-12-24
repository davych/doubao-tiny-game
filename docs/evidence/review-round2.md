# 第二轮独立对抗审查报告 · Civ Sandbox（纯浏览器卡牌沙盘原型）

- 审查对象：`/home/user/Doubao/chats/38457624818583298/civ-sandbox`
- 基线提交：`5da5179`（main，remote `git@github.com:davych/doubao-tiny-game.git`）；本轮改动尚未提交。
- 审查方式：实现与审查分离；审查者未修改 `js/`、`data/`、`scripts/`、`index.html`、`css/` 下任何实现文件，仅撰写本报告。
- 运行环境：Node v22.24.0；无 `npm install`；无外部 CDN / 网络字体 / 登录。
- 审查时间：2026-12-24（Asia/Shanghai）。

## 总体结论

**PASS**（阻断缺陷 0，重要缺陷 0，轻微缺陷 4，均不影响对局正确性、确定性与可复算性）。

四项硬约束（同 seed 快照一致 / 数值钳制无 NaN / 引擎纯逻辑无 DOM / 文案抽象虚构）经脚本复跑与独立探针双重核验通过；基线 6 结局阈值未被改动；截图来自真实浏览器操作且非空。4 项轻微问题为措辞硬化、防御性补齐与展示层占位一致性建议，可在后续迭代处理。

---

## 一、已验证检查表

| # | 检查项 | 结论 | 证据 / 文件行号 |
|---|---|---|---|
| A1 | `validate-config.mjs` 复跑退出码与关键断言 | PASS | 退出码 0；输出「状态轴 5 \| 特质 4 \| 节点 6 \| 决策卡 8 \| 规则卡 14 \| 事件 20 \| 结局 6；回合数 8；每回合结算规则 2 张；事件概率 0.9；类别分布 spread/mutation/counter/environment/opportunity 各 4」。脚本：`scripts/validate-config.mjs:17-230`；日志：`docs/evidence/validate-config.log` |
| A2 | `smoke-test.mjs` 复跑退出码与关键断言 | PASS | 退出码 0；5 个 seed 对局全部 `finite=true`；「同 seed 复现断言通过（含 lineage / history / events）」「事件触发断言通过」「事件条件门控断言通过」「谱系分裂断言通过（菌株数=2，strain 记录存在，history 含 strainId）」「结局条件断言通过」「smoke test passed」。脚本：`scripts/smoke-test.mjs:40-135`；日志：`docs/evidence/smoke-test.log` |
| A3 | `review-boundary.mjs` 复跑退出码与关键断言 | PASS | 退出码 0；B1–B10 全部 PASS；B7 `bad=0`（400 局无崩溃 / 无 NaN / 回合不越界）；B8 `over=0 maxStrains=2`；B9 `blockedSeen=false`；B10 `history=8 settles=8`。脚本：`scripts/review-boundary.mjs:15-189`；日志：`docs/evidence/review-boundary.log` |
| A4 | `tally.mjs` 复跑退出码 | PASS | 退出码 0；输出结局、轨迹标记、事件触发次数三张分布表。脚本：`scripts/tally.mjs:1-44`；日志：`docs/evidence/tally.log` |
| B1 | RNG 确定性（mulberry32，种子无符号化） | PASS | `js/sim/engine.js:5-14`（`mulberry32`）、`67-68`（`seed >>> 0`）；独立探针复算同 seed 两轮 `JSON.stringify(snapshot)` 完全一致；B2 同样断言通过（`review-boundary.mjs:57-64`） |
| B2 | 钳制覆盖：状态轴 / reach / 特质 / 节点字段 | PASS | 轴：`engine.js:376-382`；reach：`384-390`；特质：`392-397`；节点：`399-408`；初始值钳制：`78`、`83`、`90-92`；B1 极端值 −999/+1000 施压后全部回到 0–100（`review-boundary.mjs:15-55`）；独立探针 200 seed 无数值越界 / NaN |
| B3 | 未知轴 / 特质 / 节点字段的运行时处理 | PASS | 未知轴跳过不新建状态字段（`engine.js:379`）；未知特质跳过（`394`）；未知节点跳过（`402`）；未知节点字段跳过（`404`）；校验层在配置期拦截引用错误（`validate-config.mjs:33,41,49,190,214`） |
| B4 | 事件条件匹配与权重计算 | PASS | 条件：`engine.js:271-289`（minTurn/maxTurn、traits 区间、tension 区间）；权重：`158-162`（类别偏置 + 标签偏置，下限 0）；规则权重：`152-156`（下限 0.5）；条件不满足事件不进入池：`295`；空池 / 总权重 ≤0 返回 null：`182-185`、`296-300`；B3 空池不崩溃、B4 零权重返回 null |
| B5 | 分裂判定与继承；分裂数 ≤ maxStrains | PASS | `engine.js:334-374`；上限检查 `337`；回合 ≥2 `338`；适应性门槛 `342`；新谱系特质按继承修饰符计算并钳制 `345-348`；B8 60 局强制施压 `over=0`；smoke 分裂断言 strains=2 |
| B6 | markers 计算确定性（不引入额外 RNG） | PASS | `engine.js:420-452`；仅由 state / traits / nodes / lineage / log 推出；marker id 集合 `21-28`，与 `computeMarkers` 写入的 id 一一对应；快照标记 `503` |
| B7 | history / lineage / state 快照深拷贝，避免引用共享导致两轮漂移 | PASS | `engine.js:502-514`（state / lineage / history / log 均 `JSON.parse(JSON.stringify(...))`）；历史记录特质浅展开 `466`、节点逐条浅拷贝 `467`，最终由快照层深拷贝兜底；B2 含 lineage / history / events 全量比对一致 |
| B8 | 回合边界：turn 不越出 totalTurns+1 | PASS | `engine.js:498-500`（`ending !== null || turn > totalTurns`）；`advanceTurn` `494-496`；smoke `46` 与 B7 `135` 断言 `snap.turn ≤ totalTurns + 1`；独立探针 200 seed 无越界 |
| C1 | 事件条件区间合法性（回合 / 特质 / tension，不倒置、不越界） | PASS | `validate-config.mjs:185-200`；events.json 20 条条件均满足；无 minTurn>maxTurn、特质/tension 区间倒置 |
| C2 | traitEffects / nodeEffects 引用存在性校验 | PASS | `validate-config.mjs:39-56`；轴引用 `31-37`；决策偏置标签 / 规则 / 类别引用 `139-147`；事件标签须被规则标签集覆盖 `172`；本次配置全部通过，无报错条目 |
| C3 | 结局 marker id 属于 KNOWN_MARKERS；结局轴引用合法 | PASS | `validate-config.mjs:211-219`；`KNOWN_MARKERS` `engine.js:21-28`；当前 endings.json 未使用 markers 字段（可选附加约束，代码路径在位） |
| C4 | 增量幅度约束：轴 ±15、reach ±10（特质 / 节点 ±15） | PASS | `validate-config.mjs:31-65`；独立脚本全量扫描 decisions / rules / events：无超界条目；最大轴增量 prosperity 11（`decisions.json:61`），最大 reach +7 / −5，均在约束内 |
| C5 | 校验脚本为真实校验而非空跑 | PASS | 引用非法、数值非有限、幅度超界、类别非法、标签未登记、marker 未知、区间倒置均 `errors.push` 并在 `221-225` `process.exit(1)`；本次运行无 error 输出、退出码 0 |
| C6 | 基线 6 结局阈值未被破坏；markers 仅附加约束 | PASS | `git diff HEAD -- data/endings.json` 输出为空；6 结局齐全（`e_peak / e_common / e_steadfast / e_standoff / e_fracture / e_balanced`）；引擎结局判定 `engine.js:474-488`，markers 为可选 all-of 附加条件 `479-482`；B6 各结局条件互不重叠 |
| D1 | 引擎不引用 DOM / window / document / localStorage | PASS | 对 `js/sim/engine.js` grep `window|document|localStorage|getElementById|addEventListener|Math.random|fetch`：仅第 3 行注释出现「DOM」字样，无任何运行时引用；独立探针复查 `engine has window/document/localStorage: false` |
| D2 | UI 不自行实现状态结算 / 随机数 | PASS | `js/ui/interface.js` 无 `Math.random`、无 `applyDecision/settle/applyEffects` 等结算方法；`freshState()` `51-65` 仅为面板展示占位，不驱动对局状态；抽卡与结算全部经由 `js/main.js:97-118` 调用引擎 |
| D3 | 渲染层随机数不进入引擎状态与快照 | PASS | `js/scene/world.js:227-231`、`322-324` 的 `Math.random` 仅用于粒子初始布局与镜头抖动；`setState` `250-261` 只读引擎 state；快照由引擎产出，不受渲染随机性影响 |
| E1 | 玩家可见文案无现实疾病 / 病原体 / 国家 / 政权 / 政治立场 / 真实人物 / 现实攻击或防疫措辞 | PASS（措辞观察见 R2-01） | 对 `data/*.json`、`index.html`、`js/`、`css/`、`README.md` 扫描 病毒/感染/疾病/细菌/病原体/宿主/瘟疫/疫情/疫苗/防疫/国家/政府/政权/战争/军队/领导人/总统/国王/敌人/入侵 等：卡牌标题与 flavor 无命中；`vendor/three.module.js` 为第三方库内部告警文本，不计入产品文案；README:9、121 为抽象边界免责声明本身 |
| E2 | 内部英文键名（spread / mutation / counter 等）不视为违规 | PASS | 约束明确内部键名豁免；玩家可见中文标签为 传播性 / 隐蔽性 / 烈度 / 适应性、传播 / 变异 / 反制 / 环境 / 机会，属抽象策略词 |
| F1 | `review-browser.log` 用例数与 errors / failed | PASS | `docs/evidence/review-browser.log` T01–T15 共 15 条浏览器用例；各条 `errors=0`；末行 `SUMMARY_ERRORS main=[] failed=[]`；与 README 第 70 行「15 个用例」一致；test-16 为边界 harness 页，不计入 15 个交互用例 |
| F2 | 截图文件存在、非空、为有效 PNG，未编造 | PASS | `docs/review-screenshots/` 16 张 + `docs/screenshots/` 3 张，`file` 校验全部为合法 PNG（1440×900 或 420×900）；无 0 字节文件；截图由 `scripts/review-browser.mjs:38…207` 与 `scripts/capture-regular.mjs:24…` 在真实 Chromium 点击流程中 `page.screenshot` 产出 |
| F3 | 截图清单与 README 索引一致 | PASS | README:102-117 索引 test-01…test-16 全部对应现存文件；常规三张 `start-screen / turn-1-hand / turn-1-play` 对应 README:94-96 |
| G1 | 事件配置字段名与引擎读取一致（无拼写错位） | PASS | 引擎读取：`category` `engine.js:159`、`tag` `160`、`weight` `161`、`conditions` `272`、`effects` `311`、`reach` `312`、`traitEffects` `313`、`nodeEffects` `314`；events.json 同名键一一对应；条件子字段 minTurn/maxTurn/traits/tension 与 `273-287` 一致；类别 5 × 4 = 20 |
| G2 | 决策配置字段名与引擎读取一致；效果被正确应用（抽查 d_market） | PASS | 引擎读取 `engine.js:130-136`；独立探针：prosperity +8、cohesion +4、reach +6、spread 特质 +3 全部命中；偏置 `categories.spread=2`、`tags.trade=3` 写入 `currentBias` 正确 |
| G3 | 事件效果被引擎正确读取并应用（抽查 ev_spread_routes / ev_env_scarcity） | PASS | 探针经 `applyEffects/applyReach/applyTraits/applyNodeEffects`（与 `_rollEvent` `311-314` 同一组方法）施加：route prosperity +6 / stability −4 / reach +6 / spread +4 / concealment −2 / n1 penetration +6 / openness +3 全部命中；scarcity prosperity −6 / tension +4 / severity +4 命中 |
| G4 | 决策用尽 / 未知决策显式抛错，不静默损坏 | PASS | `engine.js:126-128`；B5 `剩余手牌=0；对未知/已用尽决策显式抛错=true`；独立探针未知 id 抛错消息含「决策卡不存在或已用尽」 |

---

## 二、缺陷表

| 编号 | 严重级别 | 文件:行 | 现象 | 复现方式 | 建议修复 |
|---|---|---|---|---|---|
| R2-01 | 轻微 | `js/ui/interface.js:318`、`372`；`README.md:14`、`24`、`53`、`109`、`110`、`111` | 玩家可见文案使用「菌株」一词（微生物学色彩较强），与「抽象虚构、不指向病原体」的边界存在措辞张力；内部 `strain` id 不受影响 | 打开谱系面板与结局面板查看「菌株数 N」；检索 README 目录结构与截图索引中的同词 | 将玩家可见中文改为「分支数 / 谱系分支」（如 `interface.js:318` `分支数 ${lineage.strains.length}`、`372` 同步）；内部字段 `strainId / strain_1` 可保留 |
| R2-02 | 轻微 | `js/sim/engine.js:283-287` | `c.tension` 条件分支未先判 `value === undefined`；若 `state.tension` 缺失，`undefined < min` / `undefined > max` 恒为 false，条件会被放行（特质分支 `277-279` 已有同样防护）。当前 tension 始终作为状态轴初始化（`axes.json:39-43`），该路径不可达，属防御性缺口 | 构造引擎后删除 `state.tension`，挂一条仅含 `tension` 区间条件的事件，观察 `_eventMatches` 返回值 | 仿照特质分支：`const value = this.state.tension; if (value === undefined) return false;` |
| R2-03 | 轻微 | `js/ui/interface.js:51-65` | `freshState()` 面板占位硬编码轴初始 50、reach 30；特质从配置 `start` 读取。若后续调整 `axes.bounds.start` 或 `reach.start`，开局前面板占位与引擎初始状态可能不一致（仅展示层，不进入对局快照，不影响确定性） | 修改 `axes.json` bounds.start / reach.start 后刷新开局覆盖层，对比面板占位读数与引擎 reset 初始值 | 从传入的 `axesCfg.bounds.start`、`axesCfg.reach.start` 读取占位默认值，避免第二处硬编码 |
| R2-04 | 轻微 | `docs/evidence/REVIEW-BRIEF.md`；`docs/evidence/deploy-check.log`、`review-deploy-check.log` | 历史证据与简报仍引用已删除的 `data/mutations.json` 与「6 衍变事件」旧口径；本轮实现已替换为 `data/events.json`（20 事件）。属留档历史记录，不是运行代码缺陷 | 阅读简报第 2.2 节与部署日志资源清单，可见 `mutations.json` 条目 | 下一轮审查在新日志 / 简报中标注旧记录已归档；本轮按边界要求未覆盖旧 `review-*.log` 与 `REVIEW-REPORT.md` |

> 阻断缺陷：0；重要缺陷：0。

---

## 三、测试复跑记录

工作目录：`/home/user/Doubao/chats/38457624818583298/civ-sandbox`；Node v22.24.0。

| 命令 | 退出码 | 摘要 |
|---|---|---|
| `node scripts/validate-config.mjs` | 0 | 配置校验通过：5 轴 / 4 特质 / 6 节点 / 8 决策 / 14 规则 / 20 事件 / 6 结局；回合 8；每回合 2 规则；事件概率 0.9；五类事件各 4 张 |
| `node scripts/smoke-test.mjs` | 0 | seed 1→e_common(turn 9, reach 50, strains 1)；seed 2→e_common(67)；seed 3→e_balanced(52)；seed 4→e_balanced(49)；seed 5→e_balanced(70)；同 seed 快照（lineage / history / events）复现一致；事件触发、条件门控、谱系分裂、结局条件断言全部通过 |
| `node scripts/review-boundary.mjs` | 0 | B1 钳制 axesOk/reachOk/traitsOk/nodesOk=true；B2 两轮快照完全一致；B3 空池 crashed=false eventCount=0；B4 picked=null；B5 决策用尽抛错；B6 结局条件互不重叠；B7 bad=0，tally={e_common 231, e_balanced 149, e_standoff 16, e_peak 2, e_steadfast 2}；B8 over=0 maxStrains=2；B9 blockedSeen=false；B10 history=8 settles=8 |
| `node scripts/tally.mjs` | 0 | 结局 {e_common 235, e_balanced 146, e_standoff 15, e_peak 2, e_steadfast 2}；标记 {resilientPersist 397, spreadDominant 121, peak 2}；20 个事件均有触发记录 |

### 独立补充探针（审查者自建，置于 `/tmp`，未写入项目）

- 同 seed（12345）两轮全快照 JSON 比对：**一致**。
- 200 个 seed 随机对局：数值越界 / NaN / 回合越界 / 分裂超限计数 **0**。
- 决策 `d_market`：prosperity +8、cohesion +4、reach +6、spread +3、偏置 categories.spread=2 / tags.trade=3 **全部命中**。
- 事件 `ev_spread_routes` 条件在 turn 1、spread 30、tension 20 时命中；`ev_mut_diverge` 在 adaptability 20 时被门控拦截。
- 空事件池 `_rollEvent()` 返回 null；未知决策抛错；引擎源码无 window / document / localStorage 引用。

---

## 四、遗留观察项（非正确性缺陷，不阻塞交付）

1. **平衡调参 · 标记触发频率偏高**：`resilientPersist` 在 400 局中触发 397 次（`docs/evidence/tally.log`）。判定条件为 resilience ≥65 且 tension ≥40（`engine.js:437`），属阈值与状态分布的调参问题，不影响引擎正确性；建议后续结合期望对局节奏微调门槛。
2. **结局分布偏斜**：400 局中 `e_fracture` 未出现，`e_common` + `e_balanced` 占多数；随机策略下的分布形态，非阈值计算错误。B6 已确认各结局条件互不重叠，命中顺序由数组顺序决定。
3. **渲染层随机性**：`world.js` 粒子布局与镜头抖动使用 `Math.random`，仅影响三维画面观感；引擎状态、谱系、历史与快照不读取该随机数，确定性边界清晰。
4. **混合正负效果校验仅强制事件**：`validate-config.mjs:179-182` 要求事件同时含收益与代价；规则卡与决策卡未做同样强制，属设计选择，当前配置本身均为权衡型效果。
5. **部署副本差异**：`/var/www/app/static/sandbox/civ-sandbox/` 与源码 `diff -rq` 仅 `README.md` 不同；运行时代码、配置、脚本、vendor 保持一致，不影响 `http://127.0.0.1:8080/static/sandbox/civ-sandbox/` 运行。
6. **可选 markers 路径暂未被结局配置使用**：引擎与校验已支持结局 `markers` all-of 约束（`engine.js:479-482`；`validate-config.mjs:216-218`），当前 `endings.json` 未挂载 markers；后续扩展时无需改动引擎。
7. **简报与旧日志口径滞后**：见缺陷 R2-04；本轮按审查边界保留旧证据文件未覆盖。
