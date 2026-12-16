using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using LuaToolsGui.Models;
using LuaToolsGui.Services;
using LuaToolsGui.ViewModels;
using Xunit;

namespace LuaToolsGui.Tests;

public sealed class AccessControlServiceTests : IDisposable
{
    private readonly string _tempDir;
    private readonly string _storagePath;

    public AccessControlServiceTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), $"ProjectBUnlockerTests_{Guid.NewGuid():N}");
        Directory.CreateDirectory(_tempDir);
        _storagePath = Path.Combine(_tempDir, "access_data.dat");
    }

    public void Dispose()
    {
        try { if (Directory.Exists(_tempDir)) Directory.Delete(_tempDir, recursive: true); }
        catch { /* best effort cleanup */ }
    }

    private static GameCatalogService CreateSampleCatalog()
    {
        var games = new List<CatalogJsonEntry>
        {
            new() { AppId = 10, Name = "Counter-Strike", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 20, Name = "Team Fortress Classic", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 620, Name = "Portal 2", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 1250, Name = "Killing Floor", LastModified = 1745368572, PriceChangeNumber = 39636801 },
        };

        var dlcs = new List<CatalogJsonEntry>
        {
            new() { AppId = 660, Name = "Portal 2 Sixense MotionPack DLC", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 1256, Name = "Killing Floor Outbreak Character Pack", LastModified = 1745368572, PriceChangeNumber = 39636801 },
            new() { AppId = 999999, Name = "Unmatched Standalone Expansion Pack", LastModified = 1745368572, PriceChangeNumber = 39636801 },
        };

        return new GameCatalogService(games, dlcs);
    }

    private static OnlineRedeemService CreateOfflineOnlineService(HardwareIdService hwid) =>
        new(hwid, new HttpClient(), supabaseUrl: "YOUR_SUPABASE_URL", supabasePublishableKey: "YOUR_SUPABASE_PUBLISHABLE_KEY");

    [Fact]
    public void HardwareIdService_IsDeterministic_AndUniquePerMachine()
    {
        string hwid1 = HardwareIdService.ComputeFromComponents("guid-1", "Ryzen 9", "id1", "ASUS", "B650", "PC", "HOST1", 16);
        string hwid2 = HardwareIdService.ComputeFromComponents("guid-1", "Ryzen 9", "id1", "ASUS", "B650", "PC", "HOST1", 16);
        string hwidOther = HardwareIdService.ComputeFromComponents("guid-2", "Ryzen 9", "id1", "ASUS", "B650", "PC", "HOST2", 16);

        Assert.Equal(64, hwid1.Length);
        Assert.Equal(hwid1, hwid2);
        Assert.NotEqual(hwid1, hwidOther);
        Assert.Equal(32, HardwareIdService.DeriveAesKey(hwid1).Length);
    }

    [Fact]
    public void CatalogCrypto_RoundTrip_AndTamperDetection()
    {
        byte[] plaintext = Encoding.UTF8.GetBytes("""[{"appid":10,"name":"Counter-Strike"}]""");
        byte[] enc1 = CatalogCrypto.CompressAndEncrypt(plaintext);
        byte[] enc2 = CatalogCrypto.CompressAndEncrypt(plaintext);

        Assert.NotEqual(enc1, enc2);
        Assert.Equal(plaintext, CatalogCrypto.DecryptAndDecompress(enc1));
        Assert.Equal(plaintext, CatalogCrypto.DecryptAndDecompress(enc2));

        byte[] tampered = (byte[])enc1.Clone();
        tampered[^1] ^= 0xFF;
        Assert.ThrowsAny<CryptographicException>(() => CatalogCrypto.DecryptAndDecompress(tampered));
    }

    [Fact]
    public void GameCatalogService_EmbeddedResources_AndParentDlcMapping()
    {
        var embedded = new GameCatalogService();
        Assert.True(embedded.GameCount >= 2);
        Assert.True(embedded.DlcCount >= 2);
        Assert.True(embedded.TryGetItem(10, out var cs) && cs is not null && !cs.IsDlc);
        Assert.True(embedded.TryGetItem(660, out var dlc) && dlc is not null && dlc.IsDlc);

        var catalog = CreateSampleCatalog();
        Assert.Equal(620, catalog.GetParentBaseAppId(660));
        Assert.Equal(1250, catalog.GetParentBaseAppId(1256));
        Assert.Null(catalog.GetParentBaseAppId(999999));

        catalog.RegisterParentDlcLinks(10, [999999, 777001]);
        Assert.Equal(10, catalog.GetParentBaseAppId(999999));
        Assert.Equal(10, catalog.GetParentBaseAppId(777001));
    }

    [Fact]
    public void OnlineRedeemService_AuthHeaders_RespectSbOpaqueVsLegacyJwtRules()
    {
        // Opaque Supabase publishable/secret keys (sb_*) must send ONLY apikey, never Authorization: Bearer.
        using var reqPub = new HttpRequestMessage(HttpMethod.Post, "https://example.supabase.co/rest/v1/rpc/claim_redeem_key");
        OnlineRedeemService.ApplySupabaseAuthHeaders(reqPub, "sb_publishable_test123");
        Assert.Equal("sb_publishable_test123", Assert.Single(reqPub.Headers.GetValues("apikey")));
        Assert.Null(reqPub.Headers.Authorization);

        using var reqSecret = new HttpRequestMessage(HttpMethod.Post, "https://example.supabase.co/rest/v1/redeem_keys");
        reqSecret.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", "stale");
        OnlineRedeemService.ApplySupabaseAuthHeaders(reqSecret, "sb_secret_test456");
        Assert.Equal("sb_secret_test456", Assert.Single(reqSecret.Headers.GetValues("apikey")));
        Assert.Null(reqSecret.Headers.Authorization);

        // Legacy JWT keys (eyJ...) send both apikey and Authorization: Bearer.
        using var reqJwt = new HttpRequestMessage(HttpMethod.Post, "https://example.supabase.co/rest/v1/rpc/claim_redeem_key");
        OnlineRedeemService.ApplySupabaseAuthHeaders(reqJwt, "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test");
        Assert.Equal("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test", Assert.Single(reqJwt.Headers.GetValues("apikey")));
        Assert.NotNull(reqJwt.Headers.Authorization);
        Assert.Equal("Bearer", reqJwt.Headers.Authorization!.Scheme);
        Assert.Equal("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.test", reqJwt.Headers.Authorization!.Parameter);
    }

    [Fact]
    public void OnlineRedeemService_PlaceholderOrMismatchedRoleKeys_ReportNotConfigured()
    {
        var hwid = new HardwareIdService("PLACEHOLDER-PC");
        var svc = CreateOfflineOnlineService(hwid);
        Assert.False(svc.IsConfigured);

        var blank = new OnlineRedeemService(hwid, new HttpClient(), "", "");
        Assert.False(blank.IsConfigured);

        // A secret key must never be accepted in the customer publishable slot.
        var secretInPublicSlot = new OnlineRedeemService(hwid, new HttpClient(), "https://example.supabase.co", "sb_secret_wrong_slot");
        Assert.False(secretInPublicSlot.IsConfigured);

#if ADMIN_BUILD
        // A publishable key must never be accepted in the admin secret slot.
        var pubInAdminSlot = new OnlineRedeemService(hwid, new HttpClient(), "https://example.supabase.co", "sb_publishable_ok", "sb_publishable_wrong_slot");
        Assert.True(pubInAdminSlot.IsConfigured);
        Assert.False(pubInAdminSlot.IsAdminConfigured);
#endif
    }

    [Fact]
    public void EncryptedStorage_PersistsPerGameAndAutoDlc_AndRejectsTamperingOrCrossPcCopy()
    {
        var hwidPc1 = new HardwareIdService("PC-ALPHA-MACHINE");
        var hwidPc2 = new HardwareIdService("PC-BETA-OTHER-MACHINE");
        var catalog = CreateSampleCatalog();

        var svc = new AccessControlService(catalog, hwidPc1, CreateOfflineOnlineService(hwidPc1), _storagePath);
        Assert.False(svc.IsGameUnlocked(620));
        Assert.False(svc.IsGameUnlocked(660));

        svc.SeedLocalCodeForTests(new RedeemCodeEntry
        {
            Code = "PB-620-ABCD-EFGH",
            AppId = 620,
            GameName = "Portal 2",
            IsDlc = false,
            CreatedAt = DateTimeOffset.UtcNow,
        });
        svc.SeedLocalCodeForTests(new RedeemCodeEntry
        {
            Code = "PB-1256-JKLM-NPQR",
            AppId = 1256,
            GameName = "Killing Floor Outbreak Character Pack",
            IsDlc = true,
            CreatedAt = DateTimeOffset.UtcNow,
        });

        // Wrong game code rejected cleanly
        var wrong = svc.RedeemCodeForGame("PB-620-ABCD-EFGH", expectedAppId: 10);
        Assert.Equal(RedeemResult.WrongGame, wrong.Result);
        Assert.Contains("Portal 2", wrong.Message);

        // Base game code unlocks base game + inferred DLC + live-linked DLC
        var ok = svc.RedeemCodeForGame("  pb-620-abcd-efgh  ", expectedAppId: 660);
        Assert.Equal(RedeemResult.Success, ok.Result);
        Assert.True(svc.IsGameUnlocked(620));
        Assert.True(svc.IsGameUnlocked(660));
        Assert.False(svc.IsGameUnlocked(10));

        catalog.RegisterParentDlcLinks(620, [620999]);
        Assert.True(svc.IsGameUnlocked(620999));

        // Standalone DLC unlocks only that DLC, not its base game
        var dlcOk = svc.RedeemCodeForGame("PB-1256-JKLM-NPQR", expectedAppId: 1256);
        Assert.Equal(RedeemResult.Success, dlcOk.Result);
        Assert.True(svc.IsGameUnlocked(1256));
        Assert.False(svc.IsGameUnlocked(1250));

        // Binary file on disk must NOT contain plaintext JSON or game names
        byte[] onDisk = File.ReadAllBytes(_storagePath);
        string rawText = Encoding.UTF8.GetString(onDisk);
        Assert.DoesNotContain("Portal 2", rawText);
        Assert.DoesNotContain("PB-620-ABCD-EFGH", rawText);

        // Reload on SAME PC restores unlocks cleanly
        var reloadedSamePc = new AccessControlService(CreateSampleCatalog(), hwidPc1, CreateOfflineOnlineService(hwidPc1), _storagePath);
        Assert.False(reloadedSamePc.StorageIntegrityRejected);
        Assert.True(reloadedSamePc.IsGameUnlocked(620));
        Assert.True(reloadedSamePc.IsGameUnlocked(660));
        Assert.True(reloadedSamePc.IsGameUnlocked(1256));
        Assert.False(reloadedSamePc.IsGameUnlocked(10));

        // Copy access_data.dat to a DIFFERENT PC (different HWID) -> MUST BE REJECTED!
        var loadedOnOtherPc = new AccessControlService(CreateSampleCatalog(), hwidPc2, CreateOfflineOnlineService(hwidPc2), _storagePath);
        Assert.True(loadedOnOtherPc.StorageIntegrityRejected);
        Assert.False(loadedOnOtherPc.IsGameUnlocked(620));
        Assert.False(loadedOnOtherPc.IsGameUnlocked(1256));
        Assert.Equal(0, loadedOnOtherPc.UnlockedAppCount);

        // Tamper 1 byte in access_data.dat on SAME PC -> MUST BE REJECTED!
        byte[] tampered = (byte[])onDisk.Clone();
        tampered[^1] ^= 0x5A;
        File.WriteAllBytes(_storagePath, tampered);

        var loadedTampered = new AccessControlService(CreateSampleCatalog(), hwidPc1, CreateOfflineOnlineService(hwidPc1), _storagePath);
        Assert.True(loadedTampered.StorageIntegrityRejected);
        Assert.False(loadedTampered.IsGameUnlocked(620));
        Assert.Equal(0, loadedTampered.UnlockedAppCount);
    }

    [Fact]
    public async Task OnlineRedeemService_RpcClaim_OkSamePc_OtherPcRejected_InvalidRejected_AndHeadersVerified()
    {
        var mockSupabase = new InMemorySupabaseRpcHandler(
            expectedPublishableKey: "sb_publishable_demo_key",
            expectedSecretKey: "sb_secret_demo_key");
        mockSupabase.AddKey("PB-620-WXYZ-2345", appId: 620, gameName: "Portal 2", isDlc: false);

        var hwidPc1 = new HardwareIdService("PC-ONE");
        var hwidPc2 = new HardwareIdService("PC-TWO");

        var onlinePc1 = new OnlineRedeemService(hwidPc1, new HttpClient(mockSupabase), "https://example.supabase.co", "sb_publishable_demo_key");
        var onlinePc2 = new OnlineRedeemService(hwidPc2, new HttpClient(mockSupabase), "https://example.supabase.co", "sb_publishable_demo_key");

        var svcPc1 = new AccessControlService(CreateSampleCatalog(), hwidPc1, onlinePc1, Path.Combine(_tempDir, "pc1.dat"));
        var svcPc2 = new AccessControlService(CreateSampleCatalog(), hwidPc2, onlinePc2, Path.Combine(_tempDir, "pc2.dat"));

        // Invalid key returns exact error message
        var invalid = await svcPc1.RedeemCodeForGameAsync("PB-620-NOPE-0000");
        Assert.Equal(RedeemResult.Invalid, invalid.Result);
        Assert.Equal("Invalid redeem key.", invalid.Message);

        // First claim on PC1 calls POST /rest/v1/rpc/claim_redeem_key with { p_code, p_hwid },
        // binds HWID on server, unlocks base game 620 + inferred DLC 660, and persists locally.
        var first = await svcPc1.RedeemCodeForGameAsync("PB-620-WXYZ-2345", expectedAppId: 660);
        Assert.Equal(RedeemResult.Success, first.Result);
        Assert.Equal(hwidPc1.GetHardwareId(), mockSupabase.GetBoundHwid("PB-620-WXYZ-2345"));
        Assert.True(mockSupabase.IsRedeemed("PB-620-WXYZ-2345"));
        Assert.True(svcPc1.IsGameUnlocked(620));
        Assert.True(svcPc1.IsGameUnlocked(660));

        // Verify persisted local state survives restart on PC1
        var reloadedPc1 = new AccessControlService(CreateSampleCatalog(), hwidPc1, onlinePc1, Path.Combine(_tempDir, "pc1.dat"));
        Assert.True(reloadedPc1.IsGameUnlocked(620));
        Assert.True(reloadedPc1.IsGameUnlocked(660));

        // Re-claiming the SAME key on PC1 (e.g. fresh install) succeeds even when RPC returns array format
        mockSupabase.ReturnRpcAsArray = true;
        var svcPc1Fresh = new AccessControlService(CreateSampleCatalog(), hwidPc1, onlinePc1, Path.Combine(_tempDir, "pc1_reinstall.dat"));
        var reclaim = await svcPc1Fresh.RedeemCodeForGameAsync("PB-620-WXYZ-2345", expectedAppId: 620);
        Assert.Equal(RedeemResult.Success, reclaim.Result);
        Assert.True(svcPc1Fresh.IsGameUnlocked(620));

        // Claiming on PC2 (different HWID) MUST return exact bound_other_pc message and NOT unlock!
        var otherPc = await svcPc2.RedeemCodeForGameAsync("PB-620-WXYZ-2345", expectedAppId: 620);
        Assert.Equal(RedeemResult.BoundToOtherDevice, otherPc.Result);
        Assert.Equal("This redeem key is already bound to another PC.", otherPc.Message);
        Assert.False(svcPc2.IsGameUnlocked(620));

        // Wrong target game in modal leaves target game (AppID 10) locked
        var wrongTarget = await svcPc1.RedeemCodeForGameAsync("PB-620-WXYZ-2345", expectedAppId: 10);
        Assert.Equal(RedeemResult.WrongGame, wrongTarget.Result);
        Assert.False(svcPc1.IsGameUnlocked(10));
    }

