# 刷新读档

刷新后检查资产、装备、历史纪录和基准线。

## Sub-features

- `reload` 刷新后检查资产、装备、历史纪录和基准线。

## How to get to it (user POV)

浏览器刷新进入工坊，点尾翼和实验手账。

## Driving it with Playwright

Preconditions: 同一标签页已完成三发与 Pin。

- 运行 `node .cursor/skills/verify-bottle-rocket/verify.mjs`，核对操作 `page.reload() → slot-fins → #journal`。
- 验收依据为 reloaded 显示已装备、余额与最佳射程不变，手账有第 3 发和基准；存档轨迹逐点一致。

## Gotchas

不要换端口或新开隔离上下文。相同指纹只显示最近一次。
