using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Relay Operations")]
[assembly: AssemblyProduct("Relay Operations")]
[assembly: AssemblyDescription("Offline purchasing, invoice review, and quality checks")]
[assembly: AssemblyVersion("10.0.0.0")]

internal static class Relay
{
    private const int DefaultPort = 47864;
    private static int port = DefaultPort;
    private static string Host { get { return "127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture); } }
    private static string Address { get { return "http://" + Host + "/"; } }

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        bool quiet = Array.IndexOf(args, "--no-browser") >= 0;
        int selectedPort;
        int flag = Array.IndexOf(args, "--workspace-port");
        if (quiet && flag >= 0 && flag + 1 < args.Length && int.TryParse(args[flag + 1], out selectedPort) && selectedPort >= 1024 && selectedPort <= 65535) port = selectedPort;
        bool firstInstance;
        using (var mutex = new Mutex(true, @"Local\RelayOperationsOffline" + (port == DefaultPort ? "" : port.ToString(CultureInfo.InvariantCulture)), out firstInstance))
        {
            if (!firstInstance)
            {
                if (!quiet) OpenWorkspace();
                return 0;
            }

            try
            {
                using (var site = new LocalWorkspace())
                using (var appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
                using (var tray = new NotifyIcon())
                using (var menu = new ContextMenuStrip())
                {
                    menu.Items.Add("Open Relay", null, (sender, eventArgs) => OpenWorkspace());
                    menu.Items.Add("Quit Relay", null, (sender, eventArgs) => Application.ExitThread());
                    tray.ContextMenuStrip = menu;
                    tray.Icon = appIcon ?? SystemIcons.Application;
                    tray.Text = "Relay Operations";
                    tray.DoubleClick += (sender, eventArgs) => OpenWorkspace();
                    tray.Visible = !quiet;
                    if (!quiet) OpenWorkspace();
                    Application.Run();
                    tray.Visible = false;
                }
                return 0;
            }
            catch (SocketException)
            {
                if (!quiet) MessageBox.Show("Relay could not start its local workspace. Close any app using port " + port + " and reopen Relay.", "Relay Operations", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return 1;
            }
            catch (Exception ex)
            {
                if (!quiet) MessageBox.Show(ex.Message, "Relay Operations", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            finally { mutex.ReleaseMutex(); }
        }
    }

    private static void OpenWorkspace()
    {
        try { Process.Start(new ProcessStartInfo(Address) { UseShellExecute = true }); }
        catch { MessageBox.Show("Open " + Address + " in your browser to use Relay.", "Relay Operations", MessageBoxButtons.OK, MessageBoxIcon.Information); }
    }

    private sealed class LocalWorkspace : IDisposable
    {
        private const string ContentPolicy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' http://127.0.0.1:11434 blob: data:; img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
        private static readonly Dictionary<string, string> Mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" }, { ".css", "text/css; charset=utf-8" },
            { ".js", "text/javascript; charset=utf-8" }, { ".mjs", "text/javascript; charset=utf-8" },
            { ".wasm", "application/wasm" }, { ".json", "application/json" }, { ".txt", "text/plain; charset=utf-8" },
            { ".woff2", "font/woff2" }, { ".ttf", "font/ttf" }
        };
        private static readonly byte[] Missing = Encoding.UTF8.GetBytes("Page not found.");
        private readonly Dictionary<string, byte[]> assets;
        private readonly TcpListener listener;

        public LocalWorkspace()
        {
            assets = ReadAssets();
            listener = new TcpListener(IPAddress.Loopback, port);
            listener.Start(32);
            new Thread(Listen) { IsBackground = true, Name = "Relay loopback listener" }.Start();
        }

        private static Dictionary<string, byte[]> ReadAssets()
        {
            var result = new Dictionary<string, byte[]>(StringComparer.Ordinal);
            using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("RelayAssets.zip"))
            {
                if (resource == null) throw new InvalidDataException("Relay’s workspace files are missing from this copy.");
                using (var archive = new ZipArchive(resource, ZipArchiveMode.Read))
                {
                    foreach (var entry in archive.Entries)
                    {
                        if (entry.Name.Length == 0) continue;
                        using (var source = entry.Open())
                        using (var contents = new MemoryStream((int)entry.Length))
                        {
                            source.CopyTo(contents);
                            result.Add(entry.FullName.Replace('\\', '/'), contents.ToArray());
                        }
                    }
                }
            }
            return result;
        }

        private void Listen()
        {
            while (true)
            {
                try
                {
                    var client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(ignored => Serve(client));
                }
                catch (SocketException) { return; }
                catch (ObjectDisposedException) { return; }
            }
        }

        private void Serve(TcpClient client)
        {
            using (client)
            {
                try
                {
                    client.ReceiveTimeout = 3500;
                    client.SendTimeout = 10000;
                    client.NoDelay = true;
                    using (var stream = client.GetStream())
                    {
                        var request = ReadHeaders(stream);
                        if (request == null) return;
                        var lines = request.Split(new[] { "\r\n" }, StringSplitOptions.None);
                        var first = lines[0].Split(' ');
                        if (first.Length != 3 || (first[0] != "GET" && first[0] != "HEAD")) return;
                        var host = Array.Find(lines, line => line.StartsWith("Host:", StringComparison.OrdinalIgnoreCase));
                        if (host == null || !String.Equals(host.Substring(5).Trim(), Host, StringComparison.OrdinalIgnoreCase)) return;

                        var path = Uri.UnescapeDataString(first[1].Split('?')[0]);
                        var key = path == "/" ? "index.html" : path.TrimStart('/');
                        byte[] body;
                        bool found = assets.TryGetValue(key, out body);
                        if (!found) body = Missing;
                        string type;
                        if (!found) type = "text/plain; charset=utf-8";
                        else if (!Mime.TryGetValue(Path.GetExtension(key), out type)) type = "application/octet-stream";
                        var header = Encoding.ASCII.GetBytes("HTTP/1.1 " + (found ? "200 OK" : "404 Not Found") + "\r\nContent-Type: " + type +
                            "\r\nContent-Length: " + body.Length.ToString(CultureInfo.InvariantCulture) + "\r\nConnection: close\r\nCache-Control: no-store" +
                            "\r\nX-Content-Type-Options: nosniff\r\nCross-Origin-Resource-Policy: same-origin\r\nContent-Security-Policy: " + ContentPolicy + "\r\n\r\n");
                        stream.Write(header, 0, header.Length);
                        if (first[0] == "GET") stream.Write(body, 0, body.Length);
                    }
                }
                catch (IOException) { }
                catch (ArgumentException) { }
                catch (UriFormatException) { }
            }
        }

        private static string ReadHeaders(Stream stream)
        {
            var buffer = new byte[16384];
            int total = 0;
            while (total < buffer.Length)
            {
                int count = stream.Read(buffer, total, buffer.Length - total);
                if (count == 0) break;
                int start = Math.Max(0, total - 3);
                total += count;
                for (int i = start; i + 3 < total; i++)
                {
                    if (buffer[i] == 13 && buffer[i + 1] == 10 && buffer[i + 2] == 13 && buffer[i + 3] == 10)
                        return Encoding.ASCII.GetString(buffer, 0, i);
                }
            }
            return null;
        }

        public void Dispose()
        {
            listener.Stop();
        }
    }
}
