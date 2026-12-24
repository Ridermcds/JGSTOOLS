import React from "react";
import { motion } from "framer-motion";
import { ArrowDownToLine, ShieldAlert, ShoppingBag, Sparkles } from "lucide-react";
import { openExternalUrl, SHOPEE_JGS_URL } from "../../lib/tauriApi";
import type { UpdateCheckResult } from "../../types/app";

interface UpdateModalProps {
  update: UpdateCheckResult;
  onDismissOptional: () => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  update,
  onDismissOptional,
}) => {
  const isMandatory = update.is_mandatory;

  const handleDownload = async () => {
    const target = update.download_url?.trim() || SHOPEE_JGS_URL;
    try {
      await openExternalUrl(target);
    } catch {
      // Ignore
    }
  };

  const handleShopee = async () => {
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
      className={`fixed inset-0 flex items-center justify-center p-6 ${
        isMandatory
          ? "z-[85] bg-[#070910]/86 backdrop-blur-2xl"
          : "z-[75] bg-black/55 backdrop-blur-md"
      }`}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 8 }}
        transition={{ type: "spring", stiffness: 370, damping: 28 }}
        className={`liquid-modal liquid-chrome-refract w-full max-w-[500px] rounded-[28px] p-6 ring-1 ring-inset ${
          isMandatory ? "ring-amber-300/45" : "ring-sky-300/35"
        }`}
      >
        <div className="relative z-10">
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-[18px] bg-gradient-to-br ring-1 ring-inset ${
                isMandatory
                  ? "from-amber-400/30 to-orange-600/30 text-[#FFD680] ring-amber-300/45"
                  : "from-sky-400/30 to-blue-600/30 text-sky-200 ring-sky-300/40"
              }`}
            >
              {isMandatory ? (
                <ShieldAlert className="h-6 w-6" />
              ) : (
                <Sparkles className="h-6 w-6" />
              )}
            </div>
            <div>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
                  isMandatory
                    ? "bg-amber-400/20 text-[#FFD680] ring-amber-300/40"
                    : "bg-sky-500/20 text-sky-200 ring-sky-300/35"
                }`}
              >
                {isMandatory ? "Pembaruan Wajib" : "Versi Baru Tersedia"}
              </span>
              <h3 className="mt-1 text-[19px] font-semibold tracking-[-0.02em] text-white">
                Project B Unlocker v{update.latest_version}
              </h3>
              <p className="text-[12px] text-white/55 tabular-nums">
                Versi terpasang saat ini: v{update.current_version}
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-[18px] bg-black/30 p-4 ring-1 ring-inset ring-white/10">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-white/55">
              Catatan Pembaruan
            </div>
            <p className="mt-1.5 whitespace-pre-line text-[13.5px] leading-relaxed text-white/85">
              {update.release_notes?.trim() ||
                (isMandatory
                  ? "Pembaruan wajib diperlukan untuk menjaga keamanan serta kompatibilitas penuh dengan server Project B Unlocker."
                  : "Peningkatan performa, stabilitas, dan perbaikan fitur terbaru tersedia untuk diunduh.")}
            </p>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
            {isMandatory ? (
              <button
                type="button"
                onClick={() => void handleShopee()}
                className="liquid-btn-shopee gel-interactive inline-flex items-center gap-2 rounded-[14px] px-4 py-2.5 text-[13px] font-semibold"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>Hubungi Shopee JGS</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onDismissOptional}
                className="liquid-pill gel-interactive rounded-[14px] px-4 py-2.5 text-[13px] font-semibold text-white/85"
              >
                Nanti Saja
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleDownload()}
              className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[14px] px-5 py-2.5 text-[13px] font-semibold"
            >
              <ArrowDownToLine className="h-4 w-4" />
              <span>Unduh Versi Baru</span>
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
