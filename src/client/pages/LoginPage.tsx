import { useEffect, useState } from "react";
import {
  Lock,
  User as UserIcon,
  ArrowRight,
  ArrowLeft,
  Sprout,
  Building2,
  Check,
  Info,
  UserCog,
} from "lucide-react";
import {
  ApiError,
  apiFetch,
  clearLoginNotice,
  getLoginNotice,
  setAuthStorage,
} from "../lib/api";
import type { BranchOption, User } from "../types";

interface LoginPageProps {
  onSuccess: (user: User) => void;
}

function BranchChoiceList({
  branches,
  selectedId,
  onSelect,
}: {
  branches: BranchOption[];
  selectedId: string;
  onSelect: (branchId: string) => void;
}) {
  return (
    <div className="grid gap-2">
      {branches.map((branch) => {
        const selected = String(branch.id) === selectedId;
        return (
          <button
            key={branch.id}
            type="button"
            onClick={() => onSelect(String(branch.id))}
            className={`flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
              selected
                ? "border-[#14532D] bg-[#14532D]/5 ring-2 ring-[#14532D]/10"
                : "border-slate-200 bg-white hover:border-[#14532D]/40"
            }`}
          >
            <span
              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                selected
                  ? "border-[#14532D] bg-[#14532D] text-white"
                  : "border-slate-300 bg-white text-transparent"
              }`}
            >
              <Check className="h-3 w-3" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-slate-900">{branch.name}</span>
              {branch.address && (
                <span className="mt-0.5 block text-xs text-slate-500">{branch.address}</span>
              )}
              <span className="mt-1.5 flex flex-wrap gap-1.5">
                {branch.is_primary === 1 && (
                  <span className="rounded-full bg-[#14532D]/10 px-2 py-0.5 text-[10px] font-bold text-[#14532D]">
                    Cabang utama
                  </span>
                )}
                {branch.source === "substitute" && (
                  <span className="rounded-full bg-[#F4C414]/25 px-2 py-0.5 text-[10px] font-bold text-[#7A5B00]">
                    Izin pengganti
                  </span>
                )}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice] = useState(() => getLoginNotice());

  const [loginMode, setLoginMode] = useState<"normal" | "substitute">("normal");
  const [branchOptions, setBranchOptions] = useState<BranchOption[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [branchPrompt, setBranchPrompt] = useState("");

  const [substituteBranches, setSubstituteBranches] = useState<BranchOption[]>([]);
  const [selectedSubstituteBranchId, setSelectedSubstituteBranchId] = useState("");
  const [loadingSubstitute, setLoadingSubstitute] = useState(false);
  const [substituteMessage, setSubstituteMessage] = useState("");

  useEffect(() => {
    clearLoginNotice();
  }, []);

  function resetSelection() {
    setBranchOptions([]);
    setSelectedBranchId("");
    setBranchPrompt("");
  }

  async function openSubstituteMode() {
    setError("");
    resetSelection();
    setLoginMode("substitute");
    setSubstituteMessage("");
    setSelectedSubstituteBranchId("");
    setLoadingSubstitute(true);
    try {
      const res = await apiFetch<{ branches: BranchOption[] }>("/api/auth/substitute-branches");
      setSubstituteBranches(res.branches);
      if (res.branches.length === 1) {
        setSelectedSubstituteBranchId(String(res.branches[0].id));
      }
      if (res.branches.length === 0) {
        setSubstituteMessage(
          "Tidak ada kasir yang ditandai tidak hadir hari ini di cabang aktif. Mode Pengganti hanya tersedia untuk menggantikan kasir yang absen."
        );
      }
    } catch (err) {
      setSubstituteBranches([]);
      setError(err instanceof Error ? err.message : "Gagal memuat daftar cabang pengganti.");
    } finally {
      setLoadingSubstitute(false);
    }
  }

  function closeSubstituteMode() {
    setLoginMode("normal");
    setError("");
    resetSelection();
  }

  async function submitLogin(branchId?: number) {
    setError("");
    setLoading(true);
    try {
      const payload: Record<string, unknown> = { username, password };
      if (loginMode === "substitute") {
        payload.mode = "substitute";
        payload.branch_id = branchId ?? Number(selectedSubstituteBranchId);
      } else if (branchId !== undefined) {
        payload.branch_id = branchId;
      }

      const data = await apiFetch<{ token: string; user: User }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      clearLoginNotice();
      setAuthStorage(data.token, data.user);
      onSuccess(data.user);
    } catch (err) {
      if (err instanceof ApiError && loginMode === "normal") {
        const code = typeof err.data.code === "string" ? err.data.code : "";
        const rawBranches = Array.isArray(err.data.branches) ? err.data.branches : [];
        const branches = rawBranches.filter(
          (item): item is BranchOption =>
            typeof item === "object" && item !== null && typeof (item as { id?: unknown }).id === "number"
        );
        if (
          (code === "BRANCH_SELECTION_REQUIRED" || code === "BRANCH_NOT_ALLOWED") &&
          branches.length > 0
        ) {
          setBranchOptions(branches);
          const fallback =
            (code === "BRANCH_NOT_ALLOWED"
              ? branches.find((branch) => branch.id !== branchId)
              : branches.find((branch) => branch.is_primary === 1)) ?? branches[0];
          setSelectedBranchId(String(fallback.id));
          setBranchPrompt(
            code === "BRANCH_NOT_ALLOWED"
              ? "Cabang tersebut tidak diizinkan untuk akun ini. Pilih cabang lain yang tersedia."
              : err.message || "Pilih cabang untuk melanjutkan login."
          );
          return;
        }
      }
      setError(err instanceof Error ? err.message : "Gagal masuk.");
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (loginMode === "substitute") {
      if (!selectedSubstituteBranchId) {
        setError("Pilih cabang yang akan digantikan terlebih dahulu.");
        return;
      }
      await submitLogin(Number(selectedSubstituteBranchId));
      return;
    }
    if (branchOptions.length > 0) {
      if (!selectedBranchId) {
        setError("Pilih cabang login terlebih dahulu.");
        return;
      }
      await submitLogin(Number(selectedBranchId));
      return;
    }
    await submitLogin();
  }

  const requiresBranchChoice = loginMode === "normal" && branchOptions.length > 0;
  const submitDisabled =
    loading ||
    (loginMode === "substitute" &&
      (loadingSubstitute || substituteBranches.length === 0 || !selectedSubstituteBranchId));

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

        {notice && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {loginMode === "substitute" && (
          <div className="mb-4 rounded-2xl border border-[#14532D]/20 bg-[#14532D]/5 p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <UserCog className="mt-0.5 h-4 w-4 shrink-0 text-[#14532D]" />
                <div>
                  <p className="text-sm font-bold text-[#0D3B1E]">Owner Mode Pengganti</p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Masuk sebagai pengganti kasir yang ditandai tidak hadir hari ini. Sesi cabang
                    terkunci untuk akun ini.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeSubstituteMode}
                className="shrink-0 rounded-lg p-1 text-slate-500 hover:bg-white hover:text-slate-700"
                aria-label="Kembali ke login normal"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Cabang dengan kasir absen
              </p>
              {loadingSubstitute ? (
                <p className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-500">
                  Memuat cabang...
                </p>
              ) : substituteBranches.length > 0 ? (
                <BranchChoiceList
                  branches={substituteBranches}
                  selectedId={selectedSubstituteBranchId}
                  onSelect={setSelectedSubstituteBranchId}
                />
              ) : (
                substituteMessage && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-800">
                    {substituteMessage}
                  </p>
                )
              )}
            </div>
          </div>
        )}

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
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (branchOptions.length > 0) resetSelection();
                }}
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

          {requiresBranchChoice && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50/80 p-4">
              <div className="mb-1.5 flex items-start gap-2">
                <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="text-sm font-bold text-amber-900">Pilih Cabang Login</p>
                  <p className="mt-0.5 text-xs text-amber-800">{branchPrompt}</p>
                </div>
              </div>
              <div className="mt-3">
                <BranchChoiceList
                  branches={branchOptions}
                  selectedId={selectedBranchId}
                  onSelect={setSelectedBranchId}
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitDisabled}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#14532D] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#0D3B1E] disabled:opacity-60"
          >
            {loading
              ? "Memproses..."
              : loginMode === "substitute"
              ? "Masuk Mode Pengganti"
              : requiresBranchChoice
              ? "Masuk ke Cabang Terpilih"
              : "Masuk ke Aplikasi"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        {loginMode === "normal" && (
          <div className="mt-5 border-t border-slate-100 pt-4 text-center">
            <button
              type="button"
              onClick={openSubstituteMode}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14532D] hover:underline"
            >
              <UserCog className="h-3.5 w-3.5" />
              Login Owner Mode Pengganti
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
