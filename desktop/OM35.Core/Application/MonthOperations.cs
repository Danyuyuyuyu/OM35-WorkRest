namespace OM35.Core;

public sealed partial class Workspace
{
    public void CreateVessel(Ship ship, bool inherit)
    {
        if (string.IsNullOrWhiteSpace(ship.Name)) throw new InvalidDataException("请填写船名");
        var data = inherit ? Month.Roll(Month.Date) with { Ship = ship }
            : new MonthData { Ship = ship, Year = Month.Year, Month = Month.Month };
        data.Validate();
        var draft = new Draft(Guid.NewGuid(), data);
        Open(data.Crew.Count == 0 ? draft : store.Save(draft));
    }

    public void GoToMonth(int year, int month, bool carryRoster = true, bool carrySchedule = true)
    {
        if (year is < 2000 or > 2100 || month is < 1 or > 12)
            throw new InvalidDataException("请填写 2000 至 2100 年的有效月份。");
        if (Month.Period == year * 100 + month) return;
        var existing = store.Read(Current.Vessel, year * 100 + month);
        if (existing != null) { Open(existing); return; }

        var data = Month.Roll(new DateTime(year, month, 1));
        if (!carryRoster) data = data with { Crew = [] };
        if (!carrySchedule) data = data with { Page1 = Job.Defaults(), Ship = data.Ship with { Updated = "" } };
        Open(new(Current.Vessel, data, Selected: carryRoster ? Current.Selected : 0));
    }

    public void ClearHours(bool all)
    {
        var data = Month with { Crew = [.. Month.Crew] };
        bool changed = false;
        for (int i = 0; i < data.Crew.Count; i++)
        {
            if (!all && Current.Selected != i) continue;
            var p = data.Crew[i];
            if (p.Marks.All(row => row.All(c => c == '0'))) continue;
            data.Crew[i] = p with { Marks = Person.Blank() };
            changed = true;
        }
        if (!changed) throw new InvalidOperationException("所选范围没有工时可清空。");
        Commit(data, Current.Selected, "清空工时前");
    }

    public void RestoreSnapshot(Draft snapshot)
    {
        if (snapshot.Vessel != Current.Vessel || snapshot.Data.Period != Month.Period)
            throw new InvalidOperationException("历史版本与当前船舶或月份不符。");
        Commit(snapshot.Data, snapshot.Selected, "恢复前");
    }
}
