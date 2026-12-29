// Dynamic UPI QR collection helper for the RivoCity Rider App.
// SECURITY:
// Generating a QR code, scanning it, or returning from a UPI app NEVER proves payment.
// Riders must verify actual payment receipt and record the collection reference;
// automated bank/NPCI verification is not yet connected.

export const DEFAULT_RIVO_UPI_ID = 'atharvavedpanditrao-1@okicici';
export const RIVO_PAYEE_NAME = 'RivoCity';
export const RIVO_CURRENCY = 'INR';
export const UPI_QR_EXPIRY_SECONDS = 10 * 60; // 10 minutes per QR attempt

export type RiderUpiLifecycleState =
  | 'PENDING'
  | 'PAYMENT_INITIATED'
  | 'AWAITING_VERIFICATION'
  | 'VERIFIED'
  | 'EXPIRED'
  | 'FAILED';

export interface BuildRiderUpiUriParams {
  payeeVpa: string;
  payeeName?: string;
  amount: number;
  orderNumber: string;
  txnRef: string;
}

/**
 * Generates a unique transaction reference (`tr`) per QR payment attempt.
 * Strictly alphanumeric (max 35 chars per NPCI UPI spec).
 */
export function generateRiderUpiTxnRef(orderNumber: string): string {
  const cleanOrder = String(orderNumber || 'ORDER')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 12);
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.floor(Math.random() * 0xfffff)
    .toString(16)
    .toUpperCase()
    .padStart(5, '0');
  return `RIVOR${cleanOrder}${ts}${rand}`.slice(0, 35);
}

/**
 * Builds the standard NPCI UPI intent URI:
 * upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...&tr=...
 */
export function buildRiderUpiPaymentUri(params: BuildRiderUpiUriParams): string {
  const pa = params.payeeVpa.trim();
  const pn = (params.payeeName || RIVO_PAYEE_NAME).trim();
  const numericAmount = Number(params.amount);

  if (!pa || !pa.includes('@')) {
    throw new Error('Valid payee UPI ID is required.');
  }
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error('Outstanding collection amount must be greater than zero.');
  }
  const tr = params.txnRef.trim().replace(/[^A-Za-z0-9-]/g, '').slice(0, 35);
  if (!tr) {
    throw new Error('Unique transaction reference (tr) is required.');
  }

  const am = numericAmount.toFixed(2);
  const tn = `RivoCity Order ${params.orderNumber}`.trim().slice(0, 50);

  return [
    `upi://pay?pa=${encodeURIComponent(pa)}`,
    `pn=${encodeURIComponent(pn)}`,
    `am=${encodeURIComponent(am)}`,
    `cu=${RIVO_CURRENCY}`,
    `tn=${encodeURIComponent(tn)}`,
    `tr=${encodeURIComponent(tr)}`,
  ].join('&');
}

export function formatUpiCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
