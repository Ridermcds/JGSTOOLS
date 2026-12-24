import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  Check,
  Clock,
  Copy,
  RefreshCw,
  ShieldBan,
  ShoppingBag,
} from "lucide-react";
import { copyText, openExternalUrl, SHOPEE_JGS_URL } from "../../lib/tauriApi";
import { formatBanCountdown } from "../../lib/formatters";
import type { ClientStatusSnapshot } from "../../types/app";

interface BanLockOverlayProps {
  snapshot: ClientStatusSnapshot;
  liveBanRemainingSecs: number;
  isChecking: boolean;
  onRecheck: () => void;
}

export const BanLockOverlay: React.FC<BanLockOverlayProps> = ({
  snapshot,
  liveBanRemainingSecs,
  isChecking,
  onRecheck,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyHwid = async () => {
    try {
      await copyText(snapshot.hwid);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure silently
    }
  };

  const handleContactShopee = async () => {
    try {
      await openExternalUrl(SHOPEE_JGS_URL);
    } catch {
      // Ignore
    }
  };

  const isPermanent = snapshot.status.is_permanent_ban;
  const reason =
    snapshot.status.ban_reason?.trim() ||
    "Perangkat ini sedang dibatasi oleh Admin Project B Unlocker.";

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-[#07080d]/88 p-6 backdrop-blur-2xl"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 360, damping: 28 }}
        className="liquid-modal liquid-chrome-refract w-full max-w-[540px] rounded-[28px] p-7 text-center ring-1 ring-inset ring-rose-400/35"
      >
        <div className="relative z-10">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-[22px] bg-gradient-to-br from-rose-500/30 to-red-700/30 ring-1 ring-inset ring-rose-300/45 shadow-lg shadow-rose-950/50">
            <ShieldBan className="h-8 w-8 text-rose-300" />
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-rose-200 ring-1 ring-inset ring-rose-300/30">
            Akses Perangkat Terkunci
          </span>

          <h2 className="mt-3 text-[23px] font-semibold tracking-[-0.02em] text-white">
            {isPermanent ? "Kunci Permanen" : "Perangkat Dibatasi Sementara"}
          </h2>

          {/* Live Server-Synced Monotonic Countdown */}
          <div className="mt-4 rounded-[20px] bg-black/40 p-4 ring-1 ring-inset ring-white/12">
            <div className="flex items-center justify-center gap-2 text-[12px] font-medium text-white/60">
              <Clock className="h-3.5 w-3.5 text-rose-300" />
              <span>
                {isPermanent
                  ? "Status Durasi Kunci"
                  : "Sisa Waktu Buka Kunci (Sinkron Server)"}
              </span>
            </div>
            <div className="mt-1.5 text-[20px] font-semibold tracking-tight text-rose-200 tabular-nums">
              {isPermanent
                ? "Kunci Permanen"
                : formatBanCountdown(liveBanRemainingSecs)}
            </div>
          </div>

          {/* Ban Reason */}
          <div className="mt-4 rounded-[18px] bg-rose-500/10 p-3.5 text-left ring-1 ring-inset ring-rose-300/20">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-200/80">
              Alasan Pembatasan
            </div>
            <p className="mt-1 text-[13.5px] leading-relaxed text-white/90">
              {reason}
            </p>
          </div>

          {/* Copyable HWID */}
          <div className="mt-4 rounded-[18px] bg-white/[0.04] p-3 text-left ring-1 ring-inset ring-white/10">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-white/55">
                HWID Perangkat Anda (Kirim ke Admin jika banding)
              </span>
              <button
                type="button"
                onClick={() => void handleCopyHwid()}
                className="gel-interactive inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/90 hover:bg-white/18"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-300" />
                    <span>Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Salin HWID</span>
                  </>
                )}
              </button>
            </div>
            <code className="selectable mt-1.5 block break-all font-mono text-[11.5px] text-white/80">
              {snapshot.hwid}
            </code>
          </div>

          {/* Actions */}
          <div className="mt-6 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onRecheck}
              disabled={isChecking}
              className="liquid-pill gel-interactive flex items-center justify-center gap-2 rounded-[16px] px-4 py-3 text-[13.5px] font-semibold text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${isChecking ? "animate-spin" : ""}`}
              />
              <span>{isChecking ? "Memeriksa…" : "Cek Status Ulang"}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleContactShopee()}
              className="liquid-btn-shopee gel-interactive flex items-center justify-center gap-2 rounded-[16px] px-4 py-3 text-[13.5px] font-semibold"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>Hubungi Shopee JGS</span>
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
