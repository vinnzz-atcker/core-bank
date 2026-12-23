import fs from 'fs';
import path from 'path';
import { unstable_noStore as noStore } from 'next/cache';
import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { isDeutscheBank, formatGermanDateTime } from '@/lib/bankLocale';
import type { CurrencyCode } from '@/lib/currency';

const dbPath = path.join(process.cwd(), 'data', 'db.json');

export interface BankProfile {
  name: string;
  account_number: string;
  balance?: number;
}

export interface TransactionRecord {
  id: string;
  refNo: string;
  type: 'transfer' | 'remittance';
  sourceBank: string;
  senderName: string;
  senderAccount: string;
  destinationBank: string;
  destination: string;
  destinationName: string;
  country?: string;
  amount: number;
  adminFee: number;
  total: number;
  currency?: CurrencyCode;
  displayAmount?: number;
  displayAdminFee?: number;
  displayTotal?: number;
  date: string;
  createdAt: string;
  forBank?: string;
  direction?: 'in' | 'out';
}

export interface User {
  account_number: string;
  name: string;
  password?: string;
  balance: number;
  bank_profiles?: Record<string, BankProfile>;
}

export interface BankNotification {
  id: string;
  bankName: string;
  iconBank?: string;
  type: 'in' | 'out';
  title: string;
  message: string;
  amount: number;
  date: string;
  read: boolean;
  createdAt: string;
}

export interface DbData {
  users: User[];
  banks: { id: string; name: string; url: string }[];
  transactions?: TransactionRecord[];
  notifications?: BankNotification[];
}

const DEFAULT_DB: DbData = {
  users: [{ account_number: 'admin', name: 'Global', password: 'bank', balance: 0 }],
  banks: [
    { id: 'bca', name: 'BCA', url: 'https://www.bca.co.id' },
    { id: 'mandiri', name: 'Bank Mandiri', url: 'https://bankmandiri.co.id' },
    { id: 'bri', name: 'BRI', url: 'https://bri.co.id' },
    { id: 'bni', name: 'BNI', url: 'https://www.bni.co.id' },
    { id: 'bank-banten', name: 'Bank Banten', url: 'https://www.bankbanten.co.id' },
    { id: 'bank-jatim', name: 'Bank Jatim', url: 'https://www.bankjatim.co.id' },
    { id: 'deutsche', name: 'Deutsche Bank', url: 'https://www.db.com' },
    { id: 'core-bank', name: 'Core Bank', url: 'https://www.bi.go.id' },
  ],
};

// In-memory cache fallback for environments without fs write & without DATABASE_URL
let memoryDb: DbData | null = null;
let tableInitialized = false;
let txTableInitialized = false;
let notifTableInitialized = false;

const loadLocalFileDb = (): DbData => {
  try {
    const fileContents = fs.readFileSync(dbPath, 'utf8');
    memoryDb = JSON.parse(fileContents);
    return memoryDb!;
  } catch {
    if (memoryDb) return memoryDb;
    memoryDb = structuredClone(DEFAULT_DB);
    return memoryDb;
  }
};

const getSql = () => {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  return neon(url);
};

