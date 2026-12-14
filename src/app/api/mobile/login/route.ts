import { NextRequest } from 'next/server';
import { getDb, getBankProfileDb, normalizeBankName, type User } from '@/lib/db';
import { checkMobileAuth, mobileJson, mobileOptions } from '@/lib/mobileCors';

export const dynamic = 'force-dynamic';

export async function OPTIONS() {
  return mobileOptions();
}

export async function POST(req: NextRequest) {
  const authErr = checkMobileAuth(req);
  if (authErr) return authErr;

  try {
    const body = await req.json();
    const account = String(body?.account || body?.username || '').trim();
    const password = String(body?.password || '').trim();
    const bank = normalizeBankName(body?.bank) || 'BRI';

    if (!account || !password) {
      return mobileJson({ success: false, error: 'Username dan password wajib diisi' }, 400);
    }

    const db = await getDb();
    let user = db.users.find(
      (u: User) => u.account_number === account && u.password === password
    );

    if (!user && account === 'admin' && password === 'bank') {
      user = db.users[0];
    }

    // Also allow logging in using the bank's customized account_number + main password
    if (!user && db.users[0] && password === (db.users[0].password || 'bank')) {
      const bankProf = db.users[0].bank_profiles?.[bank];
      if (bankProf && bankProf.account_number.replace(/[\s-]/g, '') === account.replace(/[\s-]/g, '')) {
        user = db.users[0];
      }
    }

    if (!user) {
      return mobileJson({ success: false, error: 'Username atau password salah' }, 401);
    }

    const profile = await getBankProfileDb(user.account_number, bank);
    return mobileJson({
      success: true,
      bank,
      profile,
    });
  } catch {
    return mobileJson({ success: false, error: 'Invalid request body' }, 400);
  }
}

