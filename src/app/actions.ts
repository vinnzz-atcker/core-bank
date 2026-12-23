'use server'

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { fetchLiveExchangeRates, toIdr, type CurrencyCode } from '@/lib/currency';
import { formatTransactionDate } from '@/lib/bankLocale';
import { sendMt103Conversion } from '@/lib/mt103';
import {
  getDb,
  getBalanceDb,
  processTransferDb,
  processDepositDb,
  updateUserNameDb,
  updateUserAccountDb,
  getBankProfileDb,
  updateBankProfileDb,
  getTransactionsDb,
  deleteTransactionDb,
  clearTransactionsByBankDb,
  getNotificationsDb,
  markNotificationsReadDb,
  clearNotificationsDb,
  deleteNotificationDb,
  User,
} from '@/lib/db';

// Track failed login attempts in memory (Anti Brute-Force)
const loginAttempts = new Map<string, { count: number, lockoutUntil: number }>();
const MAX_ATTEMPTS = 5;
const LOCKOUT_TIME = 15 * 60 * 1000; // 15 menit

export async function login(formData: FormData) {
  const account = formData.get('account') as string;
  const password = formData.get('password') as string;

  // 1. ANTI-SQL BYPASS & INJECTION (Sanitization)
  // Menghapus karakter aneh yang biasa digunakan untuk SQLi bypass (seperti ' OR 1=1 --)
  const sanitizedAccount = account.replace(/[^a-zA-Z0-9_-]/g, '');
  const sanitizedPassword = password.replace(/[^a-zA-Z0-9_@!-]/g, ''); // Mengizinkan simbol wajar untuk password

  if (!sanitizedAccount || !sanitizedPassword) {
    return { success: false, error: 'Format input tidak valid (Karakter dilarang)' };
  }

  // 2. ANTI-BRUTE FORCE (Account Lockout Mechanism)
  const attemptRecord = loginAttempts.get(sanitizedAccount) || { count: 0, lockoutUntil: 0 };
  
  if (Date.now() < attemptRecord.lockoutUntil) {
    const remainingMinutes = Math.ceil((attemptRecord.lockoutUntil - Date.now()) / 60000);
    return { success: false, error: `Terlalu banyak percobaan. Akun dikunci selama ${remainingMinutes} menit.` };
  }

  const db = await getDb();
  
  // 3. Menggunakan Strict Equality murni
  let user = db.users.find((u: User) => u.account_number === sanitizedAccount && u.password === sanitizedPassword);

  // PATENKAN LOGIN: Memastikan admin / bank selalu bisa masuk meskipun nomor rekening sudah diubah di UI
  if (!user && sanitizedAccount === 'admin' && sanitizedPassword === 'bank') {
    user = db.users[0]; // Paksa arahkan ke akun pertama
  }

  if (user) {
    // Reset percobaan jika login berhasil
    loginAttempts.delete(sanitizedAccount);
    
    cookies().set('auth_session', JSON.stringify({ account_number: user.account_number, name: user.name }), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 60 * 60 * 24, // 1 day
      path: '/',
    });
    return { success: true };
  } else {
    // Tambah percobaan gagal
    attemptRecord.count += 1;
    if (attemptRecord.count >= MAX_ATTEMPTS) {
      attemptRecord.lockoutUntil = Date.now() + LOCKOUT_TIME; // Kunci 15 menit
    }
    loginAttempts.set(sanitizedAccount, attemptRecord);
    
    return { success: false, error: 'Username atau Password salah' };
  }
}

export async function logout() {
  cookies().delete('auth_session');
  redirect('/');
}

export async function getUserSession() {
  const session = cookies().get('auth_session');
  if (!session) return null;
  try {
    return JSON.parse(session.value);
  } catch {
    return null;
  }
}

export async function getBalance(bankName?: string) {
  const session = await getUserSession();
  if (!session) return null;

  return getBalanceDb(session.account_number, bankName);
}

export async function getBanks() {
  const db = await getDb();
  return db.banks;
}

