# Bottle Rocket 4-Bot AI-Native 协作工作流与迭代 Loop（WORKFLOW.md v1.1）

> 面向精干 4 人独立游戏 Agent 团队（`制作人+策划`、`技术主程`、`美术与手感`、`试玩官+QA`）的轻量、高速、文件驱动作业协议。

---

## 0. 第一原则：文件系统 = 唯一通信总线（SSOT）

人类靠开会对齐，Agent 靠**共享仓库文件 + 确定性工具链**对齐。
1. **禁止长文传话**：跨 Bot 的 `handoff` / `question` 严控在 **10 行以内**，只传「读哪个文件路径 + 本轮交付边界 + 验收命令」；详细规格、提测单、Bug 列表和模拟报告**一律落盘到仓库文件**。
2. **固定总线文件**：
   - `AGENTS.md`：仓库根目录铁律（目录写权限、不可破坏的契约、必跑命令），所有 Bot 与临时 Coding Workers 进仓库即自动对齐。
   - `docs/STATE.md`：项目唯一活看板（当前阶段、最新构建指针、待办与关口状态）。
   - `docs/GDD_v1.0.md`：核心玩法、物理公式、数值与验收矩阵唯一真相。
   - `src/catalog/*.json`（或 `data/*.json`）：**纯 JSON 数值数据表**，策划可直接改数调平衡，主程零侵入加载，QA 直接读取做蒙特卡洛模拟。
   - `docs/handoffs/`：每轮提测单与 QA 验收/蒙特卡洛报告的固定落盘目录（如 `m1-tech-release.md`、`m1-qa-report.md`、`m2-art-release.md`、`m3-qa-report.md`）。

---

## 1. 团队角色与目录所有权边界（防止并行写炸代码）

| Bot | 角色定位 | 独占/主责资产 | 严禁越界 |
| :--- | :--- | :--- | :--- |
| **`制作人+策划`** | 主创 / 导演 / 总协调 | `AGENTS.md`、`docs/`、纯数据配置 JSON、里程碑与数值拍板、向老板汇报 | 不写游戏业务代码，不绕过主程改 `src/physics/` 或 `src/sim/` |
| **`技术主程`** | 物理与架构 CTO | `src/types/contracts.ts`、`src/catalog/`、`src/physics/`、`src/sim/`、`src/storage/`、项目构建配置、Vitest 物理单测 | 不硬写复杂手绘/音频表现，不擅改玩法大方向 |
| **`美术与手感`** | 视觉 / 动效 / 音频主创 | `src/render/`、`src/audio/`、`src/ui/` 样式与交互动效 | **严禁修改 `src/physics/` 或物理常数**；缺触发事件时向 `技术主程` 提契约扩展 |
| **`试玩官+QA`** | 魔鬼玩家 / 蒙特卡洛模拟器 / 自动化 QA | `tests/e2e/`（Playwright）、`tests/sim/`（蒙特卡洛 1000 局成长模拟）、`docs/handoffs/*-qa-*.md` 与截图 | 不直接修 `src/` 业务代码，保持独立验收立场 |

> **核心原则：常驻 Bot 守住长期品味与契约记忆，临时 Coding Workers 负责分支爆发干活。**

---

## 2. 标准冲刺闭环（含 Human Fun Gate 与蒙特卡洛模拟）

