# 来自产业链利润池的英伟达预览

英伟达、AMD 和博通同步估值、研究快照与后续披露跟踪见[同日比较](industry-comparison.md)。以下为保留的 v1 英伟达入口。

这是估值工作台的独立入口。完整操作与三家公司样本定义见相邻 `industry-profit-pool/docs/NVDA-RESEARCH.md`。建议打开利润池的“股价要求”，由页面生成带请求编号的链接。

## 状态与模型

- 入口先解析专用片段 `ipp=1`，用本机同版本的公开年报集重建请求。年份、公司、研究日、对齐年、申报编号或旧情景参数冲突时终止，不能静默打开默认标的。普通估值工作台保持原有地址。
- 预览单独加载，使用 `chooseBaseline`、`marketInstant`、`applyResearchBaseline`、`alignReportedDrivers` 和 `createValuationContext`。仅接收英伟达合并收入模型的整年结果。按研究时点筛选历史报价，拆股口径用 `convertSharePrice` 转换，不依赖实时行情。预览不写原草稿或预测账本。
- 先固定目标毛利率，在 −30% 至 100% 搜索前五年收入增速。解出后覆盖计算副本中的 `volumeGrowthYears1to5`，采用 `context.implied.laterGrowth`，再用 `calculateWithBasis` 重算。每股残差绝对值至多为 `max(0.01, price × 0.0001) / 2`。默认 24% 正向路径不发送。无解时可继续调整，禁用估值结果导出。固定前五年增长 15% 时的毛利率解单独显示。
- 只在点击“另存估值快照”后生成已代回的归档，先检查当前工作区和新记录能否被原读取器还原，再带原始值写入，避免覆盖并发变动。关联编号写入回传结果。研究日是历史时点，快照创建时间是本机保存时间。这个流程不会冻结前瞻判断。
- “下载结果 JSON”只导出当前解。“带回利润池”显示要发送的字段，同源同标签页由用户确认后写临时交换记录。结果含来源 URL，应先核对链接是否可分享。浏览器存储被禁、端口不同或请求过期时，使用 JSON 文件。在完成保存前不要关闭页面。

## 报价和缺口

CSV 的列为 `ticker,session_date,observed_at,price,share_basis,source_url`，时间带时区，来源须为 HTTPS。用原有解析器校验，预览中导入的文件仅供本次使用。同日多条价格需选择来源。内置 [2025-02-27 报价证明](https://www.sec.gov/Archives/edgar/data/831001/000095010325002803/dp225740_424b2-us2549978.htm)中的收盘价为 120.15 美元，按 2024 年 6 月拆股后口径。证明文件未必在观测时点已公开，页面展示事后复算。若需要长期保存自备报价，使用原工作台的数据与证据入口。

## 维护与验收

- `npm run check:industry` 验证当前年度事实与导出版本相同。`npm run generate:industry` 更新候选年度文件，人工审阅后同步两边的事实与传输约定。`npm run verify:data` 独立检查 SEC 本地底稿。
- `npm test` 包含回传与年报可用时间测试。构建后 `npm run test:e2e` 检查原工作区，默认端口 4186。可显式传入 `WORKBENCH_TEST_URL`。如需要指定已安装浏览器，设 `WORKBENCH_CHROMIUM` 为其可执行文件路径。
- 双方构建后运行 `npm run test:industry`。测试默认在 43124、43123 和 5176 临时启动本地服务，结束后关闭自建服务。也可将 `INDUSTRY_USE_RUNNING` 设为 `1`，连接已用利润池的双站脚本启动的三处服务。测试检查服务标识，使用隔离浏览器，并拒绝外部网络请求。
- `INDUSTRY_REPO` 可指定利润池仓库，`VALUATION_REPO` 可指定估值仓库。`INDUSTRY_QA_OUTPUT` 可指定隔离输出目录，保存截图、真实回放的估值 JSON、研究 JSON、备忘录、折现率测试和通过记录。历史回放使用项目已存数据。带 `example.org` 的合成报价仅用于测试无报价时的导入行为，不进入研究样例和已发布数据。
