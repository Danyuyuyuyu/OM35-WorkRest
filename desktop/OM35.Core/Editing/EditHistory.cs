namespace OM35.Core;

/// Steps are shared by both participants in a move. Indices are stable until Workspace.Open.
internal sealed class EditHistory
{
    const int Limit = 100;
    sealed class Step(Dictionary<int, Person> before, Dictionary<int, Person> after)
    {
        public Dictionary<int, Person> Before => before;
        public Dictionary<int, Person> After => after;
    }

    readonly Dictionary<int, List<Step>> past = [], future = [];

    public void Clear()
    {
        past.Clear();
        future.Clear();
    }

    static List<Step> Stack(Dictionary<int, List<Step>> stacks, int index)
    {
        if (!stacks.TryGetValue(index, out var list)) stacks[index] = list = [];
        return list;
    }

    // Removing a linked step invalidates everything below it on the other participant's stack.
    // Retain newer independent steps, even when an old move reaches the 100-step limit.
    static void DiscardThrough(Dictionary<int, List<Step>> stacks, Step first)
    {
        Queue<Step> queue = new();
        queue.Enqueue(first);
        while (queue.TryDequeue(out var step))
        {
            foreach (var index in step.Before.Keys)
            {
                var list = Stack(stacks, index);
                int end = list.IndexOf(step);
                for (int n = 0; n < end; n++)
                    if (list[n].Before.Count > 1) queue.Enqueue(list[n]);
                if (end >= 0) list.RemoveRange(0, end + 1);
            }
        }
    }

    public void Record(Dictionary<int, Person> before, Dictionary<int, Person> after)
    {
        var step = new Step(before, after);
        foreach (int index in before.Keys)
        {
            var redo = Stack(future, index);
            if (redo.Count != 0) DiscardThrough(future, redo[^1]);
            var undo = Stack(past, index);
            undo.Add(step);
            if (undo.Count > Limit) DiscardThrough(past, undo[0]);
        }
    }

    public void Restore(int index, bool redo, Action<Dictionary<int, Person>> save)
    {
        var source = redo ? future : past;
        var target = redo ? past : future;
        var list = Stack(source, index);
        if (list.Count == 0) return;
        var step = list[^1];
        foreach (int i in step.Before.Keys)
            if (Stack(source, i).LastOrDefault() != step)
                throw new InvalidOperationException($"请先在 {step.Before[i].Name} 的工时表中{(redo ? "重做" : "撤销")}关联的修改。");

        save(redo ? step.After : step.Before);
        foreach (int i in step.Before.Keys)
        {
            var stack = Stack(source, i);
            stack.RemoveAt(stack.Count - 1);
            Stack(target, i).Add(step);
        }
    }
}
