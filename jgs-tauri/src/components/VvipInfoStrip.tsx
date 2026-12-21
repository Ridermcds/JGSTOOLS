import React from "react";
import { Crown, Wrench } from "lucide-react";

interface VvipInfoStripProps {
  onOpenFixes: () => void;
}

/**
 * Persistent gold-tinted glass strip shown whenever `is_vip == true`.
 */
export const VvipInfoStrip: React.FC<VvipInfoStripProps> = ({ onOpenFixes }) => {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 rounded-[18px] bg-gradient-to-r from-amber-400/18 via-amber-500/12 to-orange-500/14 px-4 py-2.5 ring-1 ring-inset ring-[#FFD680]/38 shadow-md shadow-amber-950/20">
      <div className="flex items-center gap-2.5 text-[12.5px] leading-snug text-amber-50/92">
        <Crown className="h-4 w-4 shrink-0 text-[#FFD680]" />
        <span>
          <strong className="text-[#FFE5A3]">Info VVIP:</strong> Tidak semua game
          langsung bisa dimainkan (terutama game baru dengan DRM ketat—cek/tunggu
          di tab{" "}
          <button
            type="button"
            onClick={onOpenFixes}
            className="font-semibold text-[#FFD680] underline decoration-amber-300/60 underline-offset-2 hover:text-white"
          >
            Perbaikan
          </button>
          ). Kuota VVIP: <strong className="text-[#FFE5A3]">25 game/hari</strong>{" "}
          (reset 00:00 WIB).
        </span>
      </div>

      <button
        type="button"
        onClick={onOpenFixes}
        className="gel-interactive hidden shrink-0 items-center gap-1.5 rounded-full bg-amber-300/18 px-3 py-1 text-[11.5px] font-semibold text-[#FFE5A3] ring-1 ring-inset ring-[#FFD680]/40 hover:bg-amber-300/28 sm:inline-flex"
      >
        <Wrench className="h-3 w-3" />
        <span>Buka Perbaikan</span>
      </button>
    </div>
  );
};
