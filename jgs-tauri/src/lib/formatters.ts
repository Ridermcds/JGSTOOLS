export function formatBanCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(safe / 86400);
  const hours = Math.floor((safe % 86400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(days)} hari ${pad(hours)} jam ${pad(minutes)} menit ${pad(seconds)} detik`;
}

export function formatVipDurationShort(
  totalSeconds: number,
  isPermanent: boolean
): string {
  if (isPermanent) return "Permanen";
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (safe >= 86400) {
    const days = Math.ceil(safe / 86400);
    return `Sisa ${days} Hari`;
  }
  if (safe >= 3600) {
    const hours = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    return `Sisa ${hours}j ${mins}m`;
  }
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `Sisa ${mins}m ${secs}d`;
}

export function formatResetCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function formatResetHoursMinutes(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hours)} jam ${pad(minutes)} menit`;
}

export function shortenHwid(hwid: string): string {
  if (!hwid) return "Memuat HWID…";
  if (hwid.length <= 20) return hwid;
  return `${hwid.slice(0, 10)}…${hwid.slice(-10)}`;
}