#if !ADMIN_BUILD
    [Fact]
    public void CustomerBuild_StripsAdminViewsCredentialsSecretKeyAndKeyGen()
    {
        var asm = typeof(AccessControlService).Assembly;
        Assert.Null(asm.GetType("LuaToolsGui.Views.AdminLoginView"));
        Assert.Null(asm.GetType("LuaToolsGui.Views.AdminPanelView"));
        Assert.Null(asm.GetType("LuaToolsGui.ViewModels.AdminLoginViewModel"));
        Assert.Null(asm.GetType("LuaToolsGui.ViewModels.AdminPanelViewModel"));

        var svcType = typeof(AccessControlService);
        Assert.Null(svcType.GetMethod("LoginAdmin"));
        Assert.Null(svcType.GetMethod("GenerateCodeForGame"));
        Assert.Null(svcType.GetMethod("GenerateCodesForGame"));
        Assert.Null(svcType.GetMethod("GenerateAndSyncCodesAsync"));
        Assert.Null(svcType.GetMethod("ResetCodeHwidAsync"));
        Assert.Null(svcType.GetMethod("UnlockAllGamesOnDevice"));
        Assert.Null(svcType.GetProperty("IsAllGamesUnlocked"));
        Assert.Null(typeof(AccessControlData).GetProperty("IsAllGamesUnlocked"));

        // Secret key and admin Supabase mutations must not exist in customer build
        Assert.Null(typeof(AppConfig).GetField("SupabaseSecretKey", BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static));
        Assert.Null(typeof(OnlineRedeemService).GetMethod("PublishKeysAsync"));
        Assert.Null(typeof(OnlineRedeemService).GetMethod("ResetHwidAsync"));
        Assert.Null(typeof(OnlineRedeemService).GetMethod("RevokeKeyAsync"));

        // Admin Login commands must not exist in DownloadViewModel or SettingsViewModel
        Assert.Null(typeof(DownloadViewModel).GetProperty("OpenAdminLoginCommand"));
        Assert.Null(typeof(DownloadViewModel).GetProperty("IsAdminBuild"));
        Assert.Null(typeof(SettingsViewModel).GetProperty("OpenAdminCommand"));
        Assert.Null(typeof(SettingsViewModel).GetProperty("IsAdminBuild"));
    }