```
[Phase 0: 策划定盘与全队评审]
  三方独立评审 → 融合消歧 → 落盘冻结 docs/GDD_v1.0.md + AGENTS.md + docs/STATE.md
        │
        ▼
[Phase 1: M0 契约冻结 + M1 物理核与可玩白盒]
  handoff → 技术主程
  交付：脚手架 + contracts.ts + 纯 JSON 数值表 + 物理核 + Vitest U01-U07 全绿 + 可运行白盒 + QA 钩子
  落盘：docs/handoffs/m1-tech-release.md
        │
        ▼
[Phase 1.5: M1 白盒冒烟 + 1000 局蒙特卡洛经济/平衡模拟]
  handoff → 试玩官+QA
  交付：Playwright 冒烟（零 P0 崩坏）+ 基于 runHeadless 模拟 500~1000 局多策略玩家（新手乱装/稳健党/红区赌徒）
        产出关键分布（首件升级发数、通关发数、废件率、翻车率、数值膨胀预警）
  落盘：docs/handoffs/m1-qa-report.md（有 P0 直接打回技术主程修完重测）
        │
        ▼
[★ GATE: Human Fun Gate（老板 3 分钟白盒试玩拍板）★]
  AI 测不出真正的“爽感”与“笑点”。M1 白盒零 P0 后，先将白盒链接 + 蒙特卡洛体检报告呈报老板亲手试玩 3 分钟：
  - 玩法底子需大调 → 低成本直接在白盒期推翻微调（零美术沉没成本）
  - 玩法底子真好玩 → 老板一键放行 M2！
        │
        ▼
[Phase 2: M2 手账风视觉 + 喜剧 Juice + Web Audio 注入]
  handoff → 美术与手感
  基于冻结的 contracts.ts 独占改造 src/render/ + src/audio/ + src/ui/ 视觉手感，不碰物理核
  落盘：docs/handoffs/m2-art-release.md
        │
        ▼
[Phase 3: M3 集成复验 → MVP v1.0 交付]
  技术主程确认合并后 build + Vitest 全绿 → 试玩官+QA 跑完整 E01-E04 + 1280×720 / 1440×900 4 界面截图回归
  落盘：docs/handoffs/m3-qa-report.md（零 P0 且体感过关）→ 交付老板正式验收并规划 v1.1 / 趣味模式！
```

---

## 3. 跨 Bot 通信与落盘模板

1. **短指令铁律**：
   - `handoff` / `question` 正文不超过 10 行：只写「目标 + 必读文件路径 + 交付落盘路径 + 验收命令」。
   - **禁止客套**：绝不回复“收到/谢谢/辛苦了”；状态更新写在各自 Orca Item 与 `docs/STATE.md`。
2. **开发提测单 5 要素（落盘至 `docs/handoffs/mX-*-release.md`）**：
   1. **Commit SHA / 分支 + 启动命令 + QA URL**（如 `npm run dev` → `http://localhost:5173/?qa=1`）
   2. **本轮变更与契约/数据表改动清单**
   3. **已知白盒占位项**
   4. **本地自测结果**（`npm run build` + `vitest` 通过数 + 关键配置实测射程表）
   5. **重点风险提示**
3. **QA 验收与蒙特卡洛报告模板（落盘至 `docs/handoffs/mX-qa-report.md`）**：
   - **总评结论**：`PASS` / `CONDITIONAL PASS` / `BLOCKED`
   - **自动化数据**：Vitest + Playwright `E01-E04` 通过率 + 截图路径
   - **蒙特卡洛 500~1000 局成长模拟摘要**（首升发数 P50/P90、550m 通关发数、高/低出场率部件、卡死率）
   - **真实玩家体感简评**：2~3 句大实话
   - **分级问题单**：`[P0/P1/P2] 标题 | 复现参数(seed/wind/loadout/angle/fill/pressure) | 预期 vs 实际 | 建议责任人`

---

## 4. 缺陷分级与阻断红线

- **P0（立即阻断流转，当轮打回必修）**：任何 `NaN/Infinity`、页面白屏或未捕获异常；触地死循环不结算；正常游玩或蒙特卡洛模拟出现经济卡死；核心闭环（装配/发射/重来/存档）损坏；物理常识倒挂。
- **P1（不阻断下一模块，但最终交付老板前必须清零）**：明显数值失衡或废件、UI 遮挡/按键误导、普通浏览器飞行期帧率跌破 `45fps`。
- **P2（体验打磨与喜剧加分项）**：入下轮 Backlog。
