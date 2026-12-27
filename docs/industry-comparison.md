# 同一研究日的三家公司估值

最新财报与收盘价请用[滚动四季与历史对比](rolling-study.md)。普通估值界面的 **三家滚动四季对比** 会带入当前公司。下文介绍保留的年报研究及其独立档案。

从[利润池的比较入口](http://127.0.0.1:43124/industry-profit-pool/expectations/compare)开始，或在估值台的“双公司对比”中打开三家年度比较。若当前年报属于约定版本且有研究时刻，链接会传递对齐年和截止时间。其他入口明确新建年度比较，复算仍按利润池指定的年报和报价。研究操作、三家公司证据链接和结果见[利润池说明](../../industry-profit-pool/docs/US3-COMPARISON.md)。原英伟达 v1 流程见[单公司预览](industry-preview.md)。

## 估值与份额的分工

- `#ipp=2` 独立加载 `BatchPreview`。`industry-request/v2` 含研究日、美东时间、对齐年、样本、行情版本、年报版本、模型、标的和请求编号。两端按公开底稿重建请求，拒绝混合参数、未知标的、晚于截止的年报与不匹配的申报编号。研究模式不启动普通首页实时价格或自动保存。
- `src/industry/model.ts` 的 `annualFor` 由 `marketInstant` 和 `chooseBaseline` 核定基准，将 `applyResearchBaseline` 应用在对应年度。`solveAnnual` 使用 `alignReportedDrivers`、`createValuationContext` 及 `calculateWithBasis`。批量与原英伟达流程使用同一个模型。每家以各自的资产负债、费用、目标毛利率、WACC、后五年增速和永续增长率进行反解。
- 报价与年报拆股基准不同则在引擎内转换，传输时再按证券事件核对。英伟达按 2024 年 6 月拆股后，博通按 2024 年 7 月拆股后，AMD 使用 as-filed。示例价的证券定价文件是事后核验依据。没有网络取价或用今日价格填补历史缺口。
- 合并收入模型在 −30% 到 100% 区间反推前五年年复合增速。代回后的每股误差绝对值不能超过 `max(0.01, price × 0.0001) / 2` 美元。代回前不舍入增速。WACC 需高于永续增长率，永续增长率须小于终值 ROIC。年报末至估值日已过的天数逐家进入现金流折现。
- `industry-comparison/v2` 保存成功解、未解原因、精确输入、财报与价格证据、每股代回值、五年收入与毛利路径。只有价格观察时刻完全相同的解可一同返回。两家有解时可保留两家结果。利润池仅在三家完整且与底稿匹配时合并分母。选择一个标的时可以由用户指定另外两家合计毛利年增率。

## 数据和恢复

- AMD 收盘证据采用[融资子公司名下的同一份 SEC 申报](https://www.sec.gov/Archives/edgar/data/1665650/000121390025018660/ea0232631-01_424b2.htm)。仅显示链接按精确地址匹配，原始来源和历史版本不变。
- 研究示例使用 2025-02-27 16 时美东，对齐年 2024。内置报价为英伟达 120.15、AMD 99.51、博通 197.80 美元。其他日期需匹配同日观测，可通过“补充历史报价 CSV”导入。列名为 `ticker,session_date,observed_at,price,share_basis,source_url`。时间戳须有时区，来源须为 HTTPS。导入仅用于本次预览，本地文件仍需核实来源。
- 从利润池重算会在同一来源与标签页内临时保留前次价格和可编辑假设。请求及一次性回执均校验时间，期限为 15 分钟。链接中不附笔记、手工价格和完整估值。若不能快捷返回，在估值台下载结果 JSON，回到利润池导入。
- “保存估值快照”使用一次工作区版本检查和写入完成 `industry-comparisons-v2` 与对应公司 `SavedScenario` 的追加，关联编号指向含原始报告的快照。预览不修改草稿。关联验证涵盖公司、年报、股价、时间、参数、增速与快照。旧工作区无此记录时仍能读入。
- “研究记录”下的“导出工作区”保留估值快照、历史行情、预测及同日比较关联。“导入工作区”先预览冲突与重复，再由用户确认合并。缺少配套快照的关联不导入。利润池方面还需分别保存研究和导出“备份全部比较”，恢复时在相同来源下合并。跨标签、超时或禁用存储时可下载便携结果。
- `#ipp=track` 使用 `industry-follow/v1` 在本机查找对应快照。未来目标季度和封存截止须晚于当前时间，预测区间由研究者填写。`ledgerLink.ts` 复用现有预测账本。每次更正保留首次公开时间、原值、出处和更正理由。区间是否命中和研究假说是否成立分别记录。`industry-review/v1` 只回传本组关联数据，拒绝冲突、过期与重复历史。历史案例、事后季报对照和下一年度份额复核均不计入预测成绩。

## 更新底稿与示例

1. 在本项目运行 `npm.cmd run verify:data`，检查本地 SEC 来源与研究材料。引用的原始价格来自 `src/data/researchFacts.json` 的历史行情及 [补充收盘价](../data/sources/industry-closes.json)。先人工核对证券代码、观测时点、单位、拆股基准和原文，再更新来源。不能将证据文件提交日用作股价观测日。
2. 使用 `npm.cmd run generate:industry` 生成 `src/industry/facts.json` 和 `closes.json` 的候选内容。年报和价格分别有版本号。变更模型或更新基准前保留旧数据与备份。旧版本不可静默转换为新模型下的结果。
3. [下一次季度公告](../src/industry/release-check.json)独立保存。用 `node --import tsx scripts/check-comparison.ts --write` 重算已核实的公开案例和三组折现率。若示例日改变，还应重核固定的价格锚点、首次公告、后一完整年报、复核时点和验收期望。使用 `npm.cmd run check:industry` 作只读检查。
4. 两站的 `src/industry` 须同步已审阅的 `contract.ts`、`comparison.ts`、`tracking.ts`、`facts.json`、`closes.json`、`us3-example.json`、`us3-sensitivity.json`、`quoteSource.ts` 和 `release-check.json`。在利润池运行 `npm.cmd run check:bridge`。仅在底稿有意改变时才重新生成并复核对照表。两个仓库的发布构建均可单独完成。
5. 本次年度表有 12 个版本，其中 11 个完整。利润池底稿的 48 项 SEC 数据均核对，43 个字段可在两边年度表直接比较。博通 FY2022 缺 4 项，英伟达 FY2023 缺 1 项资本开支。缺项保留，不使用后续报告覆盖原版本。

## 本地验收

从两个项目各自的根目录完成 `npm.cmd test`、`npm.cmd run build` 后执行以下操作。可用 `WORKBENCH_CHROMIUM` 指向已安装的 Chrome。脚本以独立浏览器上下文运行，合成的预测和时钟只用于测试。若设置 `COMPARISON_QA_OUTPUT`，请使用新建的验收目录以免重写先前的同名输出。

```powershell
npm.cmd run check:industry
npm.cmd run test:comparison
npm.cmd run test:industry
npm.cmd run test:e2e
```

默认模式临时监听 43124、43123 和 5176，原工作台回归默认使用 4186。如果 43124 已在运行，先在利润池目录用另一个终端启动 `node scripts/serve-research.mjs --split`，保持它运行并在估值台目录使用下面的命令。

```powershell
$env:INDUSTRY_USE_RUNNING = '1'
$env:WORKBENCH_TEST_URL = 'http://127.0.0.1:5176/'
npm.cmd run test:comparison
npm.cmd run test:industry
npm.cmd run test:e2e
Remove-Item Env:INDUSTRY_USE_RUNNING
Remove-Item Env:WORKBENCH_TEST_URL
```

`test:comparison` 覆盖三份原解、两套估值、份额和复核 CSV、一页打印、快照与备份关联、预测更正、单家公司同行假设、双公司缺口、无解、跨端口文件返回、过期与错误链接、中英窄屏、触摸和键盘。`test:industry` 检查英伟达原流程。`test:e2e` 覆盖普通估值工作台。所有在线证券原文仍需按来源人工复核。
