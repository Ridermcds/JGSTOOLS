import React, { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Globe, Plus, Power, RefreshCw, Trash2 } from "lucide-react";

interface ManifestSourceRow {
  id: number;
  name: string;
  source_type: string;
  url_template: string;
  priority: number;
  enabled: boolean;
}

interface ManifestSourcesSectionProps {
  onToast: (
    type: "success" | "info" | "warning" | "error",
    title: string,
    message?: string
  ) => void;
}

export const ManifestSourcesSection: React.FC<ManifestSourcesSectionProps> = ({
  onToast,
}) => {
  const [rows, setRows] = useState<ManifestSourceRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [sourceType, setSourceType] = useState("github_zip");
  const [urlTemplate, setUrlTemplate] = useState("");
  const [priority, setPriority] = useState("10");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await invoke<ManifestSourceRow[]>("admin_list_manifest_sources");
      setRows(data);
    } catch (e) {
      onToast("error", "Gagal memuat Sumber Manifest", String(e));
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !urlTemplate.trim()) return;
    setSaving(true);
    try {
      await invoke("admin_add_manifest_source", {
        payload: {
          name: name.trim(),
          source_type: sourceType,
          url_template: urlTemplate.trim(),
          priority: Number(priority) || 10,
          enabled: true,
        },
      });
      setName("");
      setUrlTemplate("");
      setPriority("10");
      onToast("success", "Sumber Manifest Ditambahkan", "Aktif langsung untuk semua customer.");
      await load();
    } catch (err) {
      onToast("error", "Gagal Menambah Sumber", String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (row: ManifestSourceRow) => {
    setBusyId(row.id);
    try {
      await invoke("admin_toggle_manifest_source", {
        id: row.id,
        enabled: !row.enabled,
      });
      onToast(
        "success",
        row.enabled ? "Sumber Dinonaktifkan" : "Sumber Diaktifkan",
        row.name
      );
      await load();
    } catch (err) {
      onToast("error", "Gagal Mengubah Status", String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (row: ManifestSourceRow) => {
    setBusyId(row.id);
    try {
      await invoke("admin_delete_manifest_source", { id: row.id });
      onToast("success", "Sumber Dihapus", row.name);
      await load();
    } catch (err) {
      onToast("error", "Gagal Menghapus Sumber", String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="liquid-card rounded-[20px] p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-sky-300" />
            <div>
              <h3 className="text-[15px] font-semibold text-white">
                Tambah Sumber Manifest (Multi-Source)
              </h3>
              <p className="text-[12px] text-white/55">
                Prioritas angka kecil dicoba duluan. Wajib pakai placeholder{" "}
                <code className="text-sky-300">{"{appid}"}</code>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="liquid-pill gel-interactive inline-flex items-center gap-1.5 rounded-[12px] px-3 py-1.5 text-[12px] font-semibold text-white/85"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

        <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nama (mis. Mirror Cadangan 2)"
            className="liquid-input rounded-[12px] px-3 py-2 text-[12.5px] text-white placeholder:text-white/35 md:col-span-3"
          />
          <select
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value)}
            className="liquid-input rounded-[12px] px-3 py-2 text-[12.5px] text-white md:col-span-2"
          >
            <option value="storage_zip" className="bg-slate-900">storage_zip</option>
            <option value="github_zip" className="bg-slate-900">github_zip</option>
            <option value="direct_zip" className="bg-slate-900">direct_zip</option>
          </select>
          <input
            type="text"
            value={urlTemplate}
            onChange={(e) => setUrlTemplate(e.target.value)}
            placeholder="https://codeload.github.com/OWNER/REPO/zip/refs/heads/{appid}"
            className="liquid-input rounded-[12px] px-3 py-2 font-mono text-[12px] text-white placeholder:text-white/35 md:col-span-5"
          />
          <input
            type="number"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            placeholder="Prioritas"
            className="liquid-input rounded-[12px] px-3 py-2 text-[12.5px] text-white md:col-span-1"
          />
          <button
            type="submit"
            disabled={saving || !name.trim() || !urlTemplate.trim()}
            className="liquid-btn-primary gel-interactive inline-flex items-center justify-center gap-1.5 rounded-[12px] px-3 py-2 text-[12.5px] font-semibold disabled:opacity-50 md:col-span-1"
          >
            <Plus className="h-4 w-4" />
            <span>Tambah</span>
          </button>
        </form>
      </div>

      <div className="liquid-card rounded-[20px] p-5">
        <h4 className="mb-3 text-[14px] font-semibold text-white">
          Daftar Sumber Aktif ({rows.length})
        </h4>
        {rows.length === 0 ? (
          <p className="text-[12.5px] text-white/50">
            Belum ada sumber di tabel manifest_sources.
          </p>
        ) : (
          <div className="space-y-2">
            {rows.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-white/10 bg-white/[0.03] px-3.5 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[11px] font-semibold text-sky-200">
                      #{row.priority}
                    </span>
                    <span className="text-[13px] font-semibold text-white">{row.name}</span>
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] text-white/65">
                      {row.source_type}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                        row.enabled
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-rose-500/20 text-rose-300"
                      }`}
                    >
                      {row.enabled ? "Aktif" : "Nonaktif"}
                    </span>
                  </div>
                  <div className="mt-1 truncate font-mono text-[11.5px] text-white/55">
                    {row.url_template}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === row.id}
                    onClick={() => void handleToggle(row)}
                    className="liquid-pill gel-interactive inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-[11.5px] font-semibold text-white/85"
                  >
                    <Power className="h-3.5 w-3.5" />
                    <span>{row.enabled ? "Matikan" : "Aktifkan"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === row.id}
                    onClick={() => void handleDelete(row)}
                    className="inline-flex items-center gap-1 rounded-[10px] border border-rose-400/30 bg-rose-500/15 px-2.5 py-1.5 text-[11.5px] font-semibold text-rose-200 hover:bg-rose-500/25"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
