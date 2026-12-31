using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

internal static class WindowMemory
{
    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct WINDOWPLACEMENT
    {
        public int length, flags, showCmd;
        public POINT ptMinPosition, ptMaxPosition;
        public RECT rcNormalPosition;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct MONITORINFO
    {
        public int cbSize;
        public RECT rcMonitor, rcWork;
        public uint dwFlags;
    }
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] private static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT placement);
    [DllImport("user32.dll")] private static extern bool SetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT placement);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromRect(ref RECT rect, uint flags);
    [DllImport("user32.dll")] private static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);

    private sealed class Saved
    {
        public int X, Y, W, H;
        public bool Maximized;
        public bool Valid;
    }

    private static uint targetPid;
    private static string statePath;
    private static string logPath;

    private static int Main(string[] args)
    {
        statePath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "dsh-window-memory", "window.json");
        logPath = Path.Combine(Path.GetDirectoryName(statePath), "helper.log");
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (args[i] == "--parent") uint.TryParse(args[i + 1], out targetPid);
            if (args[i] == "--state") statePath = args[i + 1];
        }
        if (statePath == null || statePath.Length == 0) return 2;
        logPath = Path.Combine(Path.GetDirectoryName(statePath), "helper.log");
        if (targetPid == 0) return 2;

        bool created;
        using (var mutex = new Mutex(true, "Local\\DshWindowMemory_" + targetPid.ToString(CultureInfo.InvariantCulture), out created))
        {
            if (!created) return 0;
            try { return Run(); }
            finally { try { mutex.ReleaseMutex(); } catch { } }
        }
    }

    private static int Run()
    {
        Process proc;
        try { proc = Process.GetProcessById((int)targetPid); }
        catch (Exception ex) { Log("parent unavailable: " + ex.Message); return 1; }
        Log("start parent=" + targetPid + " state=" + statePath);
        Saved saved = LoadState();
        IntPtr hwnd = IntPtr.Zero;
        bool applied = false;
        bool maxApplied = false;
        bool hasLast = false;
        RECT lastRect = new RECT();
        bool lastMax = false;
        bool hasPending = false;
        RECT pendingRect = new RECT();
        bool pendingMax = false;
        DateTime changedAt = DateTime.MinValue;

        while (true)
        {
            if (proc.HasExited) break;
            if (hwnd == IntPtr.Zero || !IsWindow(hwnd))
            {
                hwnd = FindMainWindow(targetPid);
                applied = false;
                maxApplied = false;
                hasLast = false;
                hasPending = false;
            }
            if (hwnd != IntPtr.Zero)
            {
                if (applied && saved.Valid && saved.Maximized && !maxApplied && IsWindowVisible(hwnd))
                {
                    maxApplied = true;
                    if (!IsZoomed(hwnd)) ShowWindow(hwnd, 3);
                    Log("maximize applied");
                }
                if (!applied)
                {
                    applied = true;
                    if (saved.Valid)
                    {
                        Saved adjusted = AdjustToMonitor(saved);
                        bool ok = Apply(hwnd, adjusted);
                        Log("apply " + Describe(adjusted) + " ok=" + ok);
                        saved = adjusted;
                        if (saved.Maximized && IsWindowVisible(hwnd) && !maxApplied) { maxApplied = true; if (!IsZoomed(hwnd)) ShowWindow(hwnd, 3); Log("maximize applied"); }
                        RECT appliedRect;
                        bool appliedMax;
                        if (ok && ReadNormal(hwnd, out appliedRect, out appliedMax))
                        {
                            lastRect = appliedRect;
                            lastMax = appliedMax;
                            hasLast = true;
                        }
                    }
                }
                RECT cur;
                bool curMax;
                if (ReadNormal(hwnd, out cur, out curMax))
                {
                    if (!hasLast || !RectEquals(cur, lastRect) || curMax != lastMax)
                    {
                        hasLast = true;
                        lastRect = cur;
                        lastMax = curMax;
                        pendingRect = cur;
                        pendingMax = curMax;
                        changedAt = DateTime.UtcNow;
                        hasPending = true;
                    }
                    else if (hasPending && (DateTime.UtcNow - changedAt).TotalMilliseconds >= 450)
                    {
                        SaveState(pendingRect, pendingMax);
                        saved = new Saved { X = pendingRect.Left, Y = pendingRect.Top, W = pendingRect.Right - pendingRect.Left, H = pendingRect.Bottom - pendingRect.Top, Maximized = pendingMax, Valid = true };
                        Log("saved " + Describe(saved));
                        hasPending = false;
                    }
                }
            }
            Thread.Sleep(150);
        }
        Log("parent exited");
        return 0;
    }

    private static string Describe(Saved s)
    {
        return s.X + "," + s.Y + " " + s.W + "x" + s.H + (s.Maximized ? " maximized" : " normal");
    }

    private static bool RectEquals(RECT a, RECT b)
    {
        return a.Left == b.Left && a.Top == b.Top && a.Right == b.Right && a.Bottom == b.Bottom;
    }

    private static bool ReadNormal(IntPtr hwnd, out RECT rect, out bool maximized)
    {
        rect = new RECT();
        maximized = false;
        if (IsIconic(hwnd)) return false;
        if (IsZoomed(hwnd))
        {
            var wp = new WINDOWPLACEMENT();
            wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
            if (!GetWindowPlacement(hwnd, ref wp)) return false;
            rect = wp.rcNormalPosition;
            maximized = true;
        }
        else
        {
            if (!GetWindowRect(hwnd, out rect)) return false;
            maximized = false;
        }
        int w = rect.Right - rect.Left, h = rect.Bottom - rect.Top;
        if (w < 400 || h < 300 || rect.Left < -30000) return false;
        return true;
    }

    private static Saved AdjustToMonitor(Saved src)
    {
        var s = new Saved { X = src.X, Y = src.Y, W = src.W, H = src.H, Maximized = src.Maximized, Valid = src.Valid };
        if (s.W < 520) s.W = 520;
        if (s.H < 600) s.H = 600;
        if (s.W > 20000) s.W = 20000;
        if (s.H > 20000) s.H = 20000;
        RECT r = new RECT { Left = s.X, Top = s.Y, Right = s.X + s.W, Bottom = s.Y + s.H };
        try
        {
            IntPtr mon = MonitorFromRect(ref r, 0);
            if (mon == IntPtr.Zero) { s.Valid = false; return s; }
            var mi = new MONITORINFO();
            mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
            if (!GetMonitorInfo(mon, ref mi)) { s.Valid = false; return s; }
            int workW = mi.rcWork.Right - mi.rcWork.Left, workH = mi.rcWork.Bottom - mi.rcWork.Top;
            if (s.W > workW) s.W = workW;
            if (s.H > workH) s.H = workH;
            if (s.X + s.W < mi.rcWork.Left + 80 || s.X > mi.rcWork.Right - 80 || s.Y < mi.rcWork.Top - 20 || s.Y > mi.rcWork.Bottom - 60) { s.Valid = false; return s; }
            if (s.Y < mi.rcWork.Top) s.Y = mi.rcWork.Top;
            if (s.X + s.W > mi.rcWork.Right) s.X = mi.rcWork.Right - s.W;
            if (s.Y + s.H > mi.rcWork.Bottom) s.Y = mi.rcWork.Bottom - s.H;
            if (s.X < mi.rcWork.Left) s.X = mi.rcWork.Left;
        }
        catch { s.Valid = false; }
        return s;
    }

    private static bool Apply(IntPtr hwnd, Saved s)
    {
        if (!s.Valid) return false;
        // SetWindowPos only changes the normal frame and never shows/hides the window.
        // SetWindowPlacement can leave a window hidden in this usage, so it is not used.
        return SetWindowPos(hwnd, IntPtr.Zero, s.X, s.Y, s.W, s.H, 0x0014);
    }

    private static IntPtr FindMainWindow(uint pid)
    {
        IntPtr best = IntPtr.Zero;
        long bestArea = 0;
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            uint owner;
            GetWindowThreadProcessId(h, out owner);
            if (owner != pid) return true;
            var cls = new StringBuilder(128);
            GetClassName(h, cls, cls.Capacity);
            if (cls.ToString() != "Chrome_WidgetWin_1") return true;
            var title = new StringBuilder(256);
            GetWindowText(h, title, title.Capacity);
            if (title.ToString().IndexOf("DSH 会话浮窗", StringComparison.Ordinal) >= 0) return true;
            RECT r;
            if (!GetWindowRect(h, out r)) return true;
            int w = r.Right - r.Left, ht = r.Bottom - r.Top;
            if (w < 400 || ht < 300) return true;
            long area = (long)w * ht;
            if (area > bestArea) { bestArea = area; best = h; }
            return true;
        }, IntPtr.Zero);
        return best;
    }

    private static Saved LoadState()
    {
        var s = new Saved();
        try
        {
            if (!File.Exists(statePath)) return s;
            string text = File.ReadAllText(statePath, Encoding.UTF8);
            Match mx = Regex.Match(text, "\"x\"\\s*:\\s*(-?\\d+)");
            Match my = Regex.Match(text, "\"y\"\\s*:\\s*(-?\\d+)");
            Match mw = Regex.Match(text, "\"w\"\\s*:\\s*(-?\\d+)");
            Match mh = Regex.Match(text, "\"h\"\\s*:\\s*(-?\\d+)");
            Match mm = Regex.Match(text, "\"maximized\"\\s*:\\s*(true|false)");
            if (!mx.Success || !my.Success || !mw.Success || !mh.Success) return s;
            s.X = int.Parse(mx.Groups[1].Value, CultureInfo.InvariantCulture);
            s.Y = int.Parse(my.Groups[1].Value, CultureInfo.InvariantCulture);
            s.W = int.Parse(mw.Groups[1].Value, CultureInfo.InvariantCulture);
            s.H = int.Parse(mh.Groups[1].Value, CultureInfo.InvariantCulture);
            s.Maximized = mm.Success && mm.Groups[1].Value == "true";
            s.Valid = s.W >= 520 && s.H >= 600 && s.W <= 20000 && s.H <= 20000;
        }
        catch (Exception ex) { Log("load failed: " + ex.Message); }
        return s;
    }

    private static void SaveState(RECT r, bool maximized)
    {
        try
        {
            string dir = Path.GetDirectoryName(statePath);
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
            string json = "{\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"w\":" + (r.Right - r.Left) + ",\"h\":" + (r.Bottom - r.Top) + ",\"maximized\":" + (maximized ? "true" : "false") + "}";
            string tmp = statePath + ".tmp";
            File.WriteAllText(tmp, json, new UTF8Encoding(false));
            if (File.Exists(statePath)) File.Replace(tmp, statePath, null);
            else File.Move(tmp, statePath);
        }
        catch (Exception ex) { Log("save failed: " + ex.Message); }
    }

    private static void Log(string msg)
    {
        try
        {
            string dir = Path.GetDirectoryName(logPath);
            if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
            if (File.Exists(logPath) && new FileInfo(logPath).Length > 200000) File.Delete(logPath);
            File.AppendAllText(logPath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + msg + Environment.NewLine, Encoding.UTF8);
        }
        catch { }
    }
}
