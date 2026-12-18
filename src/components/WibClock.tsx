'use client';

import { useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { getWibTime } from '@/app/actions';

const formatClock = (epochMs: number, isGermany: boolean) => {
  const timeZone = isGermany ? 'Europe/Berlin' : 'Asia/Jakarta';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
    hour12: false,
  }).formatToParts(new Date(epochMs));

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const dateLabel = isGermany ? 'Date' : 'Tanggal';
  const timeLabel = isGermany ? 'Time' : 'Jam';
  const tzLabel = isGermany ? (parts.find((p) => p.type === 'timeZoneName')?.value || 'CET') : 'WIB';
  return `${dateLabel} : ${get('day')}/${get('month')}/${get('year')}, ${timeLabel}: ${get('hour')}:${get('minute')}:${get('second')} ${tzLabel}`;
};

export default function WibClock() {
  const pathname = usePathname();
  const [display, setDisplay] = useState<string>('');

  useEffect(() => {
    let offsetMs = 0;
    let active = true;
    const isGermany = (localStorage.getItem('selectedBank') || '').toLowerCase().replace(/ \(s2s\)$/, '') === 'deutsche bank';

    const syncApi = async () => {
      const before = Date.now();
      const res = await getWibTime();
      const after = Date.now();
      if (!active) return;
      const rttHalf = Math.round((after - before) / 2);
      offsetMs = res.epochMs + rttHalf - after;
      setDisplay(formatClock(Date.now() + offsetMs, isGermany));
    };

    setDisplay(formatClock(Date.now(), isGermany));
    syncApi();

    const tickInterval = setInterval(() => {
      setDisplay(formatClock(Date.now() + offsetMs, isGermany));
    }, 1000);

    const resyncInterval = setInterval(syncApi, 5 * 60 * 1000);

    return () => {
      active = false;
      clearInterval(tickInterval);
      clearInterval(resyncInterval);
    };
  }, [pathname]);

  return (
    <div className="absolute top-4 left-4 md:top-8 md:left-8 z-40 pointer-events-none">
      <div className="inline-flex items-center space-x-2.5 bg-slate-800/80 backdrop-blur-md border border-slate-700/80 rounded-2xl px-3.5 py-2 md:px-4 md:py-2.5 shadow-lg">
        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
        <span className="text-white text-xs sm:text-sm font-medium tracking-wide tabular-nums">
          {display || 'Tanggal : --/--/----, Jam: --:--:-- WIB'}
        </span>
      </div>
    </div>
  );
}

