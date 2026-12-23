export const isDeutscheBank = (bankName?: string): boolean => {
  if (!bankName) return false;
  return bankName.toLowerCase().replace(/\s*\(s2s\)\s*$/i, '').trim() === 'deutsche bank';
};

const GERMAN_TIME_ZONE = 'Europe/Berlin';

export const formatGermanDateTime = (epochMs: number): string => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: GERMAN_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
    hour12: false,
  }).formatToParts(new Date(epochMs));

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('day')}/${get('month')}/${get('year')}, ${get('hour')}:${get('minute')}:${get('second')} ${get('timeZoneName')}`;
};

export const formatTransactionDate = (epochMs: number, bankName?: string): string => {
  if (isDeutscheBank(bankName)) return formatGermanDateTime(epochMs);
  return new Date(epochMs).toLocaleString('id-ID');
};

export const formatTransactionDateInput = (value: string, bankName?: string): string => {
  const trimmed = value.trim();
  if (!trimmed) return '';

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(trimmed);
  if (!match) return trimmed;

  const [, year, month, day, hour, minute, second = '00'] = match;

  if (isDeutscheBank(bankName)) {
    const dateForTz = new Date(`${year}-${month}-${day}T12:00:00Z`);
    const tzParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Berlin',
      timeZoneName: 'short',
    }).formatToParts(dateForTz);
    const tzLabel = tzParts.find((part) => part.type === 'timeZoneName')?.value || 'CET';
    return `${day}/${month}/${year}, ${hour}:${minute}:${second} ${tzLabel}`;
  }

  const parsed = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}`);
  if (Number.isNaN(parsed.getTime())) {
    return `${day}/${month}/${year}, ${hour}.${minute}.${second}`;
  }
  return parsed.toLocaleString('id-ID');
};

export const resolveTransactionDisplayDate = (tx: {
  date: string;
  createdAt?: string;
  sourceBank: string;
}): string => {
  if (isDeutscheBank(tx.sourceBank) && tx.createdAt) {
    const parsed = new Date(tx.createdAt).getTime();
    if (Number.isFinite(parsed)) return formatGermanDateTime(parsed);
  }
  return tx.date;
};
