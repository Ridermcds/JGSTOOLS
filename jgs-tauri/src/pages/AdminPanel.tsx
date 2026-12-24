/**
 * Panel Admin JGS — Supabase Admin Dashboard (Liquid Glass, Bahasa Indonesia).
 *
 * Only mounted by `App.tsx` when BOTH `import.meta.env.VITE_ADMIN_BUILD === "1"` AND the Rust
 * runtime reports `is_admin_build === true`. Every action calls the `admin_*` Tauri commands
 * that exist exclusively in `--features admin-build` binaries (see `src-tauri/src/admin.rs`).
 *
 * NOTE: Tauri v2 maps camelCase JS argument keys to snake_case Rust parameters
 * (e.g. `adminNote` -> `admin_note`). Fields INSIDE a `request` struct keep serde snake_case.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { invoke } from "@tauri-apps/api/core";
import { Check, Copy, MessageSquareText } from "lucide-react";
import {
  SteamGameSearchPicker,
  type SelectedSteamGame,
} from "../components/admin/SteamGameSearchPicker";
import { isTauriRuntime } from "../lib/tauriApi";
import type { ToastNotice } from "../types/app";

// ── Types (mirror the Rust DTOs in admin.rs) ─────────────────────────────────

type ToastFn = (kind: ToastNotice["kind"], title: string, description?: string) => void;

interface AdminRedeemCodeRow {
  code: string;
  app_id: number;
  game_name: string;
  is_dlc: boolean;
  is_redeemed: boolean;
  bound_hwid: string | null;
  created_at: string | null;
  redeemed_at: string | null;
  duration_days: number | null;
  admin_note: string | null;
  is_vip_code: boolean;
}

interface BatchGenerateCodesResponse {
  codes: string[];
  count: number;
  message: string;
}

interface AdminMutationOutcome {
  ok: boolean;
  affected_rows: number;
  message: string;
}

interface AdminDeviceRow {
  hwid: string;
  device_label: string | null;
  app_version: string | null;
  is_vip: boolean;
  vip_code: string | null;
  vip_expires_at: string | null;
  is_banned: boolean;
  ban_reason: string | null;
  banned_at: string | null;
  banned_until: string | null;
  games_added_count: number;
  last_game_appid: string | null;
  last_game_name: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  vip_daily_limit: number;
  vip_quota_reset_at: string | null;
  vip_today_count: number;
  vip_today_date: string | null;
  admin_note: string | null;
}

interface AdminGameAddLogRow {
  id: number;
  hwid: string;
  app_id: string;
  game_name: string;
  action_type: string;
  redeem_code: string | null;
  app_version: string | null;
  created_at: string | null;
}

interface AdminDevicesAndLogsResponse {
  devices: AdminDeviceRow[];
  logs: AdminGameAddLogRow[];
  jakarta_today: string;
  server_utc_now: string;
}

interface AdminAnnouncementRow {
  id: number;
  title: string;
  message: string;
  level?: string | null;
  target_audience?: string | null;
  action_label?: string | null;
  action_url?: string | null;
  is_active?: boolean | null;
  expires_at?: string | null;
  created_at?: string | null;
}

interface AdminAppVersionRow {
  id: number | null;
  version: string;
  download_url: string | null;
  changelog: string | null;
  is_mandatory: boolean;
  is_active: boolean;
  created_at: string | null;
}

interface AdminAppVersionsResponse {
  table_ready: boolean;
  versions: AdminAppVersionRow[];
  note: string | null;
}

export type AdminTabId = "codes" | "devices" | "announcements" | "updates";

// ── Constants ────────────────────────────────────────────────────────────────

/** Preset tombol "Isi Link Shopee JGS". Ganti bila URL toko berubah. */
const SHOPEE_JGS_URL = "https://shopee.co.id/jgstools";
const SHOPEE_JGS_LABEL = "Kunjungi Shopee JGS";

interface DurationOption {
  key: string;
  label: string;
  /** `null` = Permanen / tanpa batas. Ignored for the special `custom` key. */
  value: number | null;
}

const VVIP_DAY_OPTIONS: DurationOption[] = [
  { key: "7", label: "7 Hari", value: 7 },
  { key: "14", label: "14 Hari", value: 14 },
  { key: "30", label: "30 Hari", value: 30 },
  { key: "90", label: "90 Hari", value: 90 },
  { key: "365", label: "365 Hari", value: 365 },
  { key: "custom", label: "Custom", value: null },
  { key: "permanent", label: "Permanen", value: null },
];

const BAN_HOUR_OPTIONS: DurationOption[] = [
  { key: "1h", label: "1 Jam", value: 1 },
  { key: "6h", label: "6 Jam", value: 6 },
  { key: "12h", label: "12 Jam", value: 12 },
  { key: "1d", label: "1 Hari", value: 24 },
  { key: "3d", label: "3 Hari", value: 72 },
  { key: "7d", label: "7 Hari", value: 168 },
  { key: "30d", label: "30 Hari", value: 720 },
  { key: "permanent", label: "Permanen", value: null },
  { key: "custom", label: "Custom", value: null },
];

const ANNOUNCEMENT_HOUR_OPTIONS: DurationOption[] = [
  { key: "1h", label: "1 Jam", value: 1 },
  { key: "6h", label: "6 Jam", value: 6 },
  { key: "12h", label: "12 Jam", value: 12 },
  { key: "1d", label: "1 Hari", value: 24 },
  { key: "3d", label: "3 Hari", value: 72 },
  { key: "7d", label: "7 Hari", value: 168 },
  { key: "custom", label: "Custom", value: null },
  { key: "permanent", label: "Sampai Dimatikan", value: null },
];

const ANNOUNCEMENT_LEVELS: Array<{ key: string; label: string }> = [
  { key: "info", label: "Info" },
  { key: "warning", label: "Peringatan" },
  { key: "critical", label: "Penting" },
];

const ANNOUNCEMENT_TARGETS: Array<{ key: string; label: string }> = [
  { key: "all", label: "Semua Pengguna" },
  { key: "vip", label: "Khusus VVIP" },
  { key: "regular", label: "Khusus Reguler" },
];

// ── Helpers ──────────────────────────────────────────────────────────────────

function errText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

async function adminCall<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error("Panel Admin hanya dapat digunakan di aplikasi desktop JGS (Admin Build).");
  }
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw new Error(errText(e));
  }
}

async function copyText(text: string): Promise<void> {
  if (isTauriRuntime()) {
    try {
      await invoke("copy_text_to_clipboard", { text });
      return;
    } catch {
      // Fall back to the browser clipboard API below.
    }
  }
  await navigator.clipboard.writeText(text);
}

function parseMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function fmtWib(iso: string | null | undefined): string {
  const ms = parseMs(iso);
  if (ms === null) return "—";
  return (
    new Date(ms).toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }) + " WIB"
  );
}

function jakartaDate(iso: string | null | undefined): string | null {
  const ms = parseMs(iso);
  if (ms === null) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(ms));
}

function shortHwid(hwid: string | null | undefined): string {
  if (!hwid) return "—";
  return hwid.length > 18 ? `${hwid.slice(0, 8)}…${hwid.slice(-6)}` : hwid;
}

function isVipActive(d: AdminDeviceRow, nowMs: number): boolean {
  if (!d.is_vip) return false;
  const exp = parseMs(d.vip_expires_at);
  return exp === null || exp > nowMs;
}

function isBanActive(d: AdminDeviceRow, nowMs: number): boolean {
  if (!d.is_banned) return false;
  const until = parseMs(d.banned_until);
  return until === null || until > nowMs;
}

type ResolvedDuration = { ok: true; value: number | null } | { ok: false; error: string };

function resolveDuration(
  options: DurationOption[],
  key: string,
  custom: string,
  unitLabel: string
): ResolvedDuration {
  if (key === "custom") {
    const n = Number.parseInt(custom, 10);
    if (!Number.isFinite(n) || n <= 0) {
      return { ok: false, error: `Masukkan durasi custom yang valid (angka ${unitLabel} > 0).` };
    }
    return { ok: true, value: n };
  }
  const opt = options.find((o) => o.key === key);
  return { ok: true, value: opt ? opt.value : null };
}

// ── Shared Liquid Glass UI Primitives ────────────────────────────────────────

type BtnVariant = "primary" | "ghost" | "danger" | "success" | "warning" | "shopee";

const DANGER_STYLE: React.CSSProperties = {
  background:
    "linear-gradient(145deg, rgba(255,105,97,0.92) 0%, rgba(229,57,53,0.88) 55%, rgba(183,28,28,0.92) 100%)",
  boxShadow:
    "inset 0 1px 0.75px rgba(255,255,255,0.5), inset 0 -1px 1px rgba(90,0,0,0.35), 0 10px 26px -8px rgba(229,57,53,0.5)",
  color: "#ffffff",
};

