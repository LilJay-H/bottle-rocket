# Bottle Rocket 项目活看板（STATE.md）

> **唯一状态总线**：所有 Bot 与临时 Workers 从这里读取当前最新阶段、有效产物指针与下一步动作。每次里程碑切换由 `制作人+策划` 或当轮交付方更新。

- **最后更新**：2026-12-26
- **当前阶段**：Sprint v1.5-A Slice 0–3 技术提测，等待独立 QA。
- **当前负责人**：试玩官+QA 接力 1500 局与 Playwright，制作人复测后进入 M2。
- **提测代码**：`main` @ `d2c978d`，构建通过，31/31，详见 [技术提测单](handoffs/v1.5a-tech-release.md)（含 U13、U14 初测边界）。
- **严格复核**：`ac5b884` 修复封边湿度、翼面阻力和有效步数，`5d42295` 新增项目验收技能。见 [复核与实测证据](handoffs/v1.5a-verification.md)。31/31，三发刷新通过，独立 QA 仍待执行。

## 核心真相源指针（SSOT）
- 原始想法：`idea.md`
- 策划基线（M1）：`docs/GDD_v1.0.md`
- **v1.5 定稿规格（老板已拍板执行）**：`docs/design/GDD_v1.5_proposal.md`
- **v1.5 系统拆分架构指南**：`docs/design/v1.5-system-decomposition.md`
- **Track A (M1.5) 提测单**：`docs/handoffs/m1.5-tech-release.md`（P1=0, P2=0, 1500 局零废件告警, E01–E04 全绿）
- 协作协议：`docs/WORKFLOW.md`（v1.1：Filesystem Bus + Human Fun Gate + 蒙特卡洛）
- 仓库铁律：`AGENTS.md`

## 里程碑进度
- [x] **Phase 0 & 1 & 1.5**：GDD v1.0 → M0+M1 白盒（`ec5857d`）→ 1500 局蒙特卡洛 + Playwright E01–E04 零 P0（`c24e52f`）
- [x] **Track B（v1.5 三大新系统设计 Swarm & 老板拍板）**：`docs/design/GDD_v1.5_proposal.md` 已获老板批准执行（Item #5 已完结）
- [x] **Track A（M1.5 现有系统优化与纯 JSON 化，`e319473`）**：`P1-1`（1280×720/1440×900 发射台零遮挡）、`P1-2`（`-1.5 m/s` 逆风 `559.7m`，稳健派 P50=`16`）、`P1-3`（陀螺仪与收口嘴重塑，20 部件零废件告警）、`P2-1`（`18g` 卡纸头锥双 `$20` 齐装优于单装）、`P2-2`（文案与芯片对齐）、`P2-3`（`src/catalog/*.json` 纯 JSON 化）全部验收通过，详见 `docs/handoffs/m1.5-tech-release.md`。
- [x] **Sprint v1.5-A（技术提测完成，负责人：`技术主程`，Item #2）**：
  - **Slice 0**：冻结 v1.5 `contracts.ts` + 修复 `AIR_TAIL_TAU` 面积守恒与 Zero-GC（Track A 已完成收口）
  - **Slice 1**：`src/weather/` 真实气象子系统（2 常驻×3 互斥对称 + 反 SL 窗口 + `U11–U14`）
  - **Slice 2**：`src/diy/` 修饰器管线（`BakedRocketSpec`）+ 分批解锁 DIY 改装与 5 种工质（`U08–U10`）
  - **Slice 3**：`src/economy/` 反刷钱科研经济（零重复奖 + 阶梯整数差分 HWM + T1~T3 课题 + 100% 无损置换）+ `src/notebook/` Pin 三线对照手账 + `SaveData v1→v2` 迁移 + 白盒接线
- [ ] **Phase v1.5-QA**：`试玩官+QA` 跑通 1,500 局新蒙特卡洛门禁（0% 经济卡死、$0/min 挂机、多流派涌现）+ Playwright 验收 → 老板 3 分钟复测拍板
- [ ] **Sprint M2+M3**：`美术与手感` 一次性注入完整手账风 20 部件、雨天纸板下垂、热气流柱、泡泡/可乐喷泉、手账红印章与 Web Audio 合成音效 → QA 终验零 P0 正式交付！

- 热柱四种子落地与结算复核见 [技术交接](handoffs/v15a-tech-landing.md)，待 QA 同步硬限中止与全量复测。
