export type CurrencyCode = 'IDR' | 'EUR' | 'USD';

export const EXCHANGE_RATES: Record<CurrencyCode, number> = {
  IDR: 1,
  USD: 16000,
  EUR: 17500,
};

export const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  IDR: 'Rp.',
  USD: '$',
  EUR: '€',
};

export interface LiveRatesResult {
  rates: Record<CurrencyCode, number>;
  updatedAt: string;
  isLive: boolean;
}

let cachedLiveRates: { data: LiveRatesResult; fetchedAt: number } | null = null;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export async function fetchLiveExchangeRates(): Promise<LiveRatesResult> {
  if (cachedLiveRates && Date.now() - cachedLiveRates.fetchedAt < CACHE_TTL_MS) {
    return cachedLiveRates.data;
  }

  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error('FX API HTTP error');
    const json = await res.json();
    const usdToIdr = Number(json?.rates?.IDR);
    const usdToEur = Number(json?.rates?.EUR);

    if (Number.isFinite(usdToIdr) && usdToIdr > 0 && Number.isFinite(usdToEur) && usdToEur > 0) {
      const eurToIdr = Math.round(usdToIdr / usdToEur);
      const data: LiveRatesResult = {
        rates: {
          IDR: 1,
          USD: Math.round(usdToIdr),
          EUR: eurToIdr,
        },
        updatedAt: json.time_last_update_utc || new Date().toUTCString(),
        isLive: true,
      };
      cachedLiveRates = { data, fetchedAt: Date.now() };
      return data;
    }
  } catch {
    // Fallback to default rates if offline or API unreachable
  }

  return {
    rates: { ...EXCHANGE_RATES },
    updatedAt: new Date().toUTCString(),
    isLive: false,
  };
}

export function toIdr(
  amount: number,
  currency: CurrencyCode,
  rates: Record<CurrencyCode, number> = EXCHANGE_RATES
): number {
  return Math.round(amount * (rates[currency] ?? 1));
}

export interface TransactionAmountSource {
  currency?: CurrencyCode;
  amount: number;
  adminFee: number;
  total: number;
  displayAmount?: number;
  displayAdminFee?: number;
  displayTotal?: number;
}

export function resolveTransactionAmounts(tx: TransactionAmountSource) {
  return {
    currency: tx.currency ?? ('IDR' as CurrencyCode),
    amount: tx.displayAmount ?? tx.amount,
    adminFee: tx.displayAdminFee ?? tx.adminFee,
    total: tx.displayTotal ?? tx.total,
  };
}

export function formatCurrencyAmount(
  amount: number,
  currency: CurrencyCode = 'IDR',
  locale = 'id-ID'
): string {
  const symbol = currency === 'IDR' ? 'Rp.' : (CURRENCY_SYMBOLS[currency] ?? currency);
  const spacing = currency === 'IDR' ? ' ' : '';
  return `${symbol}${spacing}${amount.toLocaleString(locale)} ${currency}`;
}