const ensureNeonTable = async (sql: NeonQueryFunction<false, false>) => {
  if (tableInitialized) return;
  await sql`
    CREATE TABLE IF NOT EXISTS app_state (
      id TEXT PRIMARY KEY,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  tableInitialized = true;
};

const ensureNeonTxTable = async (sql: NeonQueryFunction<false, false>) => {
  if (txTableInitialized) return;
  await sql`
    CREATE TABLE IF NOT EXISTS transactions_history (
      id TEXT PRIMARY KEY,
      source_bank TEXT NOT NULL,
      record JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  txTableInitialized = true;
};

const ensureNeonNotifTable = async (sql: NeonQueryFunction<false, false>) => {
  if (notifTableInitialized) return;
  await sql`
    CREATE TABLE IF NOT EXISTS bank_notifications (
      id TEXT PRIMARY KEY,
      bank_name TEXT NOT NULL,
      record JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  notifTableInitialized = true;
};

export const getDb = async (): Promise<DbData> => {
  noStore();
  const sql = getSql();
  if (sql) {
    await ensureNeonTable(sql);
    const rows = (await sql`SELECT data FROM app_state WHERE id = 'main' LIMIT 1`) as { data: DbData }[];
    if (rows.length > 0 && rows[0]?.data) {
      return rows[0].data;
    }
    const seed = loadLocalFileDb();
    await sql`
      INSERT INTO app_state (id, data, updated_at)
      VALUES ('main', ${JSON.stringify(seed)}::jsonb, NOW())
      ON CONFLICT (id) DO NOTHING
    `;
    return seed;
  }
  return loadLocalFileDb();
};

const saveDb = async (db: DbData): Promise<void> => {
  memoryDb = db;
  const sql = getSql();
  if (sql) {
    await ensureNeonTable(sql);
    await sql`
      INSERT INTO app_state (id, data, updated_at)
      VALUES ('main', ${JSON.stringify(db)}::jsonb, NOW())
      ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()
    `;
  }
  try {
    fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
  } catch {
    // Ignore write errors on Vercel Serverless (read-only file system)
  }
};

export const findUserIndex = (db: { users: User[] }, accountNumber: string) => {
  const idx = db.users.findIndex((u: User) => u.account_number === accountNumber);
  if (idx !== -1) return idx;
  return db.users.length === 1 ? 0 : -1;
};

const resolveBankBalance = (user: User, bankName?: string): number => {
  if (!bankName) return user.balance;
  const saved = user.bank_profiles?.[bankName];
  if (saved && typeof saved.balance === 'number') {
    return saved.balance;
  }
  return bankName === 'BCA' ? user.balance : 0;
};

export const getBalanceDb = async (accountNumber: string, bankName?: string): Promise<number | null> => {
  const db = await getDb();
  const userIndex = findUserIndex(db, accountNumber);
  if (userIndex === -1) return null;
  return resolveBankBalance(db.users[userIndex], bankName);
};

export const updateBalance = async (
  accountNumber: string,
  amount: number,
  type: 'transfer' | 'remittance' | 'deposit',
  bankName?: string
) => {
  const db = await getDb();
  const userIndex = findUserIndex(db, accountNumber);

  if (userIndex !== -1) {
    const user = db.users[userIndex];
    if (bankName) {
      if (!user.bank_profiles) {
        user.bank_profiles = {};
      }
      const currentProfile = user.bank_profiles[bankName] ?? {
        name: user.name,
        account_number: user.account_number,
      };
      const currentBal = resolveBankBalance(user, bankName);
      const delta = Math.round(amount);
      const nextBal = Math.round(type === 'deposit' ? currentBal + delta : currentBal - delta);
      user.bank_profiles[bankName] = {
        ...currentProfile,
        balance: nextBal,
      };
      if (bankName === 'BCA') {
        user.balance = nextBal;
      }
      await saveDb(db);
      return { ...user, balance: nextBal };
    } else {
      if (type === 'deposit') {
        user.balance += amount;
      } else {
        user.balance -= amount;
      }
      await saveDb(db);
      return user;
    }
  }
  return null;
};

export const getBankProfileDb = async (accountNumber: string, bankName: string): Promise<BankProfile | null> => {
  const db = await getDb();
  const userIndex = findUserIndex(db, accountNumber);
  if (userIndex === -1) return null;

  const user = db.users[userIndex];
  const saved = user.bank_profiles?.[bankName];
  return {
    name: saved?.name ?? user.name,
    account_number: saved?.account_number ?? user.account_number,
    balance: resolveBankBalance(user, bankName),
  };
};

export const updateBankProfileDb = async (
  accountNumber: string,
  bankName: string,
  updates: Partial<BankProfile>
): Promise<BankProfile | null> => {
  const db = await getDb();
  const userIndex = findUserIndex(db, accountNumber);
  if (userIndex === -1) return null;

  const user = db.users[userIndex];
  if (!user.bank_profiles) {
    user.bank_profiles = {};
  }

  const current = user.bank_profiles[bankName] ?? {
    name: user.name,
    account_number: user.account_number,
  };

  const nextProfile: BankProfile = {
    name: updates.name !== undefined ? updates.name : current.name,
    account_number: updates.account_number !== undefined ? updates.account_number : current.account_number,
    balance: current.balance,
  };

  user.bank_profiles[bankName] = nextProfile;
  await saveDb(db);
  return nextProfile;
};

export const getTransactionsDb = async (bankName?: string): Promise<TransactionRecord[]> => {
  noStore();
  const sql = getSql();
  if (sql) {
    await ensureNeonTxTable(sql);
    const rows =
      bankName && bankName !== 'ALL'
        ? ((await sql`
            SELECT record FROM transactions_history
            WHERE source_bank = ${bankName}
            ORDER BY created_at DESC
          `) as { record: TransactionRecord }[])
        : ((await sql`
            SELECT record FROM transactions_history
            ORDER BY created_at DESC
          `) as { record: TransactionRecord }[]);
    return rows.map((r) => r.record);
  }
  const db = await getDb();
  const list = db.transactions ?? [];
  if (bankName && bankName !== 'ALL') {
    return list.filter((t) => (t.forBank ?? t.sourceBank) === bankName);
  }
  return list;
};

export const addTransactionDb = async (record: TransactionRecord): Promise<TransactionRecord> => {
  const bankBucket = record.forBank ?? record.sourceBank;
  const sql = getSql();
  if (sql) {
    await ensureNeonTxTable(sql);
    await sql`
      INSERT INTO transactions_history (id, source_bank, record, created_at)
      VALUES (${record.id}, ${bankBucket}, ${JSON.stringify(record)}::jsonb, ${record.createdAt}::timestamptz)
      ON CONFLICT (id) DO NOTHING
    `;
    return record;
  }
  const db = await getDb();
  if (!db.transactions) {
    db.transactions = [];
  }
  db.transactions.unshift(record);
  await saveDb(db);
  return record;
};

export const deleteTransactionDb = async (id: string): Promise<boolean> => {
  const sql = getSql();
  if (sql) {
    await ensureNeonTxTable(sql);
    await sql`DELETE FROM transactions_history WHERE id = ${id}`;
    return true;
  }
  const db = await getDb();
  if (!db.transactions) return false;
  const before = db.transactions.length;
  db.transactions = db.transactions.filter((t) => t.id !== id);
  if (db.transactions.length !== before) {
    await saveDb(db);
    return true;
  }
  return false;
};

export const clearTransactionsByBankDb = async (bankName?: string): Promise<void> => {
  const targetBank = bankName?.trim();
  if (!targetBank || targetBank === 'ALL') {
    return;
  }
  const sql = getSql();
  if (sql) {
    await ensureNeonTxTable(sql);
    await sql`DELETE FROM transactions_history WHERE source_bank = ${targetBank}`;
    return;
  }
  const db = await getDb();
  if (!db.transactions) return;
  db.transactions = db.transactions.filter((t) => (t.forBank ?? t.sourceBank) !== targetBank);
  await saveDb(db);
};

const localizeNotificationForBank = (notif: BankNotification, bankName: string): BankNotification => {
  if (!isDeutscheBank(bankName)) return notif;

  let title = notif.title;
  if (title === 'Transfer Masuk') title = 'Incoming Transfer';
  else if (title === 'Uang Masuk') title = 'Incoming Funds';
  else if (title === 'Uang Keluar') {
    title = notif.message.startsWith('Remittance') ? 'Outgoing Remittance' : 'Outgoing Transfer';
  }

  const message = notif.message
    .replace(/^Dana berhasil masuk dari /, 'Funds received from ')
    .replace(/^Dana masuk dari /, 'Funds received from ')
    .replace(/^Dana berhasil masuk ke rekening /, 'Funds successfully deposited to ')
    .replace(/^Transfer ke /, 'Transfer to ')
    .replace(/^Remittance ke /, 'Remittance to ');

  if (title === notif.title && message === notif.message) return notif;
  return { ...notif, title, message };
};

export const getNotificationsDb = async (bankName: string): Promise<BankNotification[]> => {
  noStore();
  const sql = getSql();
  if (sql) {
    await ensureNeonNotifTable(sql);
    const rows = (await sql`
      SELECT record FROM bank_notifications
      WHERE bank_name = ${bankName}
      ORDER BY created_at DESC
    `) as { record: BankNotification }[];
    return rows.map((r) => localizeNotificationForBank(r.record, bankName));
  }
  const db = await getDb();
  const list = db.notifications ?? [];
  return list.filter((n) => n.bankName === bankName).map((n) => localizeNotificationForBank(n, bankName));
};

export const addNotificationDb = async (
  notif: Omit<BankNotification, 'id' | 'read' | 'createdAt'>
): Promise<BankNotification> => {
  const entry: BankNotification = {
    ...notif,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    read: false,
    createdAt: new Date().toISOString(),
  };
  const sql = getSql();
  if (sql) {
    await ensureNeonNotifTable(sql);
    await sql`
      INSERT INTO bank_notifications (id, bank_name, record, created_at)
      VALUES (${entry.id}, ${entry.bankName}, ${JSON.stringify(entry)}::jsonb, ${entry.createdAt}::timestamptz)
      ON CONFLICT (id) DO NOTHING
    `;
    return entry;
  }
  const db = await getDb();
  if (!db.notifications) {
    db.notifications = [];
  }
  db.notifications.unshift(entry);
  await saveDb(db);
  return entry;
};

export const markNotificationsReadDb = async (bankName: string): Promise<void> => {
  const sql = getSql();
  if (sql) {
    await ensureNeonNotifTable(sql);
    await sql`
      UPDATE bank_notifications
      SET record = jsonb_set(record, '{read}', 'true'::jsonb)
      WHERE bank_name = ${bankName} AND (record->>'read')::boolean IS DISTINCT FROM TRUE
    `;
    return;
  }
  const db = await getDb();
  if (!db.notifications) return;
  let changed = false;
  db.notifications = db.notifications.map((n) => {
    if (n.bankName === bankName && !n.read) {
      changed = true;
      return { ...n, read: true };
    }
    return n;
  });
  if (changed) await saveDb(db);
};

export const clearNotificationsDb = async (bankName: string): Promise<void> => {
  const sql = getSql();
  if (sql) {
    await ensureNeonNotifTable(sql);
    await sql`DELETE FROM bank_notifications WHERE bank_name = ${bankName}`;
    return;
  }
  const db = await getDb();
  if (!db.notifications) return;
  db.notifications = db.notifications.filter((n) => n.bankName !== bankName);
  await saveDb(db);
};

export const deleteNotificationDb = async (id: string, bankName: string): Promise<boolean> => {
  const sql = getSql();
  if (sql) {
    await ensureNeonNotifTable(sql);
    await sql`DELETE FROM bank_notifications WHERE id = ${id} AND bank_name = ${bankName}`;
    return true;
  }
  const db = await getDb();
  if (!db.notifications) return false;
  const before = db.notifications.length;
  db.notifications = db.notifications.filter(
    (n) => !(n.id === id && n.bankName === bankName)
  );
  if (db.notifications.length !== before) {
    await saveDb(db);
    return true;
  }
  return false;
};

export interface AtomicTransferInput {
  accountNumber: string;
  type: 'transfer' | 'remittance';
  sourceBank: string;
  destinationBank: string;
  destination: string;
  destinationName: string;
  senderName: string;
  senderAccount: string;
  baseAmount: number;
  adminFee: number;
  totalAmount: number;
  currency?: CurrencyCode;
  displayAmount?: number;
  displayAdminFee?: number;
  displayTotal?: number;
  country?: string;
  refNo: string;
  date: string;
}

export const normalizeBankName = (raw?: string): string => {
  const val = (raw || '').trim();
  if (!val) return '';
  const hasS2s = /\s*\(s2s\)$/i.test(val);
  const base = val.replace(/\s*\(s2s\)$/i, '').trim();
  const lower = base.toLowerCase();
  let normalized = base;
  if (lower === 'bri' || lower === 'bank bri' || lower === 'brimo' || lower === 'bank rakyat indonesia') normalized = 'BRI';
  else if (lower === 'bca' || lower === 'bank bca') normalized = 'BCA';
  else if (lower === 'mandiri' || lower === 'bank mandiri' || lower === 'livin') normalized = 'Bank Mandiri';
  else if (lower === 'bni' || lower === 'bank bni' || lower === 'wondr') normalized = 'BNI';
  else if (lower === 'banten' || lower === 'bank banten' || lower === 'bsi') normalized = 'Bank Banten';
  else if (lower === 'jatim' || lower === 'bank jatim' || lower === 'ocbc') normalized = 'Bank Jatim';
  else if (lower === 'deutsche' || lower === 'deutsche bank') normalized = 'Deutsche Bank';
  else if (lower === 'core' || lower === 'core bank' || lower === 'corebank') normalized = 'Core Bank';
  return hasS2s ? `${normalized} (S2S)` : normalized;
};

const normalizeAccNo = (acc?: string): string => (acc || '').replace(/[\s-]/g, '').trim();

export const processTransferDb = async (
  input: AtomicTransferInput
): Promise<{ success: boolean; error?: string; newBalance?: number; creditedInternalBank?: boolean }> => {
  const db = await getDb();
  const userIndex = findUserIndex(db, input.accountNumber);
  if (userIndex === -1) return { success: false, error: 'User not found' };

  const sourceBank = normalizeBankName(input.sourceBank) || 'BCA';
  const destinationBank = normalizeBankName(input.destinationBank);

  const user = db.users[userIndex];
  if (!user.bank_profiles) user.bank_profiles = {};

  const sourceCurrentBal = resolveBankBalance(user, sourceBank);
  const totalDelta = Math.round(input.totalAmount);
  if (sourceCurrentBal < totalDelta) {
    return { success: false, error: `Insufficient funds in ${sourceBank}` };
  }

  const sourceProfile = user.bank_profiles[sourceBank] ?? {
    name: user.name,
    account_number: user.account_number,
  };
  const nextSourceBal = Math.round(sourceCurrentBal - totalDelta);
  user.bank_profiles[sourceBank] = {
    ...sourceProfile,
    balance: nextSourceBal,
  };
  if (sourceBank === 'BCA') {
    user.balance = nextSourceBal;
  }

  const effectiveSenderName = input.senderName?.trim() || sourceProfile.name;
  const effectiveSenderAccount = input.senderAccount?.trim() || sourceProfile.account_number;
  const pendingNotifications: Omit<BankNotification, 'id' | 'read' | 'createdAt'>[] = [];
  let creditedInternalBank = false;
  let creditedBank = '';

  // Credit destination internal bank if account number matches (checks both Global & S2S variants)
  if (destinationBank) {
    const baseDestBank = destinationBank.replace(/\s*\(S2S\)$/i, '');
    const isKnownBank = db.banks.some((b) => b.name === baseDestBank);
    if (isKnownBank) {
      const candidates = [destinationBank];
      const counterpart = /\s*\(S2S\)$/i.test(destinationBank)
        ? baseDestBank
        : `${baseDestBank} (S2S)`;
      if (counterpart !== destinationBank) candidates.push(counterpart);

      for (const candidateBank of candidates) {
        if (candidateBank === sourceBank) continue;
        const targetSaved = user.bank_profiles[candidateBank];
        const targetAccount = targetSaved?.account_number ?? (candidateBank === baseDestBank ? user.account_number : '');
        if (normalizeAccNo(targetAccount) !== '' && normalizeAccNo(targetAccount) === normalizeAccNo(input.destination)) {
          const destCurrentBal = resolveBankBalance(user, candidateBank);
          const creditDelta = Math.round(input.baseAmount);
          const nextDestBal = Math.round(destCurrentBal + creditDelta);
          user.bank_profiles[candidateBank] = {
            name: targetSaved?.name ?? user.name,
            account_number: targetAccount,
            balance: nextDestBal,
          };
          if (candidateBank === 'BCA') {
            user.balance = nextDestBal;
          }
          creditedInternalBank = true;
          creditedBank = candidateBank;
          const isEnglishDest = isDeutscheBank(candidateBank);
          pendingNotifications.push({
            bankName: candidateBank,
            iconBank: sourceBank,
            type: 'in',
            title: isEnglishDest ? 'Incoming Transfer' : 'Transfer Masuk',
            message: isEnglishDest
              ? `Funds received from ${sourceBank.replace(/ \(S2S\)$/i, '')} (${effectiveSenderName}) • ${input.refNo}`
              : `Dana berhasil masuk dari ${sourceBank.replace(/ \(S2S\)$/i, '')} (${effectiveSenderName}) • ${input.refNo}`,
            amount: creditDelta,
            date: input.date,
          });
          break;
        }
      }
    }
  }

  const isEnglishSource = isDeutscheBank(sourceBank);
  pendingNotifications.push({
    bankName: sourceBank,
    iconBank: destinationBank || sourceBank,
    type: 'out',
    title: isEnglishSource
      ? input.type === 'remittance'
        ? 'Outgoing Remittance'
        : 'Outgoing Transfer'
      : 'Uang Keluar',
    message: isEnglishSource
      ? input.type === 'remittance'
        ? `Remittance to ${input.country || destinationBank || 'Bank'} (${input.destinationName || input.destination}) • ${input.refNo}`
        : `Transfer to ${destinationBank || 'Bank'} (${input.destinationName || input.destination}) • ${input.refNo}`
      : input.type === 'remittance'
        ? `Remittance ke ${input.country || destinationBank || 'Bank'} (${input.destinationName || input.destination}) • ${input.refNo}`
        : `Transfer ke ${destinationBank || 'Bank'} (${input.destinationName || input.destination}) • ${input.refNo}`,
    amount: totalDelta,
    date: input.date,
  });

  const receiverBank = creditedInternalBank && creditedBank ? creditedBank : destinationBank;
  const destinationBankLabel = input.country ? `${input.country} (Remittance)` : receiverBank;
  const baseId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const txRecord: TransactionRecord = {
    id: baseId,
    refNo: input.refNo,
    type: input.type,
    sourceBank,
    senderName: effectiveSenderName,
    senderAccount: effectiveSenderAccount,
    destinationBank: destinationBankLabel || destinationBank,
    destination: input.destination,
    destinationName: input.destinationName,
    country: input.country,
    amount: Math.round(input.baseAmount),
    adminFee: Math.round(input.adminFee),
    total: totalDelta,
    currency: input.currency,
    displayAmount: input.displayAmount,
    displayAdminFee: input.displayAdminFee,
    displayTotal: input.displayTotal,
    date: input.date,
    createdAt: new Date().toISOString(),
    forBank: sourceBank,
    direction: 'out',
  };

  const recordsToStore: TransactionRecord[] = [txRecord];
  if (receiverBank && receiverBank !== sourceBank) {
    recordsToStore.push({
      ...txRecord,
      id: `${baseId}-in`,
      destinationBank: destinationBankLabel || receiverBank,
      adminFee: 0,
      total: Math.round(input.baseAmount),
      displayAdminFee: 0,
      displayTotal: input.displayAmount ?? Math.round(input.baseAmount),
      forBank: receiverBank,
      direction: 'in',
    });
  }

  await saveDb(db);
  for (const record of recordsToStore) {
    await addTransactionDb(record);
  }
  await Promise.all(pendingNotifications.map((n) => addNotificationDb(n)));
  return { success: true, newBalance: nextSourceBal, creditedInternalBank };
};

export const processDepositDb = async (
  accountNumber: string,
  bankName: string,
  amountInIdr: number,
  currencyNote: string
): Promise<{ success: boolean; error?: string; newBalance?: number }> => {
  const db = await getDb();
  const userIndex = findUserIndex(db, accountNumber);
  if (userIndex === -1) return { success: false, error: 'User not found' };

  const user = db.users[userIndex];
  if (!user.bank_profiles) user.bank_profiles = {};

  const currentProfile = user.bank_profiles[bankName] ?? {
    name: user.name,
    account_number: user.account_number,
  };
  const currentBal = resolveBankBalance(user, bankName);
  const delta = Math.round(amountInIdr);
  const nextBal = Math.round(currentBal + delta);
  user.bank_profiles[bankName] = {
    ...currentProfile,
    balance: nextBal,
  };
  if (bankName === 'BCA') {
    user.balance = nextBal;
  }

  await saveDb(db);
  const isEnglishDeposit = isDeutscheBank(bankName);
  await addNotificationDb({
    bankName,
    iconBank: bankName,
    type: 'in',
    title: isEnglishDeposit ? 'Incoming Funds' : 'Uang Masuk',
    message: isEnglishDeposit
      ? `Funds successfully deposited to ${bankName} account${currencyNote}`
      : `Dana berhasil masuk ke rekening ${bankName}${currencyNote}`,
    amount: delta,
    date: isEnglishDeposit ? formatGermanDateTime(Date.now()) : new Date().toLocaleString('id-ID'),
  });
  return { success: true, newBalance: nextBal };
};

export const updateUserNameDb = async (accountNumber: string, newName: string) => {
  const db = await getDb();
  const userIndex = findUserIndex(db, accountNumber);

  if (userIndex !== -1) {
    db.users[userIndex].name = newName;
    await saveDb(db);
    return db.users[userIndex];
  }
  return null;
};

export const updateUserAccountDb = async (oldAccountNumber: string, newAccountNumber: string) => {
  const db = await getDb();

  if (db.users.some((u: User) => u.account_number === newAccountNumber)) {
    return { error: 'Account number already exists' };
  }

  const userIndex = findUserIndex(db, oldAccountNumber);

  if (userIndex !== -1) {
    db.users[userIndex].account_number = newAccountNumber;
    await saveDb(db);
    return { user: db.users[userIndex] };
  }
  return { error: 'User not found' };
};
