---
name: verify-bottle-rocket
description: 验收 Bottle Rocket 网页游戏的真实 Chromium 玩家路径。用于工坊组装、发射结算、Pin、同参数再发和刷新读档回归。
---

# Bottle Rocket 玩家验收

## Launch

在仓库根目录运行。缺依赖时执行 `npm ci` 和 `npx playwright install chromium`。项目手玩用 `npm run dev`，以 Vite 打印的地址为准。自动验收不连接手玩会话。

```powershell
npm run build
node .cursor/skills/verify-bottle-rocket/verify.mjs --doctor
node .cursor/skills/verify-bottle-rocket/verify.mjs
```

每次调用自行构建临时生产目录、启动仅监听 127.0.0.1 的 Vite preview 和全新 Chromium 上下文，操作系统分配端口。无登录、无共享存档。出现 ready 表示工坊已能发射，结束时检查退出码及 run.json。

## Doctor

异常时先跑上面的 `--doctor`。只读核对自建端口 HTTP 200、首页与构建文件逐字一致、发射入口可用、初始 $10、v2 键为空、无 QA 钩子及浏览器错误。它随后关闭实例。完整路径在自己的实例上重复同一检查。

## Drive

先读 [功能索引](features/README.md)。无参数脚本串行跑四组功能，使用按钮与键盘，等真实飞行落地。不可注入存档、调用控制器、设置时间倍率或跳过结算。

## Evidence

每次在 `test-results/verify-bottle-rocket/doctor-*` 或 `run-*` 留下独立证据。run.json 记录 Git HEAD、浏览器版本、地址、操作、余额、射程、轨迹点数与异常。HEAD 仅指提交基线，工作区有改动时另附 `git status --short`。每一步保留同名 JPG 与 ARIA 文本，核对画面、只读 localStorage 及刷新后的手账。要求完整运行 doctor=false、passed=true、closed=true、errors 为空且退出码 0。失败保留错误和可用的 failure.jpg，勿把未到达的入口记为通过。

## Cleanup

脚本在 finally 仅关闭自己启动的浏览器和服务器，删除自己创建的临时构建目录，再读回证据。检查输出 Closed, evidence retained 及 run.json 的 closed。手动启动的 dev 用原终端 Ctrl+C 停止。证据目录不参与自动清理。

## Helpers

`node .cursor/skills/verify-bottle-rocket/verify.mjs` 为完整入口，唯一可选参数是 `--doctor`。另跑 `npx vitest run tests/physics.test.ts -t "U1[34]:"` 复核极端物理条件，浏览器三发不覆盖这些天气。
