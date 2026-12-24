import React, { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  Play,
  RotateCcw,
  Square,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { getSteamHeaderUrl } from "../../lib/steamCatalog";
import type { DownloadProgressEvent, InstallQueueItem } from "../../types/app";

interface VvipQueueDrawerProps {
  queue: InstallQueueItem[];
  downloads: DownloadProgressEvent[];
  isRunning: boolean;
  showRestartPrompt: boolean;
  completedBatchCount: number;
  busyRestartSteam: boolean;
  onStartQueue: () => void;
  onStopQueue: () => void;
  onRemoveItem: (appId: number) => void;
  onClearQueue: () => void;
  onRestartSteam: () => void;
  onDismissRestartPrompt: () => void;
}

export const VvipQueueDrawer: React.FC<VvipQueueDrawerProps> = ({
  queue,
  downloads,
  isRunning,
  showRestartPrompt,
  completedBatchCount,
  busyRestartSteam,
  onStartQueue,
  onStopQueue,
  onRemoveItem,
  onClearQueue,
  onRestartSteam,
  onDismissRestartPrompt,
}) => {
  const [expanded, setExpanded] = useState(true);

  if (queue.length === 0 && !showRestartPrompt) {
    return null;
  }

  const pendingCount = queue.filter(
    (q) => q.status === "pending" || q.status === "failed" || q.status === "cancelled"
  ).length;
  const doneCount = queue.filter((q) => q.status === "completed").length;

  return (
    <div className="fixed right-4 bottom-4 z-40 w-[360px] max-w-[calc(100vw-2rem)]">
      <div className="liquid-modal overflow-hidden rounded-[20px] ring-1 ring-inset ring-[#FFD680]/40 shadow-2xl shadow-black/70">
        {/* Header Bar */}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 bg-gradient-to-r from-[#FFE094]/18 via-[#E59D24]/12 to-transparent px-4 py-2.5 text-left"
        >
          <div className="flex items-center gap-2.5">
            {isRunning ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#FFD680]" />
            ) : (
              <Layers className="h-4 w-4 text-[#FFD680]" />
            )}
            <div>
              <div className="text-[12.5px] font-bold text-[#FFF4D6] tabular-nums">
                {isRunning
                  ? `Memasang ${doneCount}/${queue.length} game…`
                  : `Antrean: ${queue.length} game`}
              </div>
              {showRestartPrompt && !isRunning && (
                <div className="text-[10.5px] text-emerald-300">
                  Selesai! Restart Steam sekali.
                </div>
              )}
            </div>
          </div>
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-white/65" />
          ) : (
            <ChevronUp className="h-4 w-4 text-white/65" />
          )}
        </button>

        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden border-t border-white/10"
            >
              <div className="space-y-3 p-3.5">
                {/* Single End-of-Batch Restart Steam Prompt */}
                {showRestartPrompt && !isRunning && (
                  <div className="rounded-[14px] bg-gradient-to-br from-emerald-500/20 via-amber-500/12 to-black/30 p-3 ring-1 ring-inset ring-emerald-300/35">
                    <p className="text-[12px] leading-snug text-emerald-100">
                      <strong className="text-white">
                        {completedBatchCount} game selesai dipasang!
                      </strong>{" "}
                      Mulai ulang Steam sekali agar semuanya langsung muncul di
                      Library.
                    </p>
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyRestartSteam}
                        onClick={onRestartSteam}
                        className="liquid-btn-primary gel-interactive inline-flex flex-1 items-center justify-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[12px] font-bold disabled:opacity-55"
                      >
                        <RotateCcw
                          className={`h-3.5 w-3.5 ${
                            busyRestartSteam ? "animate-spin" : ""
                          }`}
                        />
                        <span>Restart Steam</span>
                      </button>
                      <button
                        type="button"
                        onClick={onDismissRestartPrompt}
                        className="rounded-[10px] bg-white/10 px-2.5 py-1.5 text-[11.5px] font-semibold text-white/75 hover:bg-white/20 hover:text-white"
                      >
                        Nanti
                      </button>
                    </div>
                  </div>
                )}

                {/* Queue List */}
                {queue.length > 0 && (
                  <div className="liquid-scroll max-h-[230px] space-y-2 overflow-y-auto pr-1">
                    {queue.map((item) => {
                      const activeJob =
                        item.status === "installing"
                          ? downloads.find(
                              (d) =>
                                d.app_id === item.app_id &&
                                (d.status === "downloading" ||
                                  d.status === "installing")
                            )
                          : undefined;

                      return (
                        <div
                          key={item.app_id}
                          className="rounded-[12px] bg-black/40 p-2 ring-1 ring-inset ring-white/10"
                        >
                          <div className="flex items-center gap-2.5">
                            <img
                              src={item.image || getSteamHeaderUrl(item.app_id)}
                              alt={item.name}
                              className="h-10 w-16 shrink-0 rounded-[8px] object-cover ring-1 ring-white/15"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12px] font-semibold text-white">
                                {item.name}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px]">
                                {item.status === "pending" && (
                                  <span className="text-white/55">Menunggu</span>
                                )}
                                {item.status === "installing" && (
                                  <span className="inline-flex items-center gap-1 text-[#FFD680] tabular-nums">
                                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                    {activeJob
                                      ? `${activeJob.stage} (${Math.round(
                                          activeJob.percent
                                        )}%)`
                                      : "Memasang…"}
                                  </span>
                                )}
                                {item.status === "completed" && (
                                  <span className="inline-flex items-center gap-1 text-emerald-300">
                                    <CheckCircle2 className="h-3 w-3" />
                                    Selesai
                                  </span>
                                )}
                                {item.status === "failed" && (
                                  <span
                                    title={item.error || undefined}
                                    className="inline-flex items-center gap-1 text-rose-300"
                                  >
                                    <XCircle className="h-3 w-3" />
                                    Gagal
                                  </span>
                                )}
                                {item.status === "cancelled" && (
                                  <span className="text-amber-300/80">
                                    Dibatalkan
                                  </span>
                                )}
                              </div>
                            </div>

                            {item.status !== "installing" && (
                              <button
                                type="button"
                                aria-label={`Hapus ${item.name} dari antrean`}
                                onClick={() => onRemoveItem(item.app_id)}
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white/45 hover:bg-white/15 hover:text-white"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>

                          {activeJob && (
                            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-[#FFE094] to-[#F59E0B] transition-all duration-300"
                                style={{
                                  width: `${Math.min(
                                    100,
                                    Math.max(4, activeJob.percent)
                                  )}%`,
                                }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Queue Controls */}
                {queue.length > 0 && (
                  <div className="flex items-center gap-2">
                    {isRunning ? (
                      <button
                        type="button"
                        onClick={onStopQueue}
                        className="gel-interactive inline-flex flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-rose-500/24 px-3 py-2 text-[12.5px] font-semibold text-rose-100 ring-1 ring-inset ring-rose-300/40 hover:bg-rose-500/38"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                        <span>Hentikan</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={pendingCount === 0}
                          onClick={onStartQueue}
                          className="liquid-btn-primary gel-interactive inline-flex flex-1 items-center justify-center gap-1.5 rounded-[12px] px-3 py-2 text-[12.5px] font-bold disabled:opacity-45"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>Pasang Semua ({pendingCount})</span>
                        </button>
                        <button
                          type="button"
                          onClick={onClearQueue}
                          title="Bersihkan antrean"
                          className="gel-interactive flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-white/10 text-white/70 ring-1 ring-inset ring-white/15 hover:bg-rose-500/25 hover:text-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