export async function transferFunds(formData: FormData) {
  const amount = Number(formData.get('amount'));
  const destination = formData.get('destination') as string;
  const sourceBank = (formData.get('sourceBank') as string) || 'BCA';
  const session = await getUserSession();

  if (!session) return { success: false, error: 'Unauthorized' };

  if (!Number.isFinite(amount) || amount <= 0 || !destination) {
    return { success: false, error: 'Invalid input' };
  }

  const type = (formData.get('type') as 'transfer' | 'remittance') || 'transfer';
  const destinationBank = (formData.get('destinationBank') as string) || '';
  const destinationName = (formData.get('destinationName') as string) || '';
  const senderName = (formData.get('senderName') as string) || '';
  const senderAccount = (formData.get('senderAccount') as string) || '';
  const rawBaseAmount = formData.get('baseAmount');
  const baseAmount = rawBaseAmount !== null ? Number(rawBaseAmount) : amount;
  const adminFee = Number(formData.get('adminFee')) || 0;
  const rawCurrency = ((formData.get('currency') as string) || 'IDR').toUpperCase();
  const currency = (['IDR', 'USD', 'EUR'].includes(rawCurrency) ? rawCurrency : 'IDR') as CurrencyCode;
  const rawDisplayAmount = formData.get('displayAmount');
  const rawDisplayAdminFee = formData.get('displayAdminFee');
  const rawDisplayTotal = formData.get('displayTotal');
  const displayAmount = rawDisplayAmount !== null ? Number(rawDisplayAmount) : baseAmount;
  const displayAdminFee = rawDisplayAdminFee !== null ? Number(rawDisplayAdminFee) : adminFee;
  const displayTotal = rawDisplayTotal !== null ? Number(rawDisplayTotal) : amount;

  if (!Number.isFinite(baseAmount) || baseAmount <= 0 || !Number.isFinite(adminFee) || adminFee < 0) {
    return { success: false, error: 'Invalid input' };
  }
  const country = (formData.get('country') as string) || undefined;
  const refNo = (formData.get('refNo') as string) || `TRF-${Date.now().toString().slice(-8)}`;
  const rawDate = (formData.get('date') as string) || '';
  const date = rawDate || formatTransactionDate(Date.now(), sourceBank);

  const res = await processTransferDb({
    accountNumber: session.account_number,
    type,
    sourceBank,
    destinationBank,
    destination,
    destinationName,
    senderName,
    senderAccount,
    baseAmount,
    adminFee,
    totalAmount: amount,
    currency,
    displayAmount: Number.isFinite(displayAmount) ? displayAmount : baseAmount,
    displayAdminFee: Number.isFinite(displayAdminFee) ? displayAdminFee : adminFee,
    displayTotal: Number.isFinite(displayTotal) ? displayTotal : amount,
    country,
    refNo,
    date,
  });

  if (!res.success) {
    return { success: false, error: res.error || 'Transfer failed' };
  }

  try {
    const senderProfile = await getBankProfileDb(session.account_number, sourceBank);
    await sendMt103Conversion({
      refNo,
      sourceBank,
      destinationBank,
      senderName: senderName || senderProfile?.name || '',
      senderAccount: senderAccount || senderProfile?.account_number || '',
      destinationName,
      destinationAccount: destination,
      amount: Number.isFinite(displayAmount) ? displayAmount : baseAmount,
      currency,
    });
  } catch (err) {
    console.error('[MT103] Unable to send conversion request:', err);
  }

  revalidatePath('/dashboard');
  revalidatePath('/dashboard/transfer');
  revalidatePath('/dashboard/remittance');
  revalidatePath('/dashboard/history');
  return { success: true, newBalance: res.newBalance ?? null };
}

export async function getLiveExchangeRates() {
  return fetchLiveExchangeRates();
}

export async function getWibTime(): Promise<{ epochMs: number; isLive: boolean }> {
  try {
    const res = await fetch('https://timeapi.io/api/time/current/zone?timeZone=UTC', {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.dateTime) {
        const parsed = new Date(`${data.dateTime}Z`).getTime();
        if (Number.isFinite(parsed)) {
          return { epochMs: parsed, isLive: true };
        }
      }
    }
  } catch {
    // Fallback to server UTC clock
  }
  return { epochMs: Date.now(), isLive: false };
}

export async function depositFunds(formData: FormData) {
  const rawAmount = Number(formData.get('amount'));
  const currency = ((formData.get('currency') as string) || 'IDR') as CurrencyCode;
  const bankName = (formData.get('bankName') as string) || 'BCA';
  const session = await getUserSession();

  if (!session) return { success: false, error: 'Unauthorized' };

  if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
    return { success: false, error: 'Invalid input' };
  }

  const { rates } = await fetchLiveExchangeRates();
  const amountInIdr = toIdr(rawAmount, currency, rates);
  const currencyNote =
    currency !== 'IDR'
      ? ` (${currency} ${rawAmount.toLocaleString('en-US')} → Rp. ${amountInIdr.toLocaleString('id-ID')})`
      : '';

  const res = await processDepositDb(session.account_number, bankName, amountInIdr, currencyNote);
  if (!res.success) {
    return { success: false, error: res.error || 'Failed to update balance' };
  }

  revalidatePath('/dashboard');
  revalidatePath('/dashboard/deposit');
  return { success: true, newBalance: res.newBalance ?? null, convertedIdr: amountInIdr };
}

