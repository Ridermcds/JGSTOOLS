using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;

namespace LuaToolsGui.Services;

/// <summary>
/// Computes a deterministic SHA-256 hardware identifier (HWID) for the local machine using
/// Windows machine registry identifiers (MachineGuid, CPU, and motherboard/BIOS values)
/// with safe cross-environment fallbacks. Also derives domain-separated AES-256 and DPAPI
/// entropy keys bound to the local HWID.
/// </summary>
public sealed class HardwareIdService
{
    private const string HwidDomainPrefix = "ProjectBUnlocker:HWID:v1|";
    private const string AesKeyDomainPrefix = "ProjectBUnlocker:HWID:AES256:v1|";
    private const string DpapiEntropyDomainPrefix = "ProjectBUnlocker:HWID:DPAPI:v1|";

    private readonly Lazy<string> _cachedHwid;

    /// <summary>Production constructor: derives HWID lazily from local machine identifiers.</summary>
    public HardwareIdService()
    {
        _cachedHwid = new Lazy<string>(ComputeLocalHardwareId, LazyThreadSafetyMode.ExecutionAndPublication);
    }

    /// <summary>Deterministic override constructor for isolated cross-PC unit testing.</summary>
    internal HardwareIdService(string explicitSeed)
    {
        string normalized = ComputeSha256Hex(HwidDomainPrefix + (explicitSeed ?? ""));
        _cachedHwid = new Lazy<string>(() => normalized);
    }

    /// <summary>64-character lowercase hexadecimal SHA-256 hardware fingerprint for this PC.</summary>
    public string GetHardwareId() => _cachedHwid.Value;

    /// <summary>Derive a 32-byte AES-256 key uniquely bound to the given HWID.</summary>
    public static byte[] DeriveAesKey(string hwid) =>
        SHA256.HashData(Encoding.UTF8.GetBytes(AesKeyDomainPrefix + hwid));

    /// <summary>Derive optional DPAPI entropy uniquely bound to the given HWID.</summary>
    public static byte[] DeriveDpapiEntropy(string hwid) =>
        SHA256.HashData(Encoding.UTF8.GetBytes(DpapiEntropyDomainPrefix + hwid));

    /// <summary>Combine raw machine identifier components into a canonical SHA-256 HWID.</summary>
    internal static string ComputeFromComponents(
        string? machineGuid,
        string? cpuName,
        string? cpuIdentifier,
        string? boardManufacturer,
        string? boardProduct,
        string? systemProduct,
        string? fallbackMachineName,
        int processorCount)
    {
        var sb = new StringBuilder(256);
        sb.Append(HwidDomainPrefix);
        AppendComponent(sb, "guid", machineGuid);
        AppendComponent(sb, "cpu", cpuName);
        AppendComponent(sb, "cpuid", cpuIdentifier);
        AppendComponent(sb, "mb_mfr", boardManufacturer);
        AppendComponent(sb, "mb_prod", boardProduct);
        AppendComponent(sb, "sys_prod", systemProduct);

        // Only fold in fallback machine name if no hardware/registry identifiers were readable.
        if (string.IsNullOrWhiteSpace(machineGuid)
            && string.IsNullOrWhiteSpace(boardProduct)
            && string.IsNullOrWhiteSpace(cpuName))
        {
            AppendComponent(sb, "host", fallbackMachineName);
        }

        sb.Append("cores=").Append(processorCount);
        return ComputeSha256Hex(sb.ToString());
    }

    private static string ComputeLocalHardwareId()
    {
        string? machineGuid = null;
        string? cpuName = null;
        string? cpuIdentifier = null;
        string? boardManufacturer = null;
        string? boardProduct = null;
        string? systemProduct = null;

        if (OperatingSystem.IsWindows())
        {
            machineGuid = TryReadWindowsMachineGuid();
            cpuName = TryReadHklmString(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString");
            cpuIdentifier = TryReadHklmString(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "Identifier");
            boardManufacturer = TryReadHklmString(@"HARDWARE\DESCRIPTION\System\BIOS", "BaseBoardManufacturer");
            boardProduct = TryReadHklmString(@"HARDWARE\DESCRIPTION\System\BIOS", "BaseBoardProduct");
            systemProduct = TryReadHklmString(@"HARDWARE\DESCRIPTION\System\BIOS", "SystemProductName");
        }

        return ComputeFromComponents(
            machineGuid,
            cpuName,
            cpuIdentifier,
            boardManufacturer,
            boardProduct,
            systemProduct,
            Environment.MachineName,
            Environment.ProcessorCount);
    }

    [SupportedOSPlatform("windows")]
    private static string? TryReadWindowsMachineGuid()
    {
        // Prefer the 64-bit registry view so WOW64 redirection never hides Cryptography\MachineGuid.
        string? guid = TryReadHklmString(@"SOFTWARE\Microsoft\Cryptography", "MachineGuid", RegistryView.Registry64);
        if (!string.IsNullOrWhiteSpace(guid))
            return guid;
        return TryReadHklmString(@"SOFTWARE\Microsoft\Cryptography", "MachineGuid", RegistryView.Default);
    }

    [SupportedOSPlatform("windows")]
    private static string? TryReadHklmString(string subKeyPath, string valueName, RegistryView view = RegistryView.Registry64)
    {
        try
        {
            using var baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view);
            using var subKey = baseKey.OpenSubKey(subKeyPath, writable: false);
            return subKey?.GetValue(valueName)?.ToString()?.Trim();
        }
        catch
        {
            return null;
        }
    }

    private static void AppendComponent(StringBuilder sb, string label, string? value)
    {
        sb.Append(label).Append('=');
        if (!string.IsNullOrWhiteSpace(value))
            sb.Append(value.Trim().ToLowerInvariant());
        sb.Append('|');
    }

    private static string ComputeSha256Hex(string input) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
}
