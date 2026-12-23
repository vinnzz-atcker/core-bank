'use client';

import { useState, useEffect, useCallback } from 'react';
import { getTransactions, deleteTransaction, clearBankTransactions } from '@/app/actions';
import { downloadReceiptJpg } from '@/lib/receiptJpg';
import type { TransactionRecord } from '@/lib/db';
import { isDeutscheBank, resolveTransactionDisplayDate } from '@/lib/bankLocale';
import { resolveTransactionAmounts, formatCurrencyAmount } from '@/lib/currency';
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

export default function HistoryPage() {
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [activeBank, setActiveBank] = useState<string>('BCA');
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [selectedTx, setSelectedTx] = useState<TransactionRecord | null>(null);

  const loadData = useCallback(async (bankName: string, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const txs = await getTransactions(bankName);
      setTransactions(txs);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const selected = localStorage.getItem('selectedBank') || 'BCA';
    setActiveBank(selected);
    loadData(selected, false);

    const refreshSilent = () => {
      if (document.visibilityState === 'hidden') return;
      const cur = localStorage.getItem('selectedBank') || 'BCA';
      setActiveBank(cur);
      loadData(cur, true);
    };

    const pollInterval = setInterval(refreshSilent, 4000);
    window.addEventListener('bank-live-sync', refreshSilent);
    return () => {
      clearInterval(pollInterval);
      window.removeEventListener('bank-live-sync', refreshSilent);
    };
  }, [loadData]);

  const handleDeleteOne = async (id: string) => {
    setDeletingId(id);
    const res = await deleteTransaction(id);
    if (res.success) {
      setTransactions((prev) => prev.filter((t) => t.id !== id));
      if (selectedTx?.id === id) setSelectedTx(null);
    }
    setDeletingId(null);
  };

  const handleClearBank = async () => {
    if (transactions.length === 0 || !activeBank) return;
    const isDeutsche = isDeutscheBank(activeBank);
    const confirmMessage = isDeutsche
      ? `Delete all transfer history for ${activeBank}?`
      : `Hapus semua history transfer untuk ${activeBank}?`;
    if (!confirm(confirmMessage)) return;
    setClearing(true);
    const res = await clearBankTransactions(activeBank);
    if (res.success) {
      setTransactions([]);
      setSelectedTx(null);
    }
    setClearing(false);
  };

  const totalAmount = transactions.reduce((sum, t) => sum + t.total, 0);
  const isDeutscheActive = isDeutscheBank(activeBank);
  const activeNumberLocale = isDeutscheActive ? 'en-US' : 'id-ID';
  const selectedIsDeutsche = selectedTx ? isDeutscheBank(selectedTx.sourceBank) : false;
  const selectedUseEnglish = selectedIsDeutsche || selectedTx?.type === 'remittance';
  const selectedNumberLocale = selectedIsDeutsche ? 'en-US' : 'id-ID';
  const selectedAmounts = selectedTx
    ? resolveTransactionAmounts(selectedTx)
    : { currency: 'IDR' as const, amount: 0, adminFee: 0, total: 0 };

  return (
    <div className="flex-1 flex flex-col pt-14 md:pt-16 pb-12 max-w-4xl mx-auto w-full">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6">
        <div className="flex items-center space-x-3">
          <div className="w-11 h-11 rounded-xl bg-slate-800/80 border border-slate-700/60 flex items-center justify-center p-1.5 shrink-0">
            <Image src={getBankLogo(activeBank)} alt={activeBank} width={36} height={36} unoptimized className="object-contain w-full h-full" />
          </div>
          <div>
            <h1 className="text-3xl font-light text-white mb-0.5">Transfer History</h1>
            <p className="text-slate-400 text-sm">
              {isDeutscheActive ? 'Transfer and remittance history for ' : 'Riwayat proses transfer dan remittance untuk '}
              <span className="text-white font-medium">{activeBank.replace(/ \(S2S\)$/i, '')}</span>.
            </p>
          </div>
        </div>
        {transactions.length > 0 && (
          <button
            onClick={handleClearBank}
            disabled={clearing}
            className="px-4 py-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-sm font-medium flex items-center space-x-2 transition-all w-fit cursor-pointer disabled:opacity-50"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            <span>
              {clearing
                ? (isDeutscheActive ? 'Clearing...' : 'Menghapus...')
                : isDeutscheActive
                  ? `Clear ${activeBank.replace(/ \(S2S\)$/i, '')} History`
                  : `Hapus History ${activeBank.replace(/ \(S2S\)$/i, '')}`}
            </span>
          </button>
        )}
      </div>

      {/* Summary Bar */}
      <div className="grid grid-cols-2 gap-4 mb-6">
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400 uppercase tracking-wider">
            {isDeutscheActive ? 'Total Transactions' : 'Total Transaksi'}
          </div>
          <div className="text-xl md:text-2xl font-semibold text-white mt-1">{transactions.length}</div>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <div className="text-xs text-slate-400 uppercase tracking-wider">
            {isDeutscheActive ? 'Total Amount' : 'Total Nominal'}
          </div>
          <div className="text-xl md:text-2xl font-semibold text-emerald-400 mt-1">
            Rp. {totalAmount.toLocaleString(activeNumberLocale)}
          </div>
        </div>
      </div>

      {/* Transactions List */}
      <div className="glass-card rounded-3xl p-4 md:p-6">
        {loading ? (
          <div className="py-12 text-center text-slate-400">
            {isDeutscheActive ? 'Loading transaction history...' : 'Memuat riwayat transaksi...'}
          </div>
        ) : transactions.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <div className="text-slate-400 font-medium">
              {isDeutscheActive ? 'No transfer history yet' : 'Belum ada riwayat transfer'}
            </div>
            <div className="text-slate-500 text-sm">
              {isDeutscheActive
                ? `No transfer history for ${activeBank.replace(/ \(S2S\)$/i, '')}.`
                : `Tidak ada riwayat transfer untuk bank ${activeBank.replace(/ \(S2S\)$/i, '')}.`}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {transactions.map((tx) => {
              const txIsDeutsche = isDeutscheBank(tx.sourceBank);
              const txNumberLocale = txIsDeutsche ? 'en-US' : 'id-ID';
              const txAmounts = resolveTransactionAmounts(tx);
              const isIncoming = tx.direction === 'in';
              return (
              <div
                key={tx.id}
                className="bg-slate-900/70 hover:bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-all overflow-hidden"
              >
                <div className="flex items-start md:items-center space-x-4 cursor-pointer flex-1 min-w-0" onClick={() => setSelectedTx(tx)}>
                  <div className="w-12 h-12 rounded-xl bg-slate-800/80 border border-slate-700/60 flex items-center justify-center p-2 shrink-0">
                    <Image src={getBankLogo(tx.sourceBank)} alt={tx.sourceBank} width={40} height={40} unoptimized className="object-contain w-full h-full" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-white text-sm md:text-base">{tx.sourceBank}</span>
                      <span className="text-slate-500 text-xs">→</span>
                      <span className="text-blue-400 font-medium text-sm md:text-base break-all">
                        {tx.destinationBank || 'Bank'} ({tx.destination})
                      </span>
                      <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                        {tx.type}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-1 truncate">
                      {txIsDeutsche ? 'Recipient:' : 'Penerima:'} <span className="text-slate-200">{tx.destinationName || '-'}</span> • {txIsDeutsche ? 'Sender:' : 'Pengirim:'} <span className="text-slate-200">{tx.senderName}</span> ({tx.senderAccount})
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 font-mono">
                      {tx.refNo} • {resolveTransactionDisplayDate(tx)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-800/60">
                  <div className="text-left lg:text-right">
                    <div className={`text-sm md:text-base font-semibold font-mono whitespace-nowrap ${isIncoming ? 'text-emerald-400' : 'text-red-400'}`}>
                      {isIncoming ? '+' : '-'} {formatCurrencyAmount(txAmounts.total, txAmounts.currency, txNumberLocale)}
                    </div>
                    {!isIncoming && txAmounts.adminFee > 0 && (
                      <div className="text-[11px] text-slate-500">
                        {txIsDeutsche ? 'Includes admin fee' : 'Termasuk biaya admin'} {formatCurrencyAmount(txAmounts.adminFee, txAmounts.currency, txNumberLocale)}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() =>
                        downloadReceiptJpg({
                          title: txIsDeutsche
                            ? 'TRANSACTION SUCCESSFUL'
                            : tx.type === 'remittance'
                              ? 'REMITTANCE SUCCESSFUL'
                              : 'TRANSFER SUCCESSFUL',
                          refNo: tx.refNo,
                          date: resolveTransactionDisplayDate(tx),
                          sourceBank: tx.sourceBank,
                          senderName: tx.senderName,
                          senderAccount: tx.senderAccount,
                          destinationBank: tx.destinationBank,
                          destination: tx.destination,
                          destinationName: tx.destinationName,
                          amount: txAmounts.amount,
                          adminFee: txAmounts.adminFee,
                          total: txAmounts.total,
                          currency: txAmounts.currency,
                        })
                      }
                      title="Download JPG"
                      className="px-3 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/20 text-xs font-medium transition-all cursor-pointer flex items-center space-x-1"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
                      <span>.jpg</span>
                    </button>
                    <button
                      onClick={() => setSelectedTx(tx)}
                      className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-all cursor-pointer"
                    >
                      Detail
                    </button>
                    <button
                      onClick={() => handleDeleteOne(tx.id)}
                      disabled={deletingId === tx.id}
                      title={txIsDeutsche ? 'Delete this transaction' : 'Hapus transaksi ini'}
                      className="p-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 transition-all cursor-pointer disabled:opacity-50"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                    </button>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Receipt Detail Modal */}
      {selectedTx && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setSelectedTx(null)}>
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 md:p-8 w-full max-w-md shadow-2xl space-y-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <Image src={getBankLogo(selectedTx.sourceBank)} alt={selectedTx.sourceBank} width={48} height={32} unoptimized className="object-contain h-8 w-auto" />
                <div>
                  <div className="text-xs text-emerald-400 uppercase tracking-widest font-semibold">
                    {selectedIsDeutsche ? 'Transaction Successful' : `${selectedTx.type} Receipt`}
                  </div>
                  <div className="text-xs text-slate-400 font-mono">{selectedTx.refNo}</div>
                </div>
              </div>
              <button onClick={() => setSelectedTx(null)} className="text-slate-400 hover:text-white p-1 cursor-pointer">✕</button>
            </div>

            <div className="space-y-3 text-sm border-t border-b border-slate-800 py-4">
              <div className="flex justify-between gap-4"><span className="text-slate-400 shrink-0">{selectedUseEnglish ? 'Date' : 'Tanggal'}</span><span className="text-white text-right">{resolveTransactionDisplayDate(selectedTx)}</span></div>
              <div className="flex justify-between gap-4"><span className="text-slate-400 shrink-0">{selectedUseEnglish ? 'Sender Bank' : 'Bank Pengirim'}</span><span className="text-white font-medium text-right">{selectedTx.sourceBank}</span></div>
              <div className="flex justify-between gap-4"><span className="text-slate-400 shrink-0">{selectedUseEnglish ? 'Sender Name' : 'Nama Pengirim'}</span><span className="text-white text-right">{selectedTx.senderName}</span></div>
              <div className="flex justify-between gap-4"><span className="text-slate-400 shrink-0">{selectedUseEnglish ? 'Sender Account' : 'Rekening Pengirim'}</span><span className="text-white font-mono text-right">{selectedTx.senderAccount}</span></div>
              <div className="flex justify-between gap-4"><span className="text-slate-400 shrink-0">{selectedUseEnglish ? 'Beneficiary Bank' : 'Bank Tujuan'}</span><span className="text-blue-400 font-medium text-right">{selectedTx.destinationBank}</span></div>
              <div className="flex justify-between gap-4"><span className="text-slate-400 shrink-0">{selectedUseEnglish ? 'Beneficiary Account' : 'Rekening Tujuan'}</span><span className="text-white font-mono text-right">{selectedTx.destination}</span></div>
              <div className="flex justify-between gap-4"><span className="text-slate-400 shrink-0">{selectedUseEnglish ? 'Beneficiary Name' : 'Nama Penerima'}</span><span className="text-white text-right">{selectedTx.destinationName || '-'}</span></div>
              <div className="flex justify-between gap-4"><span className="text-slate-400 shrink-0">{selectedUseEnglish ? 'Amount' : 'Nominal'}</span><span className="text-white font-mono text-right">{formatCurrencyAmount(selectedAmounts.amount, selectedAmounts.currency, selectedNumberLocale)}</span></div>
              <div className="flex justify-between gap-4"><span className="text-slate-400 shrink-0">{selectedUseEnglish ? 'Admin Fee' : 'Biaya Admin'}</span><span className="text-white font-mono text-right">{formatCurrencyAmount(selectedAmounts.adminFee, selectedAmounts.currency, selectedNumberLocale)}</span></div>
              <div className="flex justify-between gap-4 pt-2 border-t border-slate-800 font-semibold">
                <span className="text-white">Total</span>
                <span className="text-emerald-400 font-mono">{formatCurrencyAmount(selectedAmounts.total, selectedAmounts.currency, selectedNumberLocale)}</span>
              </div>
            </div>

            <div className="flex space-x-3">
              <button
                onClick={() =>
                  downloadReceiptJpg({
                    title: selectedIsDeutsche
                      ? 'TRANSACTION SUCCESSFUL'
                      : selectedTx.type === 'remittance'
                        ? 'REMITTANCE SUCCESSFUL'
                        : 'TRANSFER SUCCESSFUL',
                    refNo: selectedTx.refNo,
                    date: resolveTransactionDisplayDate(selectedTx),
                    sourceBank: selectedTx.sourceBank,
                    senderName: selectedTx.senderName,
                    senderAccount: selectedTx.senderAccount,
                    destinationBank: selectedTx.destinationBank,
                    destination: selectedTx.destination,
                    destinationName: selectedTx.destinationName,
                    amount: selectedAmounts.amount,
                    adminFee: selectedAmounts.adminFee,
                    total: selectedAmounts.total,
                    currency: selectedAmounts.currency,
                  })
                }
                className="flex-1 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-sm font-medium cursor-pointer"
              >
                Download .jpg
              </button>
              <button
                onClick={() => handleDeleteOne(selectedTx.id)}
                className="flex-1 py-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 text-sm font-medium cursor-pointer"
              >
                {selectedUseEnglish ? 'Delete' : 'Hapus'}
              </button>
              <button
                onClick={() => setSelectedTx(null)}
                className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-medium cursor-pointer"
              >
                {selectedUseEnglish ? 'Close' : 'Tutup'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