export async function getBankProfile(bankName: string) {
  const session = await getUserSession();
  if (!session) return null;

  const targetBank = bankName?.trim() || 'Tidak Diketahui';
  return getBankProfileDb(session.account_number, targetBank);
}

export async function updateBankProfile(
  bankName: string,
  updates: { name?: string; account_number?: string }
) {
  const session = await getUserSession();
  if (!session) return { success: false, error: 'Unauthorized' };

  const targetBank = bankName?.trim();
  if (!targetBank) return { success: false, error: 'Bank name is required' };

  const cleaned: { name?: string; account_number?: string } = {};
  if (updates.name !== undefined) {
    if (!updates.name.trim()) return { success: false, error: 'Name cannot be empty' };
    cleaned.name = updates.name.trim();
  }
  if (updates.account_number !== undefined) {
    if (!updates.account_number.trim()) return { success: false, error: 'Account number cannot be empty' };
    cleaned.account_number = updates.account_number.trim();
  }

  const profile = await updateBankProfileDb(session.account_number, targetBank, cleaned);
  if (!profile) {
    return { success: false, error: 'Failed to update bank profile' };
  }

  revalidatePath('/dashboard');
  revalidatePath('/dashboard/transfer');
  revalidatePath('/dashboard/remittance');
  return { success: true, profile };
}

export async function getTransactions(bankName?: string) {
  const session = await getUserSession();
  if (!session) return [];
  return getTransactionsDb(bankName);
}

export async function deleteTransaction(id: string) {
  const session = await getUserSession();
  if (!session) return { success: false, error: 'Unauthorized' };
  const deleted = await deleteTransactionDb(id);
  revalidatePath('/dashboard/history');
  return { success: deleted };
}

export async function clearBankTransactions(bankName?: string) {
  const session = await getUserSession();
  if (!session) return { success: false, error: 'Unauthorized' };
  await clearTransactionsByBankDb(bankName);
  revalidatePath('/dashboard/history');
  return { success: true };
}

export async function getBankNotifications(bankName: string) {
  const session = await getUserSession();
  if (!session) return [];
  return getNotificationsDb(bankName);
}

export async function markBankNotificationsRead(bankName: string) {
  const session = await getUserSession();
  if (!session) return { success: false };
  await markNotificationsReadDb(bankName);
  return { success: true };
}

export async function clearBankNotifications(bankName: string) {
  const session = await getUserSession();
  if (!session) return { success: false };
  await clearNotificationsDb(bankName);
  return { success: true };
}

export async function deleteBankNotification(id: string, bankName: string) {
  const session = await getUserSession();
  if (!session) return { success: false, error: 'Unauthorized' };
  if (!id || !bankName) return { success: false, error: 'Invalid notification' };
  const deleted = await deleteNotificationDb(id, bankName);
  revalidatePath('/dashboard');
  return { success: deleted };
}

export async function updateUserName(newName: string) {
  const session = await getUserSession();
  if (!session) return { success: false, error: 'Unauthorized' };

  if (!newName.trim()) return { success: false, error: 'Name cannot be empty' };

  const updatedUser = await updateUserNameDb(session.account_number, newName);
  if (updatedUser) {
    cookies().set('auth_session', JSON.stringify({ account_number: updatedUser.account_number, name: updatedUser.name }), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 60 * 60 * 24, // 1 day
      path: '/',
    });
    revalidatePath('/dashboard');
    return { success: true };
  }
  return { success: false, error: 'Failed to update name' };
}

export async function updateUserAccount(newAccountNo: string) {
  const session = await getUserSession();
  if (!session) return { success: false, error: 'Unauthorized' };

  if (!newAccountNo.trim()) return { success: false, error: 'Account number cannot be empty' };

  const res = await updateUserAccountDb(session.account_number, newAccountNo);
  if (res.user) {
    cookies().set('auth_session', JSON.stringify({ account_number: res.user.account_number, name: res.user.name }), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 60 * 60 * 24, // 1 day
      path: '/',
    });
    revalidatePath('/dashboard');
    return { success: true };
  }
  return { success: false, error: res.error || 'Failed to update account number' };
}
