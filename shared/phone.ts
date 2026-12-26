export function normalizeIndianPhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^\d{10}$/.test(digits) ? digits : null;
}

export function formatIndianPhone(digits: string): string {
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

export function sanitizeIndianPhoneInput(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.length > 10) {
    if (digits.startsWith('91') && digits.length <= 12) {
      digits = digits.slice(2);
    } else if (digits.startsWith('0') && digits.length <= 11) {
      digits = digits.slice(1);
    }
  }
  return digits.slice(0, 10);
}
