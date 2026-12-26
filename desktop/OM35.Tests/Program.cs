var dir = Directory.CreateTempSubdirectory("OM35-test-");
var output = Path.GetFullPath(args.FirstOrDefault() ?? dir.FullName);
Directory.CreateDirectory(output);
try
{
    AppBuilder.Configure<App>().UseSkia().UseHeadless(new AvaloniaHeadlessPlatformOptions { UseHeadlessDrawing = false })
        .SetupWithoutStarting();
    GridTests.Run();
    StorageTests.Run(dir, output);
    ManagementTests.Run(dir);
    FleetTests.Run(dir);
    WorkflowTests.Run(dir);
    RuleComparison.Run(output);
    WindowTests.Run(dir, output);
    InputTests.Run(dir, output);
    FeatureTests.Run(dir, output);
}
finally { dir.Delete(true); }
