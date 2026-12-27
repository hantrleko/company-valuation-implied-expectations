# 英伟达、AMD、博通的滚动四季研究

## 线上更新与历史对比

从[产业利润池](https://hantrleko.github.io/industry-profit-pool/expectations/rolling/)或[公司估值台](https://hantrleko.github.io/company-valuation-implied-expectations/?page=rolling)进入。两边读取[同一份公开归档](https://github.com/hantrleko/company-valuation-implied-expectations/blob/rolling-data/us3.json)。**云端收盘日** 是价格日期，**源站核验** 是最近一次成功检查的美东时间。点 **核验记录** 可以查流水线及本次估值摘要。

- **日常看研究**　打开页面时自动读取公开历史。点 **同步数据并重跑** 会重新下载、校验并按原始假设复算三家公司。任何人都能用，无需登录。若有更新，先看 **上次不同财报**，再切回上一版，分辨财报变化和单纯股价变化。
- **维护者取新数据**　在装有 Node.js、已通过 `gh auth login` 登录且有估值仓库写权限的 Windows 电脑上，双击所在项目的 [Update-Online.cmd](../Update-Online.cmd)。只需运行一边，脚本就会在 GitHub 发起一次更新，打开对应网页，跟踪任务并在成功后自动同步。它不会上传本机研究、配置或浏览器草稿。
- **只用网页**　展开 **从源站更新财报和收盘价 · 维护者**，前往 [GitHub Actions](https://github.com/hantrleko/company-valuation-implied-expectations/actions/workflows/refresh-rolling.yml)，选 `main` 和 **Run workflow**，成功后回到任一页面点同步。[GitHub 对任务发起人要求写权限](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)。也可在维护者面板展开 **在本页发起一次云端取数**，仅使用限定到估值仓库、具备 [Actions 读写权限](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)的短期细粒度令牌，在可信设备上提交。页面将本次请求直发 GitHub API，提交时清空输入，不存储令牌。不要使用长期或全账户令牌。首选双击脚本或官方入口。
- **查看进度**　发起后可复制含 `job` 的任务页链接在其他设备继续查看，链接仅含公开任务编号。停止等待或关闭页面不会取消云端任务。若等待超时，先查看任务结果，再同步或重试。

GitHub Pages 承载界面和浏览器复算。估值仓库的手动工作流先只读收集公开财报和同日收盘价，通过勾稽后在独立任务复算并向 `rolling-data` 分支追加核验记录。没有定时触发器，无需 SEC 标识或行情密钥。相同输入只更新核验时间和任务编号，不重复增加研究版本。没有新报告也能按新收盘日生成版本。旧日期、缺失报价、回退报告、解析异常或模型无解时，继续保留上次成功版本。页面优先从 GitHub 内容接口读取数据分支。公开接口限流或网络不可用时，会尝试公开镜像，并标明可能有数分钟延迟。限流期间暂停匿名接口请求，按任务编号检查本次结果。每次成功发布生成一个指向同一数据文件的任务地址，页面核验后只记住公开任务编号，便于另一工作台在镜像延迟时找到同一结果。页面会提示尚缺最近计划收盘日或暂时无法读取归档。内置基准仍可回看。公开归档与本机正式历史分开，不会自动上传或合并私人数据。

## 本机更新与日常使用

双击[利润池启动器](../../industry-profit-pool/Start-Research.cmd)或[估值台启动器](../../company-valuation-implied-expectations/Start-Research.cmd)，保持启动窗口打开。两个入口共用一份本机研究历史，第二次打开会复用服务。

- [利润池工作台](http://127.0.0.1:43124/industry-profit-pool/expectations/rolling) 优先展示合并毛利的份额和路径。
- [公司估值工作台](http://127.0.0.1:43124/company-valuation-implied-expectations/?page=rolling) 优先展示公司经营要求、贴现假设和股价回代误差。
- 原来的[同日年报研究](http://127.0.0.1:43124/industry-profit-pool/expectations/compare?example=us3)仍可独立使用。两个工作台的普通页面也提供滚动研究入口。

1. 财报更新后，点任一侧的 **更新财报和收盘价并重跑**。两边调用同一个本机服务。每次都用原始假设，不会把刚才试过的压力情景当成下一期默认值。
2. 先看比较表下方哪些公司更新了财季，再看隐含复合增速、已披露毛利份额和滚动第五年份额。只变了价格或折现时间时，已披露份额应保持不变。
3. 默认比较最近一个已核验版本。积累多次记录后可选 **上次不同财报**，跳过中间只换了交易日的记录，定位最近一次至少一家报告期不同的存档。若同一财季有修订，用版本下拉框逐项对照。**最初研究** 回到 2025 年基准。**回到最新** 恢复最新核验版本及原始假设。
4. 点击公司名查看相应参数、收入与毛利路径。顶栏的另一工作台链接携带两个版本、公司、情景、份额口径和语言。单公司原工作区保留自己的草稿、价格与财报选择。
5. 展开 **逐次研究记录** 按公司浏览。导出 **对比 CSV** 看当前情景，**全部历史 CSV** 固定原始假设，**估值及路径 JSON** 保留两期计算和证据。**备份滚动研究** 用于换机恢复，与其他 JSON 格式分开。

第一次使用内置 2025-02-27 原年报研究及 2026-12-24 的滚动研究。首次联网核对即使与内置值相同，也会在本机保存一份实取记录。相同输入再次复算不重复归档。相同交易日如有新版本，以短标识区分。页面显示取整值，变化量用完整精度计算。

## 数据与口径

- 默认读取 Stock Analysis 的 [NVDA](https://stockanalysis.com/filings/NVDA/)、[AMD](https://stockanalysis.com/filings/AMD/) 和 [AVGO](https://stockanalysis.com/filings/AVGO/) 公开目录及 Quartr 托管的 10-Q 和 10-K 原文。读取封面、合并利润表、最近期资产负债表和必要的股东权益表，保存原文链接、文件摘要和页码。已核对的部分表单另附 SEC 原件和接收时刻。只有业绩快讯时使用上一份合格正式报表并提示。公开目录缺少可靠的盘中时刻，发布日当天保守沿用前期，下一已完成交易日再纳入。
- 以[美国股票交易日历](https://www.nasdaq.com/market-activity/stock-market-holiday-schedule)的常规收盘为准。按美东时间处理夏令时、周末、节假日和提前收盘。交易日规则在本机计算，遇特殊临时休市以实际有无有效报价为限。2026-12-24 采用 13:00 ET，即 18:00 UTC。三只股票都要有这个交易日的 Close。价格来自 [NVDA](https://stockanalysis.com/stocks/nvda/history/)、[AMD](https://stockanalysis.com/stocks/amd/history/)、[AVGO](https://stockanalysis.com/stocks/avgo/history/) 的日线表。排除复权收盘价、盘中和盘后价格。本机如已设 `MASSIVE_API_KEY`，会用[未复权日线](https://massive.com/docs/rest/stocks/aggregates/daily-ticker-summary)交叉检查或补足缺失。两源同时存在且相差一美分会停止。
- 每家读取五个连续报告期以计算四季。季报用 **最近完整财年 + 本年累计 − 上年同期累计**，年报用本年全年。第四季度由年报减前三季累计推算。独立单季加总另作核对，单项偏差最多 1 百万美元，四季合计与累计法最多 2 百万美元，保留取整差异。各季须相距 13 或 14 周，合计 52 或 53 周。超过 185 天的最近期末、缺项或无法解释的重述会停止。
- 金额单位为百万美元，股数为百万股，价格为美元每股。采用报告期末流通在外普通股及期末净债务。净债务按流动和非流动借款合计，减现金和可单独确认的流动投资。博通没有独立投资行时需先核对流动资产合计。附注替代值只用于对应历史版本的敏感性分析。
- 反解使用两台共享的十年 FCFF 模型，按公司各自期末和研究日调整首期。默认固定每家公司原研究的毛利率目标、后五年增速、折现率及终值参数，求使模型每股价值回到收盘价的前五年收入复合增速。区间为 −30% 到 100%，回代误差上限为 `max(0.01 美元, 股价 × 0.01%) / 2`。任何一家无解，整组不入库。
- 分母只包含 **NVDA、AMD、AVGO 三家公司合并毛利之和**，包括博通的软件业务。它无法代表全行业份额、纯芯片份额或净利份额。每家保留自己的财政期末。**滚动五年** 分别从两期各自财报期末向后五年。**固定原终点** 将当前复合增速折到基准期末加五年，按季度距离估计剩余年数，用目标毛利率近似，未校正季节性。终点已过则停用。
- **变化来自哪里** 展示原始假设下的模型分解。按 24 种顺序替换价格、收入基数、期末股数及净债务、已过折现时间，平均每组的边际贡献。第五年份额的变动同时受到另外两家的影响。若交叉情景无法反解，保留两个真实端点，不推断原因。市场隐含增速是带假设的模型结果，不能解读为实际预测、管理层指引或买卖建议。

## 存储和失败处理

正式本机历史存放在 `%LOCALAPPDATA%\EugeneFinance\rolling-us3\history-v1`。每个有效版本独立写入，先在临时文件内算完三家公司，再以不可覆盖的硬链接落盘。建议使用本机 NTFS。`reports-v1` 是按来源缓存的旧报表摘录，最新报告重新读取。点击刷新只会写这些本机研究文件。已经归档的输入保留来源及数值，不包含整份 PDF。浏览器读取、导入时重新校验并用共享模型复算。跨设备导入须先预览确认，记录会单独标为“导入”，保存在当前浏览器，不改本机正式存档。格式和数值复核不能证明文件出处。

缺少价格、日期不一致、来源退回旧期、页面结构变化、勾稽失败、网络中断或第二个窗口同时更新，都会给出提示并保留原研究。行情尚未完成更新时，稍后重试即可。源站变更版式、新拆股、财年重置或新修订可能需要人工复核。SEC 适配器会拦下未核对的修订。已单独核对 [AMD 2025 年报的 10-K/A](https://ir.amd.com/financial-information/sec-filings/content/0000002488-26-000021/amd-20251227.htm)，该文件更正了管理层讨论中的销量与均价增幅描述，相关合并报表数值不变。

除上述两个正式线上地址外，独立静态预览或分端口预览只支持回看和导入。本机实时更新服务仅绑定 `127.0.0.1`。关闭启动窗口即可停止该次启动的本机服务。没有后台定时更新、公共上传或自动交易。

## 可选 SEC 直连

默认公开来源无需机构名或密钥。需要[官方 EDGAR 接口](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)时，按 [SEC 访问要求](https://www.sec.gov/os/accessing-edgar-data)在本机设置含真实机构名称和联系邮箱的 `SEC_USER_AGENT`。在当前 PowerShell 进程中设置后，从同一窗口启动服务。以下占位文字要先换成真实值，运行中的旧服务须先关闭。

```powershell
$env:SEC_USER_AGENT = '你的机构名称 你的联系邮箱'
Set-Location -LiteralPath 'E:\01_Dev\Finance\industry-profit-pool'
.\Start-Research.cmd
```

随后展开 **更新来源**，勾选 **改用 SEC 官方接口**，再重跑。它会按接收时刻和申报日筛选 Submissions 及 Company Facts，必要时读原始 iXBRL。SEC 版继续使用同日市场收盘价。联系方式和行情密钥只由本机取数进程读取，不写进浏览器、导出文件或仓库。

## 安装与复验

两个项目放在同一父目录，保持各自的现有依赖。建议 Node.js 22.12+ 或 24、Python 3.11+，并在 PATH 中提供支持 `-layout` 的 `pdftotext`，或在同一个 Python 环境安装 `pymupdf`。`RESEARCH_PYTHON` 可指定本机 Python 可执行文件。全新检出须在两个项目分别执行 `npm.cmd ci` 和 `npm.cmd run build`。如修改了共享逻辑，在估值台 `src/rolling` 修改，再到利润池执行 `npm.cmd run sync:rolling`。两边的生产构建均可独立读取内置研究。

```powershell
Set-Location -LiteralPath 'E:\01_Dev\Finance\company-valuation-implied-expectations'
npm.cmd run verify:data
npm.cmd run check:industry
npm.cmd test
python -B -X utf8 -m unittest discover -s tests -p 'test*.py'
npm.cmd run build
Set-Location -LiteralPath '..\industry-profit-pool'
npm.cmd run check:bridge
npm.cmd run lint
npm.cmd test
npm.cmd run build
Set-Location -LiteralPath '..\company-valuation-implied-expectations'
npm.cmd run test:rolling
```

浏览器测试默认在 43129 使用隔离目录和独立浏览器，离线进行。可用 `WORKBENCH_CHROMIUM` 指定 Chrome 或 Chromium。追加 `-- --live` 测试两个真实联网按钮，仍不会写正式历史目录。
