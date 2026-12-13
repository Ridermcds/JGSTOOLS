# Project B Unlocker

**Supported by JGS**

A modern .NET 8 WPF desktop application built with WPF-UI and CommunityToolkit.Mvvm, featuring a dark Electric Blue interface, embedded AES-256-GCM encrypted Steam catalogs, per-game + auto-DLC license key control with DPAPI + HWID protection, optional Supabase online key binding, and clean single-file Windows x64 packaging.

---

## Highlights

- **Modern Dark UI (`Theme.xaml`):** Deep Electric Blue (`#2563EB`) accent on `#0F1115` dark canvas, `#171A21` card surfaces, `#232834` subtle borders, custom `PB` branding icon (`src/LuaToolsGui/icon.ico`), and clean BetterSteamTools-focused Mode & LuaLoader Plugin views.
- **Full Embedded Encrypted Catalogs:**
  - **202,824 base games** (`Resources/games_catalog.enc`) and **65,374 DLC entries** (`Resources/dlc_catalog.enc`), compressed with Brotli (`CompressionLevel.Optimal`) and encrypted with AES-256-GCM at build time via `tools/CatalogPacker`.
  - Decrypted strictly in memory at startup by `GameCatalogService` (raw catalog JSONs are gitignored and never copied to `bin/` or `publish/`).
  - Automatic longest-prefix parent-DLC inference plus live Steam DLC mapping so unlocking a base game automatically unlocks all of its DLCs.
- **Per-Game + Auto-DLC Redeem System:**
  - Home dashboard **Claim Game / DLC Redeem Code** card, compact top quick-redeem bar on Add Game, and per-game modal redeem overlay.
  - Access checks enforced across Add Game, Manage, Fixes, Steam store plugin hooks, local HTTP endpoints, and protocol links.
  - Drag-and-drop local file installation is disabled to prevent bypassing per-game access control.
- **Hardened License Persistence & Online Validation:**
  - **DPAPI + HWID AES-256-GCM (`%AppData%\ProjectBUnlocker\access_data.dat`):** Protected with Windows `ProtectedData` (`CurrentUser`) and an inner AES-256-GCM layer keyed to a deterministic SHA-256 hardware ID (`MachineGuid` + CPU/BIOS/motherboard identifiers). Tampered files or files copied from another PC are rejected automatically.
  - **Optional Supabase REST (`rest/v1/redeem_keys`):** Atomic `bound_hwid` claim on first redemption, seamless re-verification on the same PC, rejection of keys bound to another PC, and automatic local fallback when `AppConfig.SupabaseUrl` / `AppConfig.SupabaseAnonKey` are left empty.
- **Separate Customer & Admin Builds (`ADMIN_BUILD`):**
  - **Customer Build (`ProjectBUnlocker.exe`):** Compiles with **zero** Admin views, ViewModels, SHA-256 credential hashes, key-generation code, or `IsAllGamesUnlocked` overrides.
  - **Admin Build (`ProjectBUnlocker-Admin.exe`):** Compiled with `-p:DefineConstants=ADMIN_BUILD`; includes Admin Login, searchable Games/DLC catalog picker, single & 5-batch `PB-{AppId}-XXXX-XXXX` key generation, optional Supabase key sync/revocation, and PC-wide lock controls.
- **Zero Auto-Update Overwrites:** Upstream Velopack auto-updates are disabled so custom builds are never overwritten.
- **29 Languages Supported:** All `.resx` localization files remain intact and validated via `scripts/check-i18n.py`.

---

## Downloads & Requirements

### Requirements
- **OS:** Windows 10 / 11 (64-bit)
- **Runtime:** [.NET 8 Desktop Runtime (x64)](https://dotnet.microsoft.com/en-us/download/dotnet/8.0)

### Release Packages
Download the latest single-file builds from [**GitHub Releases**](https://github.com/Ridermcds/JGSTOOLS/releases/latest):

| Package | Executable | Audience |
| :--- | :--- | :--- |
| **`ProjectBUnlocker-Customer.zip`** | `ProjectBUnlocker.exe` | End users — zero loose DLLs/PDBs/language folders, zero admin code |
| **`ProjectBUnlocker-Admin.zip`** | `ProjectBUnlocker-Admin.exe` | Administrators — includes Admin Login, catalog key generator, and Supabase sync |

Extract the `.exe` and run it directly — no installation required.

---

## Configuring Supabase Online Key Validation (Optional)

By default, `AppConfig.SupabaseUrl` and `AppConfig.SupabaseAnonKey` in `src/LuaToolsGui/AppConfig.cs` are empty strings (`""`), enabling local encrypted fallback.

To enable online HWID-bound redemption and Admin key syncing:

1. Create a `redeem_keys` table in your Supabase project:
   ```sql
   create table public.redeem_keys (
     code text primary key,
     app_id integer not null,
     game_name text not null,
     is_dlc boolean not null default false,
     bound_hwid text,
     redeemed_at timestamptz,
     created_at timestamptz not null default now(),
     is_revoked boolean not null default false
   );
   ```
2. Set `SupabaseUrl` and `SupabaseAnonKey` in `src/LuaToolsGui/AppConfig.cs`, then rebuild both Customer and Admin executables.

---

## Building from Source

### Prerequisites
- [.NET 8 SDK](https://dotnet.microsoft.com/en-us/download/dotnet/8.0) (or .NET 10 SDK targeting `net8.0-windows`)
- Python 3 (optional, for localization parity checks)

### Updating the Embedded Catalogs (Optional)
Committed encrypted catalogs (`src/LuaToolsGui/Resources/games_catalog.enc` and `dlc_catalog.enc`) are preserved automatically on fresh clones. To rebuild them from updated raw JSON arrays (`appid`, `name`, `last_modified`, `price_change_number`):

1. Place your JSON files at `src/LuaToolsGui/Data/games_catalog.json` and `src/LuaToolsGui/Data/dlc_catalog.json` (both are gitignored).
2. Run `dotnet build` or `dotnet publish` — the incremental MSBuild target runs `tools/CatalogPacker` automatically.

### Build & Test
```bash
# Verify i18n parity across all 29 languages
python3 scripts/check-i18n.py

# Run unit tests (Customer build & Admin build on Windows)
dotnet test LuaToolsGui.sln -c Release
dotnet test LuaToolsGui.sln -c Release -p:DefineConstants=ADMIN_BUILD
```

### Publish Single-File Executables
Each command outputs **only one `.exe`** in `src/LuaToolsGui/bin/Release/net8.0-windows/win-x64/publish/`:

```bash
# Customer build -> ProjectBUnlocker.exe
dotnet publish src/LuaToolsGui -c Release -r win-x64 --no-self-contained -p:SelfContained=false

# Admin build -> ProjectBUnlocker-Admin.exe
dotnet publish src/LuaToolsGui -c Release -r win-x64 --no-self-contained -p:SelfContained=false -p:DefineConstants=ADMIN_BUILD
```

*(To swap the application icon later, replace `src/LuaToolsGui/icon.ico` and rebuild.)*

---

## License

MIT. See [LICENSE](LICENSE).
