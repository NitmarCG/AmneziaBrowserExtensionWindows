using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;

internal static class Setup
{
    private static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        bool extractOnly = args.Length == 2 && args[0] == "--extract";
        if (args.Length != 0 && !extractOnly)
        {
            Console.Error.WriteLine("AmneziaBrowserVPN-Setup.exe [--extract <папка>]");
            return 2;
        }

        int result = 1;
        try
        {
            string directory = Path.GetFullPath(extractOnly ? args[1] : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "AmneziaBrowserVPN-Extension"));
            Console.WriteLine("Распаковка в " + directory);
            Extract(directory);
            if (extractOnly) return 0;

            var start = new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                Arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" +
                    Path.Combine(directory, "install.ps1") + "\" -BundledHost",
                WorkingDirectory = directory,
                UseShellExecute = false
            };
            using (Process install = Process.Start(start))
            {
                install.WaitForExit();
                result = install.ExitCode;
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("Сбой установки: " + error.Message);
        }

        if (!extractOnly && !Console.IsInputRedirected)
        {
            Console.WriteLine("Нажмите Enter, чтобы закрыть окно.");
            Console.ReadLine();
        }
        return result;
    }

    private static void Extract(string directory)
    {
        string prefix = directory.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        using (Stream contents = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (var zip = new ZipArchive(contents, ZipArchiveMode.Read))
        {
            foreach (ZipArchiveEntry entry in zip.Entries)
            {
                if (entry.Name.Length == 0) continue;
                string path = Path.GetFullPath(Path.Combine(directory, entry.FullName));
                if (!path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Путь файла выходит за пределы пакета.");
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                entry.ExtractToFile(path, true);
            }
        }
    }
}