#endif

#if ADMIN_BUILD
    [Fact]
    public async Task AdminBuild_LoginGenerateSyncResetHwidRevokeAndUnlockAllWork()
    {
        const string pubKey = "sb_publishable_admin_test";
        const string secretKey = "sb_secret_admin_test";

        var mockSupabase = new InMemorySupabaseRpcHandler(pubKey, secretKey);
        var hwidAdmin = new HardwareIdService("ADMIN-PC");
        var hwidPc1 = new HardwareIdService("CUSTOMER-PC-1");
        var hwidPc2 = new HardwareIdService("CUSTOMER-PC-2");

        var onlineAdmin = new OnlineRedeemService(hwidAdmin, new HttpClient(mockSupabase), "https://example.supabase.co", pubKey, secretKey);
        var onlinePc1 = new OnlineRedeemService(hwidPc1, new HttpClient(mockSupabase), "https://example.supabase.co", pubKey);
        var onlinePc2 = new OnlineRedeemService(hwidPc2, new HttpClient(mockSupabase), "https://example.supabase.co", pubKey);

        var adminSvc = new AccessControlService(CreateSampleCatalog(), hwidAdmin, onlineAdmin, _storagePath);
        var pc1Svc = new AccessControlService(CreateSampleCatalog(), hwidPc1, onlinePc1, Path.Combine(_tempDir, "cust1.dat"));
        var pc2Svc = new AccessControlService(CreateSampleCatalog(), hwidPc2, onlinePc2, Path.Combine(_tempDir, "cust2.dat"));

        Assert.False(adminSvc.LoginAdmin("admin", "wrong"));
        Assert.True(adminSvc.LoginAdmin("admin", "admin"));
        Assert.True(adminSvc.IsAdminLoggedIn);
        Assert.True(adminSvc.IsAdminOnlineSyncEnabled);
        Assert.True(adminSvc.IsGameUnlocked(10));

        // Generate 5 codes -> POST /rest/v1/redeem_keys using SupabaseSecretKey
        var (batch, synced, _) = await adminSvc.GenerateAndSyncCodesAsync(620, "Portal 2", isDlc: false, count: 5);
        Assert.Equal(5, batch.Count);
        Assert.True(synced);
        var pattern = new Regex("^PB-620-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$");
        foreach (var item in batch)
        {
            Assert.Matches(pattern, item.Code);
            Assert.True(mockSupabase.ContainsKey(item.Code));
        }

        // Customer PC1 claims code[1]; PC2 is rejected with bound_other_pc
        string transferableCode = batch[1].Code;
        var pc1Claim = await pc1Svc.RedeemCodeForGameAsync(transferableCode);
        Assert.Equal(RedeemResult.Success, pc1Claim.Result);
        var pc2Blocked = await pc2Svc.RedeemCodeForGameAsync(transferableCode);
        Assert.Equal(RedeemResult.BoundToOtherDevice, pc2Blocked.Result);
        Assert.Equal("This redeem key is already bound to another PC.", pc2Blocked.Message);

        // Admin clicks "Reset HWID" -> PATCH bound_hwid = null, is_redeemed = false using SupabaseSecretKey
        var (resetOk, _) = await adminSvc.ResetCodeHwidAsync(transferableCode);
        Assert.True(resetOk);
        Assert.Null(mockSupabase.GetBoundHwid(transferableCode));
        Assert.False(mockSupabase.IsRedeemed(transferableCode));

        // Now PC2 can claim the reset key cleanly!
        var pc2ClaimAfterReset = await pc2Svc.RedeemCodeForGameAsync(transferableCode);
        Assert.Equal(RedeemResult.Success, pc2ClaimAfterReset.Result);
        Assert.Equal(hwidPc2.GetHardwareId(), mockSupabase.GetBoundHwid(transferableCode));
        Assert.True(pc2Svc.IsGameUnlocked(620));
        Assert.True(pc2Svc.IsGameUnlocked(660));

        // Revoke removes locally and deletes from Supabase
        var (removed, _) = await adminSvc.RevokeCodeAsync(batch[0].Code);
        Assert.True(removed);
        Assert.False(mockSupabase.ContainsKey(batch[0].Code));
        var revokedClaim = await pc1Svc.RedeemCodeForGameAsync(batch[0].Code);
        Assert.Equal(RedeemResult.Invalid, revokedClaim.Result);
        Assert.Equal("Invalid redeem key.", revokedClaim.Message);

        // Unlock all / re-lock all persistence
        adminSvc.UnlockAllGamesOnDevice();
        adminSvc.LogoutAdmin();
        Assert.True(adminSvc.IsAllGamesUnlocked);
        Assert.True(adminSvc.IsGameUnlocked(10));

        var reloaded = new AccessControlService(CreateSampleCatalog(), hwidAdmin, onlineAdmin, _storagePath);
        Assert.True(reloaded.IsAllGamesUnlocked);
        Assert.True(reloaded.LoginAdmin("admin", "admin"));
        reloaded.RelockAllGames();
        reloaded.LogoutAdmin();
        Assert.False(reloaded.IsGameUnlocked(10));
    }
