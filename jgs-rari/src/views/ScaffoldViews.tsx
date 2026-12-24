import React, { useEffect, useState } from "react";
import {
  Crown,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import { GlassCard } from "../components/GlassCard";
import { RedeemAndSearchHub } from "../components/RedeemAndSearchHub";
import { adminFetchOverview } from "../lib/tauriApi";
import type {
  AdminOverview,
  CatalogGameItem,
  ClientStatusSnapshot,
  DailyLimitModalData,
  DiscordAuthInfo,
  RedeemCodeOutcome,
} from "../types/app";

interface ToastFn {
  (
    kind: "info" | "success" | "warning" | "error",
    title: string,
    desc?: string
  ): void;
}

// ── Tambah Game (Full Catalog + Featured Strips + Prominent Redeem) ──────────

export const AddGameView: React.FC<{
  snapshot: ClientStatusSnapshot;
  auth: DiscordAuthInfo;
  selectedGame: CatalogGameItem | null;
  onSelectGame: (game: CatalogGameItem | null) => void;
  onRedeemSuccess: (outcome: RedeemCodeOutcome) => void;
  onGameInstalled: (appId: number, gameName: string) => void;
  onDailyLimitReached: (data: DailyLimitModalData) => void;
  onToast: ToastFn;
}> = ({
  snapshot,
  auth,
  selectedGame,
  onSelectGame,
  onRedeemSuccess,
  onGameInstalled,
  onDailyLimitReached,
  onToast,
}) => {
  return (
    <div className="pb-6">
      <RedeemAndSearchHub
        snapshot={snapshot}
        auth={auth}
        selectedGame={selectedGame}
        onSelectGame={onSelectGame}
        onRedeemSuccess={onRedeemSuccess}
        onGameInstalled={onGameInstalled}
        onDailyLimitReached={onDailyLimitReached}
        onToast={onToast}
        showFeatured={true}
      />
    </div>
  );
};

// ── Panel Admin (Rendered ONLY in --features admin-build) ────────────────────

export const AdminView: React.FC<{ onToast: ToastFn }> = ({ onToast }) => {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(false);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const data = await adminFetchOverview();
      setOverview(data);
    } catch (err) {
      onToast(
        "error",
        "Gagal Memuat Ringkasan Admin",
        err instanceof Error ? err.message : String(err)
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  return (
    <div className="space-y-4 pb-6">
      <GlassCard className="p-6 ring-1 ring-inset ring-rose-300/30">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-rose-200 ring-1 ring-inset ring-rose-300/35">
              <ShieldAlert className="h-3.5 w-3.5" />
              Edisi Khusus Admin Build
            </span>
            <h2 className="mt-2.5 text-[20px] font-semibold tracking-[-0.02em] text-white">
              Panel Kontrol Admin JGS Tools
            </h2>
            <p className="mt-1 text-[13px] text-white/62">
              Terkompilasi eksklusif dengan <code>--features admin-build</code>{" "}
              dan kunci rahasia Supabase terpisah penuh dari build Customer.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadOverview()}
            className="liquid-pill gel-interactive inline-flex items-center gap-2 rounded-[14px] px-4 py-2 text-[12.5px] font-semibold text-white"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            <span>Segarkan Data</span>
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            {
              label: "Total Perangkat",
              value: overview?.total_devices ?? "—",
              icon: Users,
            },
            {
              label: "Member VVIP Aktif",
              value: overview?.vip_devices ?? "—",
              icon: Crown,
            },
            {
              label: "Perangkat Terkunci",
              value: overview?.banned_devices ?? "—",
              icon: ShieldAlert,
            },
            {
              label: "Pengumuman Aktif",
              value: overview?.active_announcements ?? "—",
              icon: Sparkles,
            },
          ].map((stat) => {
            const Icon = stat.icon;
            return (
              <div
                key={stat.label}
                className="rounded-[18px] bg-black/35 p-4 ring-1 ring-inset ring-white/10"
              >
                <div className="flex items-center justify-between text-[11.5px] text-white/55">
                  <span>{stat.label}</span>
                  <Icon className="h-3.5 w-3.5 text-white/50" />
                </div>
                <div className="mt-2 text-[22px] font-semibold text-white tabular-nums">
                  {stat.value}
                </div>
              </div>
            );
          })}
        </div>
      </GlassCard>
    </div>
  );
};
