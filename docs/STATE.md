# Bottle Rocket 项目活看板（STATE.md）

> **唯一状态总线**：所有 Bot 与临时 Workers 从这里读取当前最新阶段、有效产物指针与下一步动作。每次里程碑切换由 `制作人+策划` 或当轮交付方更新。

- **最后更新**：2026-12-25
- **当前阶段**：`Phase 1 (M0 契约冻结 + M1 物理白盒开发中)`
- **当前负责人**：`技术主程`（已派发 Worker 执行 M0+M1，主创追踪于 Item #2）

## 核心真相源指针（SSOT）
- 原始想法：`idea.md`
- 策划定稿：`docs/GDD_v1.0.md`
- 协作协议：`docs/WORKFLOW.md`（已含 Filesystem Bus、Human Fun Gate、蒙特卡洛模拟与 JSON 化规则）
- 仓库铁律：`AGENTS.md`
- 提测与验收归档目录：`docs/handoffs/`（待 M1 交付写入首份提测单）

## 里程碑进度
- [x] **Phase 0：立项定盘 + 4-Bot Round 1 评审 → 定稿 `GDD v1.0` & `WORKFLOW.md`**
- [ ] **Phase 1 (M0+M1)**：`技术主程` 交付脚手架、`contracts.ts`、2D 物理核、可玩白盒、Vitest `U01–U07` 全绿（进行中）
  - *收口检查项*：确认 20 部件/经济/里程碑静态数据为纯 JSON（如 M1 为 TS 对象，则在 M1 收口/M2 前置无痛抽为纯 JSON）
- [ ] **Phase 1.5 (M1 QA 冒烟 + 蒙特卡洛 1000 局体检)**：`试玩官+QA` 跑通白盒零 P0 验收 + 500~1000 局玩家成长曲线模拟 → 报告落盘 `docs/handoffs/m1-qa-report.md`
- [ ] **Gate：Human Fun Gate（老板 3 分钟白盒试玩拍板）**：确认核心发射与翻车底子好玩，零沉没成本决策是否微调物理/循环
- [ ] **Phase 2 (M2 视觉手账风 + 喜剧 Juice + Web Audio)**：`美术与手感` 接管 `src/render/`、`src/audio/`、`src/ui/` 样式
- [ ] **Phase 3 (M3 集成复验 → MVP v1.0 交付)**：`试玩官+QA` 全量 `E01–E04` + 4 界面截图回归零 P0 → 交付老板试玩
