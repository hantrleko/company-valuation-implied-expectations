# 估值工作台

[线上三家公司估值与历史对比](https://hantrleko.github.io/company-valuation-implied-expectations/?page=rolling) 与 [产业利润池](https://hantrleko.github.io/industry-profit-pool/expectations/rolling/) 共用核验记录。访客点 **同步数据并重跑**。维护者双击 [Update-Online.cmd](Update-Online.cmd) 或[手动运行云端取数](https://github.com/hantrleko/company-valuation-implied-expectations/actions/workflows/refresh-rolling.yml)。[更新与权限说明](docs/rolling-study.md)。

双击本项目的 [Start-Research.cmd](Start-Research.cmd)，在[公司估值工作台](http://127.0.0.1:43124/company-valuation-implied-expectations/?page=rolling)一键更新 NVDA、AMD、AVGO 的滚动四季、同日收盘价和历史对比。两台共用本机归档。[来源、计算和备份](docs/rolling-study.md)。

运行 `npm run dev` 打开 TSLA、NVDA、AMD 和 AVGO 工作台。在顶部选择财报和研究日，查看当时可用的报告、收盘价和折现结果。最新披露可直接打开 TTM 经营数据、股数等缺口及原始来源。双公司对比支持任意两家已接入公司，也支持使用共同研究日比较各自的完整 TTM。

先试 NVDA、FY2024、研究日 2024-02-21（美东）。收盘时完整 10-K 尚未公开。改到 2024-02-22 可采用原版，改到 2025-02-27 可采用拆股后比较列。其他历史价格可在“数据与证据”导入。旧输入价格、模拟报价和用户情景价格都有独立标签。

运行 `npm test`、`npm run verify:data` 和 `npm run build`。安装 Chromium 后可运行 `npm run test:e2e`。四家公司工作区可从“研究记录”一起导出与恢复。底稿、更新入口和财务口径见 [SEC 财报更新说明](docs/research-sec-refresh.md)。

---

# v5 双公司溯源验证版

已接入固定版本的SEC年度基准、统一估值上下文、完整分享与结构化冻结预测账本。

- [本轮交付、验证与未解决口径](docs/upgrade-v5-20261130.md)
- [年度原值与来源值差异](docs/annual-baseline-differences.csv)
- 原始快照与来源清单：`data/sources/`；可复建脚本：`scripts/build_pilot_baselines.py`。
- `npm test` / `npm run build`；浏览器验收通过playwright-cli运行`scripts/browser_acceptance.js`。
- 本版本是研究验证工具；SEC字段匹配尚不等于完整会计审计，投资评级与实证命中率未开放。

---

# 双公司可信度修复轮 — 2026-11-30

该阶段的开放范围为 TSLA / NVDA。以下为项目历史记录。

- 历史值默认待核验，2项原始来源抽查已纠正；不代表整份财报已通过。
- 高毛利情景、求解边界、预测基准年已修复；MICAP暂停，其他公司的币种/ADS转换尚未完成。
- 不报告实证命中率；预测新增创建时间、冻结快照及状态变更记录，本地存储并非不可篡改审计账本。
- 运行 `npm install`、`npm test`、`npm run build`。
- 详见 [本轮交付与剩余工作](docs/pilot-round-20261130.md)。

---

# 公司经营、估值与市场隐含预期实验室 ｜ Eugene Finance (v4.5 个人投研工作台与全链路闭环版)
> **Operating Drivers, Valuation & Market-Implied Expectations Lab (v4.5 Personal Research Workbench)**  
> *从经营驱动推导自由现金流，反向逆推当前市场价格隐含预期 · 30秒一页式核心投决诊断 · 在线季报/业绩快报基准覆盖与 XBRL 科目映射 · 三大业务曲线 10 年 DCF 耦合 · 个人非共识研报与 2026 可验证预测工作台 · 股价×财报期二维时空归因 · CAPM宏观利率穿透 · 双雄同台预期差对决*

---

## 一、 系统定位与升级概述 (v4.5 Overview)

本实验室已全面进化至 **v4.5 个人投研工作台与全链路闭环版**：
- **v4.5 四大用户投研闭环升级模块**：
  1. **🧭 30秒一页式核心投决诊断书 (`ExecutiveVerdictBanner`)**：
     - 常驻于主舞台上方（支持一键折叠/展开），基于当前现价 vs 概率加权公允值与安全边际自动给出定量裁决徽章（`🟢 低估击球区` / `⚖️ 定价合理均衡区` / `🔴 预期拥挤区`）。
     - 三栏高密度拆解「当前价格在赌什么 (逆向DCF隐含5Y增速/毛利底线/MICAP)」、「核心非共识催化剂」与「头号证伪止损红线」，并提供 ①查验/录入快报 → ②调节三曲线DCF → ③撰写2026预测与对账单 三步引导闭环。
  2. **⚡ 在线录入最新季报/业绩快报基准 & SEC/巨潮 XBRL 科目映射检视器 (`RawDisclosuresStage`)**：
     - 支持在阶段 01 实时录入最新季报/TTM快报（交付量、ASP、总收入、综合毛利率）并按公司持久化至 `localStorage` (`user_filing_override_v45_<companyId>`)，一键覆盖全站 Forward DCF 与逆向估值基准，并可随时恢复官方审计年报基准。
     - 内置 SEC EDGAR `us-gaap:*` 与巨潮 `cas:*` 标准 XBRL 分类标签映射表，支持一键复制标签与穿透查看原始披露附注。
  3. **📊 三大业务分部 10 年营收与毛利明细联动表 (`ScenarioForecastingStage`)**：
     - 在阶段 04 未来 10 年推演表中展开「第一曲线核心基本盘 / 第二曲线高增业务 / 第三曲线高毛利软件/服务」Y1–Y10 分部营收归一化拆分与毛利贡献拆解。
     - 提供「三大业务曲线增速与混合毛利快调」面板，支持分部 5Y CAGR 与毛利率独立调节、Y1→Y10 毛利扩张 bps 透视，以及一键/实时同步混合增速与 Year-5 混合毛利率至主 DCF 引擎。
  4. **✍️ 交互式个人投研工作台 (`ResearchMemoModal`)**：
     - **Section 1 核心观点自定义**：支持在线编辑个人市场共识归纳、非共识洞察 (`Variant Perception`) 与个人投研批注 (`Personal Analyst Notes`)，持久化至 `user_thesis_v45_<companyId>` 并支持一键恢复默认模板。
     - **Section 4 2026 可验证预测账本**：支持新增个人 2026 季度/全年可验证预测条目 (`user_forecasts_v45_<companyId>`)，支持 `Pending → Hit → Miss → Falsified` 状态循环切换与删除。
     - **Section 5 自定义认错止损红线**：支持新增并删除自定义前置止损红线 (`user_kills_v45_<companyId>`)，与顶部止损预警联动触发。

- **v4.0 六大机构级强化模块**：
  1. **12季度+3年报全量扩充与「股价 × 财报基准期」二维时空矩阵 (2D Time-Machine)**：
     - 历史财务底稿从 `2023 Q1 - 2024 Q4` 全面扩充至 **`2023 Q1 - 2025 Q4 + FY23/FY24/FY25`（共 15 个审计期）**。
     - 支持在底部 HUD 一键切换 **价格锚点**（`实时市价` / `2024年报基准日` / `自定义价格`）× **基本面基准期**（`2025最新财报基准` / `2024历史基准`），并自动拆解跨期股价涨幅中 **基本面业绩增长贡献 (EPS/Revenue 驱动)** vs. **估值预期变动贡献 (Multiple/PVGO 驱动)**。
  2. **多业务分部解构与 SOTP（分部加总）第二曲线估值引擎**：
     - 将 10 家龙头各自拆解为「第一曲线核心基本盘」、「第二曲线高速成长极」与「第三曲线高毛利软件/服务生态」（如特斯拉 `整车 + Megapack储能 + FSD智驾`，英伟达 `Blackwell算力 + 高速网络 + CUDA软件`，博通 `传统半导体 + AI定制XPU + VMware软件`）。
     - 支持独立调节各分部 5 年 CAGR 与分部毛利率，动态合成 5 年后混合毛利率并一键注入 DCF 模型；在阶段 05 输出 **SOTP 分部加总估值瀑布图**。
  3. **CAPM / WACC 资本成本底层穿透推导器与宏观利率压力测试 (`US10Y / CN10Y`)**：
     - 透明化拆解 $\text{WACC} = \frac{E}{V}(R_f + \beta_L \cdot \text{ERP}) + \frac{D}{V}K_d(1-T)$，美股锚定 `US10Y`、中概/A股锚定 `CN10Y`，提供 `降息 -50bps`、`通胀加息 +50bps`、`滞胀冲击` 一键压力测试。
  4. **⚔️ 同业双雄同台对决竞技场 (`PeerDuelModal`)**：
     - 支持任意选择两家公司（如 `NVDA vs AMD`、`TSLA vs BYD`、`LI vs XPEV`）同屏 PK 八维基本面护城河与当前股价隐含预期严苛度，自动输出买方机构配置胜负手裁决。
  5. **12季度历史隐含预期回测轨迹与 2025 真实财报自动对账 (`Auto-Reconciliation`)**：
     - 在阶段 06 回溯过去 12 个季度「市场隐含增速 vs 实际兑现增速」剪刀差，识别历史黄金买点与过热区；在研报对账本中自动接入 2025 真实财报完成事前预测的自动对账核验（旧版固定命中率文案已撤销）。
  6. **全状态沙盘 URL 深链分享与动态注入式 IC 投决会简报导出 (`icReportExporter.ts`)**：
     - 支持一键复制包含全部滑块参数、二维时空基准与会计开关的深链 URL；支持一键生成并下载注入当前实时调参结果的 Markdown 机构投决会简报 (`.md`)。
- **v3.2 实时行情直连与时空沙盘 (Live Quotes & Price Time-Machine)**：
  1. **实时行情网络直连引擎 (`liveQuoteService.ts`)**：支持中美 10 大资产实时行情直连，支持定时 30s 自动轮询与手动即时刷新，具备断网/离线优雅熔断回退机制。
  2. **三模价格时空机 (Price Time-Machine)**：
     - 🟢 **实时市价 (Live Mode)**：对齐最新二级市场盘中交易价格（如英伟达 NVDA \$178.50，市值 \$4.37T），反映当下最新交易热度与极高预期。
     - 📜 **年报基准日 (10-K Filing Benchmark)**：一键还原至 SEC 10-K 年报发布日基准价格（如 NVDA 年报基准 \$138.50，市值 \$3.39T），与财报基本面指标严格同源可比。
     - ✏️ **自定义股价 (Custom Input)**：用户可输入任意推演价格，系统毫秒级反解出该价格所需的复合增速 (CAGR)、毛利率底线与 MICAP 竞争优势期。
  3. **导航栏与 HUD 遥测联动**：顶部 Navbar 显示实时报价与日涨跌幅 Pills，HUD 遥测条内嵌时空机切换器与价格微调器。
- **v3.1 深度交互、展示与美学升级**：
  1. **暗色精密金融美学**：黑曜石磨砂玻璃质感、微弱径向聚焦光晕与高精度点阵网格，全站等宽数字防抖排印。
  2. **全局常驻实时估值与预期差遥测栏 (Live Valuation HUD)**：动态呈现市价 vs. 模型公允值双游标标尺、安全边际分位数、市场隐含销量增速与毛利率底线。
  3. **右侧悬浮实时沙盘抽屉 (Quick Sandbox Drawer)**：支持从任意阶段滑出悬浮调参面板，同屏双栏即时调整 6 大核心经营驱动，60fps 实时计算反馈。
  4. **全局 Command Palette (`Ctrl+K / ⌘K`)**：毫秒级全键盘快速跳转标的、分析阶段与 10 份深度研报。
  5. **六大阶段高密度图表重构**：Sparkline走势、瀑布重构图、单元经济学对比、现金流折现走廊、足球场估值与逆向DCF热力图。
- **v3.0 跨行业可插拔架构与生态联动**：支持「智能电动车」与「AI半导体与芯片」**双行业 10 家全球龙头** 一键切换。
- **v2.0 概率化估值与蒙特卡洛模拟**：牛市/基准/熊市加权引擎 + 1,000 次蒙特卡洛模拟公允价值概率密度走廊。
- **v1.5 财务重构严密化**：支持研发资本化还原真实经济投资资本与 NOPAT，剥离补贴与积分。

---

## 二、 覆盖行业与 10 家标的资产矩阵

| 行业领域 | 代表性龙头 (5家) | 核心物理量价驱动指标 | 官方披露信源 |
| :--- | :--- | :--- | :--- |
| **01 智能电动汽车与出行科技** | • **特斯拉 (TSLA)**<br>• **比亚迪 (002594.SZ)**<br>• **理想汽车 (LI)**<br>• **蔚来 (NIO)**<br>• **小鹏汽车 (XPEV)** | 交付量 (台) × 单车销售均价 (ASP) － 单车制造成本 (BOM + 折旧) | SEC EDGAR (10-K, 10-Q, 20-F) & 巨潮资讯 (A股年度/半年度/季度报告) |
| **02 全球半导体与AI算力芯片** | • **英伟达 (NVDA)**<br>• **台积电 (TSM)**<br>• **超威半导体 (AMD)**<br>• **博通 (AVGO)**<br>• **阿斯麦 (ASML)** | 等效晶圆出货量 (千片) / 算力芯片出货 (千颗) × 单元 ASP (USD/EUR) | SEC EDGAR (10-K, 10-Q, 20-F, 6-K) |

- **历史数据跨度**：所有 10 家公司均录入 **2023 Q1 至 2025 Q4 连续 12 个季度** + **FY2023、FY2024、FY2025 完整年报（共 15 个审计期）**，并支持阶段 01 在线录入最新季报/TTM业绩快报进行基准覆盖。
- **全量审计可追溯**：点击表格任一单元格均可打开 [`DisclosureDrawer`](file:///E:/01_Dev/Finance/company-valuation-implied-expectations/src/components/DisclosureDrawer.tsx)，查看官方披露 Accession No.、科目分部与原文引用。

---

## 三、 六阶分析链条与算法内核

```
01 原始披露 ➔ 02 财务重构 ➔ 03 经营驱动 ➔ 04 情景预测 ➔ 05 估值区间 ➔ 06 市场隐含预期
```

### 1. 动态求解隐含竞争优势期 (MICAP Fade Model)
采用 Mauboussin 竞争均衡衰退模型，假设企业在 $N$ 年内享有 $\text{ROIC} > \text{WACC}$ 的超额回报；$N$ 年后增量回报率向资本成本均值回归（$\text{ROIIC} = \text{WACC}$），再投资不再产生超额净现值。系统通过数值求根反解出当前股价对应的精确 $N$ 年，并输出年化衰退路径：
$$\text{EV} = \sum_{t=1}^{N} \frac{\text{FCFF}_t}{(1+\text{WACC})^t} + \frac{\text{NOPAT}_{N+1}}{\text{WACC} \cdot (1+\text{WACC})^N}$$

### 2. 蒙特卡洛模拟 (Monte Carlo Simulation - 1,000次抽样)
对未来销量增速、稳态毛利率与 WACC 施加正态扰动抽样，直观输出：
- 低估悲观边界 P10
- 中位数公允价值 P50
- 高估乐观边界 P90
- **当前市场价格所处分位点**（例如：当前市价处于第 72 百分位，直观展示定价拥挤度）。

---

## 四、 交付成果：10 份深度研究备忘录与预测复盘账本

点击顶部【10 份深度研报与预测账本】，可直接调阅所有 10 份研报全文。备忘录支持交互式标记：
- **下期可验证预测账本**：可将预测状态切换为 `✓ 命中 (Hit)`、`△ 偏离 (Miss)` 或 `✗ 证伪 (Falsified)`。
- **前置认错条件模拟触发**：勾选认错条款可立即触发顶部醒目的 `⚠️ 核心假说证伪预警`，严守投资纪律。

---

## 五、 本地运行与测试指南

```bash
# 进入工程目录
cd E:\01_Dev\Finance\company-valuation-implied-expectations

# 运行自动化算法单元测试 (DCF/MICAP/逆向求根)
npm test
# ▶ DCF & Reverse DCF v3.0 Solver Unit Tests
#   ✔ Forward DCF calculates positive Enterprise & Equity value
#   ✔ Reverse DCF Solver converges to match target market cap within 1%
#   ✔ Dynamic MICAP Solver produces reasonable Competitive Advantage Period
# ℹ pass 4, fail 0

# 运行半自动披露采集测试
python scripts/ingest_sec_cninfo.py TSLA

# 启动交互开发服务器 (默认端口 5176)
npm run dev

# 生产环境打包
npm run build
```
