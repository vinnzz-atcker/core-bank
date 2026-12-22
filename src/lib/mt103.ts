import { randomUUID } from 'crypto';
import type { CurrencyCode } from '@/lib/currency';

const BANK_BICS: Record<string, string> = {
  bca: 'CENAIDJAXXX',
  'bank mandiri': 'BMRIIDJAXXX',
  bri: 'BBRIIDJAXXX',
  bni: 'BNINIDJAXXX',
  bsi: 'BSIIDJAXXX',
  ocbc: 'OCBCIDJAXXX',
  'deutsche bank': 'DEUTDEFFXXX',
  'core bank': 'COREIDJAXXX',
};

export interface Mt103TransferInput {
  refNo: string;
  sourceBank: string;
  destinationBank: string;
  senderName: string;
  senderAccount: string;
  destinationName: string;
  destinationAccount: string;
  amount: number;
  currency: CurrencyCode | string;
}

function stripS2s(bankName: string): string {
  return (bankName || '').replace(/\s*\(s2s\)\s*$/i, '').trim();
}

function bankBic(bankName: string): string {
  return BANK_BICS[stripS2s(bankName).toLowerCase()] || 'COREIDJAXXX';
}

function bic12(bic: string): string {
  const value = (bic || '').toUpperCase();
  if (value.length >= 12) return value.slice(0, 12);
  if (value.length === 11) return `${value}X`;
  return `${value}XXXX`.slice(0, 12).padEnd(12, 'X');
}

function mtLine(value: string, fallback: string): string {
  const cleaned = String(value || '').replace(/\s+/g, ' ').trim();
  return (cleaned || fallback).slice(0, 35);
}

function mtAmount(amount: number): string {
  const value = Number(amount);
  if (!Number.isFinite(value)) return '0,00';
  if (Number.isInteger(value)) return `${Math.trunc(value)},00`;
  return value.toFixed(2).replace('.', ',');
}

export function buildMt103Message(input: Mt103TransferInput): { rawMt103: string; uetr: string } {
  const uetr = randomUUID();
  const senderBic = bankBic(input.sourceBank);
  const receiverBic = bankBic(input.destinationBank);
  const now = new Date();
  const valueDate = [
    String(now.getUTCFullYear()).slice(-2),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
  ].join('');
  const currency = String(input.currency || 'IDR').toUpperCase();
  const amount = mtAmount(input.amount);
  const rawRef = (input.refNo || `TXN${uetr.replace(/-/g, '').slice(0, 10).toUpperCase()}`).replace(/[\r\n:]/g, '');
  const msgRef = rawRef.slice(0, 16) || `TXN${uetr.replace(/-/g, '').slice(0, 10).toUpperCase()}`;
  const senderName = mtLine(input.senderName, 'SENDER');
  const senderAccount = mtLine(input.senderAccount, '0000000000');
  const receiverName = mtLine(input.destinationName, 'BENEFICIARY');
  const receiverAccount = mtLine(input.destinationAccount, '0000000000');

  const lines = [
    `{1:F01${bic12(senderBic)}0000000000}`,
    `{2:I103${bic12(receiverBic)}N}`,
    `{3:{121:${uetr}}}`,
    '{4:',
    `:20:${msgRef}`,
    ':23B:CRED',
    `:32A:${valueDate}${currency}${amount}`,
    `:33B:${currency}${amount}`,
    `:50K:/${senderAccount}`,
    senderName,
    'LAYER 2 BANK',
    'JAKARTA, ID',
    `:52A:${senderBic}`,
    `:57A:${receiverBic}`,
    `:59:/${receiverAccount}`,
    receiverName,
    'LAYER 2 BANK',
    'JAKARTA, ID',
    `:70:TRANSFER ${msgRef}`,
    ':71A:SHA',
    '-}',
  ];

  return { rawMt103: lines.join('\n'), uetr };
}

export interface Mt103ConversionResult {
  success: boolean;
  uetr: string;
  xml?: string;
  error?: string;
}

export async function sendMt103Conversion(input: Mt103TransferInput): Promise<Mt103ConversionResult> {
  const apiBase = (
    process.env.MT103_API_URL ||
    process.env.PACS008_API_URL ||
    'http://127.0.0.1:8000'
  ).replace(/\/+$/, '');
  const { rawMt103, uetr } = buildMt103Message(input);

  try {
    const response = await fetch(`${apiBase}/api/v1/convert/text`, {
      method: 'POST',
      headers: {
        Accept: 'application/xml',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw_mt103: rawMt103 }),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      const error = `HTTP ${response.status}${errorBody ? `: ${errorBody.slice(0, 300)}` : ''}`;
      console.error(`[MT103] Conversion failed for ${input.refNo}: ${error}`);
      return { success: false, uetr, error };
    }

    const xml = await response.text();
    console.log(
      `[MT103] Conversion sent for ${input.refNo} -> pacs.008 XML (${xml.length} bytes, UETR ${uetr})`
    );
    return { success: true, uetr, xml };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[MT103] Conversion request failed for ${input.refNo}: ${message}`);
    return { success: false, uetr, error: message };
  }
}
