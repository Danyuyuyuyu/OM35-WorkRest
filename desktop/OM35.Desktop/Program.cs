using Avalonia;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Threading;
using Avalonia.Themes.Fluent;
using Avalonia.Platform;
using OM35.Core;

namespace OM35.Desktop;

internal static class Program
{
    [STAThread]
    public static void Main(string[] args) => AppBuilder.Configure<App>().UsePlatformDetect()
        .LogToTrace().StartWithClassicDesktopLifetime(args);
}

public sealed class App : Application
{
    public override void Initialize() => Styles.Add(new FluentTheme());
    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
        {
            bool smoke = desktop.Args?.Contains("--smoke-test") == true;
            bool demo = smoke || desktop.Args?.Contains("--demo") == true;
            string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "OM35-WorkRest-v3", demo ? "demo" : "records");
            if (smoke) root = Directory.CreateTempSubdirectory("OM35-smoke-").FullName;
            var store = new Store(root);
            desktop.Exit += (_, _) => store.Dispose();
            desktop.MainWindow = new MainWindow(store, demo);
            if (smoke)
            {
                desktop.Exit += (_, _) => Directory.Delete(root, true);
                desktop.MainWindow.Opened += (_, _) => DispatcherTimer.RunOnce(() =>
                {
                    Console.WriteLine($"OM35 native window opened: {desktop.MainWindow.Bounds.Size}");
                    desktop.MainWindow.Close();
                }, TimeSpan.FromSeconds(1.5));
            }
        }
        base.OnFrameworkInitializationCompleted();
    }

    public static Stream Asset(string name) => AssetLoader.Open(new Uri("avares://OM35/Assets/" + name));
    public static MonthData Demo()
    {
        using var input = new StreamReader(Asset("Demo.json"));
        return MonthData.Decode(input.ReadToEnd());
    }
}
