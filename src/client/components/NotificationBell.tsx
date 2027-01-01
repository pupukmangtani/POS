import { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, Volume2, VolumeX, X } from "lucide-react";
import { apiFetch, formatDateTimeWib } from "../lib/api";
import {
  isNotificationSoundEnabled,
  playNotificationChime,
  setNotificationSoundEnabled,
} from "../lib/notifications";
import type { NotificationItem } from "../types";

interface NotificationBellProps {
  variant?: "dark" | "light";
  onOpenApprovals: () => void;
  onOpenPurchase?: (purchaseId: number) => void;
  refreshSignal?: number;
}

export function NotificationBell({
  variant = "light",
  onOpenApprovals,
  onOpenPurchase,
  refreshSignal = 0,
}: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(() => isNotificationSoundEnabled());
  const prevUnreadRef = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  async function loadNotifications() {
    if (
      containerRef.current &&
      containerRef.current.offsetParent === null &&
      !open
    ) {
      return;
    }
    try {
      const res = await apiFetch<{
        notifications: NotificationItem[];
        unread_count: number;
      }>("/api/notifications?limit=30");
      setItems(res.notifications);
      setUnreadCount(res.unread_count);
      if (
        prevUnreadRef.current !== null &&
        res.unread_count > prevUnreadRef.current
      ) {
        playNotificationChime();
      }
      prevUnreadRef.current = res.unread_count;
    } catch {
      // Abaikan error polling sementara
    }
  }

  useEffect(() => {
    void loadNotifications();
    const timer = window.setInterval(() => {
      void loadNotifications();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [refreshSignal]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  async function handleMarkRead(item: NotificationItem) {
    if (!item.read_at) {
      try {
        await apiFetch(`/api/notifications/${item.id}/read`, { method: "POST" });
        setItems((prev) =>
          prev.map((n) =>
            n.id === item.id ? { ...n, read_at: new Date().toISOString() } : n
          )
        );
        setUnreadCount((prev) => {
          const next = Math.max(0, prev - 1);
          prevUnreadRef.current = next;
          return next;
        });
      } catch {
        // ignore
      }
    }
    if (item.reference_type === "approval") {
      setOpen(false);
      onOpenApprovals();
    } else if (item.reference_type === "purchase" && onOpenPurchase) {
      const purchaseId = Number(item.reference_id);
      if (Number.isSafeInteger(purchaseId) && purchaseId > 0) {
        setOpen(false);
        onOpenPurchase(purchaseId);
      }
    }
  }

  async function handleMarkAllRead() {
    try {
      await apiFetch("/api/notifications/read-all", { method: "POST" });
      const now = new Date().toISOString();
      setItems((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? now })));
      setUnreadCount(0);
      prevUnreadRef.current = 0;
    } catch {
      // ignore
    }
  }

  function handleToggleSound() {
    const next = !soundEnabled;
    setSoundEnabled(next);
    setNotificationSoundEnabled(next);
    if (next) playNotificationChime();
  }

  const buttonClasses =
    variant === "dark"
      ? "relative inline-flex items-center justify-center rounded-xl border border-white/15 bg-white/10 p-2 text-emerald-100 transition hover:bg-white/20 hover:text-white"
      : "relative inline-flex items-center justify-center rounded-xl border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-50";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadNotifications();
        }}
        className={buttonClasses}
        aria-label="Notifikasi"
      >
        <Bell className="h-4.5 w-4.5" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-[#E65C1C] px-1 font-mono-num text-[10px] font-extrabold text-white shadow-xs">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl ${
            variant === "dark"
              ? "fixed bottom-20 left-4 lg:absolute lg:bottom-auto lg:left-full lg:top-0 lg:ml-3"
              : "fixed right-4 top-16 lg:absolute lg:right-0 lg:top-full lg:mt-2"
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 bg-[#F8FAFC] px-4 py-3">
            <div>
              <h3 className="text-xs font-extrabold text-[#0D3B1E]">Notifikasi</h3>
              <p className="text-[11px] text-slate-500">
                {unreadCount > 0 ? `${unreadCount} belum dibaca` : "Semua sudah dibaca"}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleToggleSound}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
                title={soundEnabled ? "Matikan suara notifikasi" : "Aktifkan suara notifikasi"}
                aria-label={soundEnabled ? "Matikan suara" : "Aktifkan suara"}
              >
                {soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-[#14532D]" />
                ) : (
                  <VolumeX className="h-4 w-4 text-slate-400" />
                )}
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-[#14532D]"
                  title="Tandai semua dibaca"
                  aria-label="Tandai semua dibaca"
                >
                  <CheckCheck className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70"
                aria-label="Tutup notifikasi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500">
                Belum ada notifikasi.
              </p>
            ) : (
              items.map((item) => {
                const isUnread = !item.read_at;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleMarkRead(item)}
                    className={`flex w-full flex-col gap-0.5 px-4 py-3 text-left transition hover:bg-slate-50 ${
                      isUnread ? "bg-[#F4C414]/10" : "bg-white"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`text-xs ${
                          isUnread ? "font-extrabold text-[#0D3B1E]" : "font-semibold text-slate-700"
                        }`}
                      >
                        {item.title}
                      </span>
                      {isUnread && (
                        <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#E65C1C]" />
                      )}
                    </div>
                    {item.message && (
                      <p className="text-[11px] leading-relaxed text-slate-600">
                        {item.message}
                      </p>
                    )}
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                      <span>{item.branch_name || "Global"}</span>
                      <span>{formatDateTimeWib(item.created_at)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
