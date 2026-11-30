# SEC 底稿更新与发行人接入

截至 2026-11-30，工作台提供 TSLA、NVDA、AMD 和 AVGO 的美元普通股估值。顶部的最新披露、当前估值基准与最近完整 TTM 各有日期。选择近期数据会更新草稿。研究记录中的冻结报告保留原始估值、股数、价格和采用的财报版本。

## 2026-11-30 底稿

金额为百万美元，股数为百万股。TTM 流量来自四个连续财季。资产负债表和股数采用各窗口末的时点值。

| 证券 | 最新 TTM 期末 | 收入 | 营业利润 | 经营现金流 | 资本开支 | 期末股数 | 估值 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| NVDA | 2026-10-25 | 361,807 | 239,089 | 158,862 | 10,140 | 待核验 | 最近完整 TTM 为 2026-07-26，期末 24,147 百万股 |
| AMD | 2026-09-26 | 45,436 | 8,050 | 8,827 | 2,067 | 1,640 | 可用 |
| AVGO | 2026-08-02 | 89,104 | 42,814 | 40,653 | 1,250 | 4,774 | 可用 |

- NVDA 快报于 2026-11-17 16:20:51（美东）公开。四季加总的毛利率为 74.92%，经营现金流减资本开支为 148,722。本财年前三季的收入、营业利润和经营现金流逐季加总均比快报九个月累计少 1。以 FY2026 年度加最新九个月累计减上年同期复算的 TTM 值分别为 361,808、239,090 和 158,863。营业成本和资本开支两套口径相同。资本开支包括固定资产和无形资产购置。最新业绩稿提供加权平均股数，估值缺口仍为实际期末普通股数。 [最新申报索引](https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/0001045810-26-000088-index.htm) · [当前与比较期报表](https://www.sec.gov/Archives/edgar/data/1045810/000104581026000088/q3fy27pr.htm) · [FY2026 年报](https://www.sec.gov/Archives/edgar/data/1045810/000104581026000021/nvda-20260125.htm) · [Q2 期末股数](https://www.sec.gov/Archives/edgar/data/1045810/000104581026000075/nvda-20260726.htm)
- AMD 覆盖 FY2024、FY2025 原年度报表和最近八季。经营现金流和资本开支采用持续经营口径。净债务为 −8,697。分部模型使用 Data Center、Client and Gaming、Embedded 的已披露收入，毛利率为预测假设。11 月发行股份与 11 月 18 日股数另在证据中记录，基准仍使用 9 月期末数。 [Q3 10-Q](https://www.sec.gov/Archives/edgar/data/2488/000000248826000191/amd-20260926.htm) · [FY2025 10-K](https://www.sec.gov/Archives/edgar/data/2488/000000248826000018/amd-20251227.htm) · [11 月 S-3ASR](https://www.sec.gov/Archives/edgar/data/2488/000119312526472370/d171551ds3asr.htm)
- AVGO 覆盖 FY2024（53 周）、FY2025（52 周）和最近八季。半导体解决方案和基础设施软件的收入口径来自原报表，分部预测毛利率采用模型假设。现金含公司披露的等价物，净债务 35,444。原表未单列的流动投资不计入抵扣，账面借款已含的融资租赁只计一次。证券自 2024-07-15 按拆股后口径交易。 [Q3 10-Q](https://www.sec.gov/Archives/edgar/data/1730168/000173016826000080/avgo-20260802.htm) · [FY2024 10-K](https://www.sec.gov/Archives/edgar/data/1730168/000173016824000139/avgo-20241103.htm) · [拆股公告](https://www.sec.gov/Archives/edgar/data/1730168/000173016824000077/avgo-20240612.htm)

## 自动刷新

登记表 `data/sources/research-issuers.json` 绑定 CIK、财年、拆股和取数字段。脚本先读 SEC Submissions，遇到新周期性报告后拉取 Company Facts 和原申报 iXBRL。期末普通股核对报告日、CIK、单位和普通股上下文。生成文件及底稿清单保存申报编号、来源、版本和 SHA-256，旧底稿继续提供历史回放。比正式季报先公开的业绩稿按自己的时间保留。对于 SEC 接收日早于申报日且缺准确公开时刻的报告，工作台在申报当天保留时点待核状态。

GitHub Actions 入口 `Refresh SEC research data` 支持每日检查与手动触发。SEC 请求使用仓库变量 `SEC_USER_AGENT` 中的组织及联系邮箱。变量待配置时，运行摘要会显示所缺设置。在本地 PowerShell 可运行同一流程。

```powershell
$env:SEC_USER_AGENT = 'Your research team name contact@your-domain.org'
python scripts/refresh_research_sources.py --out-dir ../sec-data-candidate
python scripts/build_research_data.py --check --sources ../sec-data-candidate/data/sources --output ../sec-data-candidate/src/data/researchFacts.json
```

输出目录使用新路径。日常检查生成 `refresh-summary.json`。候选的正式报表需要通过股数、核心字段、期间连续性以及与已收录业绩稿的同季流量校验。新业绩稿、疑似重述、缺字段和源站失败分别记录待处理状态。测试通过的候选以 GitHub Actions 产物提供，设置 `SEC_OPEN_UPDATE_PR=true` 且允许 Actions 创建 PR 时会自动提出数据更新。合入默认分支后由原有 Pages 流程部署。

财报与行情分别取数。历史收盘价可从“数据与证据”导入带时区、来源和拆股口径的 CSV。双公司回放需为各列提供同研究日的收盘价或显式情景价。AMD 已收录 S-3ASR 引用的 2026-11-20 Nasdaq 收盘价。AMD 和 AVGO 的完整折旧及摊销仍待单独核验，页面开放已核验财报、TTM、分部收入及估值功能。

## 本地验证

```powershell
npm run verify:data
python -m unittest discover -s tests -p test_research_refresh.py
npm test
npm run build
npm run test:e2e
```

更新测试覆盖原表缺股数、正式报告补齐、相同申报重复运行、超时、首次公开时点和重述识别。浏览器回归覆盖 NVDA 缺口和累计差异、AMD 历史报价、AMD 与 AVGO 同日对照、冻结报告和手机布局。
