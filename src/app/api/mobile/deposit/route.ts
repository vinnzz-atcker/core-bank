import { NextRequest } from 'next/server';
import { processDepositDb, normalizeBankName } from '@/lib/db';
import { fetchLiveExchangeRates, toIdr, type CurrencyCode } from '@/lib/currency';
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
    const bank = normalizeBankName(body?.bank) || 'BRI';
    const rawAmount = Number(body?.amount);
    const currency = (String(body?.currency || 'IDR').toUpperCase() as CurrencyCode) || 'IDR';

    if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
      return mobileJson({ success: false, error: 'Nominal isi saldo tidak valid' }, 400);
    }

    const { rates } = await fetchLiveExchangeRates();
    const amountInIdr = toIdr(rawAmount, currency, rates);
    const currencyNote =
      currency !== 'IDR'
        ? ` (${currency} ${rawAmount.toLocaleString('en-US')} → Rp. ${amountInIdr.toLocaleString('id-ID')})`
        : '';

    const userAccount = await resolvePrimaryUserAccount();
    const res = await processDepositDb(userAccount, bank, amountInIdr, currencyNote);

    if (!res.success) {
      return mobileJson({ success: false, error: res.error || 'Deposit gagal' }, 400);
    }

    return mobileJson({
      success: true,
      bank,
      depositedIdr: amountInIdr,
      newBalance: res.newBalance ?? 0,
    });
  } catch {
    return mobileJson({ success: false, error: 'Invalid JSON body' }, 400);
  }
}

