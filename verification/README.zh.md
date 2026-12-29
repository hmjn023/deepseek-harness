# 验证

[English](README.md) | 中文

在仓库根目录使用 Node 24，运行 `pnpm run verify:list` 查看已注册的测试，运行 `pnpm run verify` 执行 Vitest 测试和已有的 TLA-ts 模型。变异测试单独运行。使用 `pnpm run verify:self` 检查验证流程本身。

## 运行受影响的测试

在此 fork 中，[PR 验证](../.github/workflows/fork-pr.yml) 检查变更行的空白错误，生成受影响的测试计划，并按需运行验证工具自测和议题策略测试。计划保留七天。要运行单元测试、Web 测试和类型检查，请在 **Actions → Fork PR → Run workflow** 中选择分支。Python 相关变更还会运行无需密钥的 SDK 测试。使用 **CI Python** 构建运行时，使用 **Release (dsh)** 或 **Release (vendor)** 检查软件包。

```sh
pnpm run verify:diff --list
pnpm run verify:diff
pnpm run verify:diff HEAD~1 --lane web --list
pnpm run verify:diff --path apps/web/tests/composer-shortcuts.e2e.ts --built
```

使用 `pnpm run verify:diff origin/master --profile pr --list` 预览 PR 选中的测试。对于源码变更，计划会保留修改包的单元测试并抽取使用方测试，目标为 80 个单元测试文件和 6 个 Web 文件。Web 优先检查受影响的启动和输入框快捷键。直接修改的测试及其依赖关系可使数量超过目标。计划记录推迟执行的数量。共享构建配置、锁文件、Typert 和删除的源码保留完整的影响范围。根目录 Git 忽略规则和文档翻译记录不触发产品测试。议题管理变更运行策略测试。

使用 `pnpm run verify:diff --profile full` 运行全部单元测试和 Web 测试、验证工具自测和议题策略测试。手动执行的 Fork PR 使用此模式。Web 任务在构建后检查类型。只有单元测试时，并行运行无需打包的类型检查。

默认检查相对 HEAD 的已跟踪和未跟踪变更，运行受影响的单元测试和 Web 测试。验证流程变更还会运行 `verify:self`。位置参数指定起始 Git 提交。重复使用 `--path` 可改为手动指定变更集合。大范围改动先用 `--list` 预览 JSON 计划。可重复使用 `--lane` 限定范围。额外的 `expected`、`snapshot` 和 `e2e` 各自按需全量运行。已注册的测试和模型另用 `verify:changed` 运行。

单元测试选择跟踪工作区使用方、测试依赖及脚本导入。单元测试清单会排除当前平台上两个 Vitest 项目都跳过的文件。已选文件未出现在测试报告中时，验证仍会失败。Web 测试选择跟踪测试导入、夹具引用和对可选功能包的引用。静态分析可能漏掉动态查找。共享运行时代码变更、删除 Web 输入或无法分类的输入可能选中全部 Web 文件。执行器保留独立运行的 Web 项目和分片，默认使用回放模式和一个 Web 工作进程。用 `--workers N` 设置 Vitest 并发数。执行器为 Web 和集成测试准备本地构建产物，为单元测试准备原生扩展。仅在产物已更新时使用 `--built`。

[master 记录](baselines/432f09ce4b1e2da2c51a6e1c567bf2046d992018.json) 保存重试后的失败名称。执行器核对 `origin/master` 指向的祖先提交的完整源码树、Node 和 Vitest 版本、操作系统与架构。用 `--baseline <ref>` 显式选择其他祖先提交。记录缺失或不兼容时，失败项均标为未匹配。每次运行将计划和结果写入 `.mutator/verification/diff/run-*/summary.json`。匹配依据为测试通道、文件、套件或用例类别和完整名称。名称匹配不能证明原因相同。所有失败均保留非零退出码。未选中的测试没有新结论。

## 添加目标

```sh
pnpm run verify:init packages/util/deque
pnpm run verify:baseline deque --sample 20
pnpm run verify deque
pnpm run verify:compare deque
pnpm run verify:report
```

初始化需要已有源代码和单元测试的包。命令在 [targets](targets) 下创建一个 JSON 文件，保留已有文件。在包路径后传入可选名称可避免重名。测量前先缩小匹配范围，每个模式都必须匹配文件。添加测试时保持源文件集合不变。跨包功能应将各包的相关源文件和测试放在同一个目标中。