#endif

    [Fact]
    public async Task AutoUpdates_AreCleanlyDisabled()
    {
        Assert.Empty(AppConfig.GithubReleasesRepos);

        var updater = new UpdateService();
        Assert.True(updater.IsAutoUpdateDisabled);
        Assert.False(updater.HasStagedUpdate);
        Assert.Equal(UpdateCheckResult.NotInstalled, await updater.CheckAndStageAsync());
    }

    /// <summary>
    /// In-memory mock implementing Supabase RPC <c>POST /rest/v1/rpc/claim_redeem_key</c> and
    /// admin <c>/rest/v1/redeem_keys</c> (<c>POST</c>, <c>PATCH</c>, <c>DELETE</c>), strictly enforcing
    /// that opaque <c>sb_*</c> keys arrive ONLY in <c>apikey</c> and never in <c>Authorization: Bearer</c>.
    /// </summary>
    private sealed class InMemorySupabaseRpcHandler(string expectedPublishableKey, string expectedSecretKey)
        : HttpMessageHandler
    {
        private sealed class Row
        {
            public string code { get; set; } = "";
            public int app_id { get; set; }
            public string game_name { get; set; } = "";
            public bool is_dlc { get; set; }
            public string? bound_hwid { get; set; }
            public bool is_redeemed { get; set; }
        }

        private readonly Dictionary<string, Row> _rows = new(StringComparer.OrdinalIgnoreCase);

        public bool ReturnRpcAsArray { get; set; }

        public void AddKey(string code, int appId, string gameName, bool isDlc) =>
            _rows[code] = new Row { code = code, app_id = appId, game_name = gameName, is_dlc = isDlc };

        public bool ContainsKey(string code) => _rows.ContainsKey(code);
        public string? GetBoundHwid(string code) => _rows.TryGetValue(code, out var r) ? r.bound_hwid : null;
        public bool IsRedeemed(string code) => _rows.TryGetValue(code, out var r) && r.is_redeemed;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            string path = request.RequestUri?.AbsolutePath ?? "";
            string query = request.RequestUri?.Query ?? "";

            string? apiKey = request.Headers.TryGetValues("apikey", out var vals) ? vals.FirstOrDefault() : null;

            // Enforce Supabase opaque sb_* rule: reject with 401 if Authorization header was sent with an sb_ key!
            if (apiKey is not null && apiKey.StartsWith("sb_", StringComparison.OrdinalIgnoreCase) && request.Headers.Authorization is not null)
                return new HttpResponseMessage(HttpStatusCode.Unauthorized);

            // Customer RPC: POST /rest/v1/rpc/claim_redeem_key
            if (request.Method == HttpMethod.Post && path.EndsWith("/rest/v1/rpc/claim_redeem_key", StringComparison.OrdinalIgnoreCase))
            {
                if (apiKey != expectedPublishableKey)
                    return new HttpResponseMessage(HttpStatusCode.Unauthorized);

                string body = await request.Content!.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(body);
                string code = doc.RootElement.GetProperty("p_code").GetString() ?? "";
                string hwid = doc.RootElement.GetProperty("p_hwid").GetString() ?? "";

                object rpcResult;
                if (!_rows.TryGetValue(code, out var row))
                {
                    rpcResult = new { status = "invalid" };
                }
                else if (!string.IsNullOrWhiteSpace(row.bound_hwid) &&
                         !string.Equals(row.bound_hwid, hwid, StringComparison.OrdinalIgnoreCase))
                {
                    rpcResult = new { status = "bound_other_pc", app_id = row.app_id };
                }
                else
                {
                    row.bound_hwid = hwid;
                    row.is_redeemed = true;
                    rpcResult = new
                    {
                        status = "ok",
                        app_id = row.app_id,
                        game_name = row.game_name,
                        is_dlc = row.is_dlc,
                    };
                }

                return JsonResponse(HttpStatusCode.OK, ReturnRpcAsArray ? new[] { rpcResult } : rpcResult);
            }

            // Admin REST: /rest/v1/redeem_keys (requires SupabaseSecretKey)
            if (path.EndsWith("/rest/v1/redeem_keys", StringComparison.OrdinalIgnoreCase))
            {
                if (apiKey != expectedSecretKey)
                    return new HttpResponseMessage(HttpStatusCode.Unauthorized);

                string? codeFilter = ExtractEqParam(query, "code");

                if (request.Method == HttpMethod.Post)
                {
                    string body = await request.Content!.ReadAsStringAsync(ct);
                    var items = JsonSerializer.Deserialize<List<Row>>(body) ?? [];
                    foreach (var item in items) _rows[item.code] = item;
                    return new HttpResponseMessage(HttpStatusCode.Created);
                }

                if (request.Method == HttpMethod.Patch)
                {
                    string body = await request.Content!.ReadAsStringAsync(ct);
                    using var doc = JsonDocument.Parse(body);
                    if (codeFilter is null || !_rows.TryGetValue(codeFilter, out var row))
                        return new HttpResponseMessage(HttpStatusCode.NoContent);

                    if (doc.RootElement.TryGetProperty("bound_hwid", out var h))
                        row.bound_hwid = h.ValueKind == JsonValueKind.Null ? null : h.GetString();
                    if (doc.RootElement.TryGetProperty("is_redeemed", out var redeemed))
                        row.is_redeemed = redeemed.GetBoolean();

                    return new HttpResponseMessage(HttpStatusCode.NoContent);
                }

                if (request.Method == HttpMethod.Delete)
                {
                    if (codeFilter is not null)
                        _rows.Remove(codeFilter);
                    return new HttpResponseMessage(HttpStatusCode.NoContent);
                }
            }

            return new HttpResponseMessage(HttpStatusCode.NotFound);
        }

        private static string? ExtractEqParam(string query, string key)
        {
            foreach (string part in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
            {
                if (part.StartsWith(key + "=eq.", StringComparison.OrdinalIgnoreCase))
                    return Uri.UnescapeDataString(part[(key.Length + 4)..]);
            }
            return null;
        }

        private static HttpResponseMessage JsonResponse(HttpStatusCode status, object payload) =>
            new(status)
            {
                Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json"),
            };
    }
}
