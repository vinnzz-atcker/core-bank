'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { logout } from '@/app/actions';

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

export default function Sidebar({ user: _user }: { user?: { name: string, account_number: string } }) {
  void _user;
  const pathname = usePathname();
  const [bankName, setBankName] = useState('');

  useEffect(() => {
    const syncBank = () => {
      setBankName(localStorage.getItem('selectedBank') || 'BCA');
    };
    syncBank();
    window.addEventListener('focus', syncBank);
    return () => window.removeEventListener('focus', syncBank);
  }, [pathname]);

  const menu = [
    { name: 'Check Balance', path: '/dashboard', icon: <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /> },
    { name: 'Transfer', path: '/dashboard/transfer', icon: <path d="m18 16 4-4-4-4M6 8l-4 4 4 4M14.5 4 9 20" /> },
    { name: 'Remittance', path: '/dashboard/remittance', icon: <><circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" /><path d="M2 12h20" /></> },
    { name: 'History', path: '/dashboard/history', icon: <><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></> },
  ];

  return (
    <aside className="fixed bottom-0 left-0 w-full md:relative md:w-72 border-t md:border-t-0 md:border-r border-slate-800/50 bg-slate-900/95 md:bg-slate-900/50 backdrop-blur-xl flex flex-row md:flex-col p-2 md:p-6 h-auto md:h-full z-50">
      <div className="hidden md:flex flex-col items-start text-left space-y-2 mt-2 mb-6 md:px-4">
        {bankName && (
          <>
            <div className="h-12 w-36 flex items-center justify-start">
              <Image
                src={getBankLogo(bankName)}
                alt={bankName}
                width={144}
                height={48}
                unoptimized
                className="object-contain object-left w-full h-full drop-shadow-md"
              />
            </div>
            <div className="text-lg font-bold tracking-tight text-white truncate w-full">
              {bankName.replace(/ \(S2S\)$/i, '')}
            </div>
          </>
        )}
      </div>

      <nav className="flex-1 flex flex-row md:flex-col justify-around md:justify-start items-center md:items-stretch space-x-1 md:space-x-0 md:space-y-2">
        {menu.map((item) => {
          const isActive = pathname === item.path;
          return (
            <Link 
              key={item.path} 
              href={item.path}
              className={`flex flex-col md:flex-row items-center justify-center md:justify-start md:space-x-3 p-2 md:px-4 md:py-3 rounded-xl transition-all duration-200 w-full ${
                isActive 
                  ? 'text-blue-400 md:bg-blue-600/10 md:border border-blue-500/20' 
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mb-1 md:mb-0">
                {item.icon}
              </svg>
              <span className="text-[10px] md:text-base font-medium">{item.name}</span>
            </Link>
          );
        })}
      
        {/* Mobile Logout Button */}
        <button 
          onClick={() => logout()}
          className="md:hidden flex flex-col items-center justify-center p-2 rounded-xl text-red-400 hover:text-red-300 w-full"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mb-1"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>
          <span className="text-[10px] font-medium">Exit</span>
        </button>
      </nav>

      <div className="hidden md:flex mt-auto flex-col space-y-2">
        <Link 
          href="/"
          className="w-full flex items-center space-x-3 px-4 py-3 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800/50 transition-all border border-transparent"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/></svg>
          <span className="font-medium">Switch Bank</span>
        </Link>
        <button 
          onClick={() => logout()}
          className="w-full flex items-center space-x-3 px-4 py-3 rounded-xl text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-all border border-transparent hover:border-red-500/20"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>
          <span className="font-medium">Exit (Logout)</span>
        </button>
      </div>
    </aside>
  );
}
