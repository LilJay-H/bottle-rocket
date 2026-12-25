# Bottle Rocket — Agent 约束

- 当前任务和状态以 Orca Items 为准，已提交的变更以 `git log` 为准；体验方向见 `docs/CURRENT_DESIGN.md`。
- 保护 `idea.md`；未经明确要求不改玩法设计基线。视觉 hit-stop 不得暂停物理步进。
- 并行分工：策划负责设计与数据，技术主程负责契约和物理，视觉负责渲染、音频及界面；独立 QA 不修改业务源码。跨边界改动和契约扩展先协调。
- 保留既有 QA 钩子与测试标识；改变对外契约前先协调相关方。
- 小改走 main。妄想级大改先从干净 main 用 npm run lab -- start 名称 "不破坏什么" 隔离，真人试玩后再决定是否并入。两轨都必须 npm run build && npm test 全绿，按改动验玩家路径。见 docs/WORKFLOW.md。
