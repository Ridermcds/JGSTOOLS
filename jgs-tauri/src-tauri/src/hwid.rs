//! Deterministic native Hardware ID (HWID) generator.
//!
//! Produces a 64-character lowercase SHA-256 fingerprint that matches the legacy C#
//! `HardwareIdService` (`src/LuaToolsGui/Services/HardwareIdService.cs`) byte-for-byte
//! on Windows so existing customer VVIP bindings, bans, and redeem keys remain 100% compatible.

use sha2::{Digest, Sha256};

const HWID_DOMAIN_PREFIX: &str = "ProjectBUnlocker:HWID:v1|";

/// Computes and returns the deterministic 64-char lowercase SHA-256 HWID for this machine.
pub fn compute_local_hwid() -> String {
    let components = collect_local_components();
    compute_from_components(&components)
}

/// Returns a clean human-readable device label (hostname / computer name) for telemetry.
pub fn get_device_label() -> String {
    if let Some(name) = get_machine_name() {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return trimmed.chars().take(64).collect();
        }
    }
    "Unknown-PC".to_string()
}

#[derive(Debug, Default)]
pub struct HwidComponents {
    pub machine_guid: Option<String>,
    pub cpu_name: Option<String>,
    pub cpu_identifier: Option<String>,
    pub board_manufacturer: Option<String>,
    pub board_product: Option<String>,
    pub system_product: Option<String>,
    pub fallback_machine_name: Option<String>,
    pub processor_count: usize,
}

/// Canonical HWID hash matching C# `HardwareIdService.ComputeFromComponents`.
pub fn compute_from_components(c: &HwidComponents) -> String {
    let mut buf = String::with_capacity(256);
    buf.push_str(HWID_DOMAIN_PREFIX);
    append_component(&mut buf, "guid", c.machine_guid.as_deref());
    append_component(&mut buf, "cpu", c.cpu_name.as_deref());
    append_component(&mut buf, "cpuid", c.cpu_identifier.as_deref());
    append_component(&mut buf, "mb_mfr", c.board_manufacturer.as_deref());
    append_component(&mut buf, "mb_prod", c.board_product.as_deref());
    append_component(&mut buf, "sys_prod", c.system_product.as_deref());

    let no_hw_ids = is_blank(c.machine_guid.as_deref())
        && is_blank(c.board_product.as_deref())
        && is_blank(c.cpu_name.as_deref());

    if no_hw_ids {
        append_component(&mut buf, "host", c.fallback_machine_name.as_deref());
    }

    buf.push_str("cores=");
    buf.push_str(&c.processor_count.to_string());

    sha256_hex(buf.as_bytes())
}

fn append_component(buf: &mut String, label: &str, value: Option<&str>) {
    buf.push_str(label);
    buf.push('=');
    if let Some(v) = value {
        let trimmed = v.trim();
        if !trimmed.is_empty() {
            buf.push_str(&trimmed.to_lowercase());
        }
    }
    buf.push('|');
}

fn is_blank(val: Option<&str>) -> bool {
    match val {
        None => true,
        Some(s) => s.trim().is_empty(),
    }
}

fn sha256_hex(input: &[u8]) -> String {
    let digest = Sha256::digest(input);
    let mut hex = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

fn get_processor_count() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1)
}

#[cfg(target_os = "windows")]
fn get_machine_name() -> Option<String> {
    std::env::var("COMPUTERNAME")
        .ok()
        .filter(|s| !s.trim().is_empty())
}

