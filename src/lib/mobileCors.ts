import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';

export const MOBILE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Api-Key',
};

export function mobileJson(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: MOBILE_CORS_HEADERS });
}

export function mobileOptions() {
  return new NextResponse(null, { status: 204, headers: MOBILE_CORS_HEADERS });
}

export function checkMobileAuth(req: NextRequest): NextResponse | null {
  const requiredKey = process.env.MOBILE_API_KEY;
  if (!requiredKey) return null;

  const headerKey =
    req.headers.get('x-api-key') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');

  if (headerKey !== requiredKey) {
    return mobileJson({ success: false, error: 'Unauthorized API key' }, 401);
  }
  return null;
}

export async function resolvePrimaryUserAccount(): Promise<string> {
  const db = await getDb();
  return db.users[0]?.account_number || 'admin';
}

