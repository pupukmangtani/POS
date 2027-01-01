import { useEffect, useState, type ReactNode } from "react";
import {
  LayoutDashboard,
  ShoppingBag,
  Package,
  BookOpenCheck,
  ReceiptText,
  Wallet,
  Settings,
  LogOut,
  Download,
  Menu,
  X,
  ClipboardCheck,
  CalendarCheck,
  CalendarDays,
  ShoppingCart,
} from "lucide-react";
import type { Branch, User } from "../types";
import { NotificationBell } from "./NotificationBell";

export type NavTab =
  | "dashboard"
  | "pos"
  | "products"
  | "kasbon"
  | "transactions"
  | "expenses"
  | "approvals"
  | "attendance"
  | "my-attendance"
  | "payroll"
  | "my-payroll"
  | "purchases"
  | "settings";

interface LayoutProps {
  user: User;
  branches: Branch[];
  activeBranchId: number;
  onBranchChange: (branchId: number) => void;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onLogout: () => void;
  notificationRefreshSignal?: number;
  pendingPurchaseCount?: number | null;
  onOpenPurchase: (purchaseId: number) => void;
  children: ReactNode;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function Layout({
  user,
  branches,
  activeBranchId,
  onBranchChange,
  activeTab,
  onSelectTab,
  onLogout,
  notificationRefreshSignal = 0,
  pendingPurchaseCount = null,
  onOpenPurchase,
  children,
}: LayoutProps) {
  // Satu-satunya pemilik akses owner penuh adalah owner mode normal.
  // Owner Mode Pengganti diperlakukan setara kasir untuk seluruh permukaan UI.
  const isOwnerNormal = user.role === "owner" && user.mode === "normal";
  const isSubstitute = user.role === "owner" && user.mode === "substitute";
  const canSwitchBranch = isOwnerNormal;
  const activeBranch = branches.find((branch) => branch.id === activeBranchId);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  async function handleInstallPwa() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setInstallPrompt(null);
    }
  }

  const navItems: Array<{ id: NavTab; label: string; shortLabel: string; icon: typeof ShoppingBag }> = [
    ...(isOwnerNormal
      ? [{ id: "dashboard" as const, label: "Dashboard Owner", shortLabel: "Laporan", icon: LayoutDashboard }]
      : []),
    { id: "pos", label: "POS Kasir", shortLabel: "Kasir", icon: ShoppingBag },
    { id: "kasbon", label: "Pelanggan & Kasbon", shortLabel: "Kasbon", icon: BookOpenCheck },
    {
      id: "products",
      label: isOwnerNormal ? "Produk & Stok" : "Cek Stok Produk",
      shortLabel: "Stok",
      icon: Package,
    },
    {
      id: "transactions",
      label: isOwnerNormal ? "Riwayat Transaksi" : "Transaksi Hari Ini",
      shortLabel: "Riwayat",
      icon: ReceiptText,
    },
    {
      id: "approvals",
      label: isOwnerNormal ? "Kotak Approval" : "Pengajuan Saya",
      shortLabel: "Approval",
      icon: ClipboardCheck,
    },
    {
      id: "purchases",
      label: "Pembelian",
      shortLabel: "Beli",
      icon: ShoppingCart,
    },
    ...(isOwnerNormal
      ? [
          {
            id: "attendance" as const,
            label: "Absensi",
            shortLabel: "Absensi",
            icon: CalendarCheck,
          },
          {
            id: "payroll" as const,
            label: "Gaji",
            shortLabel: "Gaji",
            icon: Wallet,
          },
        ]
      : []),
    ...(isOwnerNormal
      ? [
          { id: "expenses" as const, label: "Pengeluaran Kios", shortLabel: "Biaya", icon: Wallet },
          { id: "settings" as const, label: "Pengaturan", shortLabel: "Atur", icon: Settings },
        ]
      : user.role === "kasir"
        ? [
            {
              id: "my-attendance" as const,
              label: "Absensi Saya",
              shortLabel: "Absensi",
              icon: CalendarDays,
            },
            {
              id: "my-payroll" as const,
              label: "Slip Gaji",
              shortLabel: "Gaji",
              icon: Wallet,
            },
          ]
        : []),
  ];

  const mobileNavItems = navItems.slice(0, 4);

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200/80 bg-[#0D3B1E] text-white lg:flex">
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-5 py-5">
          <div className="flex items-center gap-3">
            <img
              src="/mangtani_logo.png"
              alt="Mangtani"
              className="h-11 w-11 rounded-full bg-white p-0.5 object-contain shadow-xs"
            />
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-white">MANGTANI</h1>
              <p className="text-[11px] font-medium text-[#F4C414]">Tumbuh Bersama Petani</p>
            </div>
          </div>
          <NotificationBell
            variant="dark"
            refreshSignal={notificationRefreshSignal}
            onOpenApprovals={() => onSelectTab("approvals")}
            onOpenPurchase={onOpenPurchase}
          />
        </div>

        <div className="border-b border-white/10 px-4 py-3">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-100/70">
            Cabang aktif
          </label>
          {canSwitchBranch ? (
            <select
              value={activeBranchId}
              onChange={(e) => onBranchChange(Number(e.target.value))}
              className="mt-1.5 min-h-[38px] w-full rounded-lg border border-white/20 bg-white/10 px-2.5 text-xs font-bold text-white outline-none"
            >
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id} className="text-slate-900">
                  {branch.name}
                </option>
              ))}
            </select>
          ) : (
            <div className="mt-1.5">
              <p className="truncate text-sm font-bold text-white">{activeBranch?.name}</p>
              <p className="mt-1 text-[10px] font-semibold text-emerald-100/70">
                {isSubstitute ? "Mode Pengganti · sesi terkunci" : "Sesi cabang terkunci"}
              </p>
            </div>
          )}
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition ${
                  active
                    ? "bg-[#F4C414] font-semibold text-[#0D3B1E] shadow-xs"
                    : "text-emerald-100/85 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-4.5 w-4.5 shrink-0" />
                <span>{item.label}</span>
                {item.id === "purchases" && pendingPurchaseCount !== null && pendingPurchaseCount > 0 && (
                  <span className="ml-auto rounded-full bg-[#E65C1C] px-2 py-0.5 font-mono-num text-[10px] font-extrabold text-white">
                    {pendingPurchaseCount >= 100 ? "99+" : pendingPurchaseCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-white/10 p-4">
          {installPrompt && (
            <button
              onClick={handleInstallPwa}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#F4C414] px-3 py-2 text-xs font-bold text-[#0D3B1E] shadow-xs transition hover:bg-[#F4C414]/90"
            >
              <Download className="h-4 w-4" />
              Install Aplikasi
            </button>
          )}
          <div className="flex items-center justify-between rounded-xl bg-white/10 px-3 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{user.name}</p>
              <p className="text-[11px] uppercase tracking-wider text-[#F4C414]">
                {user.role}
                {isSubstitute ? " · Pengganti" : ""}
              </p>
            </div>
          </div>
          <button
            onClick={onLogout}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
            Keluar Akun
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile/Tablet Top Bar */}
        <header className="sticky top-0 z-30 flex flex-col gap-2 border-b border-slate-200/80 bg-white/95 px-4 py-3 backdrop-blur-sm lg:hidden">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <img
                src="/mangtani_logo.png"
                alt="Mangtani"
                className="h-9 w-9 rounded-full border border-slate-200 object-contain"
              />
              <div>
                <span className="block text-sm font-extrabold text-[#14532D]">Mangtani POS</span>
                <span className="block text-[11px] text-slate-500">
                  {user.name} · <span className="font-semibold uppercase text-[#14532D]">{user.role}</span>
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {installPrompt && (
                <button
                  onClick={handleInstallPwa}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#F4C414] px-2.5 py-1.5 text-xs font-bold text-[#0D3B1E] shadow-2xs"
                >
                  <Download className="h-3.5 w-3.5" />
                  Install
                </button>
              )}
              <NotificationBell
                variant="light"
                refreshSignal={notificationRefreshSignal}
                onOpenApprovals={() => onSelectTab("approvals")}
                onOpenPurchase={onOpenPurchase}
              />
              {canSwitchBranch && (
                <button
                  onClick={() => onSelectTab(activeTab === "settings" ? "dashboard" : "settings")}
                  className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
                  aria-label="Pengaturan"
                >
                  <Settings className="h-4.5 w-4.5" />
                </button>
              )}
              <button
                onClick={onLogout}
                className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-red-50 hover:text-red-600"
                aria-label="Keluar"
              >
                <LogOut className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>
          <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-500">
            Cabang
            {canSwitchBranch ? (
              <select
                value={activeBranchId}
                onChange={(e) => onBranchChange(Number(e.target.value))}
                className="min-h-[34px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-800"
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="truncate text-xs font-bold text-[#14532D]">{activeBranch?.name}</span>
                {isSubstitute && (
                  <span className="shrink-0 rounded-full bg-[#F4C414]/30 px-2 py-0.5 text-[10px] font-bold text-[#7A5B00]">
                    Mode Pengganti
                  </span>
                )}
              </span>
            )}
          </label>
        </header>

        <main className="min-w-0 flex-1 pb-24 lg:pb-0">{children}</main>
      </div>

      {/* Mobile/Tablet Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-1 py-1.5 backdrop-blur-md lg:hidden">
        <div className="mx-auto flex max-w-lg items-center justify-around gap-0.5">
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  onSelectTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-medium transition sm:px-2.5 sm:text-[11px] ${
                  active ? "bg-[#14532D]/10 font-bold text-[#14532D]" : "text-slate-500"
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="max-w-full truncate">{item.shortLabel}</span>
              </button>
            );
          })}
          {navItems.length > mobileNavItems.length && (
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-medium transition sm:px-2.5 sm:text-[11px] ${
                navItems.slice(4).some((item) => item.id === activeTab)
                  ? "bg-[#14532D]/10 font-bold text-[#14532D]"
                  : "text-slate-500"
              }`}
            >
              <Menu className="h-5 w-5 shrink-0" />
              <span className="max-w-full truncate">Lainnya</span>
            </button>
          )}
        </div>
      </nav>

      {/* Mobile Owner Overflow Menu Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-slate-900/40 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl bg-white p-5 pb-8 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-extrabold text-[#0D3B1E]">
                {isOwnerNormal ? "Menu Back Office" : "Menu Kasir"}
              </span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {navItems.slice(4).map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      onSelectTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center gap-2.5 rounded-xl border p-3 text-left text-xs font-bold transition ${
                      active
                        ? "border-[#14532D] bg-[#14532D]/10 text-[#14532D]"
                        : "border-slate-200 bg-slate-50 text-slate-700"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                    {item.id === "purchases" && pendingPurchaseCount !== null && pendingPurchaseCount > 0 && (
                      <span className="ml-auto rounded-full bg-[#E65C1C] px-2 py-0.5 font-mono-num text-[10px] font-extrabold text-white">
                        {pendingPurchaseCount >= 100 ? "99+" : pendingPurchaseCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
