export const DEMO_NOW_ISO = "2026-12-16T15:00:00Z";

const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const shortDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function formatCents(
  cents: number | null | undefined,
  opts?: { signed?: boolean; fallback?: string }
): string {
  const fallback = opts?.fallback ?? "—";
  if (cents === null || cents === undefined || Number.isNaN(cents)) {
    return fallback;
  }

  const normalized = Object.is(cents, -0) ? 0 : cents;
  const formatted = currencyFormatter.format(Math.abs(normalized) / 100);

  if (normalized < 0) {
    return `-${formatted}`;
  }
  if (opts?.signed && normalized > 0) {
    return `+${formatted}`;
  }
  return formatted;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "No date";
  const trimmed = iso.trim();
  if (!trimmed) return "No date";

  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00Z`)
    : new Date(trimmed);

  if (Number.isNaN(parsed.getTime())) {
    return "No date";
  }

  return shortDateFormatter.format(parsed);
}

export function formatRelativeDays(
  iso: string | null | undefined,
  nowIso: string = DEMO_NOW_ISO
): string {
  if (!iso) return "—";
  const trimmed = iso.trim();
  if (!trimmed) return "—";

  const now = new Date(nowIso);
  if (Number.isNaN(now.getTime())) return "—";

  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  const target = isDateOnly ? new Date(`${trimmed}T00:00:00Z`) : new Date(trimmed);
  if (Number.isNaN(target.getTime())) return "—";

  if (isDateOnly) {
    const nowUtcMidnight = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate()
    );
    const targetUtcMidnight = Date.UTC(
      target.getUTCFullYear(),
      target.getUTCMonth(),
      target.getUTCDate()
    );
    const diffDays = Math.round((nowUtcMidnight - targetUtcMidnight) / 86_400_000);
    if (diffDays === 0) return "Today";
    if (diffDays > 0) return `${diffDays}d ago`;
    return `in ${Math.abs(diffDays)}d`;
  }

  const diffMs = now.getTime() - target.getTime();
  if (diffMs < 0) {
    const futureDays = Math.ceil(Math.abs(diffMs) / 86_400_000);
    return futureDays <= 1 ? "in <1d" : `in ${futureDays}d`;
  }

  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 60) {
    return diffMinutes <= 1 ? "Just now" : `${diffMinutes}m ago`;
  }

  const diffHours = Math.floor(diffMs / 3_600_000);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }

  const diffDays = Math.floor(diffMs / 86_400_000);
  return `${diffDays}d ago`;
}

export function formatNumber(
  n: number | null | undefined,
  decimals?: number
): string {
  if (n === null || n === undefined || Number.isNaN(n)) {
    return "—";
  }

  const formatter = new Intl.NumberFormat(
    "en-US",
    decimals !== undefined
      ? {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        }
      : {
          maximumFractionDigits: 2,
        }
  );

  return formatter.format(n);
}

export function safeJsonParse<T>(
  raw: string | null | undefined,
  fallback: T
): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
