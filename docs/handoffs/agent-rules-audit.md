# Agent 规则盘点与验证记录

基线 `abc1472`，仅执行 no-prose 第 1、2 步，未执行消融。此次修复先前报告中文字在写入时损坏的问题。隐藏目录扫描发现 `.cursor/skills/verify-bottle-rocket`，未发现其他仓库级 AGENTS、CLAUDE 或隐藏规则。`principle-encode-lessons-in-structure` 在 `.gemini/config/skills`、`.agents/skills`、`.codex/skills` 搜索不到；按 no-prose 第 2 步明文原则执行。

## 逐段分类

分类：J = 必须保留的人类判断或操作边界；R = 代码、脚本或其他说明复述；M = 可机械检查的约束；H = 历史证据或人读资料。行号对应当前版本，标题与空行不含独立规则。

- `AGENTS.md` 3：J 状态来源与按需阅读；4：J 保护原稿、设计方向与物理计时；5：J 并行角色、独立 QA 和跨边界协调；6：J 外部 QA 契约与协调；7：J 验收选择和真人试玩，脚本名称复述已删。原版关于物理隔离、部件结构的 M 已分别由构建门禁替代；原必读目录、状态和历史重复叙述已删。
- `docs/STATE.md` 3：J 指向 Orca Items 与 git log、历史材料按需查阅；旧里程碑和验收指针属 R，已删除。
- `docs/WORKFLOW.md` 3：J 并行边界、独立 QA、契约协调；4：J 交接内容和证据留存；5：J 按改动选择验证、失败与问题优先级；6：J 真人决定趣味性。第 3、6 行与入口原则部分重叠，作为按需协作流程保留，不增加常驻文本。
- `.cursor/skills/verify-bottle-rocket/SKILL.md` 3：J 验收范围；10：J 安装及隔离操作；13–15：R 可执行入口，供操作者使用保留；18：R 脚本隔离行为及 J 检查退出码；22：J 故障诊断与结果核查，部分为脚本检查的 R；26：J 真实玩家路径与禁止加速、注入；30：J 证据解释、通过条件和失败记录，部分为脚本行为的 R；34：J 手动进程及清理边界，部分为脚本 finally 行为的 R；38：R 命令入口与 J 补充物理覆盖。该技能是按需玩家验收说明，保留复述以便人按步骤核验，未引入常驻索引。
- `features/README.md` 3：J 使用和失败记录，入口是 R；5–8：J 路径顺序与功能索引。人读 README 保持原样。
- `features/launch.md` 3、7：R 重复范围；11：J 玩家入口；15：J 前置条件；17：R 脚本操作，保留作人工核查；18：J 应观察的结果；22：J 禁止跳过及按键语境。
- `features/pin.md` 3、7：R 重复范围；11：J 玩家入口；15：J 前置条件；17：R 脚本操作供人工核查；18：J 结果与对照；22：J 再发与天气语境。
- `features/reload.md` 3、7：R 重复范围；11：J 玩家入口；15：J 前置条件；17：R 脚本操作供人工核查；18：J 权益与轨迹观察；22：J 存储隔离与去重语境。
- `features/workshop.md` 3、7：R 重复范围；11：J 玩家入口；15：J 前置条件；17：R 脚本操作供人工核查；18：J 装备与余额观察；22：J 新档购买限制。四份 features 是人读验收说明，其重复未删，以尊重完整保留人读资料的要求。
- `docs/handoffs/*.md`：H 各自记录特定版本的交接、数据、问题与当时待办；它们不自动定义当前状态或常驻规则。本报告属于按需审计证据。保留历史验收单，不在 STATE 建逐单索引。
- `docs/GDD_v0.1.md`、`docs/GDD_v1.0.md`、`docs/design/*.md`、`docs/vibe-coding-playbook.md`、`idea.md`：H 人读设计、原稿与工作方法，完整保留；不将其内容误判为待删除的代理重复规则。

## 可执行门禁与验证

