internal static class Assert
{
    public static void Expect(bool value, string label)
    {
        if (!value) throw new Exception("FAIL: " + label);
    }
    public static void Reject(Action action, string label)
    {
        try { action(); }
        catch (InvalidDataException) { return; }
        catch (InvalidOperationException) { return; }
        catch (FormatException) { return; }
        throw new Exception("Unexpected success: " + label);
    }
}
