'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { usePathname } from 'next/navigation';
import Image from 'next/image';
import {
  getBankNotifications,
  markBankNotificationsRead,
  clearBankNotifications,
  deleteBankNotification,
} from '@/app/actions';
import type { BankNotification } from '@/lib/db';
import { isDeutscheBank, formatGermanDateTime } from '@/lib/bankLocale';

const getBankLogo = (bankName: string) => {
  if (!bankName) return '/logos/logo.svg';
  switch (bankName.toLowerCase().replace(/ \(s2s\)$/, '')) {
    case 'bca': return '/logos/bca-2.png';
    case 'bni': return '/logos/bni.png';
    case 'bri': return '/logos/bri.webp';
    case 'bank banten': return '/logos/bank-banten.png';
    case 'core bank': return '/logos/core-bank.png';
    case 'bank mandiri': return '/logos/mandiri.png';
    case 'deutsche bank': return '/logos/deutsche-bank.svg';
    case 'bank jatim': return '/logos/bank-jatim.png';
    default: return '/logos/logo.svg';
  }
};

const resolveNotifLogo = (n: BankNotification): string => {
  if (n.iconBank) return getBankLogo(n.iconBank);
  const match = n.message.match(/^(?:Dana (?:berhasil )?masuk dari|Transfer ke|Funds (?:successfully )?(?:received|entered) from|Transfer to|Remittance to)\s+(.+?)\s+\(/i);
  if (match?.[1]) return getBankLogo(match[1]);
  return getBankLogo(n.bankName);
};

const resolveNotifDate = (n: BankNotification, isDeutsche: boolean): string => {
  if (isDeutsche && n.createdAt) {
    const parsed = new Date(n.createdAt).getTime();
    if (Number.isFinite(parsed)) return formatGermanDateTime(parsed);
  }
  return n.date;
};

export default function BankNotifications() {
  const pathname = usePathname();
  const [bankName, setBankName] = useState('BCA');
  const [notifications, setNotifications] = useState<BankNotification[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [toast, setToast] = useState<BankNotification | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const shownIdsRef = useRef<Set<string>>(new Set());
  const latestTopIdRef = useRef<string | null>(null);
  const initializedRef = useRef<boolean>(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const fetchNotifications = useCallback(async (targetBank: string) => {
    try {
      const list = await getBankNotifications(targetBank);
      if (!Array.isArray(list)) return;
      setNotifications(list);

      const topId = list[0]?.id ?? null;
      if (initializedRef.current && topId && topId !== latestTopIdRef.current) {
        window.dispatchEvent(new Event('bank-live-sync'));
      }
      latestTopIdRef.current = topId;
      initializedRef.current = true;

      const newestUnread = list.find((n) => !n.read && !shownIdsRef.current.has(n.id));
      if (newestUnread) {
        shownIdsRef.current.add(newestUnread.id);
        setToast(newestUnread);
      }
    } catch {
      // Ignore transient network errors during background polling
    }
  }, []);

  useEffect(() => {
    const selected = localStorage.getItem('selectedBank') || 'BCA';
    setBankName(selected);
    fetchNotifications(selected);
  }, [pathname, fetchNotifications]);

  useEffect(() => {
    const onRefresh = () => {
      const selected = localStorage.getItem('selectedBank') || 'BCA';
      setBankName(selected);
      fetchNotifications(selected);
    };
    window.addEventListener('refresh-notifications', onRefresh);

    const pollInterval = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      const selected = localStorage.getItem('selectedBank') || 'BCA';
      setBankName(selected);
      fetchNotifications(selected);
    }, 3000);

    return () => {
      window.removeEventListener('refresh-notifications', onRefresh);
      clearInterval(pollInterval);
    };
  }, [fetchNotifications]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;
  const isDeutsche = isDeutscheBank(bankName);
  const numberLocale = isDeutsche ? 'en-US' : 'id-ID';

  const handleToggle = async () => {
    const nextOpen = !isOpen;
    setIsOpen(nextOpen);
    if (nextOpen && unreadCount > 0) {
      await markBankNotificationsRead(bankName);
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    }
  };

  const handleClear = async () => {
    await clearBankNotifications(bankName);
    setNotifications([]);
  };

  const handleDeleteOne = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    const res = await deleteBankNotification(id, bankName);
    if (res.success) {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      if (toast?.id === id) setToast(null);
      shownIdsRef.current.delete(id);
    }
    setDeletingId(null);
  };

  return (
    <>
      {/* Real-time Floating Toast Notification */}
      {toast && (
        <div
          className={`fixed top-4 left-1/2 -translate-x-1/2 md:left-auto md:translate-x-0 md:top-8 md:right-24 z-[60] max-w-sm w-[calc(100%-2rem)] rounded-2xl p-4 border backdrop-blur-xl shadow-2xl animate-in fade-in slide-in-from-top-3 duration-300 ${
            toast.type === 'in'
              ? 'bg-slate-900/95 border-emerald-500/40'
              : 'bg-slate-900/95 border-red-500/40'
          }`}
        >
          <div className="flex items-start space-x-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 p-1.5 border ${
                toast.type === 'in'
                  ? 'bg-emerald-500/15 border-emerald-500/30'
                  : 'bg-red-500/15 border-red-500/30'
              }`}
            >
              <Image
                src={resolveNotifLogo(toast)}
                alt={toast.iconBank || toast.bankName}
                width={32}
                height={32}
                unoptimized
                className="object-contain w-full h-full"
              />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between">
                <span
                  className={`text-xs font-semibold uppercase tracking-wider ${
                    toast.type === 'in' ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {toast.title} • {toast.bankName}
                </span>
                <button
                  onClick={() => setToast(null)}
                  className="text-slate-500 hover:text-white text-xs ml-2 cursor-pointer"
                >
                  ✕
                </button>
              </div>
              <div className="text-white font-semibold font-mono text-sm mt-0.5">
                {toast.type === 'in' ? '+' : '-'} Rp. {toast.amount.toLocaleString(isDeutsche ? 'en-US' : 'id-ID')}
              </div>
              <p className="text-slate-400 text-xs mt-0.5 truncate">{toast.message}</p>
            </div>
          </div>
        </div>
      )}

      {/* Bell Button + Dropdown in Top Right */}
      <div ref={containerRef} className="fixed top-4 right-4 md:top-8 md:right-8 z-50">
        <button
          onClick={handleToggle}
          title={isDeutsche ? `Notifications ${bankName.replace(/ \(S2S\)$/i, '')}` : `Notifikasi ${bankName}`}
          className="relative w-10 h-10 md:w-12 md:h-12 bg-slate-800/80 hover:bg-slate-700 backdrop-blur-md text-slate-300 hover:text-white rounded-2xl flex items-center justify-center transition-all border border-slate-700 hover:border-blue-500/50 shadow-lg cursor-pointer"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-emerald-500 text-slate-950 text-[11px] font-bold flex items-center justify-center shadow">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </button>

        {isOpen && (
          <div className="absolute right-0 mt-3 w-80 md:w-96 bg-slate-900/95 backdrop-blur-xl border border-slate-800 rounded-2xl shadow-2xl overflow-hidden z-50">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-xl bg-slate-800/80 border border-slate-700/70 flex items-center justify-center p-1.5 shrink-0">
                  <Image
                    src={getBankLogo(bankName)}
                    alt={bankName}
                    width={28}
                    height={28}
                    unoptimized
                    className="object-contain w-full h-full"
                  />
                </div>
                <div>
                  <div className="text-sm font-semibold text-white">
                    {isDeutsche ? 'Notifications' : 'Notifikasi'}
                  </div>
                  <div className="text-[11px] text-slate-400">{bankName.replace(/ \(S2S\)$/i, '')}</div>
                </div>
              </div>
              {notifications.length > 0 && (
                <button
                  onClick={handleClear}
                  className="text-xs text-red-400 hover:text-red-300 cursor-pointer"
                >
                  {isDeutsche ? 'Clear All' : 'Hapus Semua'}
                </button>
              )}
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-slate-800/70">
              {notifications.length === 0 ? (
                <div className="py-8 text-center text-slate-500 text-xs">
                  {isDeutsche
                    ? `No notifications for ${bankName.replace(/ \(S2S\)$/i, '')} yet.`
                    : `Belum ada notifikasi untuk ${bankName.replace(/ \(S2S\)$/i, '')}.`}
                </div>
              ) : (
                notifications.map((n) => (
                  <div key={n.id} className="px-4 py-3 hover:bg-slate-800/40 transition-colors flex items-start space-x-3">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 p-1.5 border ${
                        n.type === 'in'
                          ? 'bg-emerald-500/10 border-emerald-500/25'
                          : 'bg-red-500/10 border-red-500/25'
                      }`}
                    >
                      <Image
                        src={resolveNotifLogo(n)}
                        alt={n.iconBank || n.bankName}
                        width={28}
                        height={28}
                        unoptimized
                        className="object-contain w-full h-full"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`text-xs font-semibold ${
                            n.type === 'in' ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {n.title}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`text-xs font-mono font-semibold ${
                              n.type === 'in' ? 'text-emerald-300' : 'text-red-300'
                            }`}
                          >
                            {n.type === 'in' ? '+' : '-'} Rp. {n.amount.toLocaleString(numberLocale)}
                          </span>
                          <button
                            onClick={() => handleDeleteOne(n.id)}
                            disabled={deletingId === n.id}
                            title={isDeutsche ? 'Delete this notification' : 'Hapus notifikasi ini'}
                            className="p-1 rounded-md text-slate-500 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="3 6 5 6 21 6" />
                              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                            </svg>
                          </button>
                        </div>
                      </div>
                      <p className="text-xs text-slate-300 mt-0.5 leading-snug">{n.message}</p>
                      <div className="text-[10px] text-slate-500 mt-1">{resolveNotifDate(n, isDeutsche)}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

