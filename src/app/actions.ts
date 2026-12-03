'use server'

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { fetchLiveExchangeRates, toIdr, type CurrencyCode } from '@/lib/currency';
import {
  getDb,
  getBalanceDb,
  updateBalance,
  updateUserNameDb,
  updateUserAccountDb,
  getBankProfileDb,
  updateBankProfileDb,
  getTransactionsDb,
  addTransactionDb,
  deleteTransactionDb,
  clearTransactionsByBankDb,
  getNotificationsDb,
  addNotificationDb,
  markNotificationsReadDb,
  clearNotificationsDb,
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
  return JSON.parse(session.value);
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

  const currentBalance = await getBalance(sourceBank);
  if (currentBalance === null || currentBalance < amount) {
    return { success: false, error: `Insufficient funds in ${sourceBank}` };
  }

  const updatedUser = await updateBalance(session.account_number, amount, 'transfer', sourceBank);
  if (!updatedUser) {
    return { success: false, error: 'Failed to update balance' };
  }

  const type = (formData.get('type') as 'transfer' | 'remittance') || 'transfer';
  const destinationBank = (formData.get('destinationBank') as string) || '';
  const destinationName = (formData.get('destinationName') as string) || '';
  const senderName = (formData.get('senderName') as string) || session.name;
  const senderAccount = (formData.get('senderAccount') as string) || session.account_number;
  const baseAmount = Number(formData.get('baseAmount')) || amount;
  const adminFee = Number(formData.get('adminFee')) || 0;
  const country = (formData.get('country') as string) || undefined;
  const refNo = (formData.get('refNo') as string) || `TRF-${Date.now().toString().slice(-8)}`;
  const date = (formData.get('date') as string) || new Date().toLocaleString('id-ID');

  // If transferring to another internal bank account whose account number matches, credit its balance and notify
  if (type === 'transfer' && destinationBank && destinationBank !== sourceBank) {
    const db = await getDb();
    const isKnownBank = db.banks.some((b: { name: string }) => b.name === destinationBank);
    if (isKnownBank) {
      const targetProfile = await getBankProfileDb(session.account_number, destinationBank);
      const accountMatches =
        targetProfile && targetProfile.account_number.trim() === destination.trim();
      if (accountMatches) {
        await updateBalance(session.account_number, baseAmount, 'deposit', destinationBank);
        await addNotificationDb({
          bankName: destinationBank,
          iconBank: sourceBank,
          type: 'in',
          title: 'Transfer Masuk',
          message: `Dana berhasil masuk dari ${sourceBank} (${senderName}) • ${refNo}`,
          amount: baseAmount,
          date,
        });
      }
    }
  }

  await addNotificationDb({
    bankName: sourceBank,
    iconBank: destinationBank || sourceBank,
    type: 'out',
    title: 'Uang Keluar',
    message:
      type === 'remittance'
        ? `Remittance ke ${country || 'Luar Negeri'} (${destinationName || destination}) • ${refNo}`
        : `Transfer ke ${destinationBank || 'Bank'} (${destinationName || destination}) • ${refNo}`,
    amount,
    date,
  });

  await addTransactionDb({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    refNo,
    type,
    sourceBank,
    senderName,
    senderAccount,
    destinationBank: country ? `${country} (Remittance)` : destinationBank,
    destination,
    destinationName,
    country,
    amount: baseAmount,
    adminFee,
    total: amount,
    date,
    createdAt: new Date().toISOString(),
  });

  revalidatePath('/dashboard');
  revalidatePath('/dashboard/transfer');
  revalidatePath('/dashboard/remittance');
  revalidatePath('/dashboard/history');
  return { success: true, newBalance: updatedUser.balance };
}

export async function getLiveExchangeRates() {
  return fetchLiveExchangeRates();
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
  const updatedUser = await updateBalance(session.account_number, amountInIdr, 'deposit', bankName);
  if (!updatedUser) {
    return { success: false, error: 'Failed to update balance' };
  }
  const currencyNote =
    currency !== 'IDR'
      ? ` (${currency} ${rawAmount.toLocaleString('en-US')} → Rp ${amountInIdr.toLocaleString('id-ID')})`
      : '';
  await addNotificationDb({
    bankName,
    iconBank: bankName,
    type: 'in',
    title: 'Uang Masuk',
    message: `Dana berhasil masuk ke rekening ${bankName}${currencyNote}`,
    amount: amountInIdr,
    date: new Date().toLocaleString('id-ID'),
  });
  revalidatePath('/dashboard');
  revalidatePath('/dashboard/deposit');
  return { success: true, newBalance: updatedUser.balance, convertedIdr: amountInIdr };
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
