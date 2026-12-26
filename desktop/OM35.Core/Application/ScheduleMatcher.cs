using System.Text.RegularExpressions;

namespace OM35.Core;

public static class ScheduleMatcher
{
    public static Job? Find(IReadOnlyList<Job> jobs, string rank)
    {
        string value = Regex.Replace(rank.Trim().ToUpperInvariant(), @"\s*/\s*", "/");
        string target = value switch
        {
            "AB" => "AB1",
            "BSN" => "BOSUN",
            "COOK" => "C/COOK",
            "CO" => "C/O",
            "2O" => "2/O",
            "3O" => "3/O",
            "JO" => "J/O",
            "DC" => "D/C",
            "CE" => "C/E",
            "2E" => "2/E",
            "3E" => "3/E",
            "EC1" => "E/C1",
            "EC2" => "E/C2",
            _ => value
        };
        return jobs.FirstOrDefault(job => job.Rank == target);
    }
}
