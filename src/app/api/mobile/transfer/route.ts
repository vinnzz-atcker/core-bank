import { NextRequest } from 'next/server';
import { processTransferDb, getBankProfileDb, normalizeBankName } from '@/lib/db';
import { fetchLiveExchangeRates, toIdr, type CurrencyCode } from '@/lib/currency';
import { formatTransactionDate } from '@/lib/bankLocale';
import { sendMt103Conversion } from '@/lib/mt103';
import {
  checkMobileAuth,
  mobileJson,
  mobileOptions,
  resolvePrimaryUserAccount,
} from '@/lib/mobileCors';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return mobileOptions();
}

export async function POST(req: NextRequest) {
  const authErr = checkMobileAuth(req);
  if (authErr) return authErr;

  try {
    const body = await req.json();
    const sourceBank = normalizeBankName(body?.sourceBank || body?.bank) || 'BRI';
    const destinationBank = normalizeBankName(body?.destinationBank || body?.targetBank || 'BRI');
    const destination = String(body?.destination || body?.destinationAccount || '').trim();
    const destinationName = String(body?.destinationName || body?.recipientName || '').trim();
    const rawAmount = Number(body?.amount);
    const rawFee = Number(body?.adminFee || 0);
    const currency = (String(body?.currency || 'IDR').toUpperCase() as CurrencyCode) || 'IDR';
    const type: 'transfer' | 'remittance' =
      body?.type === 'remittance' ? 'remittance' : 'transfer';

    if (!destination) {
      return mobileJson({ success: false, error: 'Nomor rekening tujuan wajib diisi' }, 400);
    }
    if (!Number.isFinite(rawAmount) || rawAmount <= 0 || !Number.isFinite(rawFee) || rawFee < 0) {
      return mobileJson({ success: false, error: 'Nominal transfer tidak valid' }, 400);
    }

    const { rates } = await fetchLiveExchangeRates();
    const baseAmount = toIdr(rawAmount, currency, rates);
    const adminFee = toIdr(rawFee, currency, rates);
    const totalAmount = baseAmount + adminFee;

    const userAccount = await resolvePrimaryUserAccount();
    const senderProfile = await getBankProfileDb(userAccount, sourceBank);

    const refNo =
      String(body?.refNo || '').trim() ||
      `${type === 'remittance' ? 'REM' : 'TRF'}-${Math.random().toString().slice(2, 10)}`;
    const date = String(body?.date || '').trim() || formatTransactionDate(Date.now(), sourceBank);

    const res = await processTransferDb({
      accountNumber: userAccount,
      type,
      sourceBank,
      destinationBank,
      destination,
      destinationName,
      senderName: String(body?.senderName || senderProfile?.name || ''),
      senderAccount: String(body?.senderAccount || senderProfile?.account_number || ''),
      baseAmount,
      adminFee,
      totalAmount,
      currency,
      displayAmount: rawAmount,
      displayAdminFee: rawFee,
      displayTotal: rawAmount + rawFee,
      refNo,
      date,
    });

    if (!res.success) {
      return mobileJson({ success: false, error: res.error || 'Transfer gagal' }, 400);
    }

    if (!body?.skipMt103Conversion) {
      try {
        await sendMt103Conversion({
          refNo,
          sourceBank,
          destinationBank,
          senderName: String(body?.senderName || senderProfile?.name || ''),
          senderAccount: String(body?.senderAccount || senderProfile?.account_number || ''),
          destinationName,
          destinationAccount: destination,
          amount: rawAmount,
          currency,
        });
      } catch (err) {
        console.error('[MT103] Unable to send conversion request:', err);
      }
    }

    return mobileJson({
      success: true,
      refNo,
      date,
      sourceBank,
      destinationBank,
      destination,
      destinationName,
      amount: baseAmount,
      adminFee,
      total: totalAmount,
      newBalance: res.newBalance ?? 0,
      creditedInternalBank: res.creditedInternalBank ?? false,
    });
  } catch {
    return mobileJson({ success: false, error: 'Invalid JSON body' }, 400);
  }
}

