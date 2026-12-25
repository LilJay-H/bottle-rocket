# 热柱落地复核

ed1ee4d 技术树隔离提取 23c5f1c 模拟器，未改 QA 树。临时在 money += settlement 前打印 res.flightTime、groundTime、isFailure、money、total 和塔标志，恢复原模拟器逐个重放。金额来自模拟器实际经济函数。

|种子/发次|原 55s 状态|旧距离 m|新时间 s / 触地后 s|新距离 m|余额 + 旧奖 → 余额 + 新奖|
|---|---|---:|---|---:|---|
|302084/15|空中 y=2.195|783.44|52.950 / 2.067|741.05|90+568 → 90+547=637|
|308346/14|滑行 0.442s|923.15|52.092 / 2.125|856.42|116+642 → 116+609=725|
|311911/11|空中 y=0.143|982.63|52.575 / 2.050|925.98|125+633 → 125+604=729|
|314794/11|空中 y=11.962|972.66|54.258 / 2.475|947.99|75+618 → 75+605=680|

四例原 timeout 仍 isFailure=false、取得 ms_tower。现 stopped，均非失败且取得塔，hardStops、stuckCount 均 0。经济未改。

## blast-radius

GDD v1.0 Landing、U07 和 v1.5 动态上限、U14 要求触地摩擦和防卡死。src/physics/flight.ts:579 原硬限强写 onGround，现保留现场，仍在 39.5/55s 停机。新增设计取舍在 flight.ts:956，仅热柱局 47 至 52s 线性卸载升力，按实际升力算诱导阻力，留 3s 地面预算。影响超过 47s 的热柱翼飞行，可能改变临界塔成绩，高空极端输入仍可能撞硬限。

src/sim/gameController.ts skipLanding 与 update 汇入 finalizeFlight:757，检查阶段及 settled，硬限或异常回发射台，不写成绩、奖励、笔记或场次，无单独中止提示。正常 diagnoseFlight 的 isFailure 和经济函数的塔里程碑分别判定，爆瓶合法结算。

## interrogate 单人复核

按派工限制未派子审。npx vitest run tests/physics/landing.test.ts 5/5，强置 x=600 空中及地面近硬限均回发射台且经济快照不变，提前调用、重复调用、跳过后再更新均不多发。塔使用初始 x 偏移测试，另测真实爆瓶。npm run build 通过，npx vitest run 4 文件 36/36。未跑浏览器和全量生涯。

## QA 同步

23c5f1c tests/sim/monteCarlo.ts:625-692 记录异常后仍按 digest 发奖并据里程碑通关。请在改 waterBuckets、场次和结算前拦截未 settled、非有限、nanDetected 或 flightTime >= 对应动态硬限，记异常并终止该样本，不计胜负。触地 3s timeout 不应统一排除。headless result 仍供诊断。将该版本模拟器放在含修复的隔离树 tests/sim 下复测。

~~~powershell
$env:QA_REFUND='1'
$env:QA_CAP='100'
foreach ($s in 302084,308346,311911,314794) { npm run test:sim -- gambler $s }
~~~
