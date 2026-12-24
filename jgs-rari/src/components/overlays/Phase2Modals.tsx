import React from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Crown,
  Gift,
  ShoppingBag,
  Star,
} from "lucide-react";
import { openExternalUrl, SHOPEE_JGS_URL } from "../../lib/tauriApi";
import { formatResetHoursMinutes } from "../../lib/formatters";
import type { DailyLimitModalData } from "../../types/app";

// ── 1. 5-Star Review Bonus Modal (STRICTLY Non-VVIP Regular Codes Only) ──────

interface FiveStarBonusModalProps {
  gameName?: string | null;
  onContinueInstall: () => void;
}

export const FiveStarBonusModal: React.FC<FiveStarBonusModalProps> = ({
  gameName,
  onContinueInstall,
}) => {
  const handleRateShopee = async () => {
    try {
      await openExternalUrl(SHOPEE_JGS_URL);
    } catch {
      // Ignore
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[76] flex items-center justify-center bg-black/62 p-6 backdrop-blur-md"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 8 }}
        transition={{ type: "spring", stiffness: 380, damping: 28 }}
        className="liquid-modal liquid-chrome-refract w-full max-w-[520px] rounded-[28px] p-6 ring-1 ring-inset ring-amber-300/40"
      >
        <div className="relative z-10">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[18px] bg-gradient-to-br from-amber-300/35 to-orange-500/35 text-[#FFD680] ring-1 ring-inset ring-amber-300/50 shadow-lg shadow-amber-950/40">
              <Gift className="h-6 w-6" />
            </div>
            <div>
              <div className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#FFD680]">
                {[0, 1, 2, 3, 4].map((i) => (
                  <Star
                    key={i}
                    className="h-3.5 w-3.5 fill-[#FFD680] text-[#FFD680]"
                  />
                ))}
                <span className="ml-1">Promo Ulasan Pembeli JGS</span>
              </div>
              <h3 className="mt-0.5 text-[19px] font-semibold tracking-[-0.02em] text-white">
                Kode Berhasil Diaktifkan! Mau Bonus 1 Game Gratis?
              </h3>
            </div>
          </div>

          {gameName && (
            <div className="mt-3.5 rounded-[14px] bg-emerald-500/14 px-3.5 py-2 text-[12.5px] font-medium text-emerald-200 ring-1 ring-inset ring-emerald-300/28">
              Game terbuka: <strong>{gameName}</strong>
            </div>
          )}

          <p className="mt-4 text-[13.5px] leading-relaxed text-white/88">
            Terima kasih sudah belanja di Joshua Gaming Shop (JGS)! Berikan{" "}
            <strong className="text-[#FFD680]">rating Bintang 5 (★★★★★)</strong>{" "}
            dan <strong className="text-white">ulasan positif</strong> di
            pesanan Shopee kamu untuk mendapatkan{" "}
            <strong className="text-[#FFD680]">BONUS 1 Game Gratis</strong>{" "}
            setiap kali redeem 1 kode.
          </p>

          <div className="mt-4 rounded-[18px] bg-amber-400/12 p-4 ring-1 ring-inset ring-amber-300/30">
            <p className="text-[12.5px] leading-relaxed text-amber-50/92">
              <strong className="text-[#FFD680]">Catatan:</strong> Kode bonus
              tidak otomatis masuk di aplikasi. Setelah selesai memberi rating &
              ulasan, kirim screenshot ulasan ke chat Shopee JGS agar admin
              kirimkan kode bonus barunya.
            </p>
          </div>

          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => void handleRateShopee()}
              className="liquid-btn-shopee gel-interactive inline-flex items-center justify-center gap-2 rounded-[16px] px-4 py-2.5 text-[13px] font-semibold"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>Beri Rating 5★ di Shopee JGS</span>
            </button>

            <button
              type="button"
              onClick={onContinueInstall}
              className="liquid-btn-primary gel-interactive inline-flex items-center justify-center gap-2 rounded-[16px] px-5 py-2.5 text-[13px] font-semibold"
            >
              <span>Lanjut Pasang Game</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

// ── 2. VVIP Welcome & DRM Disclaimer Modal (On VVIP Code Activation) ─────────

interface VvipWelcomeModalProps {
  onAcknowledge: () => void;
}

export const VvipWelcomeModal: React.FC<VvipWelcomeModalProps> = ({
  onAcknowledge,
}) => {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[78] flex items-center justify-center bg-[#090704]/72 p-6 backdrop-blur-lg"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.93, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 8 }}
        transition={{ type: "spring", stiffness: 360, damping: 27 }}
        className="liquid-chrome-refract relative w-full max-w-[540px] overflow-hidden rounded-[28px] p-6 ring-1 ring-inset ring-[#FFD680]/50 shadow-2xl shadow-amber-950/60"
        style={{
          background:
            "linear-gradient(155deg, rgba(255, 220, 138, 0.16) 0%, rgba(30, 22, 12, 0.88) 46%, rgba(14, 10, 7, 0.95) 100%)",
          backdropFilter: "blur(34px) saturate(200%)",
        }}
      >
        <div className="relative z-10">
          <div className="flex items-center gap-3.5">
            <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-[18px] bg-gradient-to-br from-[#FFE6A3] via-[#E59E24] to-[#8F5306] p-3 text-[#1A1205] shadow-lg shadow-amber-500/35">
              <Crown className="h-6 w-6" />
            </div>
            <div>
              <span className="inline-flex items-center rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#FFD680] ring-1 ring-inset ring-[#FFD680]/40">
                Keanggotaan Premium Aktif
              </span>
              <h3 className="mt-1 text-[22px] font-semibold tracking-[-0.02em] text-[#FFF6DF]">
                Selamat Datang di JGS VVIP!
              </h3>
            </div>
          </div>

          <p className="mt-4 text-[14px] leading-relaxed text-amber-50/90">
            Status <strong className="text-[#FFD680]">JGS VVIP</strong> berhasil
            diaktifkan! Tema premium, akses unlock, dan tab Plugin kini sudah
            terbuka. Batas pemasangan VVIP adalah{" "}
            <strong className="text-[#FFD680]">25 game/hari</strong> (reset
            otomatis pukul 00:00 WIB).
          </p>

          <div className="mt-4 flex items-start gap-3 rounded-[18px] bg-amber-500/14 p-4 ring-1 ring-inset ring-amber-300/38">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#FFD680]" />
            <p className="text-[13px] leading-relaxed text-amber-50/92">
              <strong className="text-[#FFD680]">Catatan Penting VVIP:</strong>{" "}
              Tidak semua game langsung bisa dimainkan, terutama{" "}
              <strong className="text-white">
                game-game baru yang memakai proteksi DRM ketat (seperti Denuvo)
              </strong>
              . Untuk game tersebut, silakan tunggu sampai fix-nya tersedia di
              tab <strong className="text-[#FFD680]">Perbaikan (Fixes)</strong>.
            </p>
          </div>

          <div className="mt-6 flex justify-end">
            <button
              type="button"
              onClick={onAcknowledge}
              className="gel-interactive inline-flex items-center gap-2 rounded-[16px] bg-gradient-to-br from-[#FFE094] via-[#E5A024] to-[#B46B0E] px-6 py-3 text-[13.5px] font-bold text-[#1A1205] shadow-lg shadow-amber-500/30"
            >
              <Crown className="h-4 w-4" />
              <span>Mengerti, Mulai Gunakan VVIP</span>
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

// ── 3. VVIP Daily Limit Reached Modal (25/25) ────────────────────────────────

interface VvipDailyLimitModalProps {
  data: DailyLimitModalData;
  liveResetInSecs: number;
  onClose: () => void;
}

export const VvipDailyLimitModal: React.FC<VvipDailyLimitModalProps> = ({
  data,
  liveResetInSecs,
  onClose,
}) => {
  const effectiveReset =
    liveResetInSecs > 0 ? liveResetInSecs : data.reset_in_seconds;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[77] flex items-center justify-center bg-black/62 p-6 backdrop-blur-md"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 8 }}
        transition={{ type: "spring", stiffness: 380, damping: 28 }}
        className="liquid-modal liquid-chrome-refract w-full max-w-[470px] rounded-[28px] p-6 text-center ring-1 ring-inset ring-amber-300/42"
      >
        <div className="relative z-10">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-[20px] bg-amber-400/20 text-[#FFD680] ring-1 ring-inset ring-amber-300/45">
            <Clock className="h-7 w-7" />
          </div>

          <h3 className="mt-4 text-[19px] font-semibold tracking-[-0.02em] text-white">
            Kuota VVIP Hari Ini Sudah Habis ({data.used}/{data.limit})
          </h3>

          <p className="mt-2 text-[13.5px] leading-relaxed text-white/75">
            Anda sudah memasang batas maksimal harian VVIP hari ini. Game yang
            sudah pernah Anda pasang hari ini tetap dapat dipasang ulang tanpa
            mengurangi kuota.
          </p>

          <div className="mt-4 rounded-[18px] bg-black/40 p-4 ring-1 ring-inset ring-amber-300/25">
            <div className="text-[11.5px] font-medium text-amber-200/75">
              Kuota akan reset otomatis pada pukul 00:00 WIB dalam:
            </div>
            <div className="mt-1.5 text-[22px] font-semibold text-[#FFD680] tabular-nums">
              {formatResetHoursMinutes(effectiveReset)}
            </div>
          </div>

          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={onClose}
              className="liquid-btn-primary gel-interactive rounded-[16px] px-6 py-2.5 text-[13.5px] font-semibold"
            >
              Mengerti
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