const SUCCESS_STYLE: React.CSSProperties = {
  background:
    "linear-gradient(145deg, rgba(90,230,130,0.92) 0%, rgba(48,209,88,0.88) 55%, rgba(22,150,60,0.92) 100%)",
  boxShadow:
    "inset 0 1px 0.75px rgba(255,255,255,0.55), inset 0 -1px 1px rgba(0,70,20,0.35), 0 10px 26px -8px rgba(48,209,88,0.5)",
  color: "#04230e",
};

const WARNING_STYLE: React.CSSProperties = {
  background:
    "linear-gradient(145deg, rgba(255,214,120,0.9) 0%, rgba(255,159,10,0.86) 55%, rgba(200,110,0,0.9) 100%)",
  boxShadow:
    "inset 0 1px 0.75px rgba(255,248,220,0.6), inset 0 -1px 1px rgba(110,62,4,0.35), 0 10px 26px -8px rgba(255,159,10,0.45)",
  color: "#1f1302",
};

interface BtnProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: BtnVariant;
  size?: "sm" | "md";
}

const Btn: React.FC<BtnProps> = ({
  variant = "ghost",
  size = "md",
  className = "",
  style,
  children,
  type = "button",
  ...rest
}) => {
  const variantClass =
    variant === "primary"
      ? "liquid-btn-primary"
      : variant === "shopee"
        ? "liquid-btn-shopee"
        : variant === "ghost"
          ? "liquid-pill text-white/90"
          : "";
  const variantStyle =
    variant === "danger"
      ? DANGER_STYLE
      : variant === "success"
        ? SUCCESS_STYLE
        : variant === "warning"
          ? WARNING_STYLE
          : undefined;
  const sizeClass =
    size === "sm" ? "px-2.5 py-1 text-[11.5px] rounded-[10px]" : "px-4 py-2 text-[13px] rounded-[12px]";
  return (
    <button
      type={type}
      className={`gel-interactive inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${variantClass} ${sizeClass} ${className}`}
      style={{ ...variantStyle, ...style }}
      {...rest}
    >
      {children}
    </button>
  );
};

const GlassCard: React.FC<{ className?: string; children: React.ReactNode }> = ({
  className = "",
  children,
}) => <section className={`liquid-card rounded-[20px] p-5 ${className}`}>{children}</section>;

const SectionTitle: React.FC<{ title: string; subtitle?: string; right?: React.ReactNode }> = ({
  title,
  subtitle,
  right,
}) => (
  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
    <div>
      <h3 className="text-[15px] font-semibold text-white">{title}</h3>
      {subtitle && <p className="mt-0.5 text-[12px] text-white/55">{subtitle}</p>}
    </div>
    {right}
  </div>
);

const FieldLabel: React.FC<{ children: React.ReactNode; hint?: string }> = ({ children, hint }) => (
  <label className="mb-1.5 block text-[12px] font-medium text-white/70">
    {children}
    {hint && <span className="ml-1 font-normal text-white/40">{hint}</span>}
  </label>
);

const inputClass =
  "liquid-input w-full rounded-[12px] px-3 py-2 text-[13px] text-white placeholder:text-white/30";

type BadgeTone = "blue" | "gold" | "red" | "green" | "gray" | "orange";

const BADGE_TONES: Record<BadgeTone, string> = {
  blue: "bg-[#0A84FF]/20 text-[#7cc0ff]",
  gold: "bg-[#f5b942]/20 text-[#ffd680]",
  red: "bg-[#ff453a]/20 text-[#ff8a82]",
  green: "bg-[#30d158]/20 text-[#7be495]",
  gray: "bg-white/10 text-white/60",
  orange: "bg-[#ff9f0a]/20 text-[#ffc66b]",
};

