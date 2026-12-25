# 发射与结算

从发射台点火，在落地后核对射程、经费与地标。

## Sub-features

- `launch` 从发射台点火，在落地后核对射程、经费与地标。

## How to get to it (user POV)

工坊点去发射台，或从结算卡再发。点点火发射或按 Space。

## Driving it with Playwright

Preconditions: 新档默认参数，第二发已装纸板翼。

- 运行 `node .cursor/skills/verify-bottle-rocket/verify.mjs`，核对操作 `btn-to-launchpad → btn-launch，第二发用 page.keyboard.press("Space")`。
- 验收依据为 flight-1/2 出现飞行 HUD，result-1/2 射程与手账相符，第二发达到 25 m 且沙坑奖励 $20。

## Gotchas

不要点立即结算。Space 在飞行中可能用于二段展开。
