import json
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
import openpyxl

root = Path(__file__).parent
source = Path(r"D:\Downloads\워크센터비가동조회_wooshin_20261210.xlsx")
report = json.loads((root / "excel-verification.json").read_text(encoding="utf-8-sig"), parse_float=Decimal)
book = openpyxl.load_workbook(source, read_only=True, data_only=True)
sheet = book["Sheet1"]
original = []
for excel_row, row in enumerate(sheet.iter_rows(min_row=3, values_only=True), 3):
    if not any(v is not None for v in row):
        continue
    if row[12] != "당진공장":
        continue
    original.append(dict(row=excel_row, recordId=str(row[0]), workCenter=row[1].strip(), reason=row[3] or "", date=str(row[4]), duration=Decimal(str(row[5])), remark=row[10] or ""))
assert len(original) == report["fileRows"] == 12819
for raw, imported in zip(original, report["rows"]):
    for key in ("row", "recordId", "workCenter", "reason", "date", "remark"):
        assert raw[key] == imported[key], (key, raw["row"])
    assert raw["duration"] == Decimal(imported["duration"])

def ranks(rows):
    totals = defaultdict(lambda: [0, Decimal(0)])
    for row in rows:
        if "고장" in row["reason"] or "수리" in row["reason"]:
            value = totals[row["workCenter"]]
            value[0] += 1
            value[1] += row["duration"]
    return [dict(Name=name, Count=count, Hours=hours) for name, (count, hours) in sorted(totals.items(), key=lambda item: (-item[1][1], -item[1][0], item[0]))]

expected = ranks(original)
assert expected == report["rankings"]
for period in report["daily"]:
    selected = [r for r in original if period["from"] <= r["date"] <= period["to"]]
    assert len(selected) == period["sourceRows"]
    assert ranks(selected) == period["rankings"]
for center in report["causes"]:
    expected_center = next(r for r in expected if r["Name"] == center["center"])
    assert sum(g["count"] for g in center["groups"]) == expected_center["Count"]
    assert sum((g["hours"] for g in center["groups"]), Decimal(0)) == expected_center["Hours"]
    eligible = [g for g in center["groups"] if not g["missing"]]
    if eligible:
        chosen = sorted(eligible, key=lambda g: (-g["hours"], -g["count"], g["name"]))[0]
        assert center["representative"] == chosen["name"]
    else:
        assert center["representative"] == "원인 확인 불가"
assert "2024" in report["annualError"] and "2025" in report["annualError"]
result = dict(source_rows=len(original), matched_records=sum(r["Count"] for r in expected), centers=len(expected), hours=str(sum((r["Hours"] for r in expected), Decimal(0))), top=expected[:3], short_periods=[dict(name=p["name"], source_rows=p["sourceRows"], matched_records=sum(r["Count"] for r in p["rankings"]), hours=str(sum((r["Hours"] for r in p["rankings"]), Decimal(0)))) for p in report["daily"]], checks="all imported rows, full ranks, both short-period ranks, cause totals, representative selection, year rejection")
text = json.dumps(result, ensure_ascii=True, default=str, indent=2)
(root / "excel-independent-check.json").write_text(text, encoding="utf-8")
print(text)
