import { NextRequest } from 'next/server';
import {
  getTransactionsDb,
  deleteTransactionDb,
  clearTransactionsByBankDb,
  normalizeBankName,
} from '@/lib/db';
import { checkMobileAuth, mobileJson, mobileOptions } from '@/lib/mobileCors';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return mobileOptions();
}

export async function GET(req: NextRequest) {
  const authErr = checkMobileAuth(req);
  if (authErr) return authErr;

  const rawBank = req.nextUrl.searchParams.get('bank') || 'BRI';
  const bank = normalizeBankName(rawBank) || 'BRI';
  const transactions = await getTransactionsDb(bank);

  return mobileJson({
    success: true,
    bank,
    transactions,
  });
}

export async function DELETE(req: NextRequest) {
  const authErr = checkMobileAuth(req);
  if (authErr) return authErr;

  const id = req.nextUrl.searchParams.get('id');
  if (id) {
    const deleted = await deleteTransactionDb(id);
    return mobileJson({ success: deleted });
  }

  const rawBank = req.nextUrl.searchParams.get('bank');
  if (rawBank) {
    const bank = normalizeBankName(rawBank);
    if (bank && bank !== 'ALL') {
      await clearTransactionsByBankDb(bank);
      return mobileJson({ success: true, bank });
    }
  }

  return mobileJson({ success: false, error: 'Parameter id atau bank diperlukan' }, 400);
}

