import { isDeutscheBank } from '@/lib/bankLocale';
import { formatCurrencyAmount, type CurrencyCode } from '@/lib/currency';

export interface ReceiptJpgData {
  title: string; // e.g. 'TRANSFER SUCCESSFUL' or 'REMITTANCE SUCCESSFUL'
  refNo: string;
  date: string;
  sourceBank: string;
  senderName: string;
  senderAccount: string;
  destinationBank: string;
  destination: string;
  destinationName: string;
  amount: number;
  adminFee?: number;
  total: number;
  currency?: CurrencyCode;
}

const getBankLogoPath = (bankName: string): string => {
  if (!bankName) return '/logos/logo.svg';
  switch (bankName.toLowerCase().replace(/ \(s2s\)$/, '')) {
    case 'bca':
      return '/logos/bca-2.png';
    case 'bni':
      return '/logos/bni.png';
    case 'bri':
      return '/logos/bri.webp';
    case 'bank banten':
      return '/logos/bank-banten.png';
    case 'core bank':
      return '/logos/core-bank.png';
    case 'bank mandiri':
      return '/logos/mandiri.png';
    case 'deutsche bank':
      return '/logos/deutsche-bank.svg';
    case 'bank jatim':
      return '/logos/bank-jatim.png';
    default:
      return '/logos/logo.svg';
  }
};

const loadImage = (src: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new window.Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

export async function downloadReceiptJpg(data: ReceiptJpgData): Promise<void> {
  const hasFee = Boolean(data.adminFee && data.adminFee > 0);
  const isDeutsche = isDeutscheBank(data.sourceBank);
  const numberLocale = isDeutsche ? 'en-US' : 'id-ID';
  const currency = data.currency || 'IDR';
  const width = 1160;
  const height = hasFee ? 1220 : 1140;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background (#0f172a - slate-900)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, height);

  // Subtle outer border (#1e293b - slate-800)
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, width - 2, height - 2);

  const padX = 64;
  const rightX = width - padX;

  // 1. Bank Logo centered at top
  const logoImg = await loadImage(getBankLogoPath(data.sourceBank));
  if (logoImg) {
    const maxW = 300;
    const maxH = 100;
    const ratio = Math.min(maxW / logoImg.width, maxH / logoImg.height);
    const drawW = logoImg.width * ratio;
    const drawH = logoImg.height * ratio;
    ctx.drawImage(logoImg, (width - drawW) / 2, 64 + (maxH - drawH) / 2, drawW, drawH);
  }

  // 2. Emerald checkmark circle + Title ("TRANSFER SUCCESSFUL")
  const titleY = 236;
  ctx.font = '600 38px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const titleText = data.title || (isDeutsche ? 'TRANSACTION SUCCESSFUL' : 'TRANSFER SUCCESSFUL');
  const textWidth = ctx.measureText(titleText).width;
  const iconSize = 54;
  const gap = 22;
  const totalHeaderW = iconSize + gap + textWidth;
  const headerStartX = (width - totalHeaderW) / 2;

  // Circle background (rgba(16, 185, 129, 0.2))
  ctx.fillStyle = 'rgba(16, 185, 129, 0.2)';
  ctx.beginPath();
  ctx.arc(headerStartX + iconSize / 2, titleY - 12, iconSize / 2, 0, Math.PI * 2);
  ctx.fill();

  // Checkmark stroke (#34d399)
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(headerStartX + 16, titleY - 12);
  ctx.lineTo(headerStartX + 24, titleY - 3);
  ctx.lineTo(headerStartX + 39, titleY - 21);
  ctx.stroke();

  // Title text
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(titleText, headerStartX + iconSize + gap, titleY);

  // 3. Ref No. & Date
  const refLabelY = 365;
  ctx.font = '400 24px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'left';
  ctx.fillText('Ref No.', padX, refLabelY);
  ctx.textAlign = 'right';
  ctx.fillText('Date', rightX, refLabelY);

  const refValY = 408;
  ctx.fillStyle = '#cbd5e1';
  ctx.textAlign = 'left';
  ctx.font = '400 28px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  ctx.fillText(data.refNo || '-', padX, refValY);

  ctx.textAlign = 'right';
  ctx.font = '400 28px system-ui, -apple-system, sans-serif';
  ctx.fillText(data.date || '-', rightX, refValY);

  // Divider
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, 452);
  ctx.lineTo(rightX, 452);
  ctx.stroke();

  // 4. Two-column SENDER DETAILS & BENEFICIARY DETAILS
  const col1X = padX;
  const col2X = width / 2 + 24;
  const sectionY = 532;

  ctx.textAlign = 'left';
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('SENDER DETAILS', col1X, sectionY);
  ctx.fillText('BENEFICIARY DETAILS', col2X, sectionY);

  const maxFieldWidth = width / 2 - padX - 24;
  const drawField = (x: number, y: number, label: string, value: string, mono = false) => {
    ctx.textAlign = 'left';
    ctx.font = '400 23px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.fillText(label, x, y, maxFieldWidth);

    ctx.fillStyle = mono ? '#cbd5e1' : '#ffffff';
    ctx.font = mono
      ? '400 28px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
      : '500 28px system-ui, -apple-system, sans-serif';
    ctx.fillText(value || '-', x, y + 40, maxFieldWidth);
  };

  drawField(col1X, 594, 'Name', data.senderName);
  drawField(col2X, 594, 'Name', data.destinationName || '-');

  drawField(col1X, 694, 'Account', data.senderAccount, true);
  drawField(col2X, 694, 'Account', data.destination, true);

  drawField(col1X, 794, 'Bank', data.sourceBank);
  drawField(col2X, 794, 'Bank', data.destinationBank);

  // Divider before Amount
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, 886);
  ctx.lineTo(rightX, 886);
  ctx.stroke();

  // 5. Amount & optional Admin Fee
  let curY = 958;
  ctx.textAlign = 'left';
  ctx.font = '400 28px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('Amount', padX, curY);

  ctx.textAlign = 'right';
  ctx.font = '400 28px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(formatCurrencyAmount(data.amount, currency, numberLocale), rightX, curY);

  if (hasFee) {
    curY += 62;
    ctx.textAlign = 'left';
    ctx.font = '400 28px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('Admin Fee', padX, curY);

    ctx.textAlign = 'right';
    ctx.font = '400 28px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(formatCurrencyAmount(data.adminFee ?? 0, currency, numberLocale), rightX, curY);
  }

  // Divider before Total
  const totalDividerY = curY + 54;
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, totalDividerY);
  ctx.lineTo(rightX, totalDividerY);
  ctx.stroke();

  // 6. Total
  const totalY = totalDividerY + 76;
  ctx.textAlign = 'left';
  ctx.font = '500 32px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('Total', padX, totalY);

  ctx.textAlign = 'right';
  ctx.font = '600 34px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(formatCurrencyAmount(data.total, currency, numberLocale), rightX, totalY);

  // Trigger JPG download
  const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${data.refNo || 'receipt'}.jpg`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
