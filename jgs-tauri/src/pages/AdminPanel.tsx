import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDownToLine,
  Check,
  Clock,
  Copy,
  Crown,
  Edit3,
  Gamepad2,
  History,
  KeyRound,
  Megaphone,
  Monitor,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  UserX,
  Users,
  X,
} from "lucide-react";
import { GlassCard } from "../components/GlassCard";
import {
  adminBanHwid,
  adminBatchGenerateCodes,
  adminCreateAnnouncement,
  adminDeleteAnnouncement,
  adminDisableActiveVersion,
  adminGetActiveVersion,
  adminGetDevicesAndLogs,
  adminListAnnouncements,
  adminListCodes,
  adminPublishVersion,
  adminResetCodeHwid,
  adminResetVipQuota,
  adminRevokeCode,
  adminRevokeDeviceVip,
  adminSetVipDuration,
  adminToggleAnnouncement,
  adminUnbanHwid,
  adminUpdateDeviceNote,
  type AdminAppVersionsResponse,
  type AdminDeviceRow,
  type AdminGameAddLogRow,
  type AdminRedeemCodeRow,
} from "../lib/adminApi";
import { shortenHwid } from "../lib/formatters";
import { copyText, SHOPEE_JGS_URL } from "../lib/tauriApi";
import type { GlobalAnnouncement } from "../types/app";

type AdminSubTab = "codes" | "devices" | "announcements" | "updates";

interface AdminPanelProps {
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

const SUB_TABS: Array<{
  id: AdminSubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "codes", label: "Kode Redeem", icon: KeyRound },
  { id: "devices", label: "Perangkat & HWID", icon: Monitor },
  { id: "announcements", label: "Pengumuman Global", icon: Megaphone },
  { id: "updates", label: "Update Aplikasi", icon: ArrowDownToLine },
];

const VIP_DURATION_PRESETS: Array<{ label: string; days: number | null | "custom" }> = [
  { label: "7 Hari", days: 7 },
  { label: "14 Hari", days: 14 },
  { label: "30 Hari (1 Bulan)", days: 30 },
  { label: "90 Hari (3 Bulan)", days: 90 },
  { label: "365 Hari (1 Tahun)", days: 365 },
  { label: "Custom (Hari)", days: "custom" },
  { label: "Permanen", days: null },
];

const BAN_DURATION_PRESETS: Array<{ label: string; hours: number | null | "custom" }> = [
  { label: "1 Jam", hours: 1 },
  { label: "6 Jam", hours: 6 },
  { label: "24 Jam (1 Hari)", hours: 24 },
  { label: "3 Hari", hours: 72 },
  { label: "7 Hari", hours: 168 },
  { label: "30 Hari", hours: 720 },
  { label: "Custom (Jam)", hours: "custom" },
  { label: "Permanen", hours: null },
];

const ANNOUNCEMENT_DURATIONS: Array<{ label: string; hours: number | null }> = [
  { label: "6 Jam", hours: 6 },
  { label: "24 Jam", hours: 24 },
  { label: "3 Hari", hours: 72 },
  { label: "7 Hari", hours: 168 },
  { label: "Sampai Dimatikan", hours: null },
];

function formatWibDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return (
      new Intl.DateTimeFormat("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(d) + " WIB"
    );
  } catch {
    return d.toLocaleString("id-ID");
  }
}

