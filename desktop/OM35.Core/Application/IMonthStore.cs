namespace OM35.Core;

public record Draft(Guid Vessel, MonthData Data, long Revision = 0, int Selected = 0);

public interface IMonthStore
{
    Draft? Read(Guid vessel, int period, long historyId = 0);
    Draft Save(Draft draft, string reason = "");
}
