using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace KadrWasapi
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    internal class MMDeviceEnumerator { }

    internal enum EDataFlow { eRender = 0, eCapture = 1, eAll = 2 }
    internal enum ERole { eConsole = 0, eMultimedia = 1, eCommunications = 2 }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceEnumerator
    {
        int NotImpl1();
        [PreserveSig]
        int GetDefaultAudioEndpoint(EDataFlow dataFlow, ERole role, out IMMDevice ppDevice);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDevice
    {
        [PreserveSig]
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionManager2
    {
        int NotImpl1();
        int NotImpl2();
        [PreserveSig]
        int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
    }

    [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionEnumerator
    {
        [PreserveSig]
        int GetCount(out int SessionCount);
        [PreserveSig]
        int GetSession(int SessionCount, out IAudioSessionControl Session);
    }

    [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionControl
    {
        int NotImpl1();
        int NotImpl2();
        int NotImpl3();
        int NotImpl4();
        int NotImpl5();
        int NotImpl6();
        int NotImpl7();
        int NotImpl8();
        int NotImpl9();
    }

    [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioSessionControl2
    {
        // IAudioSessionControl methods
        int GetState(out int pRetVal);
        int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        int GetGroupingParam(out Guid pRetVal);
        int SetGroupingParam(ref Guid Override, ref Guid EventContext);
        int RegisterAudioSessionNotification(IntPtr NewNotifications);
        int UnregisterAudioSessionNotification(IntPtr NewNotifications);
        // IAudioSessionControl2 methods
        [PreserveSig]
        int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig]
        int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig]
        int GetProcessId(out uint pRetVal);
        [PreserveSig]
        int IsSystemSoundsSession();
        [PreserveSig]
        int SetDuckingPreference(bool optOut);
    }

    [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioMeterInformation
    {
        [PreserveSig]
        int GetPeakValue(out float pfPeak);
    }

    [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface ISimpleAudioVolume
    {
        [PreserveSig]
        int SetMasterVolume(float fLevel, ref Guid EventContext);
        [PreserveSig]
        int GetMasterVolume(out float pfLevel);
        [PreserveSig]
        int SetMute(bool bMute, ref Guid EventContext);
        [PreserveSig]
        int GetMute(out bool pbMute);
    }

    class Program
    {
        static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        static string QueryOnce(IMMDevice device, string cmd, uint targetPid, float targetVal)
        {
            Guid meterGuid = typeof(IAudioMeterInformation).GUID;
            object meterObj;
            device.Activate(ref meterGuid, 23, IntPtr.Zero, out meterObj);
            float masterPeak = 0f;
            if (meterObj != null)
            {
                ((IAudioMeterInformation)meterObj).GetPeakValue(out masterPeak);
            }

            Guid mgrGuid = typeof(IAudioSessionManager2).GUID;
            object mgrObj;
            device.Activate(ref mgrGuid, 23, IntPtr.Zero, out mgrObj);
            var mgr = (IAudioSessionManager2)mgrObj;

            IAudioSessionEnumerator sessionEnum;
            mgr.GetSessionEnumerator(out sessionEnum);
            int count;
            sessionEnum.GetCount(out count);

            var sb = new StringBuilder();
            sb.Append("{\"masterPeak\":").Append(masterPeak.ToString("0.000", System.Globalization.CultureInfo.InvariantCulture));
            sb.Append(",\"sessions\":[");

            bool first = true;
            Guid ctx = Guid.Empty;
            for (int i = 0; i < count; i++)
            {
                IAudioSessionControl ctrl;
                sessionEnum.GetSession(i, out ctrl);
                var ctrl2 = ctrl as IAudioSessionControl2;
                if (ctrl2 == null) continue;

                uint pid = 0;
                ctrl2.GetProcessId(out pid);
                string procName = "System";
                if (pid > 0)
                {
                    try { procName = Process.GetProcessById((int)pid).ProcessName; }
                    catch { procName = "PID_" + pid; }
                }

                if (cmd == "setvol" && pid == targetPid)
                {
                    var volCtrl = ctrl as ISimpleAudioVolume;
                    if (volCtrl != null) volCtrl.SetMasterVolume(Math.Max(0f, Math.Min(1f, targetVal)), ref ctx);
                }
                else if (cmd == "mute" && pid == targetPid)
                {
                    var volCtrl = ctrl as ISimpleAudioVolume;
                    if (volCtrl != null) volCtrl.SetMute(targetVal > 0.5f, ref ctx);
                }

                float peak = 0f;
                var m = ctrl as IAudioMeterInformation;
                if (m != null) m.GetPeakValue(out peak);

                float vol = 1f;
                bool muted = false;
                var v = ctrl as ISimpleAudioVolume;
                if (v != null)
                {
                    v.GetMasterVolume(out vol);
                    v.GetMute(out muted);
                }

                if (!first) sb.Append(",");
                first = false;
                sb.Append("{\"pid\":").Append(pid)
                  .Append(",\"name\":\"").Append(EscapeJson(procName)).Append("\"")
                  .Append(",\"peak\":").Append(peak.ToString("0.000", System.Globalization.CultureInfo.InvariantCulture))
                  .Append(",\"volume\":").Append(vol.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture))
                  .Append(",\"muted\":").Append(muted ? "true" : "false")
                  .Append("}");
            }
            sb.Append("]}");
            return sb.ToString();
        }

        static void Main(string[] args)
        {
            try
            {
                string cmd = args.Length > 0 ? args[0] : "list";
                uint targetPid = args.Length > 1 ? uint.Parse(args[1]) : 0;
                float targetVal = args.Length > 2 ? float.Parse(args[2], System.Globalization.CultureInfo.InvariantCulture) : 1.0f;

                var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
                IMMDevice device;
                enumerator.GetDefaultAudioEndpoint(EDataFlow.eRender, ERole.eMultimedia, out device);

                if (cmd == "daemon")
                {
                    while (true)
                    {
                        Console.WriteLine(QueryOnce(device, "list", 0, 1.0f));
                        System.Threading.Thread.Sleep(200);
                    }
                }
                else
                {
                    Console.WriteLine(QueryOnce(device, cmd, targetPid, targetVal));
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("{\"masterPeak\":0,\"sessions\":[],\"error\":\"" + EscapeJson(ex.Message) + "\"}");
            }
        }
    }
}
