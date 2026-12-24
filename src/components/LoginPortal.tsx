'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { login, getBanks } from '@/app/actions';
import { useRouter } from 'next/navigation';
import Image from 'next/image';

const getBankLogo = (bankName: string) => {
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

interface BankItem {
  id: string;
  name: string;
  url: string;
}

export default function LoginPortal({
  initialSuccess,
  initialBanks,
  mode = 'global',
}: {
  initialSuccess: boolean;
  initialBanks: BankItem[];
  mode?: 'global' | 's2s';
}) {
  const isS2s = mode === 's2s';
  const [account, setAccount] = useState('admin');
  const [password, setPassword] = useState('bank');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(initialSuccess);
  const [showPassword, setShowPassword] = useState(false);
  const [banks, setBanks] = useState<BankItem[]>(initialBanks);
  const router = useRouter();

  useEffect(() => {
    if (success && banks.length === 0) {
      getBanks().then(setBanks);
    }
  }, [success, banks.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    const formData = new FormData();
    formData.append('account', account);
    formData.append('password', password);

    const res = await login(formData);

    if (res.success) {
      const bankList = await getBanks();
      setBanks(bankList);
      setSuccess(true);
    } else {
      setError(res.error || 'Failed to login');
    }
    setLoading(false);
  };

  if (success) {
    return (
      <main className="min-h-screen flex flex-col items-center justify-center p-6 relative overflow-hidden">
        {/* Abstract Background Shapes */}
        <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-600 rounded-full blur-[120px] opacity-20"></div>
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-emerald-500 rounded-full blur-[120px] opacity-20"></div>

        {/* Top-Left Brand Logo */}
        <div className="fixed top-4 left-4 md:top-8 md:left-8 z-50 inline-flex items-center space-x-3">
          <Image
            src="/logos/core-bank-icon.png"
            alt="Core Bank"
            width={44}
            height={44}
            unoptimized
            className="w-10 h-10 md:w-11 md:h-11 object-contain drop-shadow-[0_0_16px_rgba(34,211,238,0.45)]"
          />
          <div className="text-left">
            <div className="text-base md:text-lg font-bold tracking-tight text-white leading-tight">Core Bank</div>
            <div className="text-[9px] md:text-[10px] tracking-[0.2em] text-cyan-400 uppercase font-medium">Global Banking Database</div>
          </div>
        </div>

        {/* Top-Right Switcher Button */}
        <div className="fixed top-4 right-4 md:top-8 md:right-8 z-50">
          <Link
            href={isS2s ? '/' : '/server-to-server'}
            className="px-4 py-2.5 rounded-2xl bg-slate-800/85 hover:bg-slate-700 backdrop-blur-md border border-slate-700 hover:border-blue-500/50 text-slate-200 hover:text-white text-xs md:text-sm font-medium flex items-center space-x-2 shadow-lg transition-all"
          >
            <span>{isS2s ? '← Global Server' : 'Server to Server →'}</span>
          </Link>
        </div>

        <div className="z-10 w-full max-w-4xl flex flex-col items-center space-y-8 animate-in fade-in zoom-in duration-500 pt-14 md:pt-0">
          <div className="text-center space-y-2">
            <h1 className="text-2xl md:text-3xl font-light bg-gradient-to-r from-cyan-400 via-blue-400 to-purple-400 bg-clip-text text-transparent">
              {isS2s ? 'Server to Server' : 'Login Global Server successful!'}
            </h1>
            <p className="text-slate-400 text-base md:text-lg">System connected to external banking networks.</p>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 w-full">
            {banks.map((bank) => (
              <button
                key={bank.id}
                onClick={() => {
                  localStorage.setItem('selectedBank', isS2s ? `${bank.name} (S2S)` : bank.name);
                  router.push('/dashboard');
                }}
                className="w-full glass p-6 rounded-2xl flex flex-col items-center justify-center space-y-3 hover:-translate-y-1 hover:shadow-xl hover:bg-slate-800/60 transition-all duration-300 border border-slate-700/50 hover:border-slate-600 group cursor-pointer"
              >
                <div className="h-14 w-32 flex items-center justify-center group-hover:scale-110 transition-transform">
                  <Image src={getBankLogo(bank.name)} alt={bank.name} width={128} height={56} unoptimized className="object-contain w-full h-full drop-shadow-md" />
                </div>
                <span className="font-medium text-slate-200">{bank.name}</span>
              </button>
            ))}
          </div>

          <button
            onClick={() => {
              localStorage.setItem('selectedBank', isS2s ? 'Core Bank (S2S)' : 'Core Bank');
              router.push('/dashboard');
            }}
            className="mt-8 px-8 py-3 rounded-full font-semibold flex items-center space-x-2 group bg-gradient-to-r from-cyan-500 via-blue-500 to-purple-500 hover:from-cyan-400 hover:via-blue-400 hover:to-purple-400 text-white shadow-lg shadow-cyan-500/25 transition-all duration-300 cursor-pointer"
          >
            <span>Enter Dashboard</span>
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="group-hover:translate-x-1 transition-transform"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-6 relative overflow-hidden">
      {/* Abstract Background Shapes */}
      <div className="absolute top-[20%] left-[20%] w-[30%] h-[30%] bg-blue-600 rounded-full blur-[120px] opacity-20"></div>

      <div className="glass-card w-full max-w-md p-8 rounded-3xl z-10 relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-500 to-emerald-500"></div>

        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-20 h-20 mb-3">
            <Image src="/logos/core-bank-icon.png" alt="Core Bank" width={80} height={80} unoptimized className="object-contain w-full h-full drop-shadow-[0_0_16px_rgba(34,211,238,0.45)]" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">Global Server</h1>
          <p className="text-slate-400 text-sm mt-2">Enter your credentials to access the system</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-1">
            <label className="text-sm text-slate-300 font-medium pl-1">Account Number</label>
            <div className="relative">
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"><rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/></svg>
              <input
                type="text"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                className="w-full glass-input rounded-xl py-3 pl-10 pr-4 text-sm"
                placeholder="Enter your account"
                required
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-sm text-slate-300 font-medium pl-1">Password</label>
            <div className="relative">
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full glass-input rounded-xl py-3 pl-10 pr-12 text-sm"
                placeholder="Enter your password"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors"
                tabIndex={-1}
              >
                {showPassword ? (
                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>
                )}
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-lg text-red-400 text-sm flex items-center space-x-2">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full glass-button py-3 rounded-xl font-medium mt-4 flex items-center justify-center space-x-2"
          >
            {loading ? (
              <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
            ) : (
              <span>Login to System</span>
            )}
          </button>
        </form>
      </div>
    </main>
  );
}