function formatDeviceStatusBadge(
  dev: AdminDeviceRow,
  nowMs: number
): { label: string; tone: "banned" | "vip" | "normal" } {
  if (dev.is_banned) {
    if (!dev.banned_until) {
      return { label: "BANNED • Permanen", tone: "banned" };
    }
    const diffMs = new Date(dev.banned_until).getTime() - nowMs;
    if (diffMs <= 0) {
      return { label: "BANNED • Kadaluarsa", tone: "banned" };
    }
    const totalHours = Math.ceil(diffMs / 3_600_000);
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return { label: `BANNED • Sisa ${days}h ${hours}j`, tone: "banned" };
  }

  if (dev.is_vip) {
    if (!dev.vip_expires_at) {
      return { label: "VVIP • Permanen", tone: "vip" };
    }
    const diffMs = new Date(dev.vip_expires_at).getTime() - nowMs;
    if (diffMs <= 0) {
      return { label: "VVIP • Berakhir", tone: "normal" };
    }
    const days = Math.ceil(diffMs / 86_400_000);
    return { label: `VVIP • Sisa ${days} Hari`, tone: "vip" };
  }

  return { label: "Normal", tone: "normal" };
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ onToast }) => {
  const [subTab, setSubTab] = useState<AdminSubTab>("codes");

  // ── Sub-Tab 1: Redeem Codes State ──────────────────────────────────────────
  const [codes, setCodes] = useState<AdminRedeemCodeRow[]>([]);
  const [codesLoading, setCodesLoading] = useState(false);
  const [codeModeVip, setCodeModeVip] = useState(true);
  const [codeCount, setCodeCount] = useState<number>(5);
  const [regAppId, setRegAppId] = useState("");
  const [regGameName, setRegGameName] = useState("");
  const [regIsDlc, setRegIsDlc] = useState(false);
  const [codeShopeeNote, setCodeShopeeNote] = useState("");
  const [vipDurChoice, setVipDurChoice] = useState<number | null | "custom">(30);
  const [vipDurCustomDays, setVipDurCustomDays] = useState("60");
  const [generatingCodes, setGeneratingCodes] = useState(false);
  const [generatedOutput, setGeneratedOutput] = useState<string[]>([]);
  const [copiedAllCodes, setCopiedAllCodes] = useState(false);
  const [codeSearch, setCodeSearch] = useState("");
  const [codeFilter, setCodeFilter] = useState<"all" | "vip" | "regular" | "active" | "used">("all");
  const [busyCodeAction, setBusyCodeAction] = useState<string | null>(null);

  // ── Sub-Tab 2: Devices & HWID State ────────────────────────────────────────
  const [devices, setDevices] = useState<AdminDeviceRow[]>([]);
  const [logs, setLogs] = useState<AdminGameAddLogRow[]>([]);
  const [jakartaToday, setJakartaToday] = useState<string>("");
  const [serverNowMs, setServerNowMs] = useState<number>(() => Date.now());
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [deviceSearch, setDeviceSearch] = useState("");
  const [deviceFilter, setDeviceFilter] = useState<"all" | "vip" | "banned">("all");

  // Manual HWID Action Bar
  const [manualHwid, setManualHwid] = useState("");
  const [manualBanReason, setManualBanReason] = useState("");
  const [manualBanPreset, setManualBanPreset] = useState<number | null | "custom">(24);
  const [manualBanCustomHours, setManualBanCustomHours] = useState("48");
  const [busyManualHwid, setBusyManualHwid] = useState(false);

  // Row Modals & Game History Drawer
  const [editNoteTarget, setEditNoteTarget] = useState<AdminDeviceRow | null>(null);
  const [editNoteValue, setEditNoteValue] = useState("");
  const [banModalTarget, setBanModalTarget] = useState<AdminDeviceRow | null>(null);
  const [banModalPreset, setBanModalPreset] = useState<number | null | "custom">(24);
  const [banModalCustomHours, setBanModalCustomHours] = useState("48");
  const [banModalReason, setBanModalReason] = useState("");
  const [vipModalTarget, setVipModalTarget] = useState<AdminDeviceRow | null>(null);
  const [vipModalPreset, setVipModalPreset] = useState<number | null | "custom">(30);
  const [vipModalCustomDays, setVipModalCustomDays] = useState("45");
  const [historyDevice, setHistoryDevice] = useState<AdminDeviceRow | null>(null);
  const [busyDeviceHwid, setBusyDeviceHwid] = useState<string | null>(null);

  // ── Sub-Tab 3: Global Announcements State ──────────────────────────────────
  const [announcements, setAnnouncements] = useState<GlobalAnnouncement[]>([]);
  const [annLoading, setAnnLoading] = useState(false);
  const [annTitle, setAnnTitle] = useState("");
  const [annMessage, setAnnMessage] = useState("");
  const [annLevel, setAnnLevel] = useState<"info" | "promo" | "warning" | "urgent">("info");
  const [annTarget, setAnnTarget] = useState<"all" | "vip" | "regular">("all");
  const [annDurationHours, setAnnDurationHours] = useState<number | null>(24);
  const [annActionLabel, setAnnActionLabel] = useState("");
  const [annActionUrl, setAnnActionUrl] = useState("");
  const [annSubmitting, setAnnSubmitting] = useState(false);

  // ── Sub-Tab 4: App Updates State ───────────────────────────────────────────
  const [versionsData, setVersionsData] = useState<AdminAppVersionsResponse | null>(null);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [updVersion, setUpdVersion] = useState("");
  const [updUrl, setUpdUrl] = useState("");
  const [updChangelog, setUpdChangelog] = useState("");
  const [updMandatory, setUpdMandatory] = useState(false);
  const [updSubmitting, setUpdSubmitting] = useState(false);

  // ── Loaders ────────────────────────────────────────────────────────────────

  const loadCodes = useCallback(async () => {
    setCodesLoading(true);
    try {
      const list = await adminListCodes();
      setCodes(list);
    } catch (err) {
      onToast(
        "error",
        "Gagal Memuat Kode Redeem",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setCodesLoading(false);
    }
  }, [onToast]);

  const loadDevicesAndLogs = useCallback(async () => {
    setDevicesLoading(true);
    try {
      const data = await adminGetDevicesAndLogs();
      setDevices(data.devices);
      setLogs(data.logs);
      setJakartaToday(data.jakarta_today);
      const parsedNow = Date.parse(data.server_utc_now);
      setServerNowMs(Number.isNaN(parsedNow) ? Date.now() : parsedNow);
    } catch (err) {
      onToast(
        "error",
        "Gagal Memuat Perangkat & HWID",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setDevicesLoading(false);
    }
  }, [onToast]);

  const loadAnnouncements = useCallback(async () => {
    setAnnLoading(true);
    try {
      const items = await adminListAnnouncements();
      setAnnouncements(items);
    } catch (err) {
      onToast(
        "error",
        "Gagal Memuat Pengumuman",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setAnnLoading(false);
    }
  }, [onToast]);

  const loadVersions = useCallback(async () => {
    setVersionsLoading(true);
    try {
      const data = await adminGetActiveVersion();
      setVersionsData(data);
    } catch (err) {
      onToast(
        "error",
        "Gagal Memuat Info Update",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setVersionsLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    if (subTab === "codes") void loadCodes();
    if (subTab === "devices") void loadDevicesAndLogs();
    if (subTab === "announcements") void loadAnnouncements();
    if (subTab === "updates") void loadVersions();
  }, [subTab, loadCodes, loadDevicesAndLogs, loadAnnouncements, loadVersions]);

  // ── Sub-Tab 1 Actions ──────────────────────────────────────────────────────

  const handleGenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Math.min(100, Math.max(1, Number(codeCount) || 1));
    let vipDays: number | null = null;
    if (codeModeVip) {
      if (vipDurChoice === "custom") {
        const parsed = parseInt(vipDurCustomDays, 10);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          onToast("warning", "Durasi VVIP Tidak Valid", "Masukkan jumlah hari > 0.");
          return;
        }
        vipDays = parsed;
      } else {
        vipDays = vipDurChoice;
      }
    }

    const appIdNum = codeModeVip ? 0 : parseInt(regAppId, 10);
    if (!codeModeVip && (!Number.isFinite(appIdNum) || appIdNum <= 0)) {
      onToast("warning", "Steam AppID Wajib Diisi", "Masukkan angka AppID valid (> 0).");
      return;
    }

    setGeneratingCodes(true);
    try {
      const res = await adminBatchGenerateCodes({
        is_vip: codeModeVip,
        count: qty,
        app_id: appIdNum,
        game_name: regGameName.trim(),
        is_dlc: regIsDlc,
        vip_duration_days: vipDays,
        admin_note: codeShopeeNote.trim() || null,
      });
      setGeneratedOutput(res.codes);
      onToast("success", "Batch Kode Dibuat!", res.message);
      void loadCodes();
    } catch (err) {
      onToast(
        "error",
        "Gagal Membuat Kode",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setGeneratingCodes(false);
    }
  };

  const handleCopyAllGenerated = async () => {
    if (generatedOutput.length === 0) return;
    await copyText(generatedOutput.join("\n"));
    setCopiedAllCodes(true);
    onToast("success", "Semua Kode Tersalin", `${generatedOutput.length} kode disalin ke clipboard.`);
    setTimeout(() => setCopiedAllCodes(false), 2000);
  };

  const handleRevokeCode = async (code: string) => {
    setBusyCodeAction(code);
    try {
      const res = await adminRevokeCode(code);
      onToast("success", "Kode Dicabut", res.message);
      void loadCodes();
    } catch (err) {
      onToast("error", "Gagal Revoke Kode", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyCodeAction(null);
    }
  };

  const handleResetCodeHwid = async (code: string) => {
    setBusyCodeAction(code);
    try {
      const res = await adminResetCodeHwid(code);
      onToast("success", "HWID Kode Direset", res.message);
      void loadCodes();
    } catch (err) {
      onToast("error", "Gagal Reset HWID", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyCodeAction(null);
    }
  };

  const filteredCodes = useMemo(() => {
    const q = codeSearch.trim().toLowerCase();
    return codes.filter((c) => {
      if (codeFilter === "vip" && !c.is_vip_code) return false;
      if (codeFilter === "regular" && c.is_vip_code) return false;
      if (codeFilter === "active" && c.is_redeemed) return false;
      if (codeFilter === "used" && !c.is_redeemed) return false;
      if (q) {
        const hay = `${c.code} ${c.game_name} ${c.app_id} ${c.admin_note ?? ""} ${c.bound_hwid ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [codes, codeSearch, codeFilter]);

  // ── Sub-Tab 2 Actions ──────────────────────────────────────────────────────

  const deviceStats = useMemo(() => {
    const totalDevices = devices.length;
    const totalGamesAdded = devices.reduce((acc, d) => acc + (d.games_added_count || 0), 0);
    const totalVip = devices.filter((d) => d.is_vip).length;
    const totalBanned = devices.filter((d) => d.is_banned).length;
    return { totalDevices, totalGamesAdded, totalVip, totalBanned };
  }, [devices]);

  const filteredDevices = useMemo(() => {
    const q = deviceSearch.trim().toLowerCase();
    return devices.filter((d) => {
      if (deviceFilter === "vip" && !d.is_vip) return false;
      if (deviceFilter === "banned" && !d.is_banned) return false;
      if (q) {
        const hay = `${d.admin_note ?? ""} ${d.hwid} ${d.device_label ?? ""} ${d.vip_code ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, deviceSearch, deviceFilter]);

  const resolveBanHours = (
    preset: number | null | "custom",
    customStr: string
  ): number | null | "invalid" => {
    if (preset === "custom") {
      const h = parseInt(customStr, 10);
      return Number.isFinite(h) && h > 0 ? h : "invalid";
    }
    return preset;
  };

  const handleManualBan = async () => {
    if (!manualHwid.trim()) {
      onToast("warning", "Masukkan HWID", "Tempel HWID perangkat terlebih dahulu.");
      return;
    }
    const hrs = resolveBanHours(manualBanPreset, manualBanCustomHours);
    if (hrs === "invalid") {
      onToast("warning", "Durasi Ban Tidak Valid", "Masukkan durasi jam > 0.");
      return;
    }
    setBusyManualHwid(true);
    try {
      const res = await adminBanHwid(manualHwid.trim(), hrs, manualBanReason.trim());
      onToast("success", "HWID Dibanned", res.message);
      setManualHwid("");
      setManualBanReason("");
      await loadDevicesAndLogs();
    } catch (err) {
      onToast("error", "Gagal Ban HWID", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyManualHwid(false);
    }
  };

  const handleManualUnban = async () => {
    if (!manualHwid.trim()) {
      onToast("warning", "Masukkan HWID", "Tempel HWID yang ingin di-unban.");
      return;
    }
    setBusyManualHwid(true);
    try {
      const res = await adminUnbanHwid(manualHwid.trim());
      onToast("success", "HWID Di-unban", res.message);
      setManualHwid("");
      await loadDevicesAndLogs();
    } catch (err) {
      onToast("error", "Gagal Unban HWID", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyManualHwid(false);
    }
  };

  const handleRowUnban = async (hwid: string) => {
    setBusyDeviceHwid(hwid);
    try {
      const res = await adminUnbanHwid(hwid);
      onToast("success", "Ban Dibuka", res.message);
      await loadDevicesAndLogs();
    } catch (err) {
      onToast("error", "Gagal Unban", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyDeviceHwid(null);
    }
  };

  const handleConfirmRowBan = async () => {
    if (!banModalTarget) return;
    const hrs = resolveBanHours(banModalPreset, banModalCustomHours);
    if (hrs === "invalid") {
      onToast("warning", "Durasi Ban Tidak Valid", "Masukkan jumlah jam > 0.");
      return;
    }
    setBusyDeviceHwid(banModalTarget.hwid);
    try {
      const res = await adminBanHwid(banModalTarget.hwid, hrs, banModalReason.trim());
      onToast("success", "Perangkat Dibanned", res.message);
      setBanModalTarget(null);
      setBanModalReason("");
      await loadDevicesAndLogs();
    } catch (err) {
      onToast("error", "Gagal Ban Perangkat", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyDeviceHwid(null);
    }
  };

  const handleRevokeDeviceVip = async (dev: AdminDeviceRow) => {
    setBusyDeviceHwid(dev.hwid);
    try {
      const res = await adminRevokeDeviceVip(dev.hwid, dev.vip_code);
      onToast("success", "VVIP Dicabut", res.message);
      await loadDevicesAndLogs();
    } catch (err) {
      onToast("error", "Gagal Cabut VVIP", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyDeviceHwid(null);
    }
  };

  const handleConfirmVipDuration = async () => {
    if (!vipModalTarget) return;
    let days: number | null = null;
    if (vipModalPreset === "custom") {
      const parsed = parseInt(vipModalCustomDays, 10);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        onToast("warning", "Durasi VVIP Tidak Valid", "Masukkan jumlah hari > 0.");
        return;
      }
      days = parsed;
    } else {
      days = vipModalPreset;
    }

    setBusyDeviceHwid(vipModalTarget.hwid);
    try {
      const res = await adminSetVipDuration(vipModalTarget.hwid, days);
      onToast("success", "Durasi VVIP Diperbarui", res.message);
      setVipModalTarget(null);
      await loadDevicesAndLogs();
    } catch (err) {
      onToast("error", "Gagal Mengatur Durasi", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyDeviceHwid(null);
    }
  };

  const handleResetDeviceQuota = async (dev: AdminDeviceRow) => {
    setBusyDeviceHwid(dev.hwid);
    try {
      const res = await adminResetVipQuota(dev.hwid);
      onToast("success", "Kuota VVIP Direset", res.message);
      await loadDevicesAndLogs();
    } catch (err) {
      onToast("error", "Gagal Reset Kuota", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyDeviceHwid(null);
    }
  };

  const handleSaveDeviceNote = async () => {
    if (!editNoteTarget) return;
    setBusyDeviceHwid(editNoteTarget.hwid);
    try {
      const res = await adminUpdateDeviceNote(editNoteTarget.hwid, editNoteValue);
      onToast("success", "Label Shopee Disimpan", res.message);
      setEditNoteTarget(null);
      await loadDevicesAndLogs();
    } catch (err) {
      onToast("error", "Gagal Simpan Label", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyDeviceHwid(null);
    }
  };

  const historyLogs = useMemo(() => {
    if (!historyDevice) return [];
    return logs.filter(
      (l) => l.hwid.toLowerCase() === historyDevice.hwid.toLowerCase()
    );
  }, [historyDevice, logs]);

  // ── Sub-Tab 3 Actions ──────────────────────────────────────────────────────

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setAnnSubmitting(true);
    try {
      await adminCreateAnnouncement({
        title: annTitle.trim(),
        message: annMessage.trim(),
        level: annLevel,
        target_audience: annTarget,
        action_label: annActionLabel.trim() || null,
        action_url: annActionUrl.trim() || null,
        duration_hours: annDurationHours,
      });
      setAnnTitle("");
      setAnnMessage("");
      setAnnActionLabel("");
      setAnnActionUrl("");
      onToast("success", "Pengumuman Terkirim!", "Pengumuman global kini aktif untuk pengguna.");
      await loadAnnouncements();
    } catch (err) {
      onToast("error", "Gagal Mengirim Pengumuman", err instanceof Error ? err.message : String(err));
    } finally {
      setAnnSubmitting(false);
    }
  };

  const handleToggleAnnouncement = async (ann: GlobalAnnouncement) => {
    try {
      const res = await adminToggleAnnouncement(ann.id, !ann.is_active);
      onToast("info", "Status Pengumuman Diubah", res.message);
      await loadAnnouncements();
    } catch (err) {
      onToast("error", "Gagal Mengubah Status", err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteAnnouncement = async (id: number) => {
    try {
      const res = await adminDeleteAnnouncement(id);
      onToast("success", "Pengumuman Dihapus", res.message);
      await loadAnnouncements();
    } catch (err) {
      onToast("error", "Gagal Menghapus Pengumuman", err instanceof Error ? err.message : String(err));
    }
  };

  // ── Sub-Tab 4 Actions ──────────────────────────────────────────────────────

  const handlePublishVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    setUpdSubmitting(true);
    try {
      const res = await adminPublishVersion({
        version: updVersion.trim(),
        download_url: updUrl.trim(),
        changelog: updChangelog.trim(),
        is_mandatory: updMandatory,
      });
      setUpdVersion("");
      setUpdUrl("");
      setUpdChangelog("");
      setUpdMandatory(false);
      onToast("success", "Info Update Dipublikasikan", res.message);
      await loadVersions();
    } catch (err) {
      onToast("error", "Gagal Publikasi Update", err instanceof Error ? err.message : String(err));
    } finally {
      setUpdSubmitting(false);
    }
  };

  const handleDisableActiveVersion = async () => {
    setUpdSubmitting(true);
    try {
      const res = await adminDisableActiveVersion();
      onToast("info", "Notifikasi Update Dinonaktifkan", res.message);
      await loadVersions();
    } catch (err) {
      onToast("error", "Gagal Menonaktifkan Update", err instanceof Error ? err.message : String(err));
    } finally {
      setUpdSubmitting(false);
    }
  };

  const activeVersionRow = versionsData?.versions.find((v) => v.is_active) ?? null;

  return (
    <div className="space-y-4 pb-6">
      {/* Admin Header + Framer Motion Segmented Liquid Glass Sub-Tab Switcher */}
      <GlassCard className="p-4 ring-1 ring-inset ring-rose-300/28">
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-gradient-to-br from-rose-500/35 to-amber-500/25 text-rose-200 ring-1 ring-inset ring-rose-300/40">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-white">
                Panel Kontrol Admin — Joshua Gaming Shop
              </h2>
              <p className="text-[12px] text-white/58">
                Akses langsung ke Supabase Admin API (terkompilasi eksklusif pada Admin Build).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 rounded-[18px] bg-black/35 p-1.5 ring-1 ring-inset ring-white/12">
            {SUB_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  className={`relative flex items-center gap-1.5 rounded-[13px] px-3.5 py-2 text-[12.5px] font-semibold transition-colors ${
                    active ? "text-white" : "text-white/62 hover:text-white/90"
                  }`}
                >
                  {active && (
                    <motion.div
                      layoutId="adminSubTabPill"
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                      className="liquid-nav-active-pill absolute inset-0 rounded-[13px]"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5" />
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </GlassCard>

      {/* ==================================================================== */}
      {/* SUB-TAB 1: KODE REDEEM                                               */}
      {/* ==================================================================== */}
      {subTab === "codes" && (
        <div className="space-y-4">
          <GlassCard className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold tracking-[-0.02em] text-white">
                  Generator Kode Redeem Massal (1–100 Kode)
                </h3>
                <p className="text-[12px] text-white/58">
                  Otomatis menyimpan batch ke Supabase <code>redeem_keys</code> &{" "}
                  <code>vip_code_metadata</code>.
                </p>
              </div>

              <div className="flex rounded-full bg-black/40 p-1 ring-1 ring-inset ring-white/12">
                <button
                  type="button"
                  onClick={() => setCodeModeVip(false)}
                  className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition-colors ${
                    !codeModeVip
                      ? "bg-[#0A84FF] text-white shadow"
                      : "text-white/65 hover:text-white"
                  }`}
                >
                  Kode Game Reguler
                </button>
                <button
                  type="button"
                  onClick={() => setCodeModeVip(true)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition-colors ${
                    codeModeVip
                      ? "bg-gradient-to-r from-[#FFE094] to-[#E59E24] text-[#1A1205] shadow"
                      : "text-white/65 hover:text-white"
                  }`}
                >
                  <Crown className="h-3.5 w-3.5" />
                  <span>Kode JGS VVIP</span>
                </button>
              </div>
            </div>

            <form onSubmit={(e) => void handleGenerateCodes(e)} className="mt-4 space-y-4">
              {!codeModeVip && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                  <div className="md:col-span-3">
                    <label className="text-[11.5px] font-medium text-white/65">
                      Steam AppID
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={regAppId}
                      onChange={(e) => setRegAppId(e.target.value)}
                      placeholder="mis. 1245620"
                      className="liquid-input mt-1 w-full rounded-[13px] px-3.5 py-2.5 font-mono text-[13px] text-white placeholder:text-white/35"
                    />
                  </div>
                  <div className="md:col-span-7">
                    <label className="text-[11.5px] font-medium text-white/65">
                      Nama Game / DLC
                    </label>
                    <input
                      type="text"
                      value={regGameName}
                      onChange={(e) => setRegGameName(e.target.value)}
                      placeholder="mis. ELDEN RING"
                      className="liquid-input mt-1 w-full rounded-[13px] px-3.5 py-2.5 text-[13px] text-white placeholder:text-white/35"
                    />
                  </div>
                  <div className="flex items-end md:col-span-2">
                    <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-[13px] bg-white/[0.06] px-3 py-2.5 text-[12.5px] font-medium text-white/85 ring-1 ring-inset ring-white/14">
                      <input
                        type="checkbox"
                        checked={regIsDlc}
                        onChange={(e) => setRegIsDlc(e.target.checked)}
                        className="accent-[#0A84FF]"
                      />
                      <span>DLC</span>
                    </label>
                  </div>
                </div>
              )}

              {/* Quantity & Shopee Label */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="md:col-span-7">
                  <label className="text-[11.5px] font-medium text-white/65">
                    Jumlah Kode (1–100)
                  </label>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {[1, 5, 10, 20, 50].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setCodeCount(n)}
                        className={`rounded-full px-3 py-1.5 text-[12px] font-semibold tabular-nums transition-colors ${
                          codeCount === n
                            ? "bg-[#0A84FF]/35 text-white ring-1 ring-inset ring-sky-300/60"
                            : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12]"
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={codeCount}
                      onChange={(e) =>
                        setCodeCount(Math.min(100, Math.max(1, Number(e.target.value) || 1)))
                      }
                      className="liquid-input w-24 rounded-[12px] px-3 py-1.5 text-center font-mono text-[12.5px] text-white tabular-nums"
                    />
                  </div>
                </div>

                <div className="md:col-span-5">
                  <label className="text-[11.5px] font-medium text-white/65">
                    Label Shopee (Opsional)
                  </label>
                  <input
                    type="text"
                    value={codeShopeeNote}
                    onChange={(e) => setCodeShopeeNote(e.target.value)}
                    placeholder="Username pembeli Shopee / batch..."
                    className="liquid-input mt-1 w-full rounded-[13px] px-3.5 py-2 text-[13px] text-white placeholder:text-white/35"
                  />
                </div>
              </div>

              {/* VVIP Duration Selector */}
              {codeModeVip && (
                <div>
                  <label className="text-[11.5px] font-medium text-amber-200/80">
                    Durasi VVIP
                  </label>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {VIP_DURATION_PRESETS.map((p) => {
                      const active = vipDurChoice === p.days;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => setVipDurChoice(p.days)}
                          className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                            active
                              ? "bg-amber-400/28 text-[#FFE5A3] ring-1 ring-inset ring-[#FFD680]/60"
                              : "bg-white/[0.06] text-white/70 hover:bg-white/[0.12]"
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                    {vipDurChoice === "custom" && (
                      <input
                        type="number"
                        min={1}
                        value={vipDurCustomDays}
                        onChange={(e) => setVipDurCustomDays(e.target.value)}
                        placeholder="Hari"
                        className="liquid-input w-24 rounded-[12px] px-3 py-1.5 text-center font-mono text-[12.5px] text-white"
                      />
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="submit"
                  disabled={generatingCodes}
                  className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[15px] px-5 py-2.5 text-[13px] font-semibold disabled:opacity-55"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>
                    {generatingCodes
                      ? "Membuat Batch Kode…"
                      : `Generate ${codeCount} Kode ${codeModeVip ? "JGS VVIP" : "Reguler"}`}
                  </span>
                </button>
              </div>
            </form>

            {/* Generated Batch Output Box */}
            {generatedOutput.length > 0 && (
              <div className="mt-4 rounded-[18px] bg-black/45 p-4 ring-1 ring-inset ring-emerald-300/35">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-emerald-200">
                    Hasil Generate ({generatedOutput.length} Kode — Siap Kirim)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyAllGenerated()}
                    className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[12px] font-semibold text-white"
                  >
                    {copiedAllCodes ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-300" />
                        <span>Tersalin!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Salin Semua Kode</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="selectable max-h-44 overflow-auto rounded-[12px] bg-black/40 p-3 font-mono text-[12px] leading-relaxed text-emerald-100">
                  {generatedOutput.join("\n")}
                </pre>
              </div>
            )}
          </GlassCard>

          {/* Existing Codes List */}
          <GlassCard sheen={false} className="p-5">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <h3 className="text-[15.5px] font-semibold text-white">
                Daftar Kode Redeem ({filteredCodes.length}/{codes.length})
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["all", "Semua"],
                    ["vip", "VVIP"],
                    ["regular", "Reguler"],
                    ["active", "Aktif"],
                    ["used", "Terpakai"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCodeFilter(id)}
                    className={`rounded-full px-3 py-1 text-[11.5px] font-semibold ${
                      codeFilter === id
                        ? "bg-[#0A84FF]/30 text-white ring-1 ring-inset ring-sky-300/50"
                        : "bg-white/[0.06] text-white/65 hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void loadCodes()}
                  disabled={codesLoading}
                  className="liquid-pill gel-interactive inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11.5px] font-semibold text-white"
                >
                  <RefreshCw className={`h-3 w-3 ${codesLoading ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            <div className="relative mt-3">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-white/45" />
              <input
                type="text"
                value={codeSearch}
                onChange={(e) => setCodeSearch(e.target.value)}
                placeholder="Cari kode, nama game, label Shopee, atau HWID..."
                className="liquid-input w-full rounded-[13px] py-2 pr-4 pl-10 text-[12.5px] text-white placeholder:text-white/35"
              />
            </div>

            <div className="liquid-scroll mt-3 max-h-[380px] space-y-2 overflow-y-auto pr-1">
              {filteredCodes.slice(0, 120).map((row) => (
                <div
                  key={row.code}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-black/32 px-3.5 py-2.5 ring-1 ring-inset ring-white/10"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="selectable font-mono text-[13px] font-semibold text-white">
                        {row.code}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          void copyText(row.code);
                          onToast("success", "Kode Tersalin", row.code);
                        }}
                        className="rounded-full bg-white/10 p-1 text-white/70 hover:bg-white/20 hover:text-white"
                        title="Salin kode"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          row.is_vip_code
                            ? "bg-amber-400/20 text-[#FFD680]"
                            : "bg-sky-500/20 text-sky-200"
                        }`}
                      >
                        {row.is_vip_code
                          ? row.duration_days
                            ? `VVIP • ${row.duration_days} Hari`
                            : "VVIP • Permanen"
                          : `AppID ${row.app_id}`}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          row.is_redeemed
                            ? "bg-white/12 text-white/70"
                            : "bg-emerald-500/20 text-emerald-200"
                        }`}
                      >
                        {row.is_redeemed ? "Terpakai" : "Aktif"}
                      </span>
                      {row.admin_note && (
                        <span className="rounded-full bg-orange-500/18 px-2 py-0.5 text-[10.5px] font-medium text-orange-200">
                          Shopee: {row.admin_note}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate text-[11.5px] text-white/55">
                      {row.game_name}
                      {row.bound_hwid ? ` • HWID: ${shortenHwid(row.bound_hwid)}` : ""}
                      {row.created_at ? ` • ${formatWibDateTime(row.created_at)}` : ""}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {row.is_redeemed && (
                      <button
                        type="button"
                        disabled={busyCodeAction === row.code}
                        onClick={() => void handleResetCodeHwid(row.code)}
                        className="liquid-pill gel-interactive rounded-[11px] px-2.5 py-1.5 text-[11.5px] font-semibold text-white/85 disabled:opacity-50"
                      >
                        Reset HWID
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyCodeAction === row.code}
                      onClick={() => void handleRevokeCode(row.code)}
                      className="gel-interactive rounded-[11px] bg-rose-500/22 px-3 py-1.5 text-[11.5px] font-semibold text-rose-100 ring-1 ring-inset ring-rose-300/35 hover:bg-rose-500/40 disabled:opacity-50"
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              ))}
              {!codesLoading && filteredCodes.length === 0 && (
                <div className="py-8 text-center text-[13px] text-white/50">
                  Tidak ada kode redeem ditemukan.
                </div>
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 2: PERANGKAT & HWID                                          */}
      {/* ==================================================================== */}
      {subTab === "devices" && (
        <div className="space-y-4">
          {/* 4 Summary Stat Glass Cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: "Total Perangkat", value: deviceStats.totalDevices, icon: Users, color: "text-sky-300" },
              { label: "Total Game Di-Add", value: deviceStats.totalGamesAdded, icon: Gamepad2, color: "text-emerald-300" },
              { label: "Total Member VVIP", value: deviceStats.totalVip, icon: Crown, color: "text-[#FFD680]" },
              { label: "Total HWID Dibanned", value: deviceStats.totalBanned, icon: ShieldBan, color: "text-rose-300" },
            ].map((stat) => {
              const Icon = stat.icon;
              return (
                <GlassCard key={stat.label} className="p-4">
                  <div className="flex items-center justify-between text-[12px] text-white/60">
                    <span>{stat.label}</span>
                    <Icon className={`h-4 w-4 ${stat.color}`} />
                  </div>
                  <div className="mt-2 text-[24px] font-semibold text-white tabular-nums">
                    {stat.value}
                  </div>
                </GlassCard>
              );
            })}
          </div>

          {/* Manual HWID Action Bar */}
          <GlassCard className="p-5">
            <h3 className="text-[15px] font-semibold text-white">
              Aksi Cepat HWID Manual (Ban / Unban)
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 lg:grid-cols-12">
              <input
                type="text"
                value={manualHwid}
                onChange={(e) => setManualHwid(e.target.value)}
                placeholder="Tempel HWID perangkat (64 karakter)..."
                className="liquid-input rounded-[13px] px-3.5 py-2.5 font-mono text-[12.5px] text-white placeholder:text-white/35 lg:col-span-5"
              />
              <input
                type="text"
                value={manualBanReason}
                onChange={(e) => setManualBanReason(e.target.value)}
                placeholder="Alasan ban (mis. Refund/Chargeback Shopee)..."
                className="liquid-input rounded-[13px] px-3.5 py-2.5 text-[12.5px] text-white placeholder:text-white/35 lg:col-span-4"
              />
              <div className="flex gap-2 lg:col-span-3">
                <button
                  type="button"
                  disabled={busyManualHwid}
                  onClick={() => void handleManualBan()}
                  className="gel-interactive flex-1 rounded-[13px] bg-rose-500/28 px-3 py-2.5 text-[12.5px] font-semibold text-rose-100 ring-1 ring-inset ring-rose-300/40 hover:bg-rose-500/45 disabled:opacity-50"
                >
                  Ban HWID
                </button>
                <button
                  type="button"
                  disabled={busyManualHwid}
                  onClick={() => void handleManualUnban()}
                  className="gel-interactive flex-1 rounded-[13px] bg-emerald-500/28 px-3 py-2.5 text-[12.5px] font-semibold text-emerald-100 ring-1 ring-inset ring-emerald-300/40 hover:bg-emerald-500/45 disabled:opacity-50"
                >
                  Unban HWID
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11.5px] text-white/55">Durasi Ban:</span>
              {BAN_DURATION_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setManualBanPreset(p.hours)}
                  className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                    manualBanPreset === p.hours
                      ? "bg-rose-500/32 text-rose-100 ring-1 ring-inset ring-rose-300/55"
                      : "bg-white/[0.06] text-white/65 hover:text-white"
                  }`}
                >
                  {p.label}
                </button>
              ))}
              {manualBanPreset === "custom" && (
                <input
                  type="number"
                  min={1}
                  value={manualBanCustomHours}
                  onChange={(e) => setManualBanCustomHours(e.target.value)}
                  placeholder="Jam"
                  className="liquid-input w-20 rounded-[10px] px-2.5 py-1 text-center font-mono text-[12px] text-white"
                />
              )}
            </div>
          </GlassCard>

          {/* Search, Filter & Device Table */}
          <GlassCard sheen={false} className="p-5">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-white/45" />
                <input
                  type="text"
                  value={deviceSearch}
                  onChange={(e) => setDeviceSearch(e.target.value)}
                  placeholder="Cari Username Shopee (admin_note), HWID, nama perangkat, atau vip_code..."
                  className="liquid-input w-full rounded-[13px] py-2.5 pr-4 pl-10 text-[12.5px] text-white placeholder:text-white/35"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["all", "Semua"],
                    ["vip", "VVIP"],
                    ["banned", "Banned"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setDeviceFilter(id)}
                    className={`rounded-full px-3 py-1.5 text-[12px] font-semibold ${
                      deviceFilter === id
                        ? "bg-[#0A84FF]/32 text-white ring-1 ring-inset ring-sky-300/55"
                        : "bg-white/[0.06] text-white/65 hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void loadDevicesAndLogs()}
                  disabled={devicesLoading}
                  className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${devicesLoading ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            <div className="liquid-scroll mt-4 overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left text-[12px]">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-white/50">
                    <th className="py-2.5 pr-3">Username Shopee / Catatan</th>
                    <th className="py-2.5 pr-3">HWID</th>
                    <th className="py-2.5 pr-3">Perangkat</th>
                    <th className="py-2.5 pr-3">Status</th>
                    <th className="py-2.5 pr-3">Kuota VVIP Hari Ini</th>
                    <th className="py-2.5 pr-3">Total Game</th>
                    <th className="py-2.5 pr-3">Game Terakhir</th>
                    <th className="py-2.5 pr-3">Terakhir Aktif</th>
                    <th className="py-2.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {filteredDevices.map((dev) => {
                    const statusBadge = formatDeviceStatusBadge(dev, serverNowMs);
                    const limit = dev.vip_daily_limit || 25;
                    const quotaUsedToday =
                      dev.vip_today_date &&
                      jakartaToday &&
                      dev.vip_today_date >= jakartaToday
                        ? dev.vip_today_count
                        : 0;
                    const rowBusy = busyDeviceHwid === dev.hwid;

                    return (
                      <tr
                        key={dev.hwid}
                        onClick={() => setHistoryDevice(dev)}
                        className="cursor-pointer transition-colors hover:bg-white/[0.045]"
                      >
                        <td
                          className="py-3 pr-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-white/90">
                              {dev.admin_note || (
                                <span className="text-white/38 italic">Tanpa label</span>
                              )}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditNoteTarget(dev);
                                setEditNoteValue(dev.admin_note ?? "");
                              }}
                              title="Edit Label Shopee"
                              className="rounded-md bg-white/[0.07] p-1 text-white/60 hover:bg-white/15 hover:text-white"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                          </div>
                        </td>

                        <td
                          className="py-3 pr-3 font-mono text-[11px] text-white/80"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              void copyText(dev.hwid);
                              onToast("success", "HWID Tersalin", shortenHwid(dev.hwid));
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 hover:bg-white/14"
                            title="Klik untuk salin HWID penuh"
                          >
                            <span>{shortenHwid(dev.hwid)}</span>
                            <Copy className="h-2.5 w-2.5 text-white/55" />
                          </button>
                        </td>

                        <td className="py-3 pr-3 text-white/80">
                          <div className="font-medium">{dev.device_label || "—"}</div>
                          <div className="text-[10.5px] text-white/45">
                            {dev.app_version ? `v${dev.app_version}` : ""}
                          </div>
                        </td>

                        <td className="py-3 pr-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                              statusBadge.tone === "banned"
                                ? "bg-rose-500/24 text-rose-200 ring-1 ring-inset ring-rose-300/35"
                                : statusBadge.tone === "vip"
                                  ? "bg-amber-400/22 text-[#FFD680] ring-1 ring-inset ring-amber-300/40"
                                  : "bg-white/10 text-white/75"
                            }`}
                          >
                            {statusBadge.label}
                          </span>
                        </td>

                        <td className="py-3 pr-3 font-medium tabular-nums text-white/85">
                          {dev.is_vip ? `Hari ini: ${quotaUsedToday}/${limit}` : "—"}
                        </td>

                        <td className="py-3 pr-3 font-semibold tabular-nums text-white">
                          {dev.games_added_count}
                        </td>

                        <td className="max-w-[160px] truncate py-3 pr-3 text-white/75">
                          {dev.last_game_name || dev.last_game_appid || "—"}
                        </td>

                        <td className="whitespace-nowrap py-3 pr-3 text-[11px] text-white/58 tabular-nums">
                          {formatWibDateTime(dev.last_seen_at)}
                        </td>

                        <td
                          className="py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex flex-wrap justify-end gap-1">
                            {dev.is_banned ? (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => void handleRowUnban(dev.hwid)}
                                className="rounded-[9px] bg-emerald-500/28 px-2.5 py-1 text-[11px] font-semibold text-emerald-100 ring-1 ring-inset ring-emerald-300/40 hover:bg-emerald-500/45 disabled:opacity-50"
                              >
                                Unban
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => {
                                  setBanModalTarget(dev);
                                  setBanModalPreset(24);
                                  setBanModalReason("");
                                }}
                                className="rounded-[9px] bg-rose-500/22 px-2.5 py-1 text-[11px] font-semibold text-rose-100 ring-1 ring-inset ring-rose-300/35 hover:bg-rose-500/40 disabled:opacity-50"
                              >
                                Ban
                              </button>
                            )}

                            {dev.is_vip && (
                              <>
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => void handleRevokeDeviceVip(dev)}
                                  className="rounded-[9px] bg-orange-500/22 px-2 py-1 text-[11px] font-semibold text-orange-100 ring-1 ring-inset ring-orange-300/35 hover:bg-orange-500/40 disabled:opacity-50"
                                >
                                  Cabut VVIP
                                </button>
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => {
                                    setVipModalTarget(dev);
                                    setVipModalPreset(30);
                                  }}
                                  className="rounded-[9px] bg-amber-400/22 px-2 py-1 text-[11px] font-semibold text-[#FFE5A3] ring-1 ring-inset ring-amber-300/35 hover:bg-amber-400/38 disabled:opacity-50"
                                >
                                  Atur Durasi VVIP
                                </button>
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => void handleResetDeviceQuota(dev)}
                                  className="rounded-[9px] bg-sky-500/22 px-2 py-1 text-[11px] font-semibold text-sky-100 ring-1 ring-inset ring-sky-300/35 hover:bg-sky-500/38 disabled:opacity-50"
                                >
                                  Reset Kuota
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {!devicesLoading && filteredDevices.length === 0 && (
                <div className="py-8 text-center text-[13px] text-white/50">
                  Tidak ada perangkat ditemukan untuk filter ini.
                </div>
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 3: PENGUMUMAN GLOBAL                                         */}
      {/* ==================================================================== */}
      {subTab === "announcements" && (
        <div className="space-y-4">
          <GlassCard className="p-5">
            <h3 className="text-[16px] font-semibold text-white">
              Kirim Pengumuman Global Baru
            </h3>
            <form onSubmit={(e) => void handleCreateAnnouncement(e)} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="text-[11.5px] font-medium text-white/65">Judul</label>
                  <input
                    type="text"
                    required
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder="Contoh: Promo Akhir Tahun JGS VVIP!"
                    className="liquid-input mt-1 w-full rounded-[13px] px-3.5 py-2.5 text-[13px] text-white placeholder:text-white/35"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11.5px] font-medium text-white/65">Tipe</label>
                    <select
                      value={annLevel}
                      onChange={(e) =>
                        setAnnLevel(e.target.value as "info" | "promo" | "warning" | "urgent")
                      }
                      className="liquid-input mt-1 w-full rounded-[13px] bg-[#101622] px-3 py-2.5 text-[13px] text-white"
                    >
                      <option value="info">Info</option>
                      <option value="promo">Promo</option>
                      <option value="warning">Peringatan</option>
                      <option value="urgent">Penting / Urgent</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11.5px] font-medium text-white/65">Target</label>
                    <select
                      value={annTarget}
                      onChange={(e) =>
                        setAnnTarget(e.target.value as "all" | "vip" | "regular")
                      }
                      className="liquid-input mt-1 w-full rounded-[13px] bg-[#101622] px-3 py-2.5 text-[13px] text-white"
                    >
                      <option value="all">Semua User</option>
                      <option value="vip">Khusus VVIP</option>
                      <option value="regular">Khusus Reguler</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-[11.5px] font-medium text-white/65">Isi Pesan</label>
                <textarea
                  rows={3}
                  required
                  value={annMessage}
                  onChange={(e) => setAnnMessage(e.target.value)}
                  placeholder="Tulis isi pengumuman yang akan muncul di aplikasi pengguna..."
                  className="liquid-input mt-1 w-full rounded-[14px] px-3.5 py-2.5 text-[13px] text-white placeholder:text-white/35"
                />
              </div>

              <div>
                <label className="text-[11.5px] font-medium text-white/65">
                  Durasi Tayang
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {ANNOUNCEMENT_DURATIONS.map((d) => (
                    <button
                      key={d.label}
                      type="button"
                      onClick={() => setAnnDurationHours(d.hours)}
                      className={`rounded-full px-3 py-1.5 text-[12px] font-semibold ${
                        annDurationHours === d.hours
                          ? "bg-[#0A84FF]/32 text-white ring-1 ring-inset ring-sky-300/55"
                          : "bg-white/[0.06] text-white/65 hover:text-white"
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="md:col-span-4">
                  <label className="text-[11.5px] font-medium text-white/65">
                    Teks Tombol (Opsional)
                  </label>
                  <input
                    type="text"
                    value={annActionLabel}
                    onChange={(e) => setAnnActionLabel(e.target.value)}
                    placeholder="Buka Shopee JGS"
                    className="liquid-input mt-1 w-full rounded-[13px] px-3.5 py-2 text-[13px] text-white placeholder:text-white/35"
                  />
                </div>
                <div className="md:col-span-5">
                  <label className="text-[11.5px] font-medium text-white/65">
                    URL Tombol (https://)
                  </label>
                  <input
                    type="url"
                    value={annActionUrl}
                    onChange={(e) => setAnnActionUrl(e.target.value)}
                    placeholder="https://shopee.co.id/joshuagamingshop"
                    className="liquid-input mt-1 w-full rounded-[13px] px-3.5 py-2 text-[13px] text-white placeholder:text-white/35"
                  />
                </div>
                <div className="flex items-end md:col-span-3">
                  <button
                    type="button"
                    onClick={() => {
                      setAnnActionLabel("Buka Shopee JGS");
                      setAnnActionUrl(SHOPEE_JGS_URL);
                    }}
                    className="liquid-btn-shopee gel-interactive inline-flex w-full items-center justify-center gap-1.5 rounded-[13px] px-3 py-2 text-[12px] font-semibold"
                  >
                    <ShoppingBag className="h-3.5 w-3.5" />
                    <span>Isi Link Shopee JGS</span>
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={annSubmitting}
                  className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[15px] px-5 py-2.5 text-[13px] font-semibold disabled:opacity-55"
                >
                  <Send className="h-4 w-4" />
                  <span>
                    {annSubmitting ? "Mengirim…" : "Kirim Pengumuman Sekarang"}
                  </span>
                </button>
              </div>
            </form>
          </GlassCard>

          {/* Announcement History */}
          <GlassCard sheen={false} className="p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-[15.5px] font-semibold text-white">
                Riwayat Pengumuman ({announcements.length})
              </h3>
              <button
                type="button"
                onClick={() => void loadAnnouncements()}
                disabled={annLoading}
                className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold text-white"
              >
                <RefreshCw className={`h-3 w-3 ${annLoading ? "animate-spin" : ""}`} />
                <span>Refresh</span>
              </button>
            </div>

            <div className="mt-3 space-y-2.5">
              {announcements.map((ann) => (
                <div
                  key={ann.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-[16px] bg-black/32 p-4 ring-1 ring-inset ring-white/10"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                          ann.is_active
                            ? "bg-emerald-500/20 text-emerald-200"
                            : "bg-white/10 text-white/55"
                        }`}
                      >
                        {ann.is_active ? "Aktif" : "Nonaktif"}
                      </span>
                      <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10.5px] font-semibold uppercase text-sky-200">
                        {ann.level}
                      </span>
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-white/75">
                        Target: {ann.target_audience}
                      </span>
                    </div>
                    <h4 className="mt-1.5 text-[14.5px] font-semibold text-white">
                      {ann.title}
                    </h4>
                    <p className="mt-0.5 whitespace-pre-line text-[12.5px] text-white/70">
                      {ann.message}
                    </p>
                    <div className="mt-1.5 text-[11px] text-white/48">
                      Dibuat: {formatWibDateTime(ann.created_at)}
                      {ann.expires_at ? ` • Berakhir: ${formatWibDateTime(ann.expires_at)}` : " • Sampai dimatikan"}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleToggleAnnouncement(ann)}
                      className="liquid-pill gel-interactive inline-flex items-center gap-1 rounded-[11px] px-3 py-1.5 text-[12px] font-semibold text-white"
                    >
                      <Power className="h-3.5 w-3.5" />
                      <span>{ann.is_active ? "Matikan" : "Aktifkan"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAnnouncement(ann.id)}
                      className="gel-interactive rounded-[11px] bg-rose-500/22 p-2 text-rose-100 ring-1 ring-inset ring-rose-300/35 hover:bg-rose-500/40"
                      title="Hapus permanen"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {!annLoading && announcements.length === 0 && (
                <div className="py-8 text-center text-[13px] text-white/50">
                  Belum ada pengumuman yang pernah dikirim.
                </div>
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 4: UPDATE APLIKASI                                           */}
      {/* ==================================================================== */}
      {subTab === "updates" && (
        <div className="space-y-4">
          {versionsData && !versionsData.table_ready && (
            <div className="rounded-[18px] bg-amber-400/14 p-4 text-[13px] text-amber-100 ring-1 ring-inset ring-amber-300/35">
              {versionsData.note}
            </div>
          )}

          {/* Active Update Banner Card */}
          <GlassCard className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-white">
                  Status Notifikasi Update Aktif
                </h3>
                <p className="mt-0.5 text-[12.5px] text-white/62">
                  {activeVersionRow
                    ? `Versi aktif: v${activeVersionRow.version} (${activeVersionRow.is_mandatory ? "Wajib Update" : "Opsional"})`
                    : "Tidak ada notifikasi update yang sedang aktif saat ini."}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadVersions()}
                  disabled={versionsLoading}
                  className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${versionsLoading ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  disabled={updSubmitting || !activeVersionRow}
                  onClick={() => void handleDisableActiveVersion()}
                  className="gel-interactive rounded-full bg-rose-500/24 px-4 py-1.5 text-[12px] font-semibold text-rose-100 ring-1 ring-inset ring-rose-300/40 hover:bg-rose-500/40 disabled:opacity-45"
                >
                  Nonaktifkan Notifikasi Update
                </button>
              </div>
            </div>
          </GlassCard>

          {/* Publish New App Version Form */}
          <GlassCard className="p-5">
            <h3 className="text-[16px] font-semibold text-white">
              Publikasikan Versi Aplikasi Baru
            </h3>
            <form onSubmit={(e) => void handlePublishVersion(e)} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="md:col-span-4">
                  <label className="text-[11.5px] font-medium text-white/65">
                    Versi Terbaru
                  </label>
                  <input
                    type="text"
                    required
                    value={updVersion}
                    onChange={(e) => setUpdVersion(e.target.value)}
                    placeholder="Contoh: 2.1.0"
                    className="liquid-input mt-1 w-full rounded-[13px] px-3.5 py-2.5 font-mono text-[13px] text-white placeholder:text-white/35"
                  />
                </div>
                <div className="md:col-span-8">
                  <label className="text-[11.5px] font-medium text-white/65">
                    Link Download (https://)
                  </label>
                  <input
                    type="url"
                    required
                    value={updUrl}
                    onChange={(e) => setUpdUrl(e.target.value)}
                    placeholder="https://github.com/..."
                    className="liquid-input mt-1 w-full rounded-[13px] px-3.5 py-2.5 text-[13px] text-white placeholder:text-white/35"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11.5px] font-medium text-white/65">
                  Catatan Pembaruan
                </label>
                <textarea
                  rows={3}
                  value={updChangelog}
                  onChange={(e) => setUpdChangelog(e.target.value)}
                  placeholder="• Perbaikan performa&#10;• Dukungan game terbaru"
                  className="liquid-input mt-1 w-full rounded-[14px] px-3.5 py-2.5 text-[13px] text-white placeholder:text-white/35"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-white/90">
                  <input
                    type="checkbox"
                    checked={updMandatory}
                    onChange={(e) => setUpdMandatory(e.target.checked)}
                    className="h-4 w-4 accent-[#0A84FF]"
                  />
                  <span>Wajib Update (memblokir versi lama hingga diperbarui)</span>
                </label>

                <button
                  type="submit"
                  disabled={updSubmitting}
                  className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[15px] px-5 py-2.5 text-[13px] font-semibold disabled:opacity-55"
                >
                  <ArrowDownToLine className="h-4 w-4" />
                  <span>
                    {updSubmitting ? "Mempublikasikan…" : "Publikasikan Info Update"}
                  </span>
                </button>
              </div>
            </form>
          </GlassCard>
        </div>
      )}

      {/* ==================================================================== */}
      {/* ADMIN ROW MODALS & GAME HISTORY DRAWER                               */}
      {/* ==================================================================== */}

      {/* Edit Shopee Label Modal */}
      <AnimatePresence>
        {editNoteTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[82] flex items-center justify-center bg-black/60 p-6 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="liquid-modal w-full max-w-[440px] rounded-[24px] p-6 ring-1 ring-inset ring-sky-300/35"
            >
              <h3 className="text-[17px] font-semibold text-white">
                Edit Label Shopee / Catatan
              </h3>
              <p className="mt-1 font-mono text-[11.5px] text-white/55">
                {shortenHwid(editNoteTarget.hwid)}
              </p>
              <input
                type="text"
                value={editNoteValue}
                onChange={(e) => setEditNoteValue(e.target.value)}
                placeholder="Username Shopee / catatan admin..."
                className="liquid-input mt-4 w-full rounded-[13px] px-3.5 py-2.5 text-[13px] text-white"
              />
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditNoteTarget(null)}
                  className="liquid-pill rounded-[13px] px-4 py-2 text-[12.5px] font-semibold text-white/80"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveDeviceNote()}
                  className="liquid-btn-primary rounded-[13px] px-4 py-2 text-[12.5px] font-semibold"
                >
                  Simpan Label
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Timed Ban Row Modal */}
      <AnimatePresence>
        {banModalTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[82] flex items-center justify-center bg-black/62 p-6 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="liquid-modal w-full max-w-[490px] rounded-[26px] p-6 ring-1 ring-inset ring-rose-300/40"
            >
              <div className="flex items-center gap-2.5 text-rose-200">
                <UserX className="h-5 w-5" />
                <h3 className="text-[17px] font-semibold text-white">
                  Ban Perangkat HWID
                </h3>
              </div>
              <p className="mt-1 font-mono text-[11.5px] text-white/55">
                {banModalTarget.admin_note ? `${banModalTarget.admin_note} • ` : ""}
                {shortenHwid(banModalTarget.hwid)}
              </p>

              <div className="mt-4">
                <label className="text-[11.5px] text-white/65">Durasi Ban</label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {BAN_DURATION_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setBanModalPreset(p.hours)}
                      className={`rounded-full px-3 py-1 text-[11.5px] font-semibold ${
                        banModalPreset === p.hours
                          ? "bg-rose-500/35 text-rose-100 ring-1 ring-inset ring-rose-300/55"
                          : "bg-white/[0.06] text-white/65 hover:text-white"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                  {banModalPreset === "custom" && (
                    <input
                      type="number"
                      min={1}
                      value={banModalCustomHours}
                      onChange={(e) => setBanModalCustomHours(e.target.value)}
                      placeholder="Jam"
                      className="liquid-input w-20 rounded-[10px] px-2.5 py-1 text-center font-mono text-[12px] text-white"
                    />
                  )}
                </div>
              </div>

              <div className="mt-3.5">
                <label className="text-[11.5px] text-white/65">Alasan Ban</label>
                <input
                  type="text"
                  value={banModalReason}
                  onChange={(e) => setBanModalReason(e.target.value)}
                  placeholder="Contoh: Penyalahgunaan akun / pembatalan pesanan..."
                  className="liquid-input mt-1 w-full rounded-[13px] px-3.5 py-2.5 text-[13px] text-white"
                />
              </div>

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBanModalTarget(null)}
                  className="liquid-pill rounded-[13px] px-4 py-2 text-[12.5px] font-semibold text-white/80"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmRowBan()}
                  className="rounded-[13px] bg-rose-500/80 px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-rose-500"
                >
                  Konfirmasi Ban
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Set VVIP Duration Modal */}
      <AnimatePresence>
        {vipModalTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[82] flex items-center justify-center bg-black/62 p-6 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="liquid-modal w-full max-w-[480px] rounded-[26px] p-6 ring-1 ring-inset ring-[#FFD680]/40"
            >
              <div className="flex items-center gap-2 text-[#FFD680]">
                <Clock className="h-5 w-5" />
                <h3 className="text-[17px] font-semibold text-white">
                  Atur Durasi JGS VVIP
                </h3>
              </div>
              <p className="mt-1 font-mono text-[11.5px] text-white/55">
                {vipModalTarget.admin_note ? `${vipModalTarget.admin_note} • ` : ""}
                {shortenHwid(vipModalTarget.hwid)}
              </p>

              <div className="mt-4 flex flex-wrap gap-1.5">
                {VIP_DURATION_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setVipModalPreset(p.days)}
                    className={`rounded-full px-3 py-1.5 text-[12px] font-semibold ${
                      vipModalPreset === p.days
                        ? "bg-amber-400/28 text-[#FFE5A3] ring-1 ring-inset ring-[#FFD680]/60"
                        : "bg-white/[0.06] text-white/65 hover:text-white"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                {vipModalPreset === "custom" && (
                  <input
                    type="number"
                    min={1}
                    value={vipModalCustomDays}
                    onChange={(e) => setVipModalCustomDays(e.target.value)}
                    placeholder="Hari"
                    className="liquid-input w-24 rounded-[10px] px-2.5 py-1 text-center font-mono text-[12px] text-white"
                  />
                )}
              </div>

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVipModalTarget(null)}
                  className="liquid-pill rounded-[13px] px-4 py-2 text-[12.5px] font-semibold text-white/80"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmVipDuration()}
                  className="rounded-[13px] bg-gradient-to-r from-[#FFE094] to-[#E59E24] px-4 py-2 text-[12.5px] font-bold text-[#1A1205]"
                >
                  Terapkan Durasi
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Slide-Over Game History Inspector Drawer */}
      <AnimatePresence>
        {historyDevice && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setHistoryDevice(null)}
            className="fixed inset-0 z-[80] flex justify-end bg-black/50 backdrop-blur-sm"
          >
            <motion.aside
              initial={{ x: 420 }}
              animate={{ x: 0 }}
              exit={{ x: 420 }}
              transition={{ type: "spring", stiffness: 360, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="liquid-modal flex h-full w-full max-w-[460px] flex-col p-6 ring-1 ring-inset ring-white/20"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <History className="h-5 w-5 text-sky-300" />
                  <div>
                    <h3 className="text-[17px] font-semibold text-white">
                      Riwayat Aktivitas Game
                    </h3>
                    <p className="text-[12px] text-white/60">
                      {historyDevice.admin_note || historyDevice.device_label || "Perangkat"} •{" "}
                      <span className="font-mono">{shortenHwid(historyDevice.hwid)}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setHistoryDevice(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/75 hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="liquid-scroll mt-4 flex-1 space-y-2.5 overflow-y-auto pr-1">
                {historyLogs.length === 0 ? (
                  <div className="rounded-[16px] bg-black/30 p-6 text-center text-[13px] text-white/55">
                    Belum ada riwayat log <code>game_add_logs</code> terbaru untuk HWID ini.
                  </div>
                ) : (
                  historyLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-[16px] bg-black/35 p-3.5 ring-1 ring-inset ring-white/10"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-full bg-sky-500/20 px-2.5 py-0.5 text-[10.5px] font-semibold uppercase text-sky-200">
                          {log.action_type}
                        </span>
                        <span className="text-[11px] text-white/48 tabular-nums">
                          {formatWibDateTime(log.created_at)}
                        </span>
                      </div>
                      <div className="mt-1.5 text-[13.5px] font-semibold text-white">
                        {log.game_name || `AppID ${log.app_id}`}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-2 font-mono text-[11px] text-white/58">
                        {log.app_id && <span>AppID: {log.app_id}</span>}
                        {log.redeem_code && <span>Kode: {log.redeem_code}</span>}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="mt-4 flex justify-end gap-2 border-t border-white/10 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    void copyText(historyDevice.hwid);
                    onToast("success", "HWID Tersalin");
                  }}
                  className="liquid-pill inline-flex items-center gap-1.5 rounded-[12px] px-3.5 py-2 text-[12px] font-semibold text-white"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Salin HWID Penuh</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryDevice(null)}
                  className="liquid-btn-primary inline-flex items-center gap-1.5 rounded-[12px] px-4 py-2 text-[12px] font-semibold"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Tutup</span>
                </button>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default AdminPanel;