const Badge: React.FC<{ tone: BadgeTone; children: React.ReactNode }> = ({ tone, children }) => (
  <span
    className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${BADGE_TONES[tone]}`}
  >
    {children}
  </span>
);

const PillGroup: React.FC<{
  options: Array<{ key: string; label: string }>;
  value: string;
  onChange: (key: string) => void;
  disabled?: boolean;
}> = ({ options, value, onChange, disabled }) => (
  <div className="flex flex-wrap gap-1.5">
    {options.map((opt) => {
      const active = opt.key === value;
      return (
        <button
          key={opt.key}
          type="button"
          disabled={disabled}
          onClick={() => onChange(opt.key)}
          className={`gel-interactive rounded-full px-3 py-1 text-[12px] font-medium transition-colors disabled:opacity-45 ${
            active ? "liquid-nav-active-pill text-white" : "liquid-pill text-white/65 hover:text-white"
          }`}
        >
          {opt.label}
        </button>
      );
    })}
  </div>
);

const DurationPicker: React.FC<{
  options: DurationOption[];
  value: string;
  custom: string;
  unitLabel: string;
  onChange: (key: string) => void;
  onCustomChange: (v: string) => void;
  disabled?: boolean;
}> = ({ options, value, custom, unitLabel, onChange, onCustomChange, disabled }) => (
  <div className="space-y-2">
    <PillGroup options={options} value={value} onChange={onChange} disabled={disabled} />
    {value === "custom" && (
      <div className="flex max-w-[220px] items-center gap-2">
        <input
          type="number"
          min={1}
          className={inputClass}
          placeholder={`Jumlah ${unitLabel}`}
          value={custom}
          disabled={disabled}
          onChange={(e) => onCustomChange(e.target.value)}
        />
        <span className="text-[12px] text-white/55">{unitLabel}</span>
      </div>
    )}
  </div>
);

const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label: string }> = ({
  checked,
  onChange,
  label,
}) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className="flex items-center gap-3 text-left"
    aria-pressed={checked}
  >
    <span
      className="relative inline-flex h-[26px] w-[46px] shrink-0 items-center rounded-full transition-colors"
      style={{
        background: checked ? "rgba(48,209,88,0.85)" : "rgba(255,255,255,0.14)",
        boxShadow: "inset 0 1px 2px rgba(0,0,0,0.35)",
      }}
    >
      <span
        className="absolute h-[22px] w-[22px] rounded-full bg-white shadow transition-transform"
        style={{ transform: checked ? "translateX(22px)" : "translateX(2px)" }}
      />
    </span>
    <span className="text-[13px] font-medium text-white/85">{label}</span>
  </button>
);

const EmptyState: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="rounded-[14px] border border-dashed border-white/10 px-4 py-8 text-center text-[12.5px] text-white/45">
    {children}
  </div>
);

/** Portals overlays into the themed window shell so CSS variables (Regular/VVIP) still apply. */
const ShellPortal: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  if (typeof document === "undefined") return null;
  const target =
    (document.querySelector(".liquid-window-shell") as HTMLElement | null) ?? document.body;
  return createPortal(children, target);
};

const Modal: React.FC<{
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidth?: number;
  children: React.ReactNode;
}> = ({ open, title, subtitle, onClose, maxWidth = 480, children }) => (
  <ShellPortal>
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={onClose}
        >
          <motion.div
            className="liquid-modal w-full rounded-[24px] p-6 text-[#F5F7FA]"
            style={{ maxWidth }}
            initial={{ scale: 0.96, y: 10, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.97, y: 6, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 className="text-[16px] font-semibold text-white">{title}</h3>
            {subtitle && <p className="mt-1 break-all text-[12px] text-white/55">{subtitle}</p>}
            <div className="mt-4">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  </ShellPortal>
);

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  variant: BtnVariant;
  onConfirm: () => Promise<void>;
}

const ConfirmModal: React.FC<{ state: ConfirmState | null; onClose: () => void }> = ({
  state,
  onClose,
}) => {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={state !== null} title={state?.title ?? ""} onClose={() => !busy && onClose()}>
      <p className="text-[13px] leading-relaxed text-white/75">{state?.message}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Btn onClick={onClose} disabled={busy}>
          Batal
        </Btn>
        <Btn
          variant={state?.variant ?? "danger"}
          disabled={busy}
          onClick={async () => {
            if (!state) return;
            setBusy(true);
            try {
              await state.onConfirm();
            } finally {
              setBusy(false);
              onClose();
            }
          }}
        >
          {busy ? "Memproses…" : state?.confirmLabel}
        </Btn>
      </div>
    </Modal>
  );
};

// ── Tab 1: Kode Voucher ──────────────────────────────────────────────────────

type CodeFilter = "all" | "vvip" | "regular" | "available" | "used";

interface GeneratedCodesMeta {
  isVip: boolean;
  gameName: string;
  appId: number;
  isDlc: boolean;
  vipDurationDays: number | null;
  adminNote: string | null;
}

function formatBuyerChatMessage(codes: string[], meta: GeneratedCodesMeta): string {
  const header = meta.isVip
    ? `Terima kasih sudah order JGS VVIP (Unlock All${
        meta.vipDurationDays ? ` ${meta.vipDurationDays} Hari` : " Permanen"
      })!`
    : `Terima kasih sudah order ${meta.isDlc ? "DLC " : ""}${
        meta.gameName || `Game AppID ${meta.appId}`
      } (AppID ${meta.appId})!`;

  const codeLabel = "Kode Redeem Anda:";
  const codeBlock = codes.map((c) => `• ${c}`).join("\n");

  const steps = [
    "Cara Aktivasi di Project B Unlocker:",
    "1. Buka aplikasi Project B Unlocker di PC Anda.",
    "2. Login akun Discord & masukkan Kode Redeem di atas.",
    "3. Klik Pasang / Install game, lalu Restart Steam.",
    "4. Buka Steam Library & nikmati game Anda!",
  ].join("\n");

  return [header, "", codeLabel, codeBlock, "", steps].join("\n");
}

const VoucherTab: React.FC<{ onToast: ToastFn }> = ({ onToast }) => {
  const [kind, setKind] = useState<"vvip" | "regular">("vvip");
  const [mode, setMode] = useState<"single" | "batch">("single");
  const [countStr, setCountStr] = useState("10");
  const [appId, setAppId] = useState("");
  const [gameName, setGameName] = useState("");
  const [selectedGame, setSelectedGame] = useState<SelectedSteamGame | null>(null);
  const [isDlc, setIsDlc] = useState(false);
  const [vipPreset, setVipPreset] = useState("30");
  const [vipCustom, setVipCustom] = useState("");
  const [note, setNote] = useState("");
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<BatchGenerateCodesResponse | null>(null);
  const [generatedMeta, setGeneratedMeta] = useState<GeneratedCodesMeta | null>(null);
  const [copiedMode, setCopiedMode] = useState<"code" | "chat" | null>(null);

  const [codes, setCodes] = useState<AdminRedeemCodeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CodeFilter>("all");
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  const loadCodes = useCallback(async () => {
    setLoading(true);
    try {
      setCodes(await adminCall<AdminRedeemCodeRow[]>("admin_list_codes"));
    } catch (e) {
      onToast("error", "Gagal Memuat Kode", errText(e));
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadCodes();
  }, [loadCodes]);

  const batchCount = Math.min(100, Math.max(1, Number.parseInt(countStr, 10) || 1));

  const handleGenerate = async () => {
    const isVip = kind === "vvip";
    const rawCount = Number.parseInt(countStr, 10);
    if (mode === "batch" && (!Number.isFinite(rawCount) || rawCount < 1 || rawCount > 100)) {
      onToast("warning", "Jumlah Tidak Valid", "Masukkan jumlah kode antara 1 – 100.");
      return;
    }
    const count = mode === "single" ? 1 : rawCount;
    const parsedAppId = Number.parseInt(appId, 10);
    if (!isVip && (!Number.isFinite(parsedAppId) || parsedAppId <= 0)) {
      onToast("warning", "AppID Tidak Valid", "Masukkan Steam AppID (angka > 0) untuk kode reguler.");
      return;
    }
    let vipDays: number | null = null;
    if (isVip) {
      const res = resolveDuration(VVIP_DAY_OPTIONS, vipPreset, vipCustom, "hari");
      if (!res.ok) {
        onToast("warning", "Durasi Tidak Valid", res.error);
        return;
      }
      vipDays = res.value;
    }

    setGenerating(true);
    try {
      const resp = await adminCall<BatchGenerateCodesResponse>("admin_batch_generate_codes", {
        request: {
          is_vip: isVip,
          count,
          app_id: isVip ? 0 : parsedAppId,
          game_name: isVip ? "" : gameName.trim(),
          is_dlc: isVip ? false : isDlc,
          vip_duration_days: vipDays,
          admin_note: note.trim() || null,
        },
      });
      setResult(resp);
      setGeneratedMeta({
        isVip,
        gameName: isVip ? "" : gameName.trim(),
        appId: isVip ? 0 : parsedAppId,
        isDlc: isVip ? false : isDlc,
        vipDurationDays: vipDays,
        adminNote: note.trim() || null,
      });
      setCopiedMode(null);
      onToast("success", "Kode Berhasil Dibuat", resp.message);
      void loadCodes();
    } catch (e) {
      onToast("error", "Gagal Membuat Kode", errText(e));
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyAll = async () => {
    if (!result || result.codes.length === 0) return;
    try {
      await copyText(result.codes.join("\n"));
      setCopiedMode("code");
      window.setTimeout(() => setCopiedMode((m) => (m === "code" ? null : m)), 2000);
      onToast("success", "Tersalin!", `${result.codes.length} kode disalin ke clipboard.`);
    } catch (e) {
      onToast("error", "Gagal Menyalin", errText(e));
    }
  };

  const handleCopyBuyerChat = async () => {
    if (!result || result.codes.length === 0 || !generatedMeta) return;
    try {
      const msg = formatBuyerChatMessage(result.codes, generatedMeta);
      await copyText(msg);
      setCopiedMode("chat");
      window.setTimeout(() => setCopiedMode((m) => (m === "chat" ? null : m)), 2200);
      onToast("success", "Chat Pembeli Tersalin!", "Siap ditempel ke chat Shopee / Discord pembeli.");
    } catch (e) {
      onToast("error", "Gagal Menyalin", errText(e));
    }
  };

  const handleCopyRowChat = async (row: AdminRedeemCodeRow) => {
    try {
      const msg = formatBuyerChatMessage([row.code], {
        isVip: row.is_vip_code,
        gameName: row.game_name,
        appId: row.app_id,
        isDlc: row.is_dlc,
        vipDurationDays: row.duration_days,
        adminNote: row.admin_note,
      });
      await copyText(msg);
      onToast("success", "Format Chat Tersalin!", row.code);
    } catch (e) {
      onToast("error", "Gagal Menyalin", errText(e));
    }
  };

  const runCodeAction = async (code: string, cmd: string, title: string) => {
    setBusyCode(code);
    try {
      const out = await adminCall<AdminMutationOutcome>(cmd, { code });
      onToast("success", title, out.message);
      await loadCodes();
    } catch (e) {
      onToast("error", "Aksi Gagal", errText(e));
    } finally {
      setBusyCode(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return codes.filter((c) => {
      if (filter === "vvip" && !c.is_vip_code) return false;
      if (filter === "regular" && c.is_vip_code) return false;
      if (filter === "available" && c.is_redeemed) return false;
      if (filter === "used" && !c.is_redeemed) return false;
      if (!q) return true;
      return [c.code, c.admin_note, c.bound_hwid, c.game_name, String(c.app_id)]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [codes, search, filter]);

  return (
    <div className="space-y-4">
      <GlassCard>
        <SectionTitle
          title="Generator Kode Redeem"
          subtitle="Buat kode tunggal atau batch (1–100) untuk JGS VVIP atau game reguler."
        />
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-4">
            <div>
              <FieldLabel>Jenis Kode</FieldLabel>
              <PillGroup
                options={[
                  { key: "vvip", label: "JGS VVIP (Unlock All)" },
                  { key: "regular", label: "Game Reguler" },
                ]}
                value={kind}
                onChange={(k) => setKind(k as "vvip" | "regular")}
              />
            </div>
            <div>
              <FieldLabel>Mode</FieldLabel>
              <div className="flex flex-wrap items-center gap-3">
                <PillGroup
                  options={[
                    { key: "single", label: "Tunggal" },
                    { key: "batch", label: "Batch" },
                  ]}
                  value={mode}
                  onChange={(k) => setMode(k as "single" | "batch")}
                />
                {mode === "batch" && (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={100}
                      className={`${inputClass} w-[90px]`}
                      value={countStr}
                      onChange={(e) => setCountStr(e.target.value)}
                    />
                    <span className="text-[12px] text-white/55">kode (maks. 100)</span>
                  </div>
                )}
              </div>
            </div>

            {kind === "vvip" ? (
              <div>
                <FieldLabel>Durasi VVIP</FieldLabel>
                <DurationPicker
                  options={VVIP_DAY_OPTIONS}
                  value={vipPreset}
                  custom={vipCustom}
                  unitLabel="Hari"
                  onChange={setVipPreset}
                  onCustomChange={setVipCustom}
                />
              </div>
            ) : (
              <div className="space-y-3">
                <SteamGameSearchPicker
                  selectedGame={selectedGame}
                  appId={appId}
                  gameName={gameName}
                  isDlc={isDlc}
                  onSelectGame={(game) => {
                    setSelectedGame(game);
                    setAppId(String(game.appId));
                    setGameName(game.name);
                  }}
                  onClearGame={() => {
                    setSelectedGame(null);
                    setAppId("");
                    setGameName("");
                  }}
                  onManualAppIdChange={(nextId) => {
                    setSelectedGame(null);
                    setAppId(nextId);
                  }}
                  onGameNameChange={setGameName}
                  onDlcToggle={setIsDlc}
                />
                <Toggle checked={isDlc} onChange={setIsDlc} label="Kode untuk DLC" />
              </div>
            )}

            <div>
              <FieldLabel hint="(opsional)">Label Shopee</FieldLabel>
              <input
                className={inputClass}
                placeholder="contoh: Pesanan #2412XXXX — username pembeli"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>

            <Btn variant="primary" onClick={() => void handleGenerate()} disabled={generating}>
              {generating ? "Membuat Kode…" : mode === "single" ? "Buat 1 Kode" : `Buat ${batchCount} Kode`}
            </Btn>
          </div>

          <div className="flex min-h-[220px] flex-col rounded-[16px] bg-black/20 p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-white/70">
                Hasil Kode {result ? `(${result.codes.length})` : ""}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <Btn
                  variant="success"
                  size="sm"
                  disabled={!result || result.codes.length === 0}
                  onClick={() => void handleCopyAll()}
                >
                  {copiedMode === "code" ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedMode === "code"
                    ? "Tersalin!"
                    : result && result.codes.length > 1
                      ? "Copy Semua Kode"
                      : "Copy Kode"}
                </Btn>
                <Btn
                  variant="primary"
                  size="sm"
                  disabled={!result || result.codes.length === 0 || !generatedMeta}
                  onClick={() => void handleCopyBuyerChat()}
                >
                  {copiedMode === "chat" ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <MessageSquareText className="h-3.5 w-3.5" />
                  )}
                  {copiedMode === "chat" ? "Chat Tersalin!" : "Copy + Format Chat Pembeli"}
                </Btn>
              </div>
            </div>
            {result && result.codes.length > 0 ? (
              <>
                <pre className="selectable liquid-scroll max-h-[260px] flex-1 overflow-auto whitespace-pre-wrap break-all rounded-[12px] bg-black/30 p-3 font-mono text-[12.5px] leading-relaxed text-[#9fd3ff]">
                  {result.codes.join("\n")}
                </pre>
                <p className="mt-2 text-[11.5px] text-white/50">{result.message}</p>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-center text-[12px] text-white/40">
                Kode yang baru dibuat akan muncul di sini.
              </div>
            )}
          </div>
        </div>
      </GlassCard>

      <GlassCard>
        <SectionTitle
          title={`Daftar Kode Redeem (${filtered.length}/${codes.length})`}
          subtitle="Cari berdasarkan kode, label Shopee, HWID, atau nama game."
          right={
            <Btn size="sm" onClick={() => void loadCodes()} disabled={loading}>
              {loading ? "Memuat…" : "Muat Ulang"}
            </Btn>
          }
        />
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <input
            className={`${inputClass} max-w-[340px]`}
            placeholder="Cari kode / label Shopee / HWID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <PillGroup
            options={[
              { key: "all", label: "Semua" },
              { key: "vvip", label: "VVIP" },
              { key: "regular", label: "Reguler" },
              { key: "available", label: "Tersedia" },
              { key: "used", label: "Terpakai" },
            ]}
            value={filter}
            onChange={(k) => setFilter(k as CodeFilter)}
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState>{loading ? "Memuat daftar kode…" : "Tidak ada kode yang cocok."}</EmptyState>
        ) : (
          <div className="liquid-scroll max-h-[460px] overflow-auto rounded-[14px]">
            <table className="w-full min-w-[860px] text-left text-[12.5px]">
              <thead className="sticky top-0 z-[2] bg-[#121826]/90 text-[11px] uppercase tracking-wide text-white/45 backdrop-blur">
                <tr>
                  <th className="px-3 py-2 font-medium">Kode</th>
                  <th className="px-3 py-2 font-medium">Jenis</th>
                  <th className="px-3 py-2 font-medium">Durasi</th>
                  <th className="px-3 py-2 font-medium">Label Shopee</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Dibuat</th>
                  <th className="px-3 py-2 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.code} className="border-t border-white/5 hover:bg-white/[0.03]">
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        title="Klik untuk menyalin"
                        className="selectable font-mono text-[12px] text-[#9fd3ff] hover:underline"
                        onClick={() =>
                          void copyText(c.code).then(
                            () => onToast("success", "Tersalin!", c.code),
                            (e: unknown) => onToast("error", "Gagal Menyalin", errText(e))
                          )
                        }
                      >
                        {c.code}
                      </button>
                    </td>
                    <td className="px-3 py-2">
                      {c.is_vip_code ? (
                        <Badge tone="gold">VVIP</Badge>
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          <span>
                            <Badge tone="blue">Reguler</Badge>
                            {c.is_dlc && (
                              <span className="ml-1">
                                <Badge tone="gray">DLC</Badge>
                              </span>
                            )}
                          </span>
                          <span className="max-w-[180px] truncate text-[11px] text-white/50">
                            {c.game_name || `AppID ${c.app_id}`}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-white/75">
                      {c.is_vip_code ? (c.duration_days ? `${c.duration_days} Hari` : "Permanen") : "—"}
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-2 text-white/75" title={c.admin_note ?? ""}>
                      {c.admin_note || <span className="text-white/30">—</span>}
                    </td>
                    <td className="px-3 py-2">
                      {c.is_redeemed ? (
                        <div className="flex flex-col gap-0.5">
                          <Badge tone="orange">Terpakai</Badge>
                          <span className="font-mono text-[10.5px] text-white/45" title={c.bound_hwid ?? ""}>
                            {shortHwid(c.bound_hwid)}
                          </span>
                        </div>
                      ) : (
                        <Badge tone="green">Tersedia</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[11.5px] text-white/55">{fmtWib(c.created_at)}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1.5">
                        <Btn
                          size="sm"
                          title="Salin kode + format chat pembeli"
                          onClick={() => void handleCopyRowChat(c)}
                        >
                          <MessageSquareText className="h-3 w-3" />
                          Chat
                        </Btn>
                        {c.is_redeemed && (
                          <Btn
                            size="sm"
                            disabled={busyCode === c.code}
                            onClick={() =>
                              setConfirm({
                                title: "Reset HWID Kode?",
                                message: `Ikatan HWID untuk kode ${c.code} akan dilepas sehingga kode dapat dipakai ulang di perangkat lain.`,
                                confirmLabel: "Reset HWID",
                                variant: "warning",
                                onConfirm: () =>
                                  runCodeAction(c.code, "admin_reset_code_hwid", "HWID Kode Direset"),
                              })
                            }
                          >
                            Reset HWID
                          </Btn>
                        )}
                        <Btn
                          size="sm"
                          variant="danger"
                          disabled={busyCode === c.code}
                          onClick={() =>
                            setConfirm({
                              title: "Revoke Kode?",
                              message: `Kode ${c.code} akan dihapus permanen dari Supabase.${
                                c.is_vip_code
                                  ? " Perangkat yang terikat dengan kode VVIP ini juga akan langsung dicabut status VVIP-nya."
                                  : ""
                              }`,
                              confirmLabel: "Revoke",
                              variant: "danger",
                              onConfirm: () => runCodeAction(c.code, "admin_revoke_code", "Kode Dicabut"),
                            })
                          }
                        >
                          Revoke
                        </Btn>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      <ConfirmModal state={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
};

// ── Tab 2: Perangkat & HWID ──────────────────────────────────────────────────

type DeviceFilter = "all" | "vvip" | "banned";

interface BanDialogState {
  hwid: string;
  preset: string;
  custom: string;
  reason: string;
}

interface VipDialogState {
  hwid: string;
  preset: string;
  custom: string;
}

const StatCard: React.FC<{ label: string; value: number | string; tone: BadgeTone; hint?: string }> = ({
  label,
  value,
  tone,
  hint,
}) => {
  const color =
    tone === "gold"
      ? "#ffd680"
      : tone === "red"
        ? "#ff8a82"
        : tone === "green"
          ? "#7be495"
          : tone === "blue"
            ? "#7cc0ff"
            : "#F5F7FA";
  return (
    <div className="liquid-card liquid-sheen rounded-[18px] p-4">
      <div className="text-[11.5px] font-medium text-white/55">{label}</div>
      <div className="mt-1 text-[26px] font-semibold tabular-nums" style={{ color }}>
        {value}
      </div>
      {hint && <div className="text-[11px] text-white/40">{hint}</div>}
    </div>
  );
};

const DevicesTab: React.FC<{ onToast: ToastFn }> = ({ onToast }) => {
  const [data, setData] = useState<AdminDevicesAndLogsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<DeviceFilter>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [manualHwid, setManualHwid] = useState("");
  const [manualReason, setManualReason] = useState("");
  const [manualPreset, setManualPreset] = useState("1d");
  const [manualCustom, setManualCustom] = useState("");

  const [labelDialog, setLabelDialog] = useState<{ hwid: string; value: string } | null>(null);
  const [banDialog, setBanDialog] = useState<BanDialogState | null>(null);
  const [vipDialog, setVipDialog] = useState<VipDialogState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [drawerHwid, setDrawerHwid] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await adminCall<AdminDevicesAndLogsResponse>("admin_get_devices_and_logs"));
      setNowMs(Date.now());
    } catch (e) {
      onToast("error", "Gagal Memuat Perangkat", errText(e));
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const mutate = useCallback(
    async (key: string, title: string, cmd: string, args: Record<string, unknown>): Promise<boolean> => {
      setBusy(key);
      try {
        const out = await adminCall<AdminMutationOutcome>(cmd, args);
        onToast("success", title, out.message);
        await load();
        return true;
      } catch (e) {
        onToast("error", "Aksi Gagal", errText(e));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [load, onToast]
  );

  const devices = useMemo(() => data?.devices ?? [], [data]);
  const today = data?.jakarta_today ?? jakartaDate(new Date().toISOString()) ?? "";

  const stats = useMemo(() => {
    let vip = 0;
    let banned = 0;
    let onlineToday = 0;
    for (const d of devices) {
      if (isVipActive(d, nowMs)) vip += 1;
      if (isBanActive(d, nowMs)) banned += 1;
      if (jakartaDate(d.last_seen_at) === today) onlineToday += 1;
    }
    return { total: devices.length, vip, banned, onlineToday };
  }, [devices, nowMs, today]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (filter === "vvip" && !d.is_vip) return false;
      if (filter === "banned" && !d.is_banned) return false;
      if (!q) return true;
      return [d.admin_note, d.hwid, d.device_label, d.vip_code, d.last_game_name]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [devices, search, filter]);

  const drawerDevice = useMemo(
    () => devices.find((d) => d.hwid === drawerHwid) ?? null,
    [devices, drawerHwid]
  );
  const drawerLogs = useMemo(
    () => (data?.logs ?? []).filter((l) => l.hwid === drawerHwid),
    [data, drawerHwid]
  );

  const handleManualBan = async () => {
    const hwid = manualHwid.trim();
    if (!hwid) {
      onToast("warning", "HWID Kosong", "Tempelkan HWID perangkat yang ingin dibanned.");
      return;
    }
    const dur = resolveDuration(BAN_HOUR_OPTIONS, manualPreset, manualCustom, "jam");
    if (!dur.ok) {
      onToast("warning", "Durasi Tidak Valid", dur.error);
      return;
    }
    const ok = await mutate("manual-ban", "HWID Dibanned", "admin_ban_hwid", {
      hwid,
      durationHours: dur.value,
      reason: manualReason.trim(),
    });
    if (ok) setManualReason("");
  };

  const handleManualUnban = async () => {
    const hwid = manualHwid.trim();
    if (!hwid) {
      onToast("warning", "HWID Kosong", "Tempelkan HWID perangkat yang ingin di-unban.");
      return;
    }
    await mutate("manual-unban", "Ban Dibuka", "admin_unban_hwid", { hwid });
  };

  const quotaText = (d: AdminDeviceRow) => {
    const used = d.vip_today_date === today ? d.vip_today_count : 0;
    return `${used}/${d.vip_daily_limit}`;
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard label="Total Perangkat" value={stats.total} tone="blue" />
        <StatCard label="VVIP Aktif" value={stats.vip} tone="gold" />
        <StatCard label="Dibanned" value={stats.banned} tone="red" />
        <StatCard label="Online Hari Ini" value={stats.onlineToday} tone="green" hint={`Tanggal WIB: ${today}`} />
      </div>

      <GlassCard>
        <SectionTitle
          title="Aksi HWID Manual"
          subtitle="Tempel HWID (termasuk yang belum terdaftar) untuk ban berdurasi atau buka ban."
        />
        <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <FieldLabel>HWID Perangkat</FieldLabel>
            <input
              className={`${inputClass} font-mono`}
              placeholder="Tempel HWID di sini…"
              value={manualHwid}
              onChange={(e) => setManualHwid(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel hint="(opsional)">Alasan Ban</FieldLabel>
            <input
              className={inputClass}
              placeholder="contoh: Penyalahgunaan kode / chargeback"
              value={manualReason}
              onChange={(e) => setManualReason(e.target.value)}
            />
          </div>
        </div>
        <div className="mt-3">
          <FieldLabel>Durasi Ban</FieldLabel>
          <DurationPicker
            options={BAN_HOUR_OPTIONS}
            value={manualPreset}
            custom={manualCustom}
            unitLabel="Jam"
            onChange={setManualPreset}
            onCustomChange={setManualCustom}
          />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Btn variant="danger" disabled={busy !== null} onClick={() => void handleManualBan()}>
            {busy === "manual-ban" ? "Memproses…" : "Ban HWID"}
          </Btn>
          <Btn variant="success" disabled={busy !== null} onClick={() => void handleManualUnban()}>
            {busy === "manual-unban" ? "Memproses…" : "Unban HWID"}
          </Btn>
        </div>
      </GlassCard>

      <GlassCard>
        <SectionTitle
          title={`Daftar Perangkat (${filtered.length}/${devices.length})`}
          subtitle="Klik baris untuk melihat riwayat penambahan game (game_add_logs)."
          right={
            <Btn size="sm" onClick={() => void load()} disabled={loading}>
              {loading ? "Memuat…" : "Muat Ulang"}
            </Btn>
          }
        />
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <input
            className={`${inputClass} max-w-[360px]`}
            placeholder="Cari label Shopee / HWID / perangkat / kode…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <PillGroup
            options={[
              { key: "all", label: "Semua" },
              { key: "vvip", label: "VVIP" },
              { key: "banned", label: "Banned" },
            ]}
            value={filter}
            onChange={(k) => setFilter(k as DeviceFilter)}
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState>{loading ? "Memuat perangkat…" : "Tidak ada perangkat yang cocok."}</EmptyState>
        ) : (
          <div className="liquid-scroll max-h-[520px] overflow-auto rounded-[14px]">
            <table className="w-full min-w-[1040px] text-left text-[12.5px]">
              <thead className="sticky top-0 z-[2] bg-[#121826]/90 text-[11px] uppercase tracking-wide text-white/45 backdrop-blur">
                <tr>
                  <th className="px-3 py-2 font-medium">Label Shopee / Perangkat</th>
                  <th className="px-3 py-2 font-medium">HWID</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Kuota VVIP</th>
                  <th className="px-3 py-2 font-medium">Game</th>
                  <th className="px-3 py-2 font-medium">Terakhir Online</th>
                  <th className="px-3 py-2 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => {
                  const vipOn = isVipActive(d, nowMs);
                  const banOn = isBanActive(d, nowMs);
                  const rowBusy = busy?.endsWith(d.hwid) ?? false;
                  return (
                    <tr
                      key={d.hwid}
                      className="cursor-pointer border-t border-white/5 hover:bg-white/[0.04]"
                      onClick={() => setDrawerHwid(d.hwid)}
                    >
                      <td className="px-3 py-2">
                        <div className="max-w-[200px] truncate font-medium text-white" title={d.admin_note ?? ""}>
                          {d.admin_note || <span className="font-normal text-white/35">Tanpa label</span>}
                        </div>
                        <div className="max-w-[200px] truncate text-[11px] text-white/45">
                          {d.device_label || "—"} {d.app_version ? `· v${d.app_version}` : ""}
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-white/60" title={d.hwid}>
                        {shortHwid(d.hwid)}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {d.is_vip ? (
                            <Badge tone={vipOn ? "gold" : "gray"}>
                              {vipOn
                                ? d.vip_expires_at
                                  ? `VVIP s/d ${fmtWib(d.vip_expires_at).replace(" WIB", "")}`
                                  : "VVIP Permanen"
                                : "VVIP Kedaluwarsa"}
                            </Badge>
                          ) : (
                            <Badge tone="blue">Reguler</Badge>
                          )}
                          {d.is_banned && (
                            <Badge tone={banOn ? "red" : "gray"}>
                              {banOn
                                ? d.banned_until
                                  ? `Banned s/d ${fmtWib(d.banned_until).replace(" WIB", "")}`
                                  : "Banned Permanen"
                                : "Ban Berakhir"}
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 tabular-nums text-white/75">{d.is_vip ? quotaText(d) : "—"}</td>
                      <td className="px-3 py-2">
                        <div className="tabular-nums text-white/80">{d.games_added_count}</div>
                        <div className="max-w-[150px] truncate text-[11px] text-white/45">
                          {d.last_game_name || "—"}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-[11.5px] text-white/55">{fmtWib(d.last_seen_at)}</td>
                      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Btn
                            size="sm"
                            disabled={rowBusy}
                            onClick={() => setLabelDialog({ hwid: d.hwid, value: d.admin_note ?? "" })}
                          >
                            Edit Label
                          </Btn>
                          {d.is_banned ? (
                            <Btn
                              size="sm"
                              variant="success"
                              disabled={rowBusy}
                              onClick={() =>
                                void mutate(`unban:${d.hwid}`, "Ban Dibuka", "admin_unban_hwid", {
                                  hwid: d.hwid,
                                })
                              }
                            >
                              Unban
                            </Btn>
                          ) : (
                            <Btn
                              size="sm"
                              variant="danger"
                              disabled={rowBusy}
                              onClick={() =>
                                setBanDialog({ hwid: d.hwid, preset: "1d", custom: "", reason: "" })
                              }
                            >
                              Ban
                            </Btn>
                          )}
                          {d.is_vip && (
                            <Btn
                              size="sm"
                              variant="warning"
                              disabled={rowBusy}
                              onClick={() =>
                                setConfirm({
                                  title: "Cabut Status VVIP?",
                                  message: `Status VVIP perangkat ${d.admin_note || shortHwid(d.hwid)} akan dicabut${
                                    d.vip_code ? ` dan kode ${d.vip_code} ikut di-revoke` : ""
                                  }.`,
                                  confirmLabel: "Cabut VVIP",
                                  variant: "danger",
                                  onConfirm: async () => {
                                    await mutate(`vip:${d.hwid}`, "VVIP Dicabut", "admin_revoke_device_vip", {
                                      hwid: d.hwid,
                                      vipCode: d.vip_code,
                                    });
                                  },
                                })
                              }
                            >
                              Cabut VVIP
                            </Btn>
                          )}
                          <Btn
                            size="sm"
                            disabled={rowBusy}
                            onClick={() => setVipDialog({ hwid: d.hwid, preset: "30", custom: "" })}
                          >
                            Atur Durasi VVIP
                          </Btn>
                          <Btn
                            size="sm"
                            disabled={rowBusy}
                            onClick={() =>
                              void mutate(`quota:${d.hwid}`, "Kuota Direset", "admin_reset_vip_quota", {
                                hwid: d.hwid,
                              })
                            }
                          >
                            Reset Kuota
                          </Btn>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Edit Label Shopee */}
      <Modal
        open={labelDialog !== null}
        title="Edit Label Shopee"
        subtitle={labelDialog?.hwid}
        onClose={() => setLabelDialog(null)}
      >
        <FieldLabel>Label / Catatan Admin</FieldLabel>
        <input
          className={inputClass}
          autoFocus
          placeholder="contoh: Pesanan #2412XXXX — username pembeli"
          value={labelDialog?.value ?? ""}
          onChange={(e) => setLabelDialog((s) => (s ? { ...s, value: e.target.value } : s))}
        />
        <p className="mt-2 text-[11.5px] text-white/45">Kosongkan untuk menghapus label.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Btn onClick={() => setLabelDialog(null)}>Batal</Btn>
          <Btn
            variant="primary"
            disabled={busy !== null}
            onClick={async () => {
              if (!labelDialog) return;
              const ok = await mutate(`note:${labelDialog.hwid}`, "Label Disimpan", "admin_update_device_note", {
                hwid: labelDialog.hwid,
                adminNote: labelDialog.value,
              });
              if (ok) setLabelDialog(null);
            }}
          >
            Simpan Label
          </Btn>
        </div>
      </Modal>

      {/* Ban per-row */}
      <Modal
        open={banDialog !== null}
        title="Ban Perangkat"
        subtitle={banDialog?.hwid}
        onClose={() => setBanDialog(null)}
        maxWidth={540}
      >
        <FieldLabel>Durasi Ban</FieldLabel>
        <DurationPicker
          options={BAN_HOUR_OPTIONS}
          value={banDialog?.preset ?? "1d"}
          custom={banDialog?.custom ?? ""}
          unitLabel="Jam"
          onChange={(k) => setBanDialog((s) => (s ? { ...s, preset: k } : s))}
          onCustomChange={(v) => setBanDialog((s) => (s ? { ...s, custom: v } : s))}
        />
        <div className="mt-3">
          <FieldLabel hint="(opsional)">Alasan Ban</FieldLabel>
          <input
            className={inputClass}
            value={banDialog?.reason ?? ""}
            placeholder="Perangkat dibatasi oleh Admin JGS."
            onChange={(e) => setBanDialog((s) => (s ? { ...s, reason: e.target.value } : s))}
          />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Btn onClick={() => setBanDialog(null)}>Batal</Btn>
          <Btn
            variant="danger"
            disabled={busy !== null}
            onClick={async () => {
              if (!banDialog) return;
              const dur = resolveDuration(BAN_HOUR_OPTIONS, banDialog.preset, banDialog.custom, "jam");
              if (!dur.ok) {
                onToast("warning", "Durasi Tidak Valid", dur.error);
                return;
              }
              const ok = await mutate(`ban:${banDialog.hwid}`, "HWID Dibanned", "admin_ban_hwid", {
                hwid: banDialog.hwid,
                durationHours: dur.value,
                reason: banDialog.reason.trim(),
              });
              if (ok) setBanDialog(null);
            }}
          >
            Ban HWID
          </Btn>
        </div>
      </Modal>

      {/* Atur Durasi VVIP */}
      <Modal
        open={vipDialog !== null}
        title="Atur Durasi VVIP"
        subtitle={vipDialog?.hwid}
        onClose={() => setVipDialog(null)}
        maxWidth={540}
      >
        <p className="mb-3 text-[12px] text-white/60">
          Perangkat akan diaktifkan sebagai JGS VVIP dengan durasi baru, dihitung mulai sekarang.
        </p>
        <DurationPicker
          options={VVIP_DAY_OPTIONS}
          value={vipDialog?.preset ?? "30"}
          custom={vipDialog?.custom ?? ""}
          unitLabel="Hari"
          onChange={(k) => setVipDialog((s) => (s ? { ...s, preset: k } : s))}
          onCustomChange={(v) => setVipDialog((s) => (s ? { ...s, custom: v } : s))}
        />
        <div className="mt-5 flex justify-end gap-2">
          <Btn onClick={() => setVipDialog(null)}>Batal</Btn>
          <Btn
            variant="primary"
            disabled={busy !== null}
            onClick={async () => {
              if (!vipDialog) return;
              const dur = resolveDuration(VVIP_DAY_OPTIONS, vipDialog.preset, vipDialog.custom, "hari");
              if (!dur.ok) {
                onToast("warning", "Durasi Tidak Valid", dur.error);
                return;
              }
              const ok = await mutate(`vipdur:${vipDialog.hwid}`, "Durasi VVIP Diatur", "admin_set_vip_duration", {
                hwid: vipDialog.hwid,
                durationDays: dur.value,
              });
              if (ok) setVipDialog(null);
            }}
          >
            Simpan Durasi
          </Btn>
        </div>
      </Modal>

      <ConfirmModal state={confirm} onClose={() => setConfirm(null)} />

      {/* Riwayat Perangkat Drawer */}
      <ShellPortal>
        <AnimatePresence>
          {drawerHwid && (
            <motion.div
              className="fixed inset-0 z-[85] flex justify-end bg-black/40"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onMouseDown={() => setDrawerHwid(null)}
            >
              <motion.aside
                className="liquid-modal liquid-scroll m-3 flex h-[calc(100%-24px)] w-[420px] max-w-[92vw] flex-col overflow-y-auto rounded-[22px] p-5 text-[#F5F7FA]"
                initial={{ x: 40, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: 40, opacity: 0 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-[16px] font-semibold text-white">Riwayat Perangkat</h3>
                    <p className="mt-0.5 truncate text-[12px] text-white/60">
                      {drawerDevice?.admin_note || drawerDevice?.device_label || "Tanpa label"}
                    </p>
                  </div>
                  <Btn size="sm" onClick={() => setDrawerHwid(null)}>
                    Tutup
                  </Btn>
                </div>
                <div className="mt-3 rounded-[12px] bg-black/25 p-3 text-[11.5px] leading-relaxed text-white/65">
                  <div className="selectable break-all font-mono text-white/80">{drawerHwid}</div>
                  {drawerDevice && (
                    <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
                      <span>Pertama terlihat</span>
                      <span className="text-right">{fmtWib(drawerDevice.first_seen_at)}</span>
                      <span>Terakhir online</span>
                      <span className="text-right">{fmtWib(drawerDevice.last_seen_at)}</span>
                      <span>Kode VVIP</span>
                      <span className="truncate text-right font-mono">{drawerDevice.vip_code || "—"}</span>
                      <span>Alasan ban</span>
                      <span className="truncate text-right">{drawerDevice.ban_reason || "—"}</span>
                    </div>
                  )}
                </div>
                <h4 className="mb-2 mt-4 text-[12px] font-semibold uppercase tracking-wide text-white/50">
                  game_add_logs ({drawerLogs.length})
                </h4>
                {drawerLogs.length === 0 ? (
                  <EmptyState>Belum ada riwayat di 200 log terbaru.</EmptyState>
                ) : (
                  <ul className="space-y-2">
                    {drawerLogs.map((l) => (
                      <li key={l.id} className="liquid-card rounded-[14px] p-3">
                        <div className="flex items-start justify-between gap-2">
                          <span className="min-w-0 truncate text-[13px] font-medium text-white">
                            {l.game_name || `AppID ${l.app_id}`}
                          </span>
                          <Badge tone={l.action_type.toLowerCase().includes("vip") ? "gold" : "blue"}>
                            {l.action_type || "add"}
                          </Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-white/50">
                          <span>AppID {l.app_id}</span>
                          {l.redeem_code && <span className="font-mono">{l.redeem_code}</span>}
                          {l.app_version && <span>v{l.app_version}</span>}
                        </div>
                        <div className="mt-1 text-[11px] text-white/40">{fmtWib(l.created_at)}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>
      </ShellPortal>
    </div>
  );
};

// ── Tab 3: Pengumuman Global ─────────────────────────────────────────────────

const AnnouncementsTab: React.FC<{ onToast: ToastFn }> = ({ onToast }) => {
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [level, setLevel] = useState("info");
  const [target, setTarget] = useState("all");
  const [durPreset, setDurPreset] = useState("1d");
  const [durCustom, setDurCustom] = useState("");
  const [actionLabel, setActionLabel] = useState("");
  const [actionUrl, setActionUrl] = useState("");
  const [sending, setSending] = useState(false);

  const [items, setItems] = useState<AdminAnnouncementRow[]>([]);
  const [activeOverride, setActiveOverride] = useState<Record<number, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await adminCall<AdminAnnouncementRow[]>("admin_list_announcements"));
      setActiveOverride({});
    } catch (e) {
      onToast("error", "Gagal Memuat Pengumuman", errText(e));
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const isActive = (a: AdminAnnouncementRow) => activeOverride[a.id] ?? a.is_active !== false;

  const handleSend = async () => {
    if (!title.trim() || !message.trim()) {
      onToast("warning", "Form Belum Lengkap", "Judul dan Isi Pesan wajib diisi.");
      return;
    }
    const url = actionUrl.trim();
    if (url && !url.toLowerCase().startsWith("https://")) {
      onToast("warning", "URL Tidak Valid", "URL tombol harus diawali dengan https://");
      return;
    }
    const dur = resolveDuration(ANNOUNCEMENT_HOUR_OPTIONS, durPreset, durCustom, "jam");
    if (!dur.ok) {
      onToast("warning", "Durasi Tidak Valid", dur.error);
      return;
    }
    setSending(true);
    try {
      await adminCall<AdminAnnouncementRow>("admin_create_announcement", {
        request: {
          title: title.trim(),
          message: message.trim(),
          level,
          target_audience: target,
          action_label: actionLabel.trim() || null,
          action_url: url || null,
          duration_hours: dur.value,
        },
      });
      onToast("success", "Pengumuman Terkirim", "Pengumuman global berhasil ditayangkan.");
      setTitle("");
      setMessage("");
      setActionLabel("");
      setActionUrl("");
      await load();
    } catch (e) {
      onToast("error", "Gagal Mengirim", errText(e));
    } finally {
      setSending(false);
    }
  };

  const toggle = async (a: AdminAnnouncementRow) => {
    const next = !isActive(a);
    setBusyId(a.id);
    try {
      const out = await adminCall<AdminMutationOutcome>("admin_toggle_announcement", {
        id: a.id,
        isActive: next,
      });
      setActiveOverride((m) => ({ ...m, [a.id]: next }));
      onToast("success", next ? "Diaktifkan" : "Dimatikan", out.message);
    } catch (e) {
      onToast("error", "Aksi Gagal", errText(e));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (a: AdminAnnouncementRow) => {
    setBusyId(a.id);
    try {
      const out = await adminCall<AdminMutationOutcome>("admin_delete_announcement", { id: a.id });
      onToast("success", "Pengumuman Dihapus", out.message);
      await load();
    } catch (e) {
      onToast("error", "Gagal Menghapus", errText(e));
    } finally {
      setBusyId(null);
    }
  };

  const levelTone = (lvl?: string | null): BadgeTone =>
    lvl === "critical" ? "red" : lvl === "warning" ? "orange" : "blue";
  const levelLabel = (lvl?: string | null) =>
    ANNOUNCEMENT_LEVELS.find((l) => l.key === lvl)?.label ?? lvl ?? "Info";
  const targetLabel = (t?: string | null) =>
    ANNOUNCEMENT_TARGETS.find((x) => x.key === t)?.label ?? t ?? "Semua Pengguna";

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
      <GlassCard>
        <SectionTitle title="Tulis Pengumuman" subtitle="Ditayangkan sebagai modal di aplikasi customer." />
        <div className="space-y-3">
          <div>
            <FieldLabel>Judul</FieldLabel>
            <input
              className={inputClass}
              placeholder="contoh: Promo Akhir Tahun JGS VVIP!"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel>Isi Pesan</FieldLabel>
            <textarea
              className={`${inputClass} min-h-[110px] resize-y`}
              placeholder="Tulis isi pengumuman…"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel>Tipe</FieldLabel>
              <PillGroup options={ANNOUNCEMENT_LEVELS} value={level} onChange={setLevel} />
            </div>
            <div>
              <FieldLabel>Target</FieldLabel>
              <PillGroup options={ANNOUNCEMENT_TARGETS} value={target} onChange={setTarget} />
            </div>
          </div>
          <div>
            <FieldLabel>Durasi Tayang</FieldLabel>
            <DurationPicker
              options={ANNOUNCEMENT_HOUR_OPTIONS}
              value={durPreset}
              custom={durCustom}
              unitLabel="Jam"
              onChange={setDurPreset}
              onCustomChange={setDurCustom}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel hint="(opsional)">Label Tombol</FieldLabel>
              <input
                className={inputClass}
                placeholder="contoh: Beli Sekarang"
                value={actionLabel}
                onChange={(e) => setActionLabel(e.target.value)}
              />
            </div>
            <div>
              <FieldLabel hint="(opsional, https://)">URL Tombol</FieldLabel>
              <input
                className={inputClass}
                placeholder="https://…"
                value={actionUrl}
                onChange={(e) => setActionUrl(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Btn
              variant="shopee"
              onClick={() => {
                setActionLabel(SHOPEE_JGS_LABEL);
                setActionUrl(SHOPEE_JGS_URL);
              }}
            >
              Isi Link Shopee JGS
            </Btn>
            <Btn variant="primary" disabled={sending} onClick={() => void handleSend()}>
              {sending ? "Mengirim…" : "Tayangkan Pengumuman"}
            </Btn>
          </div>
        </div>
      </GlassCard>

      <GlassCard>
        <SectionTitle
          title={`Riwayat Pengumuman (${items.length})`}
          subtitle="50 pengumuman terbaru."
          right={
            <Btn size="sm" onClick={() => void load()} disabled={loading}>
              {loading ? "Memuat…" : "Muat Ulang"}
            </Btn>
          }
        />
        {items.length === 0 ? (
          <EmptyState>{loading ? "Memuat pengumuman…" : "Belum ada pengumuman."}</EmptyState>
        ) : (
          <ul className="liquid-scroll max-h-[620px] space-y-2 overflow-y-auto pr-1">
            {items.map((a) => {
              const active = isActive(a);
              const expMs = parseMs(a.expires_at);
              const expired = expMs !== null && expMs <= Date.now();
              return (
                <li key={a.id} className="rounded-[14px] bg-black/20 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-semibold text-white">{a.title}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <Badge tone={levelTone(a.level)}>{levelLabel(a.level)}</Badge>
                        <Badge tone="gray">{targetLabel(a.target_audience)}</Badge>
                        {expired ? (
                          <Badge tone="gray">Kedaluwarsa</Badge>
                        ) : active ? (
                          <Badge tone="green">Aktif</Badge>
                        ) : (
                          <Badge tone="gray">Nonaktif</Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <Btn
                        size="sm"
                        variant={active ? "warning" : "success"}
                        disabled={busyId === a.id}
                        onClick={() => void toggle(a)}
                      >
                        {active ? "Matikan" : "Aktifkan"}
                      </Btn>
                      <Btn
                        size="sm"
                        variant="danger"
                        disabled={busyId === a.id}
                        onClick={() =>
                          setConfirm({
                            title: "Hapus Pengumuman?",
                            message: `Pengumuman "${a.title}" akan dihapus permanen.`,
                            confirmLabel: "Hapus",
                            variant: "danger",
                            onConfirm: () => remove(a),
                          })
                        }
                      >
                        Hapus
                      </Btn>
                    </div>
                  </div>
                  <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-[12px] text-white/65">{a.message}</p>
                  {a.action_url && (
                    <div className="mt-1 truncate text-[11px] text-[#7cc0ff]">
                      {a.action_label || "Tombol"} → {a.action_url}
                    </div>
                  )}
                  <div className="mt-1 text-[11px] text-white/40">
                    Dibuat {fmtWib(a.created_at)} ·{" "}
                    {a.expires_at ? `Berakhir ${fmtWib(a.expires_at)}` : "Sampai dimatikan"}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </GlassCard>

      <ConfirmModal state={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
};

// ── Tab 4: Update Aplikasi ───────────────────────────────────────────────────

const UpdatesTab: React.FC<{ onToast: ToastFn }> = ({ onToast }) => {
  const [version, setVersion] = useState("");
  const [downloadUrl, setDownloadUrl] = useState("");
  const [changelog, setChangelog] = useState("");
  const [mandatory, setMandatory] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const [data, setData] = useState<AdminAppVersionsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await adminCall<AdminAppVersionsResponse>("admin_get_active_version"));
    } catch (e) {
      onToast("error", "Gagal Memuat Versi", errText(e));
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = data?.versions.find((v) => v.is_active) ?? null;
  const history = (data?.versions ?? []).filter((v) => !v.is_active);

  const handlePublish = async () => {
    if (!version.trim()) {
      onToast("warning", "Versi Kosong", "Isi Versi Terbaru (contoh: 2.1.0).");
      return;
    }
    if (!downloadUrl.trim().toLowerCase().startsWith("https://")) {
      onToast("warning", "Link Tidak Valid", "Link Download harus diawali dengan https://");
      return;
    }
    setPublishing(true);
    try {
      const out = await adminCall<AdminMutationOutcome>("admin_publish_version", {
        request: {
          version: version.trim(),
          download_url: downloadUrl.trim(),
          changelog: changelog.trim(),
          is_mandatory: mandatory,
        },
      });
      onToast("success", "Update Dipublikasikan", out.message);
      setVersion("");
      setDownloadUrl("");
      setChangelog("");
      setMandatory(false);
      await load();
    } catch (e) {
      onToast("error", "Gagal Mempublikasikan", errText(e));
    } finally {
      setPublishing(false);
    }
  };

  const handleDisable = async () => {
    try {
      const out = await adminCall<AdminMutationOutcome>("admin_disable_active_version");
      onToast("success", "Notifikasi Update Dinonaktifkan", out.message);
      await load();
    } catch (e) {
      onToast("error", "Aksi Gagal", errText(e));
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
      <GlassCard>
        <SectionTitle
          title="Publikasikan Update"
          subtitle="Versi lama otomatis dinonaktifkan saat versi baru dipublikasikan."
        />
        {data && !data.table_ready && (
          <div className="mb-3 rounded-[12px] bg-[#ff9f0a]/15 p-3 text-[12px] text-[#ffc66b]">{data.note}</div>
        )}
        <div className="space-y-3">
          <div>
            <FieldLabel>Versi Terbaru</FieldLabel>
            <input
              className={inputClass}
              placeholder="contoh: 2.1.0"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel>Link Download</FieldLabel>
            <input
              className={inputClass}
              placeholder="https://…/ProjectBUnlocker-win-x64.zip"
              value={downloadUrl}
              onChange={(e) => setDownloadUrl(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel>Catatan Pembaruan</FieldLabel>
            <textarea
              className={`${inputClass} min-h-[120px] resize-y`}
              placeholder={"- Perbaikan bug\n- Fitur baru…"}
              value={changelog}
              onChange={(e) => setChangelog(e.target.value)}
            />
          </div>
          <Toggle checked={mandatory} onChange={setMandatory} label="Wajib Update" />
          <div className="pt-1">
            <Btn
              variant="primary"
              disabled={publishing || (data !== null && !data.table_ready)}
              onClick={() => void handlePublish()}
            >
              {publishing ? "Mempublikasikan…" : "Publikasikan Update"}
            </Btn>
          </div>
        </div>
      </GlassCard>

      <div className="space-y-4">
        <GlassCard>
          <SectionTitle
            title="Update Aktif"
            right={
              <Btn size="sm" onClick={() => void load()} disabled={loading}>
                {loading ? "Memuat…" : "Muat Ulang"}
              </Btn>
            }
          />
          {active ? (
            <div className="rounded-[16px] bg-black/20 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[22px] font-semibold text-white">v{active.version}</span>
                {active.is_mandatory ? <Badge tone="red">Wajib Update</Badge> : <Badge tone="blue">Opsional</Badge>}
                <Badge tone="green">Aktif</Badge>
              </div>
              {active.download_url && (
                <div className="selectable mt-2 break-all text-[12px] text-[#7cc0ff]">{active.download_url}</div>
              )}
              {active.changelog && (
                <pre className="selectable mt-3 whitespace-pre-wrap font-sans text-[12.5px] leading-relaxed text-white/70">
                  {active.changelog}
                </pre>
              )}
              <div className="mt-2 text-[11px] text-white/40">Dipublikasikan {fmtWib(active.created_at)}</div>
              <div className="mt-4">
                <Btn
                  variant="danger"
                  onClick={() =>
                    setConfirm({
                      title: "Nonaktifkan Notifikasi Update?",
                      message: `Pengguna tidak akan lagi menerima notifikasi update v${active.version}.`,
                      confirmLabel: "Nonaktifkan",
                      variant: "danger",
                      onConfirm: handleDisable,
                    })
                  }
                >
                  Nonaktifkan Notifikasi Update
                </Btn>
              </div>
            </div>
          ) : (
            <EmptyState>{loading ? "Memuat…" : "Tidak ada notifikasi update yang sedang aktif."}</EmptyState>
          )}
        </GlassCard>

        {history.length > 0 && (
          <GlassCard>
            <SectionTitle title="Riwayat Versi" />
            <ul className="space-y-1.5">
              {history.map((v) => (
                <li
                  key={`${v.id ?? v.version}-${v.created_at ?? ""}`}
                  className="flex items-center justify-between gap-2 rounded-[12px] bg-black/15 px-3 py-2 text-[12px]"
                >
                  <span className="font-medium text-white/80">v{v.version}</span>
                  <span className="text-white/40">{fmtWib(v.created_at)}</span>
                </li>
              ))}
            </ul>
          </GlassCard>
        )}
      </div>

      <ConfirmModal state={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
};

// ── Root Admin Panel ─────────────────────────────────────────────────────────

export const ADMIN_TABS: Array<{ key: AdminTabId; label: string }> = [
  { key: "codes", label: "Kode Redeem" },
  { key: "devices", label: "Perangkat & HWID" },
  { key: "announcements", label: "Pengumuman" },
  { key: "updates", label: "Update Aplikasi" },
];

export interface AdminPanelProps {
  onToast: ToastFn;
  activeTab?: AdminTabId;
  onTabChange?: (tab: AdminTabId) => void;
  hideHeader?: boolean;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  onToast,
  activeTab,
  onTabChange,
  hideHeader = false,
}) => {
  const [internalTab, setInternalTab] = useState<AdminTabId>("codes");
  const tab = activeTab ?? internalTab;
  const setTab = (next: AdminTabId) => {
    if (onTabChange) {
      onTabChange(next);
    } else {
      setInternalTab(next);
    }
  };

  return (
    <div className="space-y-4 pb-4">
      {!hideHeader && (
        <div className="liquid-chrome liquid-chrome-refract relative rounded-[22px] p-5">
          <div className="relative z-[1] flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[19px] font-semibold text-white">Panel Admin JGS</h2>
                <Badge tone="red">ADMIN BUILD</Badge>
              </div>
              <p className="mt-0.5 text-[12.5px] text-white/55">
                Kelola kode voucher, perangkat, pengumuman, dan update langsung ke Supabase.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5 rounded-full bg-black/20 p-1">
              {ADMIN_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  className={`gel-interactive rounded-full px-4 py-1.5 text-[12.5px] font-semibold transition-colors ${
                    tab === t.key ? "liquid-nav-active-pill text-white" : "text-white/60 hover:text-white"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {!isTauriRuntime() && (
        <div className="rounded-[14px] bg-[#ff9f0a]/15 p-3 text-[12.5px] text-[#ffc66b]">
          Mode pratinjau browser: perintah Admin hanya berjalan di aplikasi desktop Admin Build.
        </div>
      )}

      <AnimatePresence mode="wait">
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          {tab === "codes" && <VoucherTab onToast={onToast} />}
          {tab === "devices" && <DevicesTab onToast={onToast} />}
          {tab === "announcements" && <AnnouncementsTab onToast={onToast} />}
          {tab === "updates" && <UpdatesTab onToast={onToast} />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

export default AdminPanel;
