"""Offline tests for public reports, optional SEC source, prices and completed sessions."""
import json
import sys
import unittest
from copy import deepcopy
from datetime import date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import rolling_filings as filings
import rolling_update as update

LATEST = json.loads((ROOT/'src/rolling/latest.json').read_bytes())
NOVEMBER = datetime.fromisoformat('2026-11-30T21:00:00Z')
CLOSE = update.session_end(date(2026,12,24))


def prices(rows=None, header='At close:</span><!--]--> Dec 24, 2026, 1:00 PM EST', ticker='NVDA'):
    def tr(values):
        return '<tr>'+''.join('<td>'+str(x)+'</td>' for x in values)+'</tr>'
    prices = rows or [('Dec 24, 2026',140,151,135,'141.83',110.25)]
    return (f'({ticker}) Stock Price History {header}<table>'+tr(['Date','Open','High','Low','Close','Adj. Close'])+
            ''.join(tr(row) for row in prices)+'</table>').encode()


class Market(unittest.TestCase):
    def test_dst_before_after_close_holiday_and_weekend(self):
        for ts, end in [
            ('2026-12-24T17:59:59Z','2026-12-23T21:00:00Z'),
            ('2026-12-24T18:00:00Z','2026-12-24T18:00:00Z'),
            ('2026-12-27T03:00:50Z','2026-12-24T18:00:00Z'),
            ('2026-11-26T23:00:00Z','2026-11-25T21:00:00Z'),
            ('2026-11-27T19:00:00Z','2026-11-27T18:00:00Z'),
            ('2026-04-04T02:00:00Z','2026-04-02T20:00:00Z'),
            ('2026-07-03T22:00:00Z','2026-07-02T20:00:00Z'),
            ('2027-03-15T19:59:59Z','2027-03-12T21:00:00Z'),
            ('2027-03-15T20:01:00Z','2027-03-15T20:00:00Z'),
            ('2027-11-08T21:04:00Z','2027-11-08T21:00:00Z'),
        ]:
            self.assertEqual(update.utc(update.last_session(datetime.fromisoformat(ts))), end)

    def test_regular_not_adjusted_or_after_hours(self):
        self.assertEqual(update.parse_close(prices()+b'After market: 152','NVDA',CLOSE),141.83)
        for html in [prices(header='Market open'),prices(ticker='AMD'),prices(header='At close: Dec 24, 2026, 4:00 PM EST'),
                prices([('Dec 23, 2026',140,151,135,147)]),prices([('Dec 24, 2026',140,151,135,153)]),
                prices().replace(b'>Close<',b'>Adjusted<')]:
            with self.assertRaises(filings.Review):
                update.parse_close(html,'NVDA',CLOSE)
        earlier=prices([('Dec 28, 2026',125,130,120,122),('Dec 24, 2026',140,151,135,141.83)],'Intraday')
        self.assertEqual(update.parse_close(earlier,'NVDA',CLOSE),141.83)

    def test_cross_check_fallback_and_disagreement(self):
        client=update.Client()
        client.api_key='offline-test'
        def second(close):
            return json.dumps(dict(status='OK',symbol='NVDA',low=120,high=150,close=close,
                                   **{'from':'2026-12-24'})).encode()
        with patch.object(client,'get',side_effect=[prices(),second(141.83)]):
            price,_=update.quote(client,'nvda',CLOSE)
            self.assertEqual(price['verifiedBy'],'Massive')
        with patch.object(client,'get',side_effect=[prices(),second(141.84)]):
            with self.assertRaises(filings.Review):
                update.quote(client,'nvda',CLOSE)
        with patch.object(client,'get',side_effect=[OSError(),second(141.83)]):
            price,notes=update.quote(client,'nvda',CLOSE)
            self.assertIn('adjusted=false',price['sourceUrl'])
            self.assertNotIn(client.api_key,str(price))
            self.assertTrue(notes)
        client.api_key=''
        with patch.object(client,'get',return_value=prices()):
            price,notes=update.quote(client,'nvda',CLOSE)
            self.assertIsNone(price['verifiedBy'])
            self.assertEqual(notes,[])

    def test_does_not_run_network_when_replaying_files(self):
        with TemporaryDirectory() as tmp:
            c=update.Client(fixture=Path(tmp))
            with patch.object(c.opener,'open',side_effect=AssertionError):
                with self.assertRaises(filings.Review):
                    update.update(c,CLOSE)