[共享 Vitest 配置](vitest.config.ts)使用根目录的插件、别名、初始化文件和独立子进程。需要自定义项目配置或浏览器环境的测试应单独评估。在包内编写独立的预期行为。测试范围内的 `*.oracle.spec.ts`, `*.oracle.host.spec.ts`, `*.oracle.client.spec.ts` 和 `*.oracle.spec.tsx` 也可以通过 `verify:oracle` 运行。模型文件 `verification/models/<target>.tla.ts` 或 `<target>-*.tla.ts` 会自动执行。规范由开发者定义。

| `pnpm run` 后的命令 | 功能 |
|---|---|
| `verify:test inbox` | 运行所选 Vitest 文件 |
| `verify:oracle session` | 仅运行预言机文件及其中的回归测试 |
| `verify:model all` | 检查所有已注册模型 |
| `verify:changed HEAD --list` | 预览相对指定 Git 版本的已跟踪和未跟踪变更影响的目标 |
| `verify:changed HEAD` | 执行受影响的测试和模型 |
| `verify:mutate session` | 对全部五个源文件执行变异测试，额外参数传给 mutator |

目标选择会跟踪本地包依赖，包括测试依赖。共享工具变更会选择所有目标。依赖图以外的跨包测试辅助文件应显式纳入目标。设置 `ORACLE_SEED` 可以覆盖目标配置的种子。原有的 `verify:inbox`、`verify:session` 及其子命令仍可使用。

## 对比测试

`verify:baseline` 默认测量 Inbox 的全部变异或 [Session 的 115 个固定 ID](targets/session.sample.json)。使用 `--full` 测量全部候选，或使用 `--sample N` 在规划后按 ID 排序选择前 N 个有效变异。该选择可复现，但不保证统计代表性。先检查源文件路径和样本量。规划时可能执行少量变异。显式替换已有基线时添加 `--replace`。

`verify:compare` 复用基线选择。源代码、种子、工具版本或变异身份发生变化时无法比较。即使总分提高，只要失去原有检出能力，命令就以非零状态退出。样本不完整也会失败。判定等价变异前应检查详情。两条命令均支持通过 `--from path/to/mutation.json` 导入源代码内容一致的 mutator 报告。历史报告无法确认原始种子或测试文件哈希。

`verify:report` 将索引写入 `.mutator/verification/index.md`。每个目标都有 Markdown 报告、JSON 对比和运行目录。基线与对比使用 mutator API 保存精简的 `summary.json`，省略每个变异体的重复覆盖列表。可运行 `verify:mutate` 获取完整 CLI 报告。清理缓存前应在此忽略目录外备份。单独运行 `verify:mutate` 不会覆盖对比结果。

## 对比 Typert 生成器

[Typert 预言机](typert-runtime.oracle.mjs) 会执行生成的 JavaScript。仅使用可信的本地快照，且快照必须涵盖当前所有发布 Typert 文件的包。创建目录后的第一条命令对比类型模型和生成的文件。Vitest 命令检查输入是否被接受、解析后的值和二进制传输，并在 `runtime.json` 中单独记录诊断信息和 JSON 键顺序的差异。二进制传输结果见 `bytes.json`。

```sh
dir=$(mktemp -d)
node --import tsx/esm scripts/verify-typert-parity.ts --base tsgo --against tsrs --out "$dir"
DSH_TYPERT_NATIVE_ONLY=1 DSH_TYPERT_SNAPSHOTS="$dir" \
  DSH_VERIFY_TESTS='["verification/typert-runtime.oracle.mjs"]' \
  pnpm exec vitest run --config verification/vitest.config.ts --maxWorkers=1
```

## 收件箱

安装工作区依赖后，在仓库根目录使用 Node 24 运行 `pnpm run verify:inbox`。先运行[专项 Vitest 测试](targets/inbox.json)。[预言机](../packages/core/agent-loop/tests/oracles/inbox.oracle.spec.ts)在每次操作后，将批次、队列和待处理状态与双数组模型对比。测试使用独立的消息 ID 和内存中的 Session。设置 `ORACLE_SEED` 可重放生成的测试序列。

