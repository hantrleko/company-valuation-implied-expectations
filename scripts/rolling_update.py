"""Produce one all-or-nothing US3 data packet. No writes to build files or financial archives."""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from rolling_filings import (AGENT, IDS, REGISTRY, MAX_PDF, Review, check_reports, digest,
                             month_num, normalize, public_statements, require, sec_statements)

SCHEMA = "us3-rolling-input/v1"
ROOT = Path(__file__).resolve().parents[1]
PROOF = ROOT / "data/sources/rolling-reviewed.json"
CACHE = Path(os.environ.get("LOCALAPPDATA") or Path.home()/".cache")/"EugeneFinance"/"rolling-us3"/"reports-v1"
CALENDAR = "https://www.nasdaq.com/market-activity/stock-market-holiday-schedule"


def nth(year, month, day, n):
    first = date(year, month, 1)
    return first+timedelta(days=(day-first.weekday()) % 7+7*(n-1))


def observed(d):
    return d+timedelta(days={5:-1, 6:1}.get(d.weekday(), 0))


def easter(y):
    # Gregorian computus, used solely for Good Friday.
    a, b, c = y % 19, y//100, y % 100
    h = (19*a+b-b//4-(b-(b+8)//25+1)//3+15) % 30
    l = (32+2*(b % 4)+2*(c//4)-h-c % 4) % 7
    m = (a+11*h+22*l)//451
    offset = h+l-7*m+114
    return date(y, offset//31, offset % 31+1)


def session_end(d):
    """US equities calendar. No substitution of a missing quote or unplanned exchange closure."""
    y = d.year
    thanksgiving = nth(y,11,3,4)
    memorial = date(y,5,31)-timedelta(days=date(y,5,31).weekday())
    new_year = date(y,1,1)
    if new_year.weekday() == 6:
        new_year += timedelta(days=1)
    if d.weekday() >= 5 or d in {new_year,nth(y,1,0,3),nth(y,2,0,3),easter(y)-timedelta(days=2),
                                 memorial,observed(date(y,6,19)),observed(date(y,7,4)),nth(y,9,0,1),
                                 thanksgiving,observed(date(y,12,25)),date(2025,1,9)}:
        return None
    hour = 13 if d in (date(y,7,3), thanksgiving+timedelta(days=1), date(y,12,24)) else 16
    offset = 4 if nth(y,3,6,2) <= d < nth(y,11,6,1) else 5
    return datetime(d.year,d.month,d.day,hour,tzinfo=timezone(timedelta(hours=-offset)))


def last_session(now):
    d = now.astimezone(timezone.utc).date()
    for _ in range(10):
        end = session_end(d)
        if end and end <= now:
            return end
        d -= timedelta(days=1)
    raise Review("无法确认最近交易日。")


def utc(d):
    return d.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00","Z")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Client:
    def __init__(self, cache=CACHE, fixture=None):
        self.cache = cache
        self.fixture = fixture
        self.sec_agent = os.getenv("SEC_USER_AGENT","").strip()
        self.api_key = os.getenv("MASSIVE_API_KEY","").strip()
        self.opener = build_opener(NoRedirect)
        self.previous = 0

    def get(self, url, name):
        if self.fixture:
            return (self.fixture/name).read_bytes()
        host = urlsplit(url).netloc
        headers = {"User-Agent":AGENT, "Accept-Encoding":"identity"}
        if host in ("data.sec.gov","www.sec.gov"):
            require("@" in self.sec_agent,"直连 SEC 需要先设置本机 SEC_USER_AGENT。")
            headers["User-Agent"] = self.sec_agent
        elif host == "api.massive.com":
            headers["Authorization"] = "Bearer "+self.api_key
        else:
            require(host in ("stockanalysis.com","files.quartr.com"), "数据源不受支持。")
        require(url.startswith("https://"),"仅允许 HTTPS 数据源。")
        time.sleep(max(0., self.previous+.35-time.monotonic()))
        self.previous = time.monotonic()
        with self.opener.open(Request(url,headers=headers),timeout=17) as res:
            raw = res.read(MAX_PDF+1)
        require(len(raw) <= MAX_PDF, "单个来源超过读取上限。")
        return raw

    def report(self, url, token, parser, latest):
        # Revisions have a new public document identifier. Preserve the source hash with each extraction.
        self.cache.mkdir(parents=True,exist_ok=True)
        filename = self.cache/(digest(url.encode())+".json")
        if not self.fixture and not latest and filename.exists():
            try:
                obj = json.loads(filename.read_bytes())
                if obj.get("url")==url and digest(stable(obj["data"]))==obj["checksum"]:
                    return obj["data"]
            except (ValueError, OSError, KeyError, TypeError):
                pass
        result = parser(self.get(url,token+".pdf"))
        if not self.fixture:
            tmp = filename.with_suffix("."+str(os.getpid())+".tmp")
            tmp.write_bytes(stable({"url":url,"data":result,"checksum":digest(stable(result))}))
            tmp.replace(filename)
        return result


def stable(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False).encode("utf-8")


def parse_close(raw, ticker, end):
    content = raw.decode("utf-8")
    require(re.search(r"\("+ticker+r"\) Stock Price History",content,re.I) or ('uid:"'+ticker+'"') in content,
            "收盘价表的证券代码不符。")
    table = re.findall(r"<tr\b[^>]*>(.*?)</tr>",content,re.S)
    def cols(row):
        return [normalize(html.unescape(re.sub(r"<[^>]+>", "", v))) for v in
                re.findall(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", row,re.S)]
    header = next((i for i,v in enumerate(table) if cols(v)[:5] == ["Date","Open","High","Low","Close"]),None)
    require(header is not None, "未识别收盘价列。")
    for row in table[header+1:]:
        parts = cols(row)
        if len(parts)<5:
            continue
        m = re.fullmatch(r"([A-Za-z]+) (\d{1,2}), (\d{4})",parts[0])
        if not m or date(int(m[3]),month_num(m[1]),int(m[2])) != end.date():
            continue
        op, high, low, close = [float(v.replace(",","")) for v in parts[1:5]]
        require(0 < low <= min(op,close) <= max(op,close) <= high,"日线价格区间不符。")
        # The header is the regular session, not the after-hours quote next to it.
        ms = re.search(r'At close:(?:<[^>]+>|\s)*([A-Za-z]+) (\d+), (\d{4}), (\d+):(\d+) PM E[DS]T',content)
        if ms:
            day = date(int(ms[3]),month_num(ms[1]),int(ms[2]))
            require(day>=end.date(), "行情页面仍停留在更早的收盘日。")
            if day==end.date():
                require(int(ms[4])+12==end.hour and int(ms[5])==0,"交易所与行情页的收盘时刻不一致。")
        else:
            # Some snapshots show a live intraday quote. Only trust earlier table rows
            # if a later dated row or a later regular-session timestamp is verifiable.
            dates = [date(int(y), month_num(mon), int(d)) for mon, d, y in
                     re.findall(r"^([A-Za-z]+) (\d{1,2}), (\d{4})$", cols(table[header+1])[0])]
            stamp = re.search(r'\bts:(\d{13}),uid:"'+ticker+r'"',content)
            later = stamp and datetime.fromtimestamp(int(stamp[1])/1000,end.tzinfo).date() > end.date()
            require((dates and dates[0] > end.date()) or later, "当日常规交易尚未核实收盘。")
        return close
    raise Review("行情表尚无目标交易日的收盘价。")


def quote(client, cid, end):
    day, ticker = end.date().isoformat(), cid.upper()
    source = f"https://stockanalysis.com/stocks/{cid}/history/"
    primary, alternate, notes = None, None, []
    try:
        primary = parse_close(client.get(source,cid+"-history.html"), ticker, end)
    except (OSError, ValueError) as exc:
        if not client.api_key or client.fixture:
            raise Review(str(exc) if isinstance(exc, Review) else "无法获取公开收盘价。") from None
    if client.api_key and not client.fixture:
        url = f"https://api.massive.com/v1/open-close/{ticker}/{day}?adjusted=false"
        try:
            value = json.loads(client.get(url,cid+"-daily.json"))
            require(value.get("status")=="OK" and value.get("symbol")==ticker and value.get("from")==day,
                    "复核行情不属于目标证券和交易日。")
            candidate = float(value["close"])
            require(0 < float(value["low"]) <= candidate <= float(value["high"]), "行情复核区间不符。")
            alternate = candidate
        except (OSError, ValueError, KeyError, TypeError):
            notes.append("第二行情源不可用，仅采用公开收盘价。")
        if alternate is not None and primary is not None:
            require(abs(alternate-primary)<.0051, "两个行情来源的收盘价不一致，暂不覆盖。")
        if primary is None and alternate is not None:
            source, primary = url, alternate
            notes.append("使用 Massive 未复权常规收盘价。")
    require(primary is not None, "两个行情来源均缺少同日收盘价。")
    basis = REGISTRY[cid].get("shareSplit",{}).get("after","as-filed")
    return dict(companyId=cid,price=primary,sessionDate=day,observedAt=utc(end),shareBasis=basis,
                sourceUrl=source,verifiedBy="Massive" if alternate and source.startswith("https://stockanalysis.") else None), notes



def update(client, now, provider="public"):
    end = last_session(now)
    session = end.date().isoformat()
    checked = json.loads(PROOF.read_bytes())
    packet = dict(schema=SCHEMA, date=session, time=end.strftime("%H:%M"), observedAt=utc(end),
                  calendar=CALENDAR, provider=provider, members=[], notes=[])
    for cid in IDS:
        try:
            price, notes = quote(client, cid, end)
            if provider == "sec":
                reports, warnings = sec_statements(client, cid, session, end)
            else:
                reports, warnings = public_statements(client, cid,session)
                for row in reports:
                    matched = checked.get(row["sha256"])
                    if matched:
                        require(matched["id"] == cid and matched["end"] == row["end"] and
                                matched["filed"] == row["available"], "原文记录与已核对的 SEC 文件不匹配。")
                        row["officialUrl"] = matched["url"]
                        row["acceptedAt"] = matched["acceptedAt"]
            check_reports(reports, session)
            packet["members"].append(dict(id=cid,quote=price,reports=reports))
            packet["notes"].extend(cid.upper()+" · "+n for n in notes+warnings)
        except Review as e:
            raise Review(cid.upper()+" · "+str(e)) from None
        except HTTPError as e:
            raise Review(f"{cid.upper()} · 来源返回 HTTP {e.code}，本次未更新。") from None
        except Exception as e:
            raise Review(f"{cid.upper()} · 取数或解析失败（{type(e).__name__}），本次未更新。") from None
    return packet


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--provider", choices=["public","sec"], default="public")
    cli.add_argument("--from-dir",type=Path,help="Offline fixtures for tests, never exposed on the HTTP route")
    cli.add_argument("--at",type=datetime.fromisoformat,help="UTC-aware replay instant, offline tests only")
    cli.add_argument("--out",type=Path)
    args=cli.parse_args()
    if args.at and (not args.from_dir or args.at.tzinfo is None):
        cli.error("--at requires fixtures and an explicit UTC offset")
    try:
        packet = update(Client(fixture=args.from_dir),args.at or datetime.now(timezone.utc),args.provider)
        data = json.dumps(packet,ensure_ascii=False,indent=2,allow_nan=False)+"\n"
        if args.out:
            args.out.write_text(data,encoding="utf-8")
        else:
            sys.stdout.buffer.write(data.encode("utf-8"))
    except Review as e:
        sys.stdout.buffer.write(stable(dict(error=str(e))))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
