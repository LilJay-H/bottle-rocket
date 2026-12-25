# Bottle Rocket M0 + M1 提测单（技术主程交付）

- **交付时间**：2026-12-25
- **分支 / Commit SHA**：`main` / `ec5857df7f05386ebe6cb1cca49c54daeb3e8c71` (`ec5857d`)
- **启动命令**：`npm run dev`（`http://localhost:5173/`） | `npm run build` | `npm test`（`vitest run`）
- **QA URL**：`http://localhost:5173/?qa=1&seed=12345&wind=0`（可选 `&unlockAll=1`）

## 本轮交付摘要
- **契约冻结**：`src/types/contracts.ts`（15 种 `GameEvent`、只读 `SimSnapshot`、`LoadoutEvaluation`、`GameActions`、`BottleRocketQA`）
- **数据目录**：`src/catalog/{constants,parts,milestones,titles,index}.ts`（注：M1 初版为 TS 对象，计划在 M1 收口/修单时抽离为纯 JSON）
- **纯无状态物理核**：`src/physics/{rng,loadout,diagnose,flight,index}.ts`（120Hz 子步，零浏览器依赖）
- **主控与存档**：`src/sim/{gameController,qaParams,index}.ts`、`src/storage/saveStore.ts`
- **白盒表现与 UI 骨架**：`src/render/`、`src/audio/soundEngine.ts`（静默占位）、`src/ui/gameUI.ts`（完整挂载 §7.3 全部 27 个 `data-testid`）
- **自测结果**：`npm run build` 零报错（82.96 kB）；`npm test` 2 文件 13 用例全绿（含 U07 289 组极限矩阵，零 NaN，1.33s）

## U01–U07 实测基准
| 用例 | 射程 `X_final` | 关键指标 / 命中称号 |
| :--- | :---: | :--- |
| **U01 裸配** | `19.17 m` | `SM=-0.391/-0.242`, `roll=1861.1°` / `空中陀螺仪` |
| **U02 改稳** | `35.81 m`（仅纸板翼 `40.53m`） | `SM=+0.167/+0.372`, 稳定无翻滚 / `校园科学家` |
| **U03 水量曲线** | `12.09m / 35.81m / 9.04m` (`4%/35%/75%`) | 分别命中 `放了个响屁` / 正常 / `湿重铅球` |
| **U04 超压爆瓶** | `P_burst: 0.00m` | `P_safe` 零爆、`P_burst` 必触发 `高压锅奇迹` |
| **U05 三大翻车** | `91.88m / 6.50m / -5.37m` | `尾翼离家出走` / `买一送一（物理）` / `反向破纪录` |
| **U06 顶配滑翔** | `557.33 m` (`30.42s`) | `11bar` 安全压 + `Perfect Deploy` / `民间火箭之神` |
| **U07 289 矩阵** | `minX=-15.00m`, 最长 `14.92s` | 零 `NaN/Infinity`, `bounceCount<=2`, `groundTime<=3.00s` |

## M1 校准微调项（已回写 GDD v1.0 校准附注）
1. `C_D_ALPHA`: `1.8 -> 4.8`（横滚宽面阻力，防止 U01 失稳飘过 25m）
2. `C_NOZZLE`: `0.90 -> 0.93`、`AIR_TAIL_COEFF`: `1.20 -> 0.62`
3. `fins_cardboard.qBreak`: `380 -> 260 Pa`（确保 1.5L 必断纸翼、0.5L 留 4 倍安全余量）
4. 增补翼型寄生阻力 `C_D_WING = 0.0165`，微调 `bottle_soda.cd0 = 0.24`、`nozzle_valve.thrustBoost = 1.20`、`stage2AreaWing = 0.036`（上限 `0.060`），对齐安全压 `557m` 且 `<35s`
5. `totalRollDeg` 改为解卷绕俯仰角跨度 `maxThetaUnwrapped - minThetaUnwrapped`，防手操滑翔误判陀螺仪

## 已知白盒占位项（留待 M2 美术与手感）
- `src/audio/soundEngine.ts` 静默占位；`src/render/` 与 `src/ui/` 为几何白盒与基础实验纸骨架；精细手账矢量、纸板断前颤动、双联裂纹闪、Web Audio 7 类音效与动效均留待 Human Fun Gate 后由 M2 接管。
