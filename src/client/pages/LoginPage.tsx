import { useState } from "react";
import { Lock, User as UserIcon, ArrowRight, Sprout } from "lucide-react";
import { apiFetch, setAuthStorage } from "../lib/api";
import type { User } from "../types";

interface LoginPageProps {
  onSuccess: (user: User) => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data = await apiFetch<{ token: string; user: User }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      setAuthStorage(data.token, data.user);
      onSuccess(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal masuk.");
    } finally {
      setLoading(false);
    }
  }


  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-[#F8FAFC] via-emerald-50/40 to-amber-50/40 p-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-200/80 bg-white p-6 shadow-xl shadow-slate-200/50 sm:p-8">
        <div className="mb-6 text-center">
          <img
            src="/mangtani_logo.png"
            alt="Mangtani"
            className="mx-auto mb-3 h-24 w-24 rounded-full border border-slate-100 bg-white p-1 object-contain shadow-sm"
          />
          <h1 className="text-2xl font-extrabold tracking-tight text-[#0D3B1E]">Mangtani POS</h1>
          <p className="mt-1 flex items-center justify-center gap-1.5 text-sm font-medium text-[#14532D]">
            <Sprout className="h-4 w-4 text-[#F4C414]" />
            Tumbuh Bersama Petani · Palasari, Cibiru
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-[#E65C1C]/30 bg-[#E65C1C]/10 px-4 py-3 text-sm font-medium text-[#E65C1C]">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500">
              Username
            </label>
            <div className="relative">
              <UserIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Masukkan username"
                required
                className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/60 pl-10 pr-4 text-sm font-medium text-slate-900 outline-none transition focus:border-[#14532D] focus:bg-white focus:ring-2 focus:ring-[#14532D]/15"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan password"
                required
                className="min-h-[46px] w-full rounded-xl border border-slate-200 bg-slate-50/60 pl-10 pr-4 text-sm font-medium text-slate-900 outline-none transition focus:border-[#14532D] focus:bg-white focus:ring-2 focus:ring-[#14532D]/15"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#14532D] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#0D3B1E] disabled:opacity-60"
          >
            {loading ? "Memproses..." : "Masuk ke Aplikasi"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

      </div>
    </div>
  );
}