[TLA-ts 模型](models/inbox.tla.ts)跟踪一条消息的领取、退回、中断、恢复、步骤开始、取消和分叉。它检查队列中的唯一性、领取状态的互斥性、消息去向和终态。模型将成功取消和回合结束视为一个动作。Vitest 负责验证多条消息的顺序和实际 Session 实现。

单独运行 `pnpm run verify:inbox:mutate`，仅对 [inbox.ts](../packages/core/agent-loop/src/inbox.ts) 做变异测试。评分衡量运行时测试的检出能力，已关闭变异体类型检查。报告位于 `.mutator/report/mutation.json`。比较结果时应保持变异体 ID 和测试范围一致。存活的变异体可能与原实现等价，或被仓库中的其他测试覆盖。

## 会话重放

运行 `pnpm run verify:session` 执行[专项测试](targets/session.json)和 [TLA-ts 模型](models/session.tla.ts)。设置 `ORACLE_SEED` 可重放生成的操作历史。[预言机](../packages/session/session-projection/tests/oracles/session.oracle.spec.ts)将内存日志和两个独立的磁盘存储与同一组有序事件及读取范围对照。它将两个批次分别刷盘，重新挂载 JSONL 和 SQLite，检查写句柄首次读取的结果和只读投影，再使用日志前缀的检查点记录，通过内存提供者重放各自的解码日志。它还检查归约器实际处理的事件。测试不涉及检查点文件读写或写入中断后的修复。

模型将持久化日志限制为三个事件，检查替换检查点、版本不兼容和游标超前时的重放位置及计数。模型假定只有一个写入者，且重放期间日志保持不变。

单独运行 `pnpm run verify:session:mutate` 对五个源文件进行变异测试，或重复传入 `--only <id>` 选择固定样本。报告包含未选中的条目，比较时只统计选中的 ID。专项测试不衡量整个仓库的覆盖率。

## 验证优先级

在 Git 工作区根目录运行 `pnpm run verify:rank`，查看 `.mutator/verification/ranking.md` 和 `ranking.json`。报告列出所有 pnpm 工作区成员，并为符合初始化条件的未注册包推荐命令。

静态评分中，分支数占 50 分，直接依赖该包的运行时消费者数占 30 分，两者用 log(1 + 数量) 按工作区最大值归一化。测试稀疏程度占 20 分，按分支数 /（分支数 + 5 × 测试调用数）计算，无分支时为零。权重是经验值，其他包的变化也可能影响分数。

统计范围包括 src 下的 JS/TS 分支及包内 spec/test 文件的 it/test 调用。参数化测试只计一次，跨包测试和自定义封装可能漏计。没有符合条件的源码时保留条目并留空分数。建议文件是尚未注册且分支最多的文件。

按 `verify:init` 默认范围覆盖整个包的有效本地结果，最多可给优先级加 10 分。加分公式为 `10 × (Survived + NoCoverage) / max(20, 计分变异体数量)`，以限制小样本的影响。未测量的包、导入的结果、过期结果和仅覆盖部分文件的结果均不加分。报告同时列出静态排名和调整后的排名。

## 批量测量高优先级包

```sh
pnpm run verify:batch --list
pnpm run verify:batch --top 10 --sample 50
```

使用 `--list` 预览所选包。批量测量会先刷新排名，排除 `vendor/` 和没有分数的条目，再固定本次测量的前 N 个包。默认选择 10 个包，每包抽取 50 个变异体。命令会在 [targets](targets) 下自动注册符合条件的新目标，并在测量后再次刷新排名。

若已有基线仍然有效且样本量与请求一致，命令会复用该基线。不支持的包或不兼容的基线会标记为失败，排名靠后的包不会递补。如需重新测量并覆盖所选基线，请先确认所选范围，再添加 `--replace`。

使用 `--next` 可在选取前 N 个包之前跳过已有有效测量结果的包。运行记录、状态及最终排名保存在本地 `.mutator/verification/batch.json`。

## 带装饰器的源码

验证配置先在 TypeScript 上插入变异，再由装饰器插件生成 JavaScript。生成的类辅助代码可能改变变异 ID，使已执行的方法被误判为未覆盖。若所选变异位于带装饰器的文件中，旧报告和外部导入的结果无法保证转换顺序，排名会将其标记为过期。请先重新测量本地基线，再比较测试。
