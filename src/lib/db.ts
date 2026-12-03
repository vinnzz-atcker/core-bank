import fs from 'fs';
import path from 'path';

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
  date: string;
  createdAt: string;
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

// In-memory cache fallback for Vercel serverless environment
let memoryDb: DbData | null = null;

const loadDb = () => {
  try {
    const fileContents = fs.readFileSync(dbPath, 'utf8');
    memoryDb = JSON.parse(fileContents);
    return memoryDb!;
  } catch {
    if (memoryDb) return memoryDb;
    // Fallback if fs fails on Vercel
    memoryDb = {
      users: [
        { account_number: "admin", name: "boy", password: "bank", balance: 2824335 }
      ],
      banks: [
        { id: "bca", name: "BCA", url: "https://www.bca.co.id" },
        { id: "mandiri", name: "Bank Mandiri", url: "https://bankmandiri.co.id" },
        { id: "bri", name: "BRI", url: "https://bri.co.id" },
        { id: "bni", name: "BNI", url: "https://www.bni.co.id" },
        { id: "bsi", name: "BSI", url: "https://www.bankbsi.co.id" },
        { id: "ocbc", name: "OCBC", url: "https://www.ocbc.id" },
        { id: "deutsche", name: "Deutsche Bank", url: "https://www.db.com" },
        { id: "core-bank", name: "Core Bank", url: "https://www.bi.go.id" }
      ]
    };
  }
  return memoryDb!;
};

const saveDb = (db: DbData) => {
  memoryDb = db; // Always save to memory
  try {
    fs.writeFileSync(dbPath, JSON.stringify(db, null, 2));
  } catch {
    // Ignore write errors on Vercel Serverless (read-only file system)
  }
};

export const getDb = () => {
  return loadDb();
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

export const getBalanceDb = (accountNumber: string, bankName?: string): number | null => {
  const db = getDb();
  const userIndex = findUserIndex(db, accountNumber);
  if (userIndex === -1) return null;
  return resolveBankBalance(db.users[userIndex], bankName);
};

export const updateBalance = (
  accountNumber: string,
  amount: number,
  type: 'transfer' | 'remittance' | 'deposit',
  bankName?: string
) => {
  const db = getDb();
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
      saveDb(db);
      return { ...user, balance: nextBal };
    } else {
      if (type === 'deposit') {
        user.balance += amount;
      } else {
        user.balance -= amount;
      }
      saveDb(db);
      return user;
    }
  }
  return null;
};

export const getBankProfileDb = (accountNumber: string, bankName: string): BankProfile | null => {
  const db = getDb();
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

export const updateBankProfileDb = (
  accountNumber: string,
  bankName: string,
  updates: Partial<BankProfile>
): BankProfile | null => {
  const db = getDb();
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
  };

  user.bank_profiles[bankName] = nextProfile;
  saveDb(db);
  return nextProfile;
};

export const getTransactionsDb = (bankName?: string): TransactionRecord[] => {
  const db = getDb();
  const list = db.transactions ?? [];
  if (bankName && bankName !== 'ALL') {
    return list.filter((t) => t.sourceBank === bankName);
  }
  return list;
};

export const addTransactionDb = (record: TransactionRecord): TransactionRecord => {
  const db = getDb();
  if (!db.transactions) {
    db.transactions = [];
  }
  db.transactions.unshift(record);
  saveDb(db);
  return record;
};

export const deleteTransactionDb = (id: string): boolean => {
  const db = getDb();
  if (!db.transactions) return false;
  const before = db.transactions.length;
  db.transactions = db.transactions.filter((t) => t.id !== id);
  if (db.transactions.length !== before) {
    saveDb(db);
    return true;
  }
  return false;
};

export const clearTransactionsByBankDb = (bankName?: string): void => {
  const db = getDb();
  if (!db.transactions) return;
  if (bankName && bankName !== 'ALL') {
    db.transactions = db.transactions.filter((t) => t.sourceBank !== bankName);
  } else {
    db.transactions = [];
  }
  saveDb(db);
};

export const getNotificationsDb = (bankName: string): BankNotification[] => {
  const db = getDb();
  const list = db.notifications ?? [];
  return list.filter((n) => n.bankName === bankName);
};

export const addNotificationDb = (
  notif: Omit<BankNotification, 'id' | 'read' | 'createdAt'>
): BankNotification => {
  const db = getDb();
  if (!db.notifications) {
    db.notifications = [];
  }
  const entry: BankNotification = {
    ...notif,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    read: false,
    createdAt: new Date().toISOString(),
  };
  db.notifications.unshift(entry);
  saveDb(db);
  return entry;
};

export const markNotificationsReadDb = (bankName: string): void => {
  const db = getDb();
  if (!db.notifications) return;
  let changed = false;
  db.notifications = db.notifications.map((n) => {
    if (n.bankName === bankName && !n.read) {
      changed = true;
      return { ...n, read: true };
    }
    return n;
  });
  if (changed) saveDb(db);
};

export const clearNotificationsDb = (bankName: string): void => {
  const db = getDb();
  if (!db.notifications) return;
  db.notifications = db.notifications.filter((n) => n.bankName !== bankName);
  saveDb(db);
};

export const updateUserNameDb = (accountNumber: string, newName: string) => {
  const db = getDb();
  const userIndex = db.users.findIndex((u: User) => u.account_number === accountNumber);
  
  if (userIndex !== -1) {
    db.users[userIndex].name = newName;
    saveDb(db);
    return db.users[userIndex];
  }
  return null;
};

export const updateUserAccountDb = (oldAccountNumber: string, newAccountNumber: string) => {
  const db = getDb();
  
  // Check if new account number already exists
  if (db.users.some((u: User) => u.account_number === newAccountNumber)) {
    return { error: 'Account number already exists' };
  }
  
  const userIndex = db.users.findIndex((u: User) => u.account_number === oldAccountNumber);
  
  if (userIndex !== -1) {
    db.users[userIndex].account_number = newAccountNumber;
    saveDb(db);
    return { user: db.users[userIndex] };
  }
  return { error: 'User not found' };
};
