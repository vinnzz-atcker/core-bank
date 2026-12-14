import { NextRequest } from 'next/server';
import {
  getNotificationsDb,
  markNotificationsReadDb,
  clearNotificationsDb,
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
  const notifications = await getNotificationsDb(bank);
  const unreadCount = notifications.filter((n) => !n.read).length;

  return mobileJson({
    success: true,
    bank,
    unreadCount,
    notifications,
  });
}

export async function PATCH(req: NextRequest) {
  const authErr = checkMobileAuth(req);
  if (authErr) return authErr;

  const rawBank =
    req.nextUrl.searchParams.get('bank') ||
    (await req.json().catch(() => ({})))?.bank ||
    'BRI';
  const bank = normalizeBankName(rawBank) || 'BRI';
  await markNotificationsReadDb(bank);
  return mobileJson({ success: true, bank });
}

export async function DELETE(req: NextRequest) {
  const authErr = checkMobileAuth(req);
  if (authErr) return authErr;

  const rawBank = req.nextUrl.searchParams.get('bank') || 'BRI';
  const bank = normalizeBankName(rawBank) || 'BRI';
  await clearNotificationsDb(bank);
  return mobileJson({ success: true, bank });
}

