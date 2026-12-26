"""Compare the .NET 10 desktop engine against v2.12. Run after building OM35.slnx."""
import json
import random
import sys
import tempfile
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from app import checker, transfer, drafts
from tests.test_checker import make_crew, make_state
from openpyxl import load_workbook


def cases():
    yield [json.loads((HERE / 'OM35.Desktop/Assets/Demo.json').read_text()), None, None]
    rng = random.Random(35)
    for year, month in [(2026, 12), (2024, 2), (2027, 1)]:
        prev, following = checker.neighbor_periods(year, month)
        for j in range(12):
            triple = []
            for period in (year*100+month, prev, following):
                y, m = divmod(period, 100)
                n = checker.days_in_month(y, m)
                pick = ['0', 'V', 'X', '0VX', '000VX', '0VVXXX'][j % 6]
                p = make_crew(rows={d: ''.join(rng.choices(pick, k=48)) for d in range(1,n+1)})
                if j >= 6 and period == month+year*100:
                    p.update(startDay=3,startSlot=13,endDay=3 if j==6 else n,endSlot=43)
                if j==5 and period==prev:
                    p.update(crewId="DIFFERENT")
                if j==4:
                    p["events"]=[dict(day=1,type="clock",detail="Test shift",startSlot=0,endSlot=1)]
                triple.append(checker.normalize_state(make_state(p,y,m)))
            yield triple
    for row in ["0"*8+"V"*28+"0"*12,"0"*8+"V"*29+"0"*11,("V"*8+"0"*8)*3,"V"*26+"0"*22]:
        yield [checker.normalize_state(make_state(make_crew(rows=dict.fromkeys(range(1,8),row)))),None,None]


def expected(triple):
    result=checker.check_month(triple[0], adjacent=[m for m in triple[1:] if m],same_vessel=True)
    for check in result['crew']:
        yield dict(**check["coverage"],**{k:v for k,v in check["stats"].items() if k!="totals"},
            findings=[dict(rule=f["rule"],day=f["day"],actual=f["actual"],limit=f["limit"],
                start=f["window"]["start"],end=f["window"]["end"],
                spans=[[r["start"],r["end"]] for r in f.get("restPeriods",[])]) for f in check["violations"]])


def verify(dotnet, folder):
    folder.mkdir(parents=True, exist_ok=True)
    samples=list(cases())
    with tempfile.TemporaryDirectory() as old:
        previous=Path(old)/'drafts.sqlite3'
        drafts.save_month(previous,samples[0][0],1,0)
        with (folder/'v212.om35bak').open('wb') as dest:
            transfer.export_file(previous,dest)
    (folder/'cases.jsonl').write_text(''.join(json.dumps(x)+'\n' for x in samples))
    subprocess.run([dotnet, HERE/'OM35.Tests/bin/Debug/net10.0/OM35.Tests.dll', folder], check=True)
    results=(folder/'results.jsonl').read_text().splitlines()
    assert len(results)==len(samples)
    for i,(triple,line) in enumerate(zip(samples,results)):
        assert json.loads(line)==list(expected(triple)), f"Different R1–R5 results, case {i}"
    print('Matched Python windows, anchors, rest spans, extrema and notes:',len(samples))
    with tempfile.TemporaryDirectory() as restore, (folder/'test.om35bak').open('rb') as file:
        db=Path(restore)/'test2.db'
        check=transfer.import_file(db,file)
        assert (check['ships'],check['months'],check['versions'])==(["PACIFIC DAWN"],2,2)
        file.seek(0)
        transfer.import_file(db,file,"append",check['token'],check['digest'])
        assert len(drafts.read_month(db,202612)['data']['crew'])==14
    path=folder/'demo.xlsx'
    sheets=load_workbook(path)
    values=load_workbook(path,data_only=True)
    assert len(sheets.worksheets)==16
    assert sheets.sheetnames[0]=='PAGE 1' and sheets.sheetnames[-1]=='PAGE 3'
    assert values['CO']['BA40'].value==286.5 and values['CO']['AZ40'].value==457.5
    assert values['CO']['AY40'].value==38.5 and values['CO']['K8'].value=="V"
    assert values['CCOOK']['A8'].value is None and values['CCOOK']['BB36'].value is None
    assert len(sheets["PAGE 3"]._images)==1
    for i,person in enumerate(samples[0][0]['crew'],1):
        s=sheets.worksheets[i]
        assert s.title==person['sheet'] and s['AM5'].value==person['name']
        assert '$A$1:$BC$53' in str(s.print_area)
        assert len(s.conditional_formatting)>0
        assert sum(c.data_type=='f' for row in s for c in row)==131
        for day in range(person['startDay'],person['endDay']+1):
            assert ''.join(s.cell(day+7,j+3).value or '0' for j in range(48))==person['marks'][day-1]
    print("v2 backup import and XLSX checks OK")


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        verify(sys.argv[1] if len(sys.argv)>1 else 'dotnet',Path(sys.argv[2] if len(sys.argv)>2 else tmp).absolute())
