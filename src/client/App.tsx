import { useEffect, useState } from "react";
import { apiFetch, clearAuthStorage, getStoredToken } from "./lib/api";
import type { StoreSettings, User } from "./types";
import { Layout, type NavTab } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { PosPage } from "./pages/PosPage";
import { DashboardPage } from "./pages/DashboardPage";
import { KasbonPage } from "./pages/KasbonPage";
import { ProductsPage } from "./pages/ProductsPage";
import { TransactionsPage } from "./pages/TransactionsPage";
import { ExpensesPage } from "./pages/ExpensesPage";
import { SettingsPage } from "./pages/SettingsPage";

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<NavTab>("pos");
  const [settings, setSettings] = useState<Partial<StoreSettings>>({});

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
      .then((res) => {
        setUser(res.user);
        setActiveTab(res.user.role === "owner" ? "dashboard" : "pos");
        loadSettings();
      })
      .catch(() => {
        clearAuthStorage();
      })
      .finally(() => {
        setCheckingAuth(false);
      });
  }, []);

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
          setActiveTab(loggedInUser.role === "owner" ? "dashboard" : "pos");
          loadSettings();
        }}
      />
    );
  }

  function handleLogout() {
    clearAuthStorage();
    setUser(null);
  }

  return (
    <Layout user={user} activeTab={activeTab} onSelectTab={setActiveTab} onLogout={handleLogout}>
      {activeTab === "dashboard" && user.role === "owner" && <DashboardPage />}
      {activeTab === "pos" && <PosPage settings={settings} />}
      {activeTab === "kasbon" && <KasbonPage user={user} settings={settings} />}
      {activeTab === "products" && <ProductsPage user={user} />}
      {activeTab === "transactions" && <TransactionsPage user={user} settings={settings} />}
      {activeTab === "expenses" && user.role === "owner" && <ExpensesPage />}
      {activeTab === "settings" && user.role === "owner" && (
        <SettingsPage onSettingsUpdated={loadSettings} />
      )}
    </Layout>
  );
}

export default App;
