# Pin 与再发

固定第二发作为对照，同参数飞第三发。

## Sub-features

- `pin` 固定第二发作为对照，同参数飞第三发。

## How to get to it (user POV)

在结算卡点钉为基准；一键再发按钮和 Space 都能回到发射台。

## Driving it with Playwright

Preconditions: 第二发有效落地，保持前三发新手天气。

- 运行 `node .cursor/skills/verify-bottle-rocket/verify.mjs`，核对操作 `#pin → btn-retry → btn-launch，第三发结算后按 Space`。
- 验收依据为 pinned 可见已钉为基准，retry 三个滑条与上次相同，result-3 同参数对照且奖励 $0。

## Gotchas

再发先返回发射台，必须再次点火。第 4 发起天气可能改变。
