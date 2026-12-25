# 双轨开发

小改直接在 main 做。两轨都跑 `npm run build && npm test`，保留组装、发射、结算、再发、读档、物理步进与 QA 接口。交互改动跑 `npm run test:e2e`，经济改动加跑 `npm run test:sim`（固定新手路线）。钉选和防刷钱用 `node .cursor/skills/verify-bottle-rocket/verify.mjs`。

大改从干净 main 执行以下命令。名称每次用新的。只有 start 成功才开始改，依赖与构建均在同级独立工作树内。实验中只在该目录提交，控制命令都从 main 执行。

```sh
npm run lab -- start moon "保留旧存档、原有操作和结算，视觉顿帧不影响物理"
# 在 ../bottle-lab-moon 开发并提交
npm run lab -- check moon
# 真人试玩并核对承诺后，二选一
npm run lab -- accept moon
npm run lab -- drop moon
```

check 和 accept 要求原基点、干净提交、原测试和门禁文件保持完整，再跑构建、单测和 E2E。accept 快进本地主干，不发布。主干前进后从新基点重开并挑入实验提交。drop 仅移除干净的实验目录，保留 lab/moon 分支，恢复用 `git worktree add ../bottle-lab-moon lab/moon`。忽略文件不进 Git，有价值的证据先另存。接受后也可 drop 收尾。

保留五个角色，只唤醒有具体交付或阻塞要处理的人。体验取舍找制作人，物理与契约找主程，画面与手感找美术，可玩版本找 QA，授权发布找运维。日常进度不群发。

一次交接写在同一 Item，附提交、证据、待验路径和周期。授权发布时技术直交运维，运维核对产物后直交 QA。QA 独立复测，有缺陷直达负责人。制作人收结论，只有决策或阻塞才额外通知相关人。

本机可用 `python scripts/game-codex.py` 启动精简 Codex 会话。仅该进程隐藏课程、聊天和办公等个人技能，普通 Codex 与 Orca Bot 会话不变。
