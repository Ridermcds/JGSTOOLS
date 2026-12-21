import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import type { ToastNotice } from "../../types/app";

interface ToastStackProps {
  toasts: ToastNotice[];
  onDismiss: (id: number) => void;
}

const ICONS = {
  info: { icon: Info, color: "text-sky-300", ring: "ring-sky-300/35" },
  success: {
    icon: CheckCircle2,
    color: "text-emerald-300",
    ring: "ring-emerald-300/35",
  },
  warning: {
    icon: AlertTriangle,
    color: "text-amber-300",
    ring: "ring-amber-300/35",
  },
  error: { icon: XCircle, color: "text-rose-300", ring: "ring-rose-300/40" },
};

export const ToastStack: React.FC<ToastStackProps> = ({
  toasts,
  onDismiss,
}) => {
  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-[80] flex w-[360px] max-w-[calc(100vw-40px)] flex-col gap-2.5">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const meta = ICONS[toast.kind];
          const Icon = meta.icon;
          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 18, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.95 }}
              transition={{ type: "spring", stiffness: 420, damping: 30 }}
              className={`liquid-modal pointer-events-auto flex items-start gap-3 rounded-[20px] p-3.5 ring-1 ring-inset ${meta.ring}`}
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${meta.color}`} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold text-white">
                  {toast.title}
                </div>
                {toast.description && (
                  <p className="mt-0.5 text-[12px] leading-relaxed text-white/70">
                    {toast.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
