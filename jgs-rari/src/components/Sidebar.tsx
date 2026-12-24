import React from "react";
import { motion } from "framer-motion";
import {
  Crown,
  Download,
  ExternalLink,
  FolderHeart,
  Home,
  PlusCircle,
  Puzzle,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Wrench,
} from "lucide-react";
import { openExternalUrl, SHOPEE_JGS_URL } from "../lib/tauriApi";
import { formatVipDurationShort } from "../lib/formatters";
import { useSpecularSheen } from "../hooks/useSpecularSheen";
import type { ClientStatusSnapshot, NavTabId } from "../types/app";

interface NavItemDef {
  id: NavTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

interface SidebarProps {
  activeTab: NavTabId;
  onSelectTab: (tab: NavTabId) => void;
  snapshot: ClientStatusSnapshot;
  liveVipRemainingSecs: number;
  onToast: (kind: "info" | "success" | "warning" | "error", title: string, desc?: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  snapshot,
  liveVipRemainingSecs,
  onToast,
}) => {
  const sheen = useSpecularSheen<HTMLElement>();
  const isVip = snapshot.status.is_vip;
  const isAdmin = snapshot.is_admin_build;

  // Strictly hide `Plugin` unless Rust confirms `is_vip == true` OR `admin-build`.
  // Strictly render `Panel Admin` ONLY when `admin-build` is active.
  const navItems: NavItemDef[] = [
    { id: "home", label: "Beranda", icon: Home },
    { id: "add-game", label: "Tambah Game", icon: PlusCircle },
    { id: "my-games", label: "Game Saya", icon: FolderHeart },
    { id: "fixes", label: "Perbaikan", icon: Wrench },
    ...(isVip || isAdmin
      ? [
          {
            id: "plugin" as NavTabId,
            label: "Plugin",
            icon: Puzzle,
            badge: "VVIP",
          },
        ]
      : []),
    { id: "downloads", label: "Unduhan", icon: Download },
    { id: "settings", label: "Pengaturan", icon: Settings },
    ...(isAdmin
      ? [
          {
            id: "admin" as NavTabId,
            label: "Panel Admin",
            icon: ShieldAlert,
            badge: "ADMIN",
          },
        ]
      : []),
  ];

  const handleOpenShopee = async () => {
    try {
      await openExternalUrl(SHOPEE_JGS_URL);
    } catch (err) {
      onToast(
        "error",
        "Gagal membuka Toko Shopee JGS",
        err instanceof Error ? err.message : String(err)
      );
    }
  };

  return (
    <aside
      {...sheen}
      className="liquid-chrome liquid-chrome-refract liquid-sheen flex h-full w-[252px] shrink-0 flex-col justify-between rounded-[26px] p-3.5"
    >
      {/* Top Section: Brand Identity + Navigation */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        {/* Brand Emblem */}
        <div
          data-tauri-drag-region
          className="mb-4 flex items-center gap-3 px-2 pt-1"
        >
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] shadow-lg transition-all duration-700 ${
              isVip
                ? "bg-gradient-to-br from-[#FFE094] via-[#E59D24] to-[#8F5306] text-[#1A1205] shadow-amber-500/30"
                : "bg-gradient-to-br from-[#64D2FF] via-[#0A84FF] to-[#1D4ED8] text-white shadow-sky-500/30"
            }`}
          >
            {isVip ? (
              <Crown className="h-5 w-5" />
            ) : (
              <Sparkles className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0" data-tauri-drag-region>
            <div
              data-tauri-drag-region
              className="truncate text-[15px] font-semibold tracking-[-0.02em] text-[#F5F7FA]"
            >
              Project B Unlocker
            </div>
            <div
              data-tauri-drag-region
              className="flex items-center gap-1.5 text-[11px] font-medium text-white/55"
            >
              <span>JGS Tools</span>
              <span>•</span>
              <span className="tabular-nums">v{snapshot.app_version}</span>
            </div>
          </div>
        </div>

        {/* Navigation Items with Fluid Morphing Liquid Glass Bubble */}
        <nav className="liquid-scroll flex-1 space-y-1 overflow-y-auto pr-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`group relative flex w-full items-center justify-between rounded-[16px] px-3.5 py-2.5 text-left text-[13.5px] font-medium transition-colors duration-200 ${
                  isActive
                    ? isVip
                      ? "text-[#FFF6DF]"
                      : "text-white"
                    : "text-white/68 hover:text-white/95"
                }`}
              >
                {isActive && (
                  <motion.div
                    layoutId="activeNavGlassPill"
                    transition={{
                      type: "spring",
                      stiffness: 430,
                      damping: 33,
                      mass: 0.72,
                    }}
                    className="liquid-nav-active-pill absolute inset-0 rounded-[16px]"
                  />
                )}

                <span className="relative z-10 flex items-center gap-3">
                  <Icon
                    className={`h-[17px] w-[17px] transition-transform duration-200 group-hover:scale-105 ${
                      isActive
                        ? isVip
                          ? "text-[#FFD680]"
                          : "text-sky-200"
                        : "text-white/55 group-hover:text-white/85"
                    }`}
                  />
                  <span className="tracking-[-0.01em]">{item.label}</span>
                </span>

                {item.badge && (
                  <span
                    className={`relative z-10 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider ${
                      item.badge === "ADMIN"
                        ? "bg-rose-500/25 text-rose-200 ring-1 ring-inset ring-rose-300/35"
                        : "bg-amber-400/20 text-[#FFD680] ring-1 ring-inset ring-amber-300/35"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Section: Account Tier Card + Warm Orange-Glass Toko Shopee JGS Button */}
      <div className="relative z-10 mt-3 space-y-2.5">
        {isVip ? (
          <div className="rounded-[20px] bg-gradient-to-br from-amber-300/18 via-amber-500/10 to-black/30 p-3.5 ring-1 ring-inset ring-[#FFD680]/35 shadow-lg shadow-amber-950/30">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#FFD680]">
                <Crown className="h-3.5 w-3.5" />
                JGS VVIP Aktif
              </span>
              <span className="text-[11px] font-medium text-amber-100/80 tabular-nums">
                {formatVipDurationShort(
                  liveVipRemainingSecs,
                  snapshot.status.is_permanent_vip
                )}
              </span>
            </div>
            <div className="mt-2.5">
              <div className="flex items-center justify-between text-[11px] text-amber-100/70 tabular-nums">
                <span>Kuota Harian</span>
                <span>
                  {snapshot.status.vip_daily_used}/
                  {snapshot.status.vip_daily_limit || 25}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/40">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#FFE094] to-[#F59E0B] transition-all duration-500"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (snapshot.status.vip_daily_used /
                          Math.max(snapshot.status.vip_daily_limit || 25, 1)) *
                          100
                      )
                    )}%`,
                  }}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-[20px] bg-white/[0.045] p-3.5 ring-1 ring-inset ring-white/14">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-white/90">
              <Sparkles className="h-3.5 w-3.5 text-sky-300" />
              <span>Mode Regular Crystal</span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-white/55">
              Upgrade ke JGS VVIP untuk akses Plugin Steam, kuota 25 game/hari, &
              tema Liquid Gold.
            </p>
          </div>
        )}

        {/* Warm Orange-Glass Toko Shopee JGS CTA */}
        <button
          type="button"
          onClick={() => void handleOpenShopee()}
          className="liquid-btn-shopee gel-interactive flex w-full items-center justify-between rounded-[18px] px-3.5 py-2.5 text-[13px] font-semibold"
        >
          <span className="flex items-center gap-2.5">
            <ShoppingBag className="h-4 w-4 text-orange-200" />
            <span>Toko Shopee JGS</span>
          </span>
          <ExternalLink className="h-3.5 w-3.5 text-orange-200/80" />
        </button>
      </div>
    </aside>
  );
};
