# Bottle Rocket — Repository Agent Rules (AGENTS.md)

> **铁律：文件系统 = 唯一通信总线（Single Source of Truth）。**
> 任何 Bot 或临时 Coding Worker 进入本仓库，先读本文件与 `docs/STATE.md`，禁止靠长聊天记录猜测上下文。

## 1. 先读清单（进入仓库 30 秒必读）
1. `docs/STATE.md` — 当前里程碑、最新构建/验收状态与待办指针
2. `docs/GDD_v1.0.md` — 核心玩法、物理公式、20 部件数值与验收矩阵唯一基准
3. `docs/WORKFLOW.md` — 4-Bot 协作闭环、提测模板与缺陷阻断标准
4. `src/types/contracts.ts` — 冻结的跨模块代码契约（M0 落地后生效）

## 2. 目录写权限红线（严禁越界）
| 角色 / Bot | 允许写入目录 | 严禁写入 |
| :--- | :--- | :--- |
| **`制作人+策划`** | `docs/`, `AGENTS.md`, 纯数据配置 JSON (`src/catalog/*.json` 或 `data/*.json`) | `src/physics/`, `src/sim/`, `src/render/`, `src/audio/`, `src/ui/` |
| **`技术主程`** | `src/types/`, `src/catalog/`, `src/physics/`, `src/sim/`, `src/storage/`, `src/ui/` 骨架与 `data-testid`, 工程配置, `tests/physics/` (Vitest) | 擅改 `docs/GDD_*.md` 大方向、覆盖 `idea.md` |
| **`美术与手感`** | `src/render/`, `src/audio/`, `src/ui/` 视觉样式与交互动效 | **`src/physics/` 与任何物理数值常数**（缺事件需向技术主程提契约扩展） |
| **`试玩官+QA`** | `tests/e2e/`, `tests/sim/` (蒙特卡洛模拟), `docs/handoffs/*-qa-*.md`, 测试截图 | `src/` 下任何业务源码（保持独立验收立场） |

## 3. 工程与数据规范
- **纯文本与数据驱动**：20 部件、里程碑、翻车称号、物理常数优先存为**纯 JSON 数据文件**（`src/catalog/*.json` 或 `data/*.json`），与代码逻辑解耦。
- **物理纯洁性**：`src/physics/` 严禁引入 `window` / `document` / `Canvas` / `WebAudio` / `Math.random`。任何视觉 `hit-stop` 只能冻结渲染计时器，不得干扰物理步进。
- **QA 稳定性**：禁止删除或重命名 `docs/GDD_v1.0.md` 第 7.3 节约定的 `data-testid` 与 `window.__BOTTLE_ROCKET_QA__` 钩子。
- **保护原稿**：严禁删除或覆盖 `idea.md`。

## 4. 交付落盘与校验命令
- 每次提测单、QA 验收报告、蒙特卡洛模拟报告均落盘至 `docs/handoffs/`，并同步更新 `docs/STATE.md` 中的指针。
- 跨 Bot 邮件/交接消息控制在 **10 行以内**：只传「文件路径 + 本轮目标 + 验收命令」，严禁长文传话。
- 代码变更交付前必跑：`npm run build` + `npx vitest run`（全绿方可提测）。
