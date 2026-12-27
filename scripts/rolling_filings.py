"""Read consolidated US3 periodic statements. Public PDF and optional EDGAR adapters."""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
from datetime import date, datetime, timedelta

from build_research_data import (FLOW, ISSUERS, SOURCES, as_filed, filings, read_json,
                                 stock_fields, submission_rows)
from refresh_research_sources import original_shares

REGISTRY = read_json(SOURCES / ISSUERS)
IDS = ("nvda", "amd", "avgo")
NAMES = {"nvda": "NVIDIA CORPORATION", "amd": "ADVANCED MICRO DEVICES", "avgo": "BROADCOM INC"}
SITE = "https://stockanalysis.com/filings/"
FILES = "https://files.quartr.com/"
AGENT = "Company Valuation Research Desk/1.0 (+https://github.com/hantrleko/company-valuation-implied-expectations)"
FLOW_KEYS = ("revenue", "cost", "gross", "operating")
MAX_PDF = 24_000_000


class Review(ValueError):
    """User-safe reason for retaining the last complete study."""


def require(ok, message):
    if not ok:
        raise Review(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def normalize(line):
    return " ".join(line.replace("\u2212", "-").replace("\u2010", "-").replace("\u2011", "-").split())


def pdf_pages(raw):
    require(raw.startswith(b"%PDF-") and len(raw) <= MAX_PDF, "申报文件格式或长度无效。")
    executable = shutil.which("pdftotext")
    if executable:
        result = subprocess.run([executable, "-layout", "-enc", "UTF-8", "-", "-"], input=raw,
                                capture_output=True, timeout=25, check=True)
        return result.stdout.decode("utf-8").split("\f")
    try:
        import pymupdf
        with pymupdf.open(stream=raw, filetype="pdf") as doc:
            # Layout sorting is costly on long 10-Ks. Keep original page numbers, and
            # rebuild columns only on the cover and potential consolidated statements.
            pages = []
            for page in doc:
                plain = normalize(page.get_text()[:1500]).lower()
                candidate = not pages or "consolidated balance sheets" in plain or "consolidated statements of" in plain
                pages.append(page.get_text(sort=True) if candidate else "")
            return pages
    except ImportError:
        raise Review("读取报表需安装 Poppler 的 pdftotext 或 Python 的 PyMuPDF。") from None


def as_number(token):
    if token in ("—", "–", "-"):
        return 0
    require(re.fullmatch(r"\(?-?\d{1,3}(?:,\d{3})+\)?|\(?-?\d+\)?", token),
            "报表金额格式变化，请复核列报单位。")
    return int(token.replace(",", "").replace("(", "-").replace(")", ""))


def values(page, label, count=None):
    matches = []
    for raw in page.splitlines():
        match = re.fullmatch(label + r" ([$\d, ()—–-]+)", normalize(raw), re.I)
        if match:
            row = [as_number(v) for v in match[1].replace("$", " ").split()]
            if row:
                matches.append(row)
    require(len(matches) == 1 and (count is None or len(matches[0]) == count), "缺少或无法唯一识别报表行 " + label)
    return matches[0]


def one_sheet(pages, title, anchor):
    picks = [(n, page) for n, page in enumerate(pages, 1)
             if re.search(r"(?:condensed )?consolidated " + title, normalize(page[:820]), re.I)
             and "in millions" in normalize(page[:1050]).lower() and anchor.lower() in page.lower()]
    require(len(picks) == 1, "无法唯一定位百万美元合并报表 " + title)
    return picks[0]


def period_end(pages, cid, q):
    head = normalize(pages[0][:4000])
    form = "10-K" if q == 4 else "10-Q"
    require(NAMES[cid] in head.upper() and re.search(r"\bFORM "+form+r"\b(?!/A)", head, re.I),
            "公司、表单类型或修订标志不匹配。")
    m = re.search(r"(?:quarterly period|fiscal year) ended ([a-zA-Z]+) (\d{1,2}),? (\d{4})", head, re.I)
    require(m, "无法核对财报封面的报告期末。")
    return date(int(m[3]), month_num(m[1]), int(m[2]))


def month_num(word):
    codes = "jan feb mar apr may jun jul aug sep oct nov dec".split()
    return codes.index(word[:3].lower()) + 1


def balance_sheet(pages, cid, end):
    n, balance = one_sheet(pages, "balance sheets", "Cash and cash equivalents")
    text = normalize(balance)
    def first(label):
        return values(balance, label, 2)[0]
    cash = first("Cash and cash equivalents")
    current = first("Current portion of long-term debt, net" if cid == "amd" else "Short-term debt")
    long = first(r"Long-term debt(?:, net(?: of current portion)?)?")
    credit_rule = "reported"
    if cid == "nvda":
        if "marketable debt securities" in text.lower():
            credit = first("Marketable debt securities") + first("Marketable equity securities")
        else:
            credit = first("Marketable securities")
        matches = set()
        for pg in pages:
            if not re.search("statements of (?:shareholders|stockholders)", normalize(pg[:600]), re.I):
                continue
            for m in re.finditer(r"Balances? (?:as of|at) ([A-Za-z]+) (\d+), (\d{4}) ([\d,]+) ", normalize(pg), re.I):
                if date(int(m[3]), month_num(m[1]), int(m[2])) == end:
                    matches.add(as_number(m[4]))
        if not matches:
            m = re.search(r"Common stock, [^;]+; [\d,]+ shares authorized; ([\d,]+) shares issued and outstanding", text, re.I)
            if m:
                matches.add(as_number(m[1]))
        require(len(matches) == 1, "需要核对股东权益表期末股数。")
        shares = matches.pop()
    else:
        if cid == "amd":
            credit = first("Short-term investments")
            m = re.search(r"shares outstanding: ([\d,]+) and [\d,]+", text, re.I)
        else:
            m = re.search(r"([\d,]+) and [\d,]+ shares issued and outstanding as of", text, re.I)
            if re.search(r"Short-term investments", text, re.I):
                credit = first("Short-term investments")
            else:
                other = sum(first(k) for k in ("Trade accounts receivable, net", "Inventory", "Other current assets"))
                require(cash+other == first("Total current assets"), "博通流动资产勾稽失败，不能默认额外投资抵扣为零。")
                credit, credit_rule = 0, "cash-only"
        require(m, "无法识别期末已发行在外普通股数。")
        shares = as_number(m[1])
    return dict(shares=shares, cash=cash, investments=credit, investmentRule=credit_rule,
                currentDebt=current, longDebt=long, balancePage=n)


def parse_statement(raw, cid, fiscal_year, q, include_balance=True):
    pages = pdf_pages(raw)
    end = period_end(pages, cid, q)
    page_no, income = one_sheet(pages, r"statements of (?:income|operations)", "Operating income")
    headings = {"nvda": ("Revenue", "Cost of revenue"), "amd": ("Net revenue", "Total cost of sales"),
                "avgo": (r"Total (?:net )?revenue", "Total cost of revenue")}
    count = 3 if q == 4 else 2 if q == 1 else 4
    rows = [values(income, name, count) for name in (*headings[cid], r"Gross (?:profit|margin)", r"Operating income(?: \(loss\))?")]
    def column(i):
        col = {k: row[i] for k, row in zip(FLOW_KEYS, rows)}
        require(col["revenue"]-col["cost"] == col["gross"] > 0, "收入减成本与毛利不一致。")
        return col
    report = dict(fy=fiscal_year, quarter=q, end=end.isoformat(), form="10-K" if q == 4 else "10-Q",
                  ytd=column(2 if count == 4 else 0), incomePage=page_no, sha256=digest(raw))
    if q < 4:
        report.update(quarterFlow=column(0), comparable=column(3 if count == 4 else 1))
    if include_balance:
        report["balance"] = balance_sheet(pages, cid, end)
    return report



def market_catalog(raw, cutoff):
    """Use the public filing list, not the earnings-event date, for the PDF's availability."""
    html = raw.decode("utf-8")
    events = re.findall(r'\["Q([1234]) (\d{4})","([0-9-]{10})",\[\[(.*?)\]\]\]', html)
    require(events, "公开财报目录不可用。")
    docs = []
    pending = []
    for quarter, year, event, group in events:
        if event > cutoff:
            continue
        kind = "annual_report" if quarter == "4" else "quarterly_report"
        # The first periodic report is the form. Later annual booklets are separate files.
        m = re.search(r'"' + kind + r'","(reports/[0-9a-f]+-(\d{4}-\d\d-\d\d)-\d\d-\d\d-\d\d\.pdf(?:\?ref=[A-Za-z0-9=]+)?)"(?:,"(\d{4}-\d\d-\d\d)")?', group)
        if not m:
            if not docs:
                pending.append(f"FY{year} Q{quarter} 只有业绩公告，等待正式财报。")
            continue
        published = max(event, m[3] or m[2])
        date.fromisoformat(published)
        # No intraday EDGAR timestamp in this source. Same-day use could introduce look-ahead.
        if published >= cutoff:
            if not docs:
                pending.append(f"FY{year} Q{quarter} 在收盘前公开的时刻未确认，暂用上期。")
            continue
        docs.append(dict(fy=int(year), quarter=int(quarter), available=published, url=FILES+m[1]))
        if len(docs) == 5:
            break
    require(len(docs) == 5, "财报目录不足五期，无法核对四个连续财季。")
    return list(reversed(docs)), pending


def public_statements(client, cid, session):
    index = SITE+cid.upper()+"/"
    events, notes = market_catalog(client.get(index, cid+"-index.html"), session)
    rows = []
    for doc in events:
        token = f"{cid}-{doc['fy']}q{doc['quarter']}"
        latest = doc is events[-1]
        # Only the last period supplies the valuation balance sheet. Old debt classifications
        # must neither veto historical flows nor turn into zero-valued balance fields.
        row = client.report(doc["url"], token,
                            lambda raw: parse_statement(raw, cid, doc["fy"], doc["quarter"], latest), latest)
        if not latest:
            row = {k:v for k,v in row.items() if k != "balance"}
        require((row["fy"], row["quarter"]) == (doc["fy"], doc["quarter"]), "缓存财季不符。")
        rows.append({**row, **doc})
    return rows, notes


def exact_stock(client, config, item, report, facts):
    override = {}
    if report["companyId"] == "nvda":
        # NVIDIA's quarter-end common shares frequently use a dimensioned equity context.
        override = original_shares(client, config, item, facts)
    stocks = stock_fields(facts, report, config, {report["accession"]: override})
    def amount(key):
        value = stocks.get(key)
        require(value is not None, f"SEC 缺失期末字段 {key}，未将缺失当作零。")
        return value["value"]
    return dict(shares=amount("sharesOutstanding"), cash=amount("cashAndEquivalents"),
                investments=amount("shortTermInvestments"), currentDebt=amount("debtCurrent"),
                longDebt=amount("debtNoncurrent"),
                investmentRule="cash-only" if stocks["shortTermInvestments"].get("evidenceKind") == "assumption" else "reported")


def sec_statements(client, cid, session, instant):
    cfg = REGISTRY[cid]
    def data(path, kind):
        raw = client.get("https://data.sec.gov/"+path+"/CIK"+cfg["cik"]+".json", cid+"-"+kind+".json")
        data = json.loads(raw)
        require(int(data["cik"]) == int(cfg["cik"]), "SEC CIK 与证券不匹配。")
        return data, digest(raw)
    subs, _ = data("submissions", "submissions")
    company, sha = data("api/xbrl/companyfacts", "companyfacts")
    facts = company["facts"]["us-gaap"]
    index = submission_rows(subs)
    eligible = [z for z in index.values() if z["form"] in ("10-Q", "10-K", "10-Q/A", "10-K/A")
                and z["filingDate"] <= session and z.get("acceptanceDateTime")
                and datetime.fromisoformat(z["acceptanceDateTime"].replace("Z", "+00:00")) <= instant]
    eligible.sort(key=lambda x: (x["reportDate"], x["acceptanceDateTime"]), reverse=True)
    originals = [z for z in eligible if not z["form"].endswith("/A")][:5]
    require(len(originals) == 5, "SEC 没有可核对的完整五期申报。")
    wanted = {z["accessionNumber"] for z in originals}
    for amendment in eligible:
        if not amendment["form"].endswith("/A") or amendment["reportDate"] < originals[-1]["reportDate"]:
            continue
        # https://ir.amd.com/financial-information/sec-filings/content/0000002488-26-000021/amd-20251227.htm
        # This particular amendment transposes two MD&A percentages, with no statement changes.
        require(cid == "amd" and amendment["accessionNumber"] == "0000002488-26-000021"
                and amendment["reportDate"] == "2025-12-27" and "0000002488-26-000018" in wanted,
                "SEC 窗口含未核对的修订报告，请先复核修订范围。")
    reports = [r for r in filings(facts, cid, cfg, index, {}, {}, sha) if r["accession"] in wanted]
    reports.sort(key=lambda r: r["end"])
    require(len(reports) == 5, "SEC 最新财报尚未有完整 XBRL 数据。")
    tags = {**FLOW, **cfg.get("flowTags", {})}
    def flow(r, start, end):
        amounts = []
        for key in ("totalRevenue", "costOfGoodsSold", "operatingProfit"):
            f = as_filed(facts, r, tags[key], start, "USD", end)
            require(f, "SEC 累计和季度项目无法配对。")
            amounts.append(f["value"])
        revenue, cost, operating = amounts
        return dict(revenue=revenue, cost=cost, gross=revenue-cost, operating=operating)
    rows = []
    for i, r in enumerate(reports):
        require(re.fullmatch(r"[a-zA-Z0-9_.-]+\.html?", index[r["accession"]]["primaryDocument"]),
                "SEC 申报文件名不符合预期。")
        node = dict(fy=r["fiscalYear"], quarter=r["quarter"], end=r["end"], available=r["filed"],
                    acceptedAt=r["acceptedAt"], url=r["url"], form=r["form"], accession=r["accession"],
                    sha256=sha, ytd=flow(r,r["start"],r["end"]))
        if i and r["quarter"] < 4:
            start = (date.fromisoformat(reports[i-1]["end"])+timedelta(days=1)).isoformat()
            node["quarterFlow"] = flow(r, start, r["end"])
        if i == 4:
            node["balance"] = exact_stock(client, cfg, index[r["accession"]], r, facts)
            if r["quarter"] < 4:
                node["comparable"] = flow(r,reports[0]["start"],reports[0]["end"])
        rows.append(node)
    return rows, []


def check_reports(rows, cutoff):
    require(len(rows) == 5, "需要本季与四个前序报告期。")
    for i, r in enumerate(rows):
        require(r["end"] < r["available"] <= cutoff, "报告期或公开日不符合研究日。")
        if i:
            last = rows[i-1]
            gap = (date.fromisoformat(r["end"])-date.fromisoformat(last["end"])).days
            require(gap in (91,98) and r["fy"]*4+r["quarter"] == last["fy"]*4+last["quarter"]+1,
                    "财季缺失或不连续。")
        for valueset in [r["ytd"], r.get("quarterFlow"), r.get("comparable")]:
            if valueset:
                require(valueset["revenue"]-valueset["cost"] == valueset["gross"] > 0, "披露毛利不匹配。")
    newest = rows[-1]
    require((date.fromisoformat(cutoff)-date.fromisoformat(newest["end"])).days <= 185,
            "公开财报已超过 185 天，无法确认最新数据。")
    require(newest.get("balance"), "缺少最新资产负债表。")
    if newest["quarter"] != 4:
        for field in FLOW_KEYS:
            require(abs(newest["comparable"][field]-rows[0]["ytd"][field]) <= 1,
                    "当前比较列与上年累计值有差异，需核对重述。")
