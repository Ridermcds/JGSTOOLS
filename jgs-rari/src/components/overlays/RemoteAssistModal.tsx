import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  Headphones,
  LifeBuoy,
  MonitorSmartphone,
  ShieldCheck,
  X,
} from "lucide-react";
import { launchQuickAssist, launchRustDesk } from "../../lib/tauriApi";

interface RemoteAssistModalProps {
  onClose: () => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

export const RemoteAssistModal: React.FC<RemoteAssistModalProps> = ({
  onClose,
  onToast,
}) => {
  const [busyTool, setBusyTool] = useState<"rustdesk" | "quickassist" | null>(
    null
  );
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleLaunchRustDesk = async () => {
    setBusyTool("rustdesk");
    setFeedback(null);
    try {
      const outcome = await launchRustDesk();
      setFeedback(outcome.message);
      onToast(
        outcome.launched ? "success" : "info",
        outcome.launched ? "RustDesk Dibuka" : "Halaman Unduhan RustDesk Dibuka",
        outcome.message
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback(msg);
      onToast("error", "Gagal Membuka RustDesk", msg);
    } finally {
      setBusyTool(null);
    }
  };

  const handleLaunchQuickAssist = async () => {
    setBusyTool("quickassist");
    setFeedback(null);
    try {
      const outcome = await launchQuickAssist();
      setFeedback(outcome.message);
      onToast("success", "Windows Quick Assist Dibuka", outcome.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback(msg);
      onToast("warning", "Quick Assist Tidak Tersedia", msg);
    } finally {
      setBusyTool(null);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[72] flex items-center justify-center bg-black/60 p-6 backdrop-blur-md"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 8 }}
        transition={{ type: "spring", stiffness: 380, damping: 28 }}
        className="liquid-modal liquid-chrome-refract w-full max-w-[560px] rounded-[28px] p-6 ring-1 ring-inset ring-sky-300/35"
      >
        <div className="relative z-10">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-[16px] bg-gradient-to-br from-sky-400/30 to-indigo-600/30 text-sky-200 ring-1 ring-inset ring-sky-300/40">
                <Headphones className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-[19px] font-semibold tracking-[-0.02em] text-white">
                  Bantuan Remote Aman (RustDesk & Quick Assist)
                </h3>
                <p className="text-[12.5px] text-white/60">
                  Kendali penuh tetap di tangan Anda — aplikasi ini tidak pernah
                  mengakses layar secara diam-diam.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal bantuan remote"
              className="gel-interactive flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/70 hover:bg-white/20 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Reassurance Badge */}
          <div className="mt-4 flex items-start gap-2.5 rounded-[18px] bg-emerald-500/12 p-3.5 ring-1 ring-inset ring-emerald-300/25">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
            <p className="text-[12.5px] leading-relaxed text-emerald-100/90">
              <strong>100% Aman & Transparan:</strong> Admin JGS hanya bisa
              membantu jika Anda membuka aplikasi remote resmi di bawah ini dan
              memberikan kode sementara secara manual. Anda dapat memutus sesi
              kapan saja dengan menutup jendelanya.
            </p>
          </div>

          {/* 3-Step Visual Guide */}
          <div className="mt-4 space-y-2.5">
            {[
              {
                step: "1",
                title: "Hubungi Admin di Chat Shopee JGS",
                desc: "Kirimkan Laporan Error terlebih dahulu agar Admin siap mendampingi sesi perbaikan.",
              },
              {
                step: "2",
                title: "Buka RustDesk atau Windows Quick Assist",
                desc: "Pilih salah satu tombol di bawah. Jika RustDesk belum terpasang, halaman unduhan resmi akan terbuka otomatis.",
              },
              {
                step: "3",
                title: "Bagikan Kode Sementara & Pantau Layar",
                desc: "Berikan ID & sandi sementara (RustDesk) atau masukkan kode 6 digit (Quick Assist), lalu pantau langsung prosesnya.",
              },
            ].map((item) => (
              <div
                key={item.step}
                className="flex items-start gap-3 rounded-[16px] bg-white/[0.045] p-3 ring-1 ring-inset ring-white/10"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-400/20 text-[12px] font-bold text-sky-200 ring-1 ring-inset ring-sky-300/35 tabular-nums">
                  {item.step}
                </span>
                <div>
                  <div className="text-[13px] font-semibold text-white">
                    {item.title}
                  </div>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-white/62">
                    {item.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {feedback && (
            <div className="mt-3.5 flex items-start gap-2 rounded-[14px] bg-sky-500/15 px-3.5 py-2.5 text-[12.5px] text-sky-100 ring-1 ring-inset ring-sky-300/30">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
              <span>{feedback}</span>
            </div>
          )}

          {/* Launcher Buttons */}
          <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={busyTool !== null}
              onClick={() => void handleLaunchRustDesk()}
              className="liquid-btn-primary gel-interactive flex items-center justify-center gap-2 rounded-[16px] px-4 py-3 text-[13.5px] font-semibold disabled:opacity-55"
            >
              <MonitorSmartphone className="h-4 w-4" />
              <span>
                {busyTool === "rustdesk"
                  ? "Membuka RustDesk…"
                  : "Buka / Unduh RustDesk"}
              </span>
            </button>

            <button
              type="button"
              disabled={busyTool !== null}
              onClick={() => void handleLaunchQuickAssist()}
              className="liquid-pill gel-interactive flex items-center justify-center gap-2 rounded-[16px] px-4 py-3 text-[13.5px] font-semibold text-white disabled:opacity-55"
            >
              <LifeBuoy className="h-4 w-4 text-sky-300" />
              <span>
                {busyTool === "quickassist"
                  ? "Membuka Quick Assist…"
                  : "Buka Windows Quick Assist"}
              </span>
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
