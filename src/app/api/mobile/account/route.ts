import { NextRequest } from 'next/server';
import {
  getDb,
  getBankProfileDb,
  updateBankProfileDb,
  normalizeBankName,
} from '@/lib/db';
import { fetchLiveExchangeRates } from '@/lib/currency';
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

export async function GET(req: NextRequest) {
  const authErr = checkMobileAuth(req);
  if (authErr) return authErr;

  const rawBank = req.nextUrl.searchParams.get('bank') || 'BRI';
  const bank = normalizeBankName(rawBank) || 'BRI';
  const userAccount = await resolvePrimaryUserAccount();

  const [profile, db, fx] = await Promise.all([
    getBankProfileDb(userAccount, bank),
    getDb(),
    fetchLiveExchangeRates(),
  ]);

  if (!profile) {
    return mobileJson({ success: false, error: 'Profile not found' }, 404);
  }

  return mobileJson({
    success: true,
    bank,
    profile: {
      name: profile.name,
      account_number: profile.account_number,
      balance: profile.balance ?? 0,
    },
    banks: db.banks,
    rates: fx.rates,
  });
}

async function handleUpdate(req: NextRequest) {
  const authErr = checkMobileAuth(req);
  if (authErr) return authErr;

  try {
    const body = await req.json();
    const bank = normalizeBankName(body?.bank) || 'BRI';
    const updates: { name?: string; account_number?: string } = {};

    if (typeof body?.name === 'string') {
      if (!body.name.trim()) {
        return mobileJson({ success: false, error: 'Nama pemilik tidak boleh kosong' }, 400);
      }
      updates.name = body.name.trim();
    }

    const rawAcc = body?.account_number ?? body?.accountNumber;
    if (typeof rawAcc === 'string') {
      if (!rawAcc.trim()) {
        return mobileJson({ success: false, error: 'Nomor rekening tidak boleh kosong' }, 400);
      }
      updates.account_number = rawAcc.trim();
    }

    if (updates.name === undefined && updates.account_number === undefined) {
      return mobileJson({ success: false, error: 'Tidak ada data yang diubah' }, 400);
    }

    const userAccount = await resolvePrimaryUserAccount();
    const updated = await updateBankProfileDb(userAccount, bank, updates);
    if (!updated) {
      return mobileJson({ success: false, error: 'Gagal memperbarui profil rekening' }, 500);
    }

    const freshProfile = await getBankProfileDb(userAccount, bank);
    return mobileJson({
      success: true,
      bank,
      profile: {
        name: freshProfile?.name ?? updated.name,
        account_number: freshProfile?.account_number ?? updated.account_number,
        balance: freshProfile?.balance ?? updated.balance ?? 0,
      },
    });
  } catch {
    return mobileJson({ success: false, error: 'Invalid JSON body' }, 400);
  }
}

export async function POST(req: NextRequest) {
  return handleUpdate(req);
}

export async function PATCH(req: NextRequest) {
  return handleUpdate(req);
}