- `npm run build` 首先调用 `check:architecture`，随后 TypeScript 和 Vite。临时在 `src/physics/rng.ts` 加 `void window`，实际 build 退出 1，提示 `browser API window belongs in UI/render/audio; pass plain data instead`；还原后 build 退出 0。
- 临时把第二个瓶身 ID 改成 `bottle_mineral`，实际 build 退出 1，提示 `duplicate id bottle_mineral; assign a unique id`；还原后同一次 build 退出 0。检查非空组、ID 唯一、槽位及默认引用；并非完整 schema，也不固定玩法经济数值。
- 所有已实现判断分支共 17 个真实临时反例与逐次还原通过记录见 [逐项红绿证据](architecture-red-green.md)。语法错误由 JSON.parse 原生报错，未给出替代修复说明；物理检查仅扫描直接 import 和列出的标识，不检查间接依赖或全部浏览器 API。
- 父提交 `abc1472` 在独立 worktree 重跑 E01/E03，两项与当前提交同位置失败。E01 旧断言 +$25，当前 `milestones.json` 为 $20，v1.5 提测单也明示这一调整；E03 当前 `gameplay.dynamicEnvironment=false` 禁止第四发风提示，而 GDD 要求提示，尚不能判断是有意关闭还是产品缺陷，不改断言或玩法。
- 当前 build 和 Vitest 36/36 通过；上一轮真实 Chromium 三发、购买、Pin、再发和刷新读档通过。旧版模拟器未接新版经济结算，其 1500/1500 卡死报告不能推断真实游戏卡死。
- 父提交与当前提交各自生产构建的 HTML、CSS、JS SHA-256 完全一致，游戏源码与测试源码未改。子 worktree 可以通过 Git 读取本次提交对象；各分支工作目录不会自动更新。
- 未做消融、推送或部署。原清理命令被自动审批拒绝，原文包含 `CreateProcess ... Rejected ... blocked by policy`；没有绕过。原测试目录与 `C:/Users/kk/AppData/Local/Temp/bottle-doc-bytes.json` 仍保留；父提交隔离 worktree 已用 Git 安全移除。

## 文档字节 Before → After

下表比较原任务基线与当前工作树，含完整人读保留清单；新增本报告单独列出。二进制截图和 JSON 证据不是代理文本，未纳入文本字节总计。

<!-- byte-table -->

| File | Before | After |
|---|---:|---:|
| `.cursor/skills/verify-bottle-rocket/SKILL.md` | 2479 | 2479 |
| `.cursor/skills/verify-bottle-rocket/features/README.md` | 718 | 718 |
| `.cursor/skills/verify-bottle-rocket/features/launch.md` | 782 | 782 |
| `.cursor/skills/verify-bottle-rocket/features/pin.md` | 761 | 761 |
| `.cursor/skills/verify-bottle-rocket/features/reload.md` | 718 | 718 |
| `.cursor/skills/verify-bottle-rocket/features/workshop.md` | 643 | 643 |
| `AGENTS.md` | 2599 | 700 |
| `docs/GDD_v0.1.md` | 18980 | 18980 |
| `docs/GDD_v1.0.md` | 26994 | 26994 |
| `docs/STATE.md` | 3414 | 175 |
| `docs/WORKFLOW.md` | 6517 | 551 |
| `docs/design/GDD_v1.5_proposal.md` | 14509 | 14509 |
| `docs/design/v1.5-art-proposal.md` | 12160 | 12160 |
| `docs/design/v1.5-qa-proposal.md` | 15310 | 15310 |
| `docs/design/v1.5-system-decomposition.md` | 4892 | 4892 |
| `docs/design/v1.5-tech-proposal.md` | 59611 | 59611 |
| `docs/design/v1.5-upgrade-brief.md` | 6854 | 6854 |
| `docs/handoffs/m1-qa-report.md` | 18992 | 18992 |
| `docs/handoffs/m1-tech-release.md` | 3099 | 3099 |
| `docs/handoffs/m1.5-tech-release.md` | 9668 | 9668 |
| `docs/handoffs/v1.5a-tech-release.md` | 4994 | 4994 |
| `docs/handoffs/v1.5a-verification.md` | 6014 | 6014 |
| `docs/handoffs/v15a-tech-landing.md` | 2621 | 2621 |
| `docs/vibe-coding-playbook.md` | 13481 | 13481 |
| `docs/handoffs/architecture-red-green.md` | 0 | 2915 |
| `docs/handoffs/agent-rules-audit.md` | 0 | 7367 |
| TOTAL | 236810 | 235988 |
