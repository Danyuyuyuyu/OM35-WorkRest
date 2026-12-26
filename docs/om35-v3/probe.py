"""Reproduce 11 observations from the OM 35 v2.12 rule review in memory."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from app.checker import check_all
from tests.test_checker import make_crew, make_state


def sample(block, year=2026, month=12, **fields):
    rows = {i // 48 + 1: block[i:i + 48].ljust(48, "0")
            for i in range(0, len(block), 48)}
    person = make_crew(rows=rows)
    person.update(endDay=(len(block) + 47) // 48,
                  endSlot=(len(block) - 1) % 48 + 1, **fields)
    return make_state(person, year, month)


def show(label, state, *neighbors):
    result = check_all(state, adjacent=neighbors)["crew"][0]
    print(label, "ok =", result["ok"], result["coverage"])
    print(" ", result["stats"])
    for item in result["violations"]:
        print(" ", item["rule"], item["actual"], item["window"]["label"])


if __name__ == "__main__":
    week_day = "V" * 26 + "0" * 22
    for name, marks in [
        ("短记录连续工作 15 h", "V" * 30),
        ("中间空白半小时", "V" * 14 + "0" + "V" * 14 + "0" * 19),
        ("R2 77 h", week_day * 7),
        ("R2 76.5 h", week_day * 6 + "V" * 27 + "0" * 21),
        ("R4 5.5 h", "V" * 8 + "0" * 11 + "V" * 9 + "0" * 10 + "V" * 8 + "00"),
        ("R3 和 R4", ("V" * 8 + "0" * 8) * 3),
        ("R5 14 h", "0" * 8 + "V" * 28 + "0" * 12),
        ("R5 14.5 h", "0" * 8 + "V" * 29 + "0" * 11),
        ("多日提示", "0" * 48 + "V" * 30 + "0" * 18),
    ]:
        show(name, sample(marks))
    clock = dict(day=31, type="clock", detail="clock test", startSlot=47, endSlot=48)
    dec = sample("0" * (31 * 48 - 20) + "X" * 20, events=[clock])
    jan = sample("V" * 20 + "0" * (31 * 48 - 20), 2027, 1)
    show("调钟当月", dec, jan)
    show("调钟次月", jan, dec)
