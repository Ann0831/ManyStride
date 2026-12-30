// Compiled into the private Windows release using the system .NET Framework.
// Forward raw streams, including preflight and authentication protocols.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;

public static class ManyStrideCli {
    static string Quote(string value) {
        var args = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in value) {
            if (c == '\\') { ++slashes; continue; }
            if (c == '"') args.Append('\\', slashes + 1);
            args.Append('\\', slashes).Append(c);
            slashes = 0;
        }
        return args.Append('\\', 2 * slashes).Append('"').ToString();
    }

    static Thread Pump(Stream from, Stream to, bool close) {
        var thread = new Thread(() => {
            try {
                var bytes = new byte[32768];
                int count;
                while ((count = from.Read(bytes, 0, bytes.Length)) > 0) {
                    to.Write(bytes, 0, count);
                    to.Flush();
                }
            }
            catch (IOException) {}
            catch (ObjectDisposedException) {}
            finally { if (close) to.Dispose(); }
        });
        thread.IsBackground = true;
        thread.Start();
        return thread;
    }

    public static int Main(string[] args) {
        string node = Environment.GetEnvironmentVariable("MANYSTRIDE_NODE");
        string cli = Environment.GetEnvironmentVariable("MANYSTRIDE_BUNDLED_CLI");
        if (!File.Exists(node) || !File.Exists(cli)) return 1;
        string host = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "host.js");
        var command = new StringBuilder(Quote(host)).Append(" ").Append(Quote(cli));
        foreach (string arg in args) command.Append(" ").Append(Quote(arg));
        var start = new ProcessStartInfo(node, command.ToString()) {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true
        };
        start.EnvironmentVariables.Remove("CODEX_CLI_PATH");
        using (Process child = Process.Start(start)) {
            Pump(Console.OpenStandardInput(), child.StandardInput.BaseStream, true);
            var output = Pump(child.StandardOutput.BaseStream, Console.OpenStandardOutput(), false);
            var errors = Pump(child.StandardError.BaseStream, Console.OpenStandardError(), false);
            child.WaitForExit();
            output.Join();
            errors.Join();
            return child.ExitCode;
        }
    }
}