#[cfg(not(target_os = "windows"))]
fn get_machine_name() -> Option<String> {
    if let Ok(name) = std::env::var("HOSTNAME") {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    std::fs::read_to_string("/etc/hostname")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(target_os = "windows")]
fn collect_local_components() -> HwidComponents {
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
    use winreg::RegKey;

    fn read_hklm_string(subkey: &str, value_name: &str, use_64_view: bool) -> Option<String> {
        let flags = if use_64_view {
            KEY_READ | KEY_WOW64_64KEY
        } else {
            KEY_READ
        };
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        let key = hklm.open_subkey_with_flags(subkey, flags).ok()?;
        let val: String = key.get_value(value_name).ok()?;
        let trimmed = val.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    }

    let machine_guid = read_hklm_string(r"SOFTWARE\Microsoft\Cryptography", "MachineGuid", true)
        .or_else(|| read_hklm_string(r"SOFTWARE\Microsoft\Cryptography", "MachineGuid", false));

    let cpu_name = read_hklm_string(
        r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
        "ProcessorNameString",
        true,
    );
    let cpu_identifier = read_hklm_string(
        r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
        "Identifier",
        true,
    );
    let board_manufacturer = read_hklm_string(
        r"HARDWARE\DESCRIPTION\System\BIOS",
        "BaseBoardManufacturer",
        true,
    );
    let board_product = read_hklm_string(
        r"HARDWARE\DESCRIPTION\System\BIOS",
        "BaseBoardProduct",
        true,
    );
    let system_product = read_hklm_string(
        r"HARDWARE\DESCRIPTION\System\BIOS",
        "SystemProductName",
        true,
    );

    HwidComponents {
        machine_guid,
        cpu_name,
        cpu_identifier,
        board_manufacturer,
        board_product,
        system_product,
        fallback_machine_name: get_machine_name(),
        processor_count: get_processor_count(),
    }
}

#[cfg(not(target_os = "windows"))]
fn collect_local_components() -> HwidComponents {
    // Safe deterministic cross-platform stub when developing/checking on Linux/macOS.
    let linux_machine_id = std::fs::read_to_string("/etc/machine-id")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    HwidComponents {
        machine_guid: linux_machine_id,
        cpu_name: None,
        cpu_identifier: None,
        board_manufacturer: None,
        board_product: None,
        system_product: None,
        fallback_machine_name: get_machine_name(),
        processor_count: get_processor_count(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_csharp_hardware_id_format_exactly() {
        let components = HwidComponents {
            machine_guid: Some("  A1B2C3D4-E5F6-7890-ABCD-EF1234567890  ".into()),
            cpu_name: Some("AMD Ryzen 7 7800X3D".into()),
            cpu_identifier: Some("AMD64 Family 25 Model 97 Stepping 2".into()),
            board_manufacturer: Some("ASUSTeK COMPUTER INC.".into()),
            board_product: Some("ROG STRIX B650E-F".into()),
            system_product: Some("System Product Name".into()),
            fallback_machine_name: Some("DESKTOP-TEST".into()),
            processor_count: 16,
        };

        let expected_plain = concat!(
            "ProjectBUnlocker:HWID:v1|",
            "guid=a1b2c3d4-e5f6-7890-abcd-ef1234567890|",
            "cpu=amd ryzen 7 7800x3d|",
            "cpuid=amd64 family 25 model 97 stepping 2|",
            "mb_mfr=asustek computer inc.|",
            "mb_prod=rog strix b650e-f|",
            "sys_prod=system product name|",
            "cores=16"
        );

        let got = compute_from_components(&components);
        assert_eq!(got.len(), 64);
        assert_eq!(got, sha256_hex(expected_plain.as_bytes()));
    }

    #[test]
    fn folds_host_only_when_hardware_fields_absent() {
        let components = HwidComponents {
            fallback_machine_name: Some("MY-LINUX-DEV".into()),
            processor_count: 8,
            ..Default::default()
        };

        let expected_plain =
            "ProjectBUnlocker:HWID:v1|guid=|cpu=|cpuid=|mb_mfr=|mb_prod=|sys_prod=|host=my-linux-dev|cores=8";
        assert_eq!(
            compute_from_components(&components),
            sha256_hex(expected_plain.as_bytes())
        );
    }
}
