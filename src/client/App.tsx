import { useCallback, useEffect, useState } from "react";
import {
  apiFetch,
  clearAuthStorage,
  getStoredBranchId,
  getStoredToken,
  setStoredBranchId,
} from "./lib/api";
import type { Branch, StoreSettings, User } from "./types";
import { Layout, type NavTab } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { PosPage } from "./pages/PosPage";
import { DashboardPage } from "./pages/DashboardPage";
import { KasbonPage } from "./pages/KasbonPage";
import { ProductsPage } from "./pages/ProductsPage";
import { TransactionsPage } from "./pages/TransactionsPage";
import { ExpensesPage } from "./pages/ExpensesPage";
import { ApprovalsPage } from "./pages/ApprovalsPage";
import { AttendancePage } from "./pages/AttendancePage";
import { MyAttendancePage } from "./pages/MyAttendancePage";
import { PayrollPage } from "./pages/PayrollPage";
import { MyPayrollPage } from "./pages/MyPayrollPage";
import { PurchasesPage } from "./pages/PurchasesPage";
import { SettingsPage } from "./pages/SettingsPage";

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [branchReady, setBranchReady] = useState(false);
  const [branchError, setBranchError] = useState("");
  const [branches, setBranches] = useState<Branch[]>([]);
  const [activeBranchId, setActiveBranchId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>("pos");
  const [settings, setSettings] = useState<Partial<StoreSettings>>({});
  const [notificationRefreshSignal, setNotificationRefreshSignal] = useState(0);
  const [purchaseToOpen, setPurchaseToOpen] = useState<number | null>(null);
  const [pendingPurchaseCount, setPendingPurchaseCount] = useState<number | null>(null);

  const handleOpenPurchase = useCallback((purchaseId: number) => {
    setPurchaseToOpen(purchaseId);
    setActiveTab("purchases");
  }, []);

  const handleInitialPurchaseHandled = useCallback(() => {
    setPurchaseToOpen(null);
  }, []);

  async function loadBranches(currentUser: User) {
    setBranchReady(false);
    setBranchError("");
    try {
      const response = await apiFetch<{ branches: Branch[] }>("/api/branches");
      if (response.branches.length === 0) {
        throw new Error("Tidak ada cabang aktif yang tersedia untuk akun ini.");
      }

      const savedBranchId = getStoredBranchId();
      const sessionLocked = currentUser.role === "kasir" || currentUser.mode === "substitute";
      const selectedBranch = sessionLocked
        ? response.branches.find((branch) => branch.id === currentUser.branch_id) ??
          response.branches[0]
        : response.branches.find((branch) => branch.id === savedBranchId) ??
          response.branches.find((branch) => branch.is_primary === 1) ??
          response.branches[0];
      if (!selectedBranch) {
        throw new Error(
          sessionLocked
            ? "Cabang sesi tidak ditemukan atau sudah tidak aktif."
            : "Tidak ada cabang aktif yang dapat dipilih."
        );
      }

      setBranches(response.branches);
      setActiveBranchId(selectedBranch.id);
      setStoredBranchId(selectedBranch.id);
      await loadSettings();
    } catch (error) {
      setBranchError(error instanceof Error ? error.message : "Gagal memuat cabang.");
    } finally {
      setBranchReady(true);
    }
  }

  async function loadSettings() {
    try {
      const res = await apiFetch<{ settings: StoreSettings }>("/api/settings");
      setSettings(res.settings);
    } catch {
      // ignore if unauthenticated
    }
  }

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    apiFetch<{ user: User }>("/api/auth/me")
      .then(async (res) => {
        setUser(res.user);
        setActiveTab(
          res.user.role === "owner" && res.user.mode !== "substitute" ? "dashboard" : "pos"
        );
        await loadBranches(res.user);
      })
      .catch(() => {
        clearAuthStorage();
      })
      .finally(() => {
        setCheckingAuth(false);
      });
  }, []);

  useEffect(() => {
    if (!user || !branchReady || user.role !== "owner" || user.mode !== "normal") {
      setPendingPurchaseCount(null);
      return;
    }
    let active = true;
    apiFetch<{ purchases: Array<{ id: number }> }>(
      "/api/purchases?status=pending&branch_id=all&limit=100"
    )
      .then((response) => {
        if (active) setPendingPurchaseCount(response.purchases.length);
      })
      .catch(() => {
        if (active) setPendingPurchaseCount(null);
      });
    return () => {
      active = false;
    };
  }, [user, branchReady]);

  useEffect(() => {
    if (!user || user.role !== "kasir" || !branchReady || activeBranchId === null) return;
    let cancelled = false;
    let lastSentAt = 0;
    const sendHeartbeat = async () => {
      if (cancelled) return;
      lastSentAt = Date.now();
      try {
        await apiFetch("/api/attendance/heartbeat", { method: "POST" });
      } catch {
        // Heartbeat gagal tidak boleh mengganggu alur POS; coba lagi pada jadwal berikutnya.
      }
    };
    void sendHeartbeat();
    const intervalId = window.setInterval(() => {
      void sendHeartbeat();
    }, 5 * 60 * 1000);
    const handleVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastSentAt >= 5 * 60 * 1000
      ) {
        void sendHeartbeat();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [user, branchReady, activeBranchId]);

  // Guard tambahan: owner Mode Pengganti memakai permukaan kasir. Jika tab
  // owner-only masih aktif (state tersisa), alihkan ke POS sebelum halaman
  // owner dirender; guard render di bawah tetap mencegah mount/API owner-only.
  useEffect(() => {
    if (!user) return;
    const ownerNormal = user.role === "owner" && user.mode === "normal";
    const ownerOnlyTabs: NavTab[] = [
      "dashboard",
      "attendance",
      "payroll",
      "expenses",
      "settings",
    ];
    const cashierOnlyTabs: NavTab[] = ["my-attendance", "my-payroll"];
    if (!ownerNormal && ownerOnlyTabs.includes(activeTab)) {
      setActiveTab("pos");
    } else if (user.role !== "kasir" && cashierOnlyTabs.includes(activeTab)) {
      setActiveTab("pos");
    }
  }, [user, activeTab]);

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]">
        <div className="flex flex-col items-center gap-3">
          <img src="/mangtani_logo.png" alt="Mangtani" className="h-16 w-16 animate-pulse" />
          <p className="text-xs font-semibold text-[#14532D]">Memuat Mangtani POS...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onSuccess={(loggedInUser) => {
          setUser(loggedInUser);
          setActiveTab(
            loggedInUser.role === "owner" && loggedInUser.mode !== "substitute"
              ? "dashboard"
              : "pos"
          );
          void loadBranches(loggedInUser);
        }}
      />
    );
  }

  if (!branchReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]">
        <p className="text-xs font-semibold text-[#14532D]">Memuat data cabang...</p>
      </div>
    );
  }

  async function handleLogout() {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Sesi mungkin sudah berakhir; tetap bersihkan penyimpanan lokal.
    }
    clearAuthStorage();
    setUser(null);
    setBranchReady(false);
    setBranchError("");
    setActiveBranchId(null);
    setBranches([]);
    setSettings({});
    setActiveTab("pos");
    setPurchaseToOpen(null);
    setPendingPurchaseCount(null);
  }

  if (branchError || activeBranchId === null) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#F8FAFC] p-6 text-center">
        <p className="max-w-md text-sm font-semibold text-red-700">
          {branchError || "Cabang aktif tidak tersedia."}
        </p>
        <button
          onClick={handleLogout}
          className="rounded-xl bg-[#14532D] px-4 py-2 text-sm font-bold text-white"
        >
          Keluar
        </button>
      </div>
    );
  }

  async function refreshBranches() {
    const response = await apiFetch<{ branches: Branch[] }>("/api/branches");
    setBranches(response.branches);
  }

  function handleBranchChange(branchId: number) {
    setStoredBranchId(branchId);
    setActiveBranchId(branchId);
    void loadSettings();
  }

  return (
    <Layout
      user={user}
      branches={branches}
      activeBranchId={activeBranchId}
      onBranchChange={handleBranchChange}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onLogout={handleLogout}
      notificationRefreshSignal={notificationRefreshSignal}
      onOpenPurchase={handleOpenPurchase}
      pendingPurchaseCount={pendingPurchaseCount}
    >
      <div key={activeBranchId}>
        {activeTab === "dashboard" &&
          user.role === "owner" &&
          user.mode === "normal" && <DashboardPage />}
        {activeTab === "pos" && (
          <PosPage
            settings={settings}
            canCheckout={user.role !== "owner" || user.mode === "substitute"}
          />
        )}
        {activeTab === "kasbon" && <KasbonPage user={user} settings={settings} />}
        {activeTab === "products" && (
          <ProductsPage user={user} onOpenPurchases={() => setActiveTab("purchases")} />
        )}
        {activeTab === "purchases" && (
          <PurchasesPage
            user={user}
            branches={branches}
            activeBranchId={activeBranchId}
            initialPurchaseId={purchaseToOpen}
            onInitialPurchaseHandled={handleInitialPurchaseHandled}
            onPendingCountChanged={setPendingPurchaseCount}
            onChanged={() => setNotificationRefreshSignal((value) => value + 1)}
          />
        )}
        {activeTab === "transactions" && <TransactionsPage user={user} settings={settings} />}
        {activeTab === "approvals" && (
          <ApprovalsPage
            user={user}
            branches={branches}
            activeBranchId={activeBranchId}
            onChanged={() => setNotificationRefreshSignal((n) => n + 1)}
          />
        )}
        {activeTab === "attendance" &&
          user.role === "owner" &&
          user.mode !== "substitute" && <AttendancePage />}
        {activeTab === "my-attendance" && user.role === "kasir" && <MyAttendancePage />}
        {activeTab === "payroll" &&
          user.role === "owner" &&
          user.mode !== "substitute" && (
            <PayrollPage branches={branches} activeBranchId={activeBranchId} />
          )}
        {activeTab === "my-payroll" && user.role === "kasir" && <MyPayrollPage user={user} />}
        {activeTab === "expenses" &&
          user.role === "owner" &&
          user.mode === "normal" && <ExpensesPage />}
        {activeTab === "settings" &&
          user.role === "owner" &&
          user.mode !== "substitute" && (
            <SettingsPage
              currentUser={user}
              branches={branches}
              activeBranchId={activeBranchId}
              onBranchesUpdated={refreshBranches}
              onSettingsUpdated={loadSettings}
              onOpenAttendance={() => setActiveTab("attendance")}
            />
          )}
      </div>
    </Layout>
  );
}

export default App;
