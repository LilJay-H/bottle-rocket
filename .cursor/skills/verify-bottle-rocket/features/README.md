# 玩家功能索引

从仓库根运行 `node .cursor/skills/verify-bottle-rocket/verify.mjs`。每次用空白存档，按以下顺序组成一条路径。下列标识默认通过 Playwright getByTestId 点击，# 开头用 locator。按步骤对照 run.json、同名截图和 ARIA 文本；缺少前置条件时记录失败及最后到达步骤。

- [工坊组装](./workshop.md) 用首发经费买纸板三尾翼并确认装备。
- [发射与结算](./launch.md) 从发射台点火，在落地后核对射程、经费与地标。
- [Pin 与再发](./pin.md) 固定第二发作为对照，同参数飞第三发。
- [刷新读档](./reload.md) 刷新后检查资产、装备、历史纪录和基准线。
