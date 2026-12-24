import React from "react";

interface AmbientBackdropProps {
  isVip: boolean;
}

/**
 * Ultra-subtle slow-breathing mesh orbs positioned behind the translucent glass layers
 * so Liquid Glass visibly refracts ambient color & light while preserving native Windows vibrancy.
 */
export const AmbientBackdrop: React.FC<AmbientBackdropProps> = ({ isVip }) => {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden z-0"
    >
      {/* Regular Crystal Palette: Deep Sapphire, Indigo, Icy Cyan */}
      <div
        className="absolute inset-0 transition-opacity duration-1000 ease-out"
        style={{ opacity: isVip ? 0 : 1 }}
      >
        <div
          className="animate-orb-a absolute -top-24 -left-16 h-[420px] w-[420px] rounded-full blur-[110px]"
          style={{
            background:
              "radial-gradient(circle, rgba(16, 86, 214, 0.50) 0%, rgba(11, 43, 107, 0.16) 55%, transparent 75%)",
          }}
        />
        <div
          className="animate-orb-b absolute top-[22%] right-[-80px] h-[460px] w-[460px] rounded-full blur-[120px]"
          style={{
            background:
              "radial-gradient(circle, rgba(64, 52, 186, 0.44) 0%, rgba(34, 26, 94, 0.14) 55%, transparent 76%)",
          }}
        />
        <div
          className="animate-orb-c absolute -bottom-28 left-[30%] h-[400px] w-[480px] rounded-full blur-[115px]"
          style={{
            background:
              "radial-gradient(circle, rgba(36, 178, 224, 0.34) 0%, rgba(14, 92, 120, 0.12) 55%, transparent 75%)",
          }}
        />
      </div>

      {/* JGS VVIP Liquid Smoked Gold Palette: Smoked Obsidian, Molten Amber, Champagne Gold */}
      <div
        className="absolute inset-0 transition-opacity duration-1000 ease-out"
        style={{ opacity: isVip ? 1 : 0 }}
      >
        <div
          className="animate-orb-a absolute -top-24 -left-16 h-[430px] w-[430px] rounded-full blur-[115px]"
          style={{
            background:
              "radial-gradient(circle, rgba(245, 178, 56, 0.42) 0%, rgba(138, 75, 8, 0.16) 55%, transparent 75%)",
          }}
        />
        <div
          className="animate-orb-b absolute top-[18%] right-[-70px] h-[470px] w-[470px] rounded-full blur-[125px]"
          style={{
            background:
              "radial-gradient(circle, rgba(201, 147, 46, 0.38) 0%, rgba(92, 54, 12, 0.16) 55%, transparent 76%)",
          }}
        />
        <div
          className="animate-orb-c absolute -bottom-28 left-[28%] h-[410px] w-[490px] rounded-full blur-[120px]"
          style={{
            background:
              "radial-gradient(circle, rgba(255, 214, 128, 0.28) 0%, rgba(118, 66, 14, 0.12) 55%, transparent 75%)",
          }}
        />
      </div>
    </div>
  );
};
