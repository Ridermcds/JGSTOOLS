import React from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ExternalLink,
  Info,
  Megaphone,
  Siren,
  X,
} from "lucide-react";
import { openExternalUrl } from "../../lib/tauriApi";
import type { GlobalAnnouncement } from "../../types/app";

interface AnnouncementModalProps {
  announcement: GlobalAnnouncement;
  onDismiss: (id: number) => void;
}

const LEVEL_STYLES: Record<
  string,
  {
    label: string;
    ring: string;
    badgeBg: string;
    iconBg: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  info: {
    label: "Informasi",
    ring: "ring-sky-300/35",
    badgeBg: "bg-sky-500/20 text-sky-200 ring-sky-300/30",
    iconBg: "from-sky-400/30 to-blue-600/30 text-sky-200 ring-sky-300/40",
    icon: Info,
  },
  promo: {
    label: "Promo Spesial JGS",
    ring: "ring-amber-300/40",
    badgeBg: "bg-amber-400/20 text-[#FFD680] ring-amber-300/35",
    iconBg: "from-amber-400/30 to-orange-500/30 text-[#FFD680] ring-amber-300/45",
    icon: Megaphone,
  },
  warning: {
    label: "Peringatan",
    ring: "ring-orange-300/40",
    badgeBg: "bg-orange-500/20 text-orange-200 ring-orange-300/35",
    iconBg: "from-orange-400/30 to-amber-600/30 text-orange-200 ring-orange-300/45",
    icon: AlertTriangle,
  },
  urgent: {
    label: "Pengumuman Penting",
    ring: "ring-rose-400/45",
    badgeBg: "bg-rose-500/25 text-rose-200 ring-rose-300/40",
    iconBg: "from-rose-500/35 to-red-700/35 text-rose-200 ring-rose-300/45",
    icon: Siren,
  },
};

export const AnnouncementModal: React.FC<AnnouncementModalProps> = ({
  announcement,
  onDismiss,
}) => {
  const key = (announcement.level || "info").toLowerCase();
  const style = LEVEL_STYLES[key] ?? LEVEL_STYLES.info;
  const Icon = style.icon;

  const handleAction = async () => {
    if (announcement.action_url) {
      try {
        await openExternalUrl(announcement.action_url);
      } catch {
        // Ignore invalid URL
      }
    }
    onDismiss(announcement.id);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-6 backdrop-blur-md"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 8 }}
        transition={{ type: "spring", stiffness: 380, damping: 28 }}
        className={`liquid-modal liquid-chrome-refract w-full max-w-[490px] rounded-[28px] p-6 ring-1 ring-inset ${style.ring}`}
      >
        <div className="relative z-10">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[16px] bg-gradient-to-br ring-1 ring-inset ${style.iconBg}`}
              >
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${style.badgeBg}`}
                >
                  {style.label}
                </span>
                <h3 className="mt-1 text-[18px] font-semibold tracking-[-0.02em] text-white">
                  {announcement.title || "Pengumuman JGS Tools"}
                </h3>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onDismiss(announcement.id)}
              aria-label="Tutup pengumuman"
              className="gel-interactive flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/70 hover:bg-white/20 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 rounded-[18px] bg-black/30 p-4 ring-1 ring-inset ring-white/10">
            <p className="whitespace-pre-line text-[14px] leading-relaxed text-white/88">
              {announcement.message}
            </p>
          </div>

          <div className="mt-5 flex items-center justify-end gap-2.5">
            {announcement.action_url && (
              <button
                type="button"
                onClick={() => void handleAction()}
                className="liquid-btn-primary gel-interactive inline-flex items-center gap-2 rounded-[14px] px-4 py-2.5 text-[13px] font-semibold"
              >
                <span>{announcement.action_label || "Buka Tautan"}</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismiss(announcement.id)}
              className="liquid-pill gel-interactive rounded-[14px] px-4 py-2.5 text-[13px] font-semibold text-white/90"
            >
              Mengerti
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
