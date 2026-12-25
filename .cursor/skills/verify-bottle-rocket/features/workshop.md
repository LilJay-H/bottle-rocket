# 工坊组装

用首发经费买纸板三尾翼并确认装备。

## Sub-features

- `workshop` 用首发经费买纸板三尾翼并确认装备。

## How to get to it (user POV)

初次进入工坊，或从结算卡点回工坊改装。

## Driving it with Playwright

Preconditions: 首发自然结算，余额至少 $20。

- 运行 `node .cursor/skills/verify-bottle-rocket/verify.mjs`，核对操作 `btn-workshop → slot-fins → part-fins_cardboard`。
- 验收依据为 assembled 的卡片显示已装备，余额减少 $20，存档 fins_cardboard。

## Gotchas

新档只有 $10，直接购买会失败。
