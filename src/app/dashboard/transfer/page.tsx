'use client';

import { useState, useEffect } from 'react';
import { transferFunds, getBankProfile, getLiveExchangeRates, getWibTime } from '@/app/actions';
import { downloadReceiptJpg } from '@/lib/receiptJpg';
import { CURRENCY_SYMBOLS, EXCHANGE_RATES, toIdr, formatCurrencyAmount, type CurrencyCode } from '@/lib/currency';
import { isDeutscheBank, formatGermanDateTime, formatTransactionDateInput } from '@/lib/bankLocale';
import Image from 'next/image';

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

export default function TransferPage() {
    const [destination, setDestination] = useState('');
    const [destinationName, setDestinationName] = useState('');
    const [amount, setAmount] = useState('');
    const [currency, setCurrency] = useState<CurrencyCode>('IDR');
    const [dateTimeInput, setDateTimeInput] = useState('');
    const [rates, setRates] = useState<Record<CurrencyCode, number>>(EXCHANGE_RATES);
    const [adminFeeInput, setAdminFeeInput] = useState('');
    const [sourceBank, setSourceBank] = useState('');
    const [destinationBank, setDestinationBank] = useState('BCA');
    const [status, setStatus] = useState<{ type: 'success' | 'error', message: string, destination?: string, destinationName?: string, amount?: number, adminFee?: number, total?: number, currency?: CurrencyCode, newBalance?: number, sourceBank?: string, destinationBank?: string, refNo?: string, date?: string, senderName?: string, senderAccount?: string } | null>(null);
    const [loading, setLoading] = useState(false);
    const [senderName, setSenderName] = useState('');
    const [senderAccount, setSenderAccount] = useState('');

  useEffect(() => {
    const selectedBank = localStorage.getItem('selectedBank') || 'BCA';
    setSourceBank(selectedBank);
    getBankProfile(selectedBank).then(profile => {
      if (profile) {
        setSenderName(profile.name);
        setSenderAccount(profile.account_number);
      }
    });
    getLiveExchangeRates().then((res) => setRates(res.rates));
  }, []);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setStatus(null);

        const rawNumeric = Number(amount.replace(/\D/g, ''));
        const numericAmount = toIdr(rawNumeric, currency, rates);
        const rawFee = Number(adminFeeInput.replace(/\D/g, '')) || 0;
        const fee = toIdr(rawFee, currency, rates);
        const totalAmount = numericAmount + fee;
        const displayTotal = rawNumeric + rawFee;

        const refNo = 'TRF-' + Math.random().toString().slice(2, 10);
        const isDeutsche = isDeutscheBank(sourceBank);
        let date: string;
        if (dateTimeInput.trim()) {
            date = formatTransactionDateInput(dateTimeInput, sourceBank);
        } else if (isDeutsche) {
            const time = await getWibTime();
            date = formatGermanDateTime(time.epochMs);
        } else {
            date = new Date().toLocaleString('id-ID');
        }

        const formData = new FormData();
        formData.append('type', 'transfer');
        formData.append('destination', destination);
        formData.append('destinationBank', destinationBank);
        formData.append('destinationName', destinationName);
        formData.append('sourceBank', sourceBank);
        formData.append('senderName', senderName);
        formData.append('senderAccount', senderAccount);
        formData.append('baseAmount', numericAmount.toString());
        formData.append('adminFee', fee.toString());
        formData.append('amount', totalAmount.toString());
        formData.append('currency', currency);
        formData.append('displayAmount', rawNumeric.toString());
        formData.append('displayAdminFee', rawFee.toString());
        formData.append('displayTotal', displayTotal.toString());
        formData.append('refNo', refNo);
        formData.append('date', date);

        const res = await transferFunds(formData);

        if (res.success) {
            window.dispatchEvent(new Event('refresh-notifications'));
            setStatus({
                type: 'success',
                message: isDeutsche ? 'TRANSACTION SUCCESSFUL' : 'TRANSFER SUCCESSFUL',
                destination: destination,
                destinationName: destinationName,
                amount: rawNumeric,
                adminFee: rawFee,
                total: displayTotal,
                currency,
                newBalance: res.newBalance ?? undefined,
                sourceBank: sourceBank,
                destinationBank: destinationBank,
                refNo,
                date,
                senderName: senderName,
                senderAccount: senderAccount
            });
            setDestination('');
            setDestinationName('');
            setAmount('');
            setAdminFeeInput('');
            setDateTimeInput('');
        } else {
            setStatus({ type: 'error', message: res.error || 'Transfer failed' });
        }
        setLoading(false);
    };

    const proofCurrency: CurrencyCode = status?.currency || 'IDR';
    const proofIsDeutsche = isDeutscheBank(status?.sourceBank || sourceBank);
    const proofNumberLocale = proofIsDeutsche ? 'en-US' : 'id-ID';

    return (
        <div className="flex-1 flex flex-col pt-12 max-w-2xl mx-auto w-full">
            <div className="mb-8">
                <h1 className="text-3xl font-light text-white mb-2">Transfer Funds</h1>
                <p className="text-slate-400">Send money securely to any domestic bank account.</p>
            </div>

            <div className="glass-card rounded-3xl p-8">
                {status?.type === 'success' ? (
                    <div className="mt-8 bg-slate-900 p-8 rounded-2xl border border-slate-800 shadow-xl relative overflow-hidden">
                        <div className="text-center mb-8">
                            <div className="flex items-center justify-center h-14 w-40 mx-auto mb-6">
                                <Image src={getBankLogo(status.sourceBank || '')} alt={status.sourceBank || 'Bank'} width={160} height={56} unoptimized className="object-contain object-center w-full h-full drop-shadow-md" />
                            </div>
                            <h2 className="text-xl font-semibold text-white tracking-wide flex items-center justify-center gap-3">
                                <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-emerald-500/20 text-emerald-400">
                                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                                </div>
                                {status.message}
                            </h2>
                        </div>

                        <div className="space-y-6">
                            <div className="flex justify-between items-end border-b border-slate-800 pb-4">
                                <div>
                                    <div className="text-xs text-slate-500 mb-1">Ref No.</div>
                                    <div className="text-slate-300 font-mono text-sm">{status.refNo}</div>
                                </div>
                                <div className="text-right">
                                    <div className="text-xs text-slate-500 mb-1">Date</div>
                                    <div className="text-slate-300 text-sm">{status.date}</div>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-6 pt-2">
                                <div className="space-y-4">
                                    <div>
                                        <div className="text-[11px] text-slate-400 uppercase tracking-wider font-medium mb-3">Sender Details</div>
                                        <div className="space-y-3">
                                            <div>
                                                <div className="text-xs text-slate-500 mb-0.5">Name</div>
                                                <div className="font-medium text-white text-sm">{status.senderName}</div>
                                            </div>
                                            <div>
                                                <div className="text-xs text-slate-500 mb-0.5">Account</div>
                                                <div className="font-mono text-slate-300 text-sm">{status.senderAccount}</div>
                                            </div>
                                            <div>
                                                <div className="text-xs text-slate-500 mb-0.5">Bank</div>
                                                <div className="font-medium text-white text-sm">{status.sourceBank}</div>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="space-y-4">
                                    <div>
                                        <div className="text-[11px] text-slate-400 uppercase tracking-wider font-medium mb-3">Beneficiary Details</div>
                                        <div className="space-y-3">
                                            <div>
                                                <div className="text-xs text-slate-500 mb-0.5">Name</div>
                                                <div className="font-medium text-white text-sm">{status.destinationName}</div>
                                            </div>
                                            <div>
                                                <div className="text-xs text-slate-500 mb-0.5">Account</div>
                                                <div className="font-mono text-slate-300 text-sm">{status.destination}</div>
                                            </div>
                                            <div>
                                                <div className="text-xs text-slate-500 mb-0.5">Bank</div>
                                                <div className="font-medium text-white text-sm">{status.destinationBank}</div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="pt-6 border-t border-slate-800">
                                <div className="flex justify-between items-center mb-3 text-sm">
                                    <span className="text-slate-400">Amount</span>
                                    <span className="text-white font-mono">{formatCurrencyAmount(status.amount ?? 0, proofCurrency, proofNumberLocale)}</span>
                                </div>
                                {status.adminFee ? (
                                    <div className="flex justify-between items-center mb-4 text-sm pb-4 border-b border-slate-800">
                                        <span className="text-slate-400">Admin Fee</span>
                                        <span className="text-white font-mono">{formatCurrencyAmount(status.adminFee, proofCurrency, proofNumberLocale)}</span>
                                    </div>
                                ) : (
                                    <div className="mb-4 pb-4 border-b border-slate-800"></div>
                                )}
                                <div className="flex justify-between items-center">
                                    <span className="text-white font-medium">Total</span>
                                    <span className="text-white font-semibold text-lg font-mono">{formatCurrencyAmount(status.total ?? 0, proofCurrency, proofNumberLocale)}</span>
                                </div>
                            </div>
                        </div>

                        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-4 relative z-10">
                            <button
                                type="button"
                                onClick={() =>
                                    downloadReceiptJpg({
                                        title: status.message,
                                        refNo: status.refNo || '',
                                        date: status.date || '',
                                        sourceBank: status.sourceBank || '',
                                        senderName: status.senderName || '',
                                        senderAccount: status.senderAccount || '',
                                        destinationBank: status.destinationBank || '',
                                        destination: status.destination || '',
                                        destinationName: status.destinationName || '',
                                        amount: status.amount || 0,
                                        adminFee: status.adminFee || 0,
                                        total: status.total || 0,
                                        currency: status.currency || 'IDR',
                                    })
                                }
                                className="px-5 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-sm font-medium flex items-center space-x-2 transition-all cursor-pointer"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" x2="12" y1="15" y2="3" /></svg>
                                <span>Download (.jpg)</span>
                            </button>
                            <button
                                onClick={() => setStatus(null)}
                                className="text-emerald-400 hover:text-emerald-300 text-sm font-medium hover:underline underline-offset-4 transition-all cursor-pointer"
                            >
                                Make another transfer
                            </button>
                        </div>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="space-y-6">

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label className="text-sm text-slate-300 font-medium pl-1">Destination Bank</label>
                                <select
                                    value={destinationBank}
                                    onChange={(e) => setDestinationBank(e.target.value)}
                                    className="w-full glass-input rounded-xl py-3 px-4 text-sm appearance-none"
                                >
                                    <option value="BCA">BCA</option>
                                    <option value="Bank Mandiri">Bank Mandiri</option>
                                    <option value="BRI">BRI</option>
                                    <option value="BNI">BNI</option>
                                    <option value="Bank Banten">Bank Banten</option>
                                    <option value="Bank Jatim">Bank Jatim</option>
                                    <option value="Deutsche Bank">Deutsche Bank</option>
                                    <option value="Core Bank">Core Bank</option>
                                    <option value="BCA (S2S)">BCA (S2S)</option>
                                    <option value="Bank Mandiri (S2S)">Bank Mandiri (S2S)</option>
                                    <option value="BRI (S2S)">BRI (S2S)</option>
                                    <option value="BNI (S2S)">BNI (S2S)</option>
                                    <option value="Bank Banten (S2S)">Bank Banten (S2S)</option>
                                    <option value="Bank Jatim (S2S)">Bank Jatim (S2S)</option>
                                    <option value="Deutsche Bank (S2S)">Deutsche Bank (S2S)</option>
                                    <option value="Core Bank (S2S)">Core Bank (S2S)</option>
                                </select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm text-slate-300 font-medium pl-1">Destination Account</label>
                                <input
                                    type="text"
                                    value={destination}
                                    onChange={(e) => setDestination(e.target.value)}
                                    className="w-full glass-input rounded-xl py-3 px-4 text-sm font-mono tracking-wider"
                                    placeholder="e.g. 84439201"
                                    required
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm text-slate-300 font-medium pl-1">Recipient Name</label>
                            <input
                                type="text"
                                value={destinationName}
                                onChange={(e) => setDestinationName(e.target.value)}
                                className="w-full glass-input rounded-xl py-3 px-4 text-sm font-medium tracking-wide"
                                placeholder="e.g. John Doe"
                                required
                            />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm text-slate-300 font-medium pl-1">Tanggal &amp; Jam <span className="text-slate-500 font-normal">- Opsional</span></label>
                            <input
                                type="datetime-local"
                                step={1}
                                value={dateTimeInput}
                                onChange={(e) => setDateTimeInput(e.target.value)}
                                className="w-full glass-input rounded-xl py-3 px-4 text-sm"
                                style={{ colorScheme: 'dark' }}
                            />
                            <p className="text-xs text-slate-500 pl-1">
                                Kosongkan untuk mengikuti tanggal &amp; jam otomatis bank di halaman ini.
                            </p>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <label className="text-sm text-slate-300 font-medium pl-1">Currency & Amount</label>
                                <div className="flex gap-2">
                                    <select
                                        value={currency}
                                        onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                                        className="glass-input rounded-xl py-3 px-3 text-sm font-semibold w-24 shrink-0"
                                    >
                                        <option value="IDR">IDR</option>
                                        <option value="USD">USD</option>
                                        <option value="EUR">EUR</option>
                                    </select>
                                    <div className="relative flex-1">
                                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 font-medium">{CURRENCY_SYMBOLS[currency]}</span>
                                        <input
                                            type="text"
                                            value={amount}
                                            onChange={(e) => {
                                                const val = e.target.value.replace(/\D/g, '');
                                                setAmount(val ? Number(val).toLocaleString('id-ID') : '');
                                            }}
                                            className="w-full glass-input rounded-xl py-3 pl-12 pr-4 text-lg font-medium"
                                            placeholder="0"
                                            required
                                        />
                                    </div>
                                </div>
                                {currency !== 'IDR' && Number(amount.replace(/\D/g, '')) > 0 && (
                                    <div className="text-xs text-emerald-400 font-mono pl-1">
                                        ≈ Rp. {toIdr(Number(amount.replace(/\D/g, '')), currency, rates).toLocaleString('id-ID')} (1 {currency} = Rp. {rates[currency].toLocaleString('id-ID')})
                                    </div>
                                )}
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm text-slate-300 font-medium pl-1">Admin Fee ({currency}) <span className="text-slate-500 font-normal">- Optional</span></label>
                                <div className="relative">
                                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 font-medium">{CURRENCY_SYMBOLS[currency]}</span>
                                    <input
                                        type="text"
                                        value={adminFeeInput}
                                        onChange={(e) => {
                                            const val = e.target.value.replace(/\D/g, '');
                                            setAdminFeeInput(val ? Number(val).toLocaleString('id-ID') : '');
                                        }}
                                        className="w-full glass-input rounded-xl py-3 pl-12 pr-4 text-lg font-medium"
                                        placeholder="0"
                                    />
                                </div>
                            </div>
                        </div>

                        {status && status.type === 'error' && (
                            <div className="p-4 rounded-xl text-sm flex items-start space-x-3 bg-red-500/10 border border-red-500/20 text-red-400">
                                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 mt-0.5">
                                    <circle cx="12" cy="12" r="10" /><line x1="12" x2="12" y1="8" y2="12" /><line x1="12" x2="12.01" y1="16" y2="16" />
                                </svg>
                                <span>{status.message}</span>
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={loading}
                            className="w-full glass-button py-4 rounded-xl font-medium mt-4 flex items-center justify-center space-x-2 text-lg"
                        >
                            {loading ? (
                                <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                            ) : (
                                <span>Proceed Transfer</span>
                            )}
                        </button>
                    </form>
                )}
            </div>
        </div>
    );
}
