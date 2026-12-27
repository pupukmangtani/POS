import { useEffect, useState } from "react";
import { Save, UserPlus, Store, Users } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { StoreSettings, User } from "../types";

interface SettingsPageProps {
  onSettingsUpdated: () => void;
}

export function SettingsPage({ onSettingsUpdated }: SettingsPageProps) {
  const [settings, setSettings] = useState<StoreSettings>({
    store_name: "Mangtani — Supply Farming",
    store_tagline: "Tumbuh Bersama Petani",
    store_address: "Jl. Palasari, Cibiru, Kota Bandung",
    store_phone: "0812-2021-8899",
    default_due_days: "14",
  });
  const [users, setUsers] = useState<User[]>([]);
  const [saving, setSaving] = useState(false);

  const [newUser, setNewUser] = useState({
    name: "",
    username: "",
    password: "",
    role: "kasir" as "owner" | "kasir",
  });

  async function load() {
    const [sRes, uRes] = await Promise.all([
      apiFetch<{ settings: StoreSettings }>("/api/settings"),
      apiFetch<{ users: User[] }>("/api/auth/users"),
    ]);
    if (sRes.settings) setSettings((prev) => ({ ...prev, ...sRes.settings }));
    setUsers(uRes.users);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ settings }),
      });
      onSettingsUpdated();
      alert("Pengaturan toko berhasil disimpan.");
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch("/api/auth/users", {
        method: "POST",
        body: JSON.stringify(newUser),
      });
      setNewUser({ name: "", username: "", password: "", role: "kasir" });
      await load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Gagal membuat akun.");
    }
  }

  async function toggleUserActive(u: User) {
    await apiFetch(`/api/auth/users/${u.id}`, {
      method: "PATCH",
      body: JSON.stringify({ is_active: u.is_active !== 1 }),
    });
    await load();
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-xl font-extrabold text-[#0D3B1E]">Pengaturan Toko & Akun</h1>
        <p className="text-xs text-slate-500">
          Atur identitas toko di struk digital serta akun akses Owner & Kasir
        </p>
      </div>

      {/* Store Profile */}
      <form
        onSubmit={handleSaveSettings}
        className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs"
      >
        <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900">
          <Store className="h-4 w-4 text-[#14532D]" /> Profil Kios (Muncul di Struk)
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">Nama Toko</label>
            <input
              value={settings.store_name}
              onChange={(e) => setSettings({ ...settings, store_name: e.target.value })}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">Slogan / Tagline</label>
            <input
              value={settings.store_tagline}
              onChange={(e) => setSettings({ ...settings, store_tagline: e.target.value })}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">Alamat Kios</label>
            <input
              value={settings.store_address}
              onChange={(e) => setSettings({ ...settings, store_address: e.target.value })}
              className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">No. WA Toko</label>
              <input
                value={settings.store_phone}
                onChange={(e) => setSettings({ ...settings, store_phone: e.target.value })}
                className="min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">Tempo Kasbon (Hari)</label>
              <input
                type="number"
                value={settings.default_due_days}
                onChange={(e) => setSettings({ ...settings, default_due_days: e.target.value })}
                className="font-mono-num min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
              />
            </div>
          </div>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#14532D] px-5 text-xs font-bold text-white hover:bg-[#0D3B1E]"
        >
          <Save className="h-4 w-4" /> {saving ? "Menyimpan..." : "Simpan Pengaturan"}
        </button>
      </form>

      {/* Account Management */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-2xs">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900">
          <Users className="h-4 w-4 text-[#14532D]" /> Manajemen Akun Pengguna
        </h2>

        <div className="mb-5 space-y-2">
          {users.map((u) => (
            <div
              key={u.id}
              className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs"
            >
              <div>
                <span className="font-bold text-slate-900">{u.name}</span>
                <span className="font-mono-num ml-2 text-slate-500">@{u.username}</span>
                <span className="ml-2 rounded-full bg-[#14532D]/10 px-2 py-0.5 text-[10px] font-bold uppercase text-[#14532D]">
                  {u.role}
                </span>
              </div>
              <button
                onClick={() => toggleUserActive(u)}
                className={`rounded-lg px-3 py-1 text-[11px] font-bold ${
                  u.is_active === 1
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-slate-200 text-slate-600"
                }`}
              >
                {u.is_active === 1 ? "Aktif" : "Nonaktif"}
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={handleCreateUser} className="border-t border-slate-100 pt-4">
          <p className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <UserPlus className="h-3.5 w-3.5" /> Tambah Akun Kasir / Owner
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <input
              required
              value={newUser.name}
              onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
              placeholder="Nama lengkap"
              className="min-h-[40px] rounded-xl border border-slate-200 px-3 text-xs"
            />
            <input
              required
              value={newUser.username}
              onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
              placeholder="Username"
              className="min-h-[40px] rounded-xl border border-slate-200 px-3 text-xs"
            />
            <input
              required
              type="password"
              minLength={6}
              value={newUser.password}
              onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
              placeholder="Password (min 6)"
              className="min-h-[40px] rounded-xl border border-slate-200 px-3 text-xs"
            />
            <div className="flex gap-2">
              <select
                value={newUser.role}
                onChange={(e) => setNewUser({ ...newUser, role: e.target.value as "owner" | "kasir" })}
                className="min-h-[40px] flex-1 rounded-xl border border-slate-200 px-2 text-xs font-semibold"
              >
                <option value="kasir">Kasir</option>
                <option value="owner">Owner</option>
              </select>
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-[#14532D] px-3 text-xs font-bold text-white hover:bg-[#0D3B1E]"
              >
                Tambah
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
