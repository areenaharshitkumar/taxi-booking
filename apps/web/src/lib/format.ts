/** Display helpers for the dashboards (Indian formats, India time). */

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const dateTimeFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
});

/** "2027-01-15" (a calendar date) → "15 Jan 2027". */
export function formatDate(date: string | null | undefined): string {
  if (!date) return '—';
  return dateFormat.format(new Date(`${date}T00:00:00Z`));
}

/** ISO timestamp → "15 Jan 2027, 09:30 am" in India time. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return dateTimeFormat.format(new Date(iso));
}

/**
 * "1999.00" → "₹1,999.00", "-0.40" → "−₹0.40". The amount stays a string from the API (never parsed into a
 * float); only the integer part gets Indian digit grouping.
 */
export function formatMoney(amount: string): string {
  const negative = amount.startsWith('-');
  const [whole = '0', fraction = '00'] = (negative ? amount.slice(1) : amount).split('.');
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${negative ? '−' : ''}₹${grouped}.${fraction.padEnd(2, '0')}`;
}

/** "250.0" → "250 km", "250.5" → "250.5 km". */
export function formatKm(km: string): string {
  return `${km.endsWith('.0') ? km.slice(0, -2) : km} km`;
}

/** Today's date in India as "YYYY-MM-DD". */
export function todayInIndia(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}
