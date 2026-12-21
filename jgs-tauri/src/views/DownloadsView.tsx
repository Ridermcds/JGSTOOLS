import React from "react";
import {
  CheckCircle2,
  Download,
  Layers,
  RefreshCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { GlassCard } from "../components/GlassCard";
import { cancelDownload, clearFinishedDownloads } from "../lib/tauriApi";
import type { DownloadProgressEvent } from "../types/app";

interface DownloadsViewProps {
  jobs: DownloadProgressEvent[];
  onJobsCleared: (remaining: DownloadProgressEvent[]) => void;
  onRetryGame: (appId: number, gameName: string) => void;
  onToast: (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ) => void;
}

export const DownloadsView: React.FC<DownloadsViewProps> = ({
  jobs,
  onJobsCleared,
  onRetryGame,
  onToast,
}) => {
  const handleCancel = async (id: string) => {
    const ok = await cancelDownload(id);
    if (ok) {
      onToast("info", "Membatalkan Unduhan", "Permintaan pembatalan dikirim.");
    }
  };

  const handleClear = async () => {
    const remaining = await clearFinishedDownloads();
    onJobsCleared(remaining);
  };

  const hasFinished = jobs.some((j) =>
    ["completed", "failed", "cancelled"].includes(j.status)
  );

  return (
    <div className="space-y-4 pb-6">
      <GlassCard className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-sky-500/20 text-sky-200 ring-1 ring-inset ring-sky-300/35">
              <Download className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-white">
                Antrean Unduhan ({jobs.length})
              </h2>
              <p className="text-[12.5px] text-white/60">
                Pantau progres unduhan manifest game & paket Perbaikan secara
                real-time.
              </p>
            </div>
          </div>

          {hasFinished && (
            <button
              type="button"
              onClick={() => void handleClear()}
              className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-semibold text-white/85"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Bersihkan Riwayat Selesai</span>
            </button>
          )}
        </div>
      </GlassCard>

      {jobs.length === 0 ? (
        <GlassCard className="p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[16px] bg-white/[0.06] text-white/50 ring-1 ring-inset ring-white/12">
            <Layers className="h-6 w-6" />
          </div>
          <h3 className="mt-3.5 text-[15.5px] font-semibold text-white">
            Belum Ada Unduhan Aktif
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-white/58">
            Saat Anda memasang game dari Beranda / Tambah Game atau menerapkan
            paket dari tab Perbaikan, progres streaming & kecepatan unduhan akan
            tampil di sini.
          </p>
        </GlassCard>
      ) : (
        <div className="space-y-3">
          {jobs.map((job) => {
            const active =
              job.status === "downloading" ||
              job.status === "installing" ||
              job.status === "queued";
            const done = job.status === "completed";
            const failed = job.status === "failed";

            return (
              <GlassCard key={job.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-white/80">
                        {job.kind === "fix" ? "Perbaikan" : "Game"}
                      </span>
                      <span className="font-mono text-[11px] text-white/50">
                        AppID {job.app_id}
                      </span>
                    </div>
                    <h3 className="mt-1 truncate text-[15px] font-semibold text-white">
                      {job.game_name}
                    </h3>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-white/62 tabular-nums">
                      <span>{job.stage}</span>
                      {active && job.speed && job.speed !== "—" && (
                        <>
                          <span>•</span>
                          <span className="text-sky-200">{job.speed}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {active && (
                      <button
                        type="button"
                        onClick={() => void handleCancel(job.id)}
                        className="gel-interactive inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-3 py-1.5 text-[12px] font-semibold text-rose-200 ring-1 ring-inset ring-rose-300/35 hover:bg-rose-500/35"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Batal</span>
                      </button>
                    )}

                    {failed && job.kind === "game" && (
                      <button
                        type="button"
                        onClick={() => onRetryGame(job.app_id, job.game_name)}
                        className="liquid-btn-primary gel-interactive inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Coba Lagi</span>
                      </button>
                    )}

                    {done && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-3 py-1 text-[12px] font-semibold text-emerald-200 ring-1 ring-inset ring-emerald-300/35">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Selesai</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Liquid Glass Progress Bar */}
                <div className="mt-3">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-black/45 ring-1 ring-inset ring-white/10">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        done
                          ? "bg-gradient-to-r from-emerald-400 to-teal-300"
                          : failed
                            ? "bg-rose-500"
                            : "bg-gradient-to-r from-[#0A84FF] via-[#64D2FF] to-[#30D158]"
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(0, job.percent))}%`,
                      }}
                    />
                  </div>
                  {job.error && (
                    <p className="mt-2 text-[12px] text-rose-200/90">
                      {job.error}
                    </p>
                  )}
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}
    </div>
  );
};