class Disclosures(unittest.TestCase):
    def test_index_defers_same_day_and_announcement_only(self):
        records=[]
        for q,y,d in [(1,2027,'2026-12-23'),(4,2026,'2026-12-20'),(3,2026,'2026-09-08'),
                      (2,2026,'2026-06-08'),(1,2026,'2026-03-08'),(4,2025,'2025-12-08'),(3,2025,'2025-09-08')]:
            kind="annual_report" if q==4 else "quarterly_report"
            path=f'reports/abcdef-{d}-12-00-00.pdf'
            doc=['other'] if y==2027 else [kind,path,'2026-12-24' if d=='2026-12-20' else d]
            records.append([f'Q{q} {y}',d,[doc]])
        raw=json.dumps(records,separators=(',',':')).encode()
        selected,notes=filings.market_catalog(raw,'2026-12-24')
        self.assertEqual(len(notes),2)
        self.assertEqual(selected[-1]['quarter'],3)
        selected,_=filings.market_catalog(raw,'2026-12-28')
        self.assertEqual(selected[-1]['quarter'],4)
        self.assertEqual(selected[-1]['available'],'2026-12-24')
        with self.assertRaises(filings.Review):
            filings.market_catalog(b'empty','2026-12-24')

    def test_synthetic_pdf_layout_and_issuer_guard(self):
        pages=['NVIDIA CORPORATION Form 10-Q for the quarterly period ended October 25, 2026',
               'Condensed Consolidated Statements of Income (in millions)\nRevenue $ 52 $ 35 $ 156 $ 100\n'
               'Cost of revenue 11 8 26 22\nGross profit 41 27 130 78\nOperating income 35 20 97 64']
        with patch.object(filings,'pdf_pages',return_value=pages):
            r=filings.parse_statement(b'synthetic','nvda',2027,3,False)
            self.assertEqual(r['comparable']['gross'],78)
            self.assertEqual(r['ytd']['revenue'],156)
            self.assertEqual(r['quarterFlow']['operating'],35)
            self.assertNotIn('balance',r)
            for issuer,q in [('amd',3),('nvda',4)]:
                with self.assertRaises(filings.Review):
                    filings.parse_statement(b'synthetic',issuer,2027,q,False)
            pages[1]=pages[1].replace('41 27 130','39 27 130')
            with self.assertRaises(filings.Review):
                filings.parse_statement(b'synthetic','nvda',2027,3,False)

    def test_all_periods_and_balances_required(self):
        rows=LATEST['members'][1]['reports']
        filings.check_reports(rows,LATEST['date'])
        for broken in [rows[1:],rows[:3]+[rows[2]]+rows[4:]]:
            with self.assertRaises(filings.Review):
                filings.check_reports(broken,LATEST['date'])
        for key in ['balance','comparable']:
            changed=deepcopy(rows)
            if key=='balance':
                del changed[-1][key]
            else:
                changed[-1][key]['operating']+=5
            with self.assertRaises(filings.Review):
                filings.check_reports(changed,LATEST['date'])

    def test_edgar_contact_required_only_for_edgar(self):
        client=update.Client()
        client.sec_agent=''
        with self.assertRaisesRegex(filings.Review,'SEC_USER_AGENT'):
            client.get('https://data.sec.gov/submissions/CIK0000002488.json','test')
        with self.assertRaises(filings.Review):
            client.get('https://other.invalid/report','test')

    def test_offline_xbrl_matches_amd_and_handles_only_reviewed_amendment(self):
        client=update.Client(fixture=ROOT/'data/sources')
        rows,_=filings.sec_statements(client,'amd','2026-11-30',NOVEMBER)
        filings.check_reports(rows,'2026-11-30')
        expected=LATEST['members'][1]['reports']
        for r,a in zip(rows,expected):
            self.assertEqual((r['form'],r['end'],r['ytd']),(a['form'],a['end'],a['ytd']))
        self.assertEqual(rows[-1]['balance'],{k:v for k,v in expected[-1]['balance'].items() if k!='balancePage'})
        fn=filings.submission_rows
        def simulated_change(source):
            data=fn(source)
            data['0000002488-26-000021']['accessionNumber']='0000002488-26-999999'
            return data
        with patch.object(filings,'submission_rows',side_effect=simulated_change):
            with self.assertRaisesRegex(filings.Review,'修订'):
                filings.sec_statements(client,'amd','2026-11-30',NOVEMBER)


if __name__ == '__main__':
    unittest.main()
