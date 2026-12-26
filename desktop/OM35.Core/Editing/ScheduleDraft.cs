namespace OM35.Core;

/// Changes stay in memory until the whole schedule is saved or applied with a prefill.
public sealed class ScheduleDraft(IReadOnlyList<Job> saved)
{
    readonly List<Job> items = [.. saved];
    public IReadOnlyList<Job> Items => items;
    public int Changed => items.Zip(saved).Count(pair => pair.First != pair.Second);
    public void Update(int index, bool port, string text)
    {
        var value = Job.Parse(text, out _);
        var current = items[index];
        items[index] = port ? current with { Port = value } : current with { Sea = value };
    }

    public void CopyPrevious(int index, bool port)
    {
        if (index < 1) throw new InvalidOperationException("当前已是首个岗位。");
        Update(index, port, items[index - 1].At(port));
    }
    public void SeaToPort(int index) => Update(index, true, items[index].Sea);

    public void Reset(int index, bool port) => Update(index, port, Job.Defaults()[index].At(port));
}
