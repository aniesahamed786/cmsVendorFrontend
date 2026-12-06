import type { AppLang } from './i18n.service';

export function formatTableTimestamp(value: string | Date | null | undefined, lang: AppLang): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';

  const locale = lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US';
  const datePart = date.toLocaleDateString(locale, { month: 'short', day: '2-digit', year: 'numeric' });
  const timePart = date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${datePart} | ${timePart.toLowerCase()}`;
}
