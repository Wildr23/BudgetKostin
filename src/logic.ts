import type {
  Category,
  CycleSummary,
  DailyControlStats,
  GroupedCategory,
  LimitPeriod,
  LimitStats,
  ReportPreset,
  Transaction,
  TransactionType,
} from './types';

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatUkDate(isoStr: string): string {
  if (!isoStr) return '';
  const parts = isoStr.split('-');
  if (parts.length !== 3) return isoStr;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

export function normalizeToISO(rawDate: unknown): string {
  const s = String(rawDate ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return toISODate(parsed);
  return toISODate(new Date());
}

export function formatMoney(num: number): string {
  const val = Number(num) || 0;
  return val.toLocaleString('uk-UA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function parseDecimal(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw !== 'string') return NaN;
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : NaN;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeColor(color: unknown, fallback = '#64748b'): string {
  const str = String(color ?? '').trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(str)) {
    return str;
  }
  return fallback;
}

export function getActiveTransactions(transactions: Transaction[]): Transaction[] {
  return transactions.filter((tx) => !tx.deletedAt);
}

export function getActiveCategories(categories: Category[]): Category[] {
  return categories.filter((cat) => !cat.deletedAt);
}

export function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function pluralizeExpenses(count: number): string {
  const abs = Math.abs(Math.trunc(count));
  const mod100 = abs % 100;
  const mod10 = abs % 10;
  if (mod100 >= 11 && mod100 <= 14) return `${abs} витрат за день`;
  if (mod10 === 1) return `${abs} витрата за день`;
  if (mod10 >= 2 && mod10 <= 4) return `${abs} витрати за день`;
  return `${abs} витрат за день`;
}

// Визначення періоду ліміту: з 15-го числа по 14-те число включно
export function getLimitPeriod(refDate = new Date()): LimitPeriod {
  const year = refDate.getFullYear();
  const month = refDate.getMonth();
  const day = refDate.getDate();

  let startDate: Date;
  let endDate: Date;
  if (day >= 15) {
    startDate = new Date(year, month, 15);
    endDate = new Date(year, month + 1, 14);
  } else {
    startDate = new Date(year, month - 1, 15);
    endDate = new Date(year, month, 14);
  }

  const todayMid = new Date(year, month, day);
  const msPerDay = 24 * 60 * 60 * 1000;
  const totalDays = Math.round((endDate.getTime() - startDate.getTime()) / msPerDay) + 1;
  const daysRemaining = Math.max(
    1,
    Math.round((endDate.getTime() - todayMid.getTime()) / msPerDay) + 1
  );

  return {
    startStr: toISODate(startDate),
    endStr: toISODate(endDate),
    totalDays,
    daysRemaining,
  };
}

export function getLimitStats(
  transactions: Transaction[],
  monthlyLimit: number,
  refDate = new Date()
): LimitStats {
  const { startStr, endStr, totalDays, daysRemaining } = getLimitPeriod(refDate);
  const limit = monthlyLimit || 0;

  const periodExpenses = getActiveTransactions(transactions).filter(
    (tx) => tx.type === 'expense' && tx.date >= startStr && tx.date <= endStr
  );

  const spent = periodExpenses.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
  const remaining = limit - spent;
  const percent = limit > 0 ? Math.round((spent / limit) * 100) : 0;
  const dailyAllowance = remaining > 0 ? remaining / daysRemaining : 0;
  const baseDailyLimit = limit > 0 ? round2(limit / totalDays) : 0;

  return {
    startStr,
    endStr,
    totalDays,
    daysRemaining,
    limit,
    spent,
    remaining,
    percent,
    dailyAllowance,
    baseDailyLimit,
  };
}

export function getDailyControlStats(
  transactions: Transaction[],
  monthlyLimit: number,
  refDate = new Date()
): DailyControlStats {
  const limitStats = getLimitStats(transactions, monthlyLimit, refDate);
  const todayStr = toISODate(refDate);

  const todayExpenses = getActiveTransactions(transactions).filter(
    (tx) => tx.type === 'expense' && tx.date === todayStr
  );

  const spentToday = round2(
    todayExpenses.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0)
  );
  const todayCount = todayExpenses.length;
  const remainingBeforeToday = round2(limitStats.limit - (limitStats.spent - spentToday));
  const calculatedDailyLimit =
    remainingBeforeToday > 0 ? round2(remainingBeforeToday / limitStats.daysRemaining) : 0;
  const dailyRemaining = round2(calculatedDailyLimit - spentToday);

  let dailyPercent = 0;
  if (calculatedDailyLimit > 0) {
    dailyPercent = Math.round((spentToday / calculatedDailyLimit) * 100);
  } else if (spentToday > 0 || remainingBeforeToday <= 0) {
    dailyPercent = 100;
  }

  return {
    todayStr,
    limit: limitStats.limit,
    totalDays: limitStats.totalDays,
    daysRemaining: limitStats.daysRemaining,
    baseDailyLimit: limitStats.baseDailyLimit,
    spentToday,
    todayCount,
    remainingBeforeToday,
    calculatedDailyLimit,
    dailyRemaining,
    dailyPercent,
  };
}

export function buildRemainingAfterMap(
  transactions: Transaction[],
  monthlyLimit: number,
  refDate = new Date()
): Record<string, number> {
  const map: Record<string, number> = {};
  const limit = monthlyLimit || 0;
  if (limit <= 0) return map;

  const { startStr, endStr } = getLimitPeriod(refDate);
  const inPeriod = getActiveTransactions(transactions)
    .filter((tx) => tx.type === 'expense' && tx.date >= startStr && tx.date <= endStr)
    .slice()
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.id.localeCompare(b.id);
    });

  let runningSpent = 0;
  for (const tx of inPeriod) {
    runningSpent += Number(tx.amount) || 0;
    map[tx.id] = limit - runningSpent;
  }
  return map;
}

export function getCycleSummary(
  transactions: Transaction[],
  refDate = new Date()
): CycleSummary {
  const { startStr, endStr } = getLimitPeriod(refDate);
  const inCycle = getActiveTransactions(transactions).filter(
    (tx) => tx.date >= startStr && tx.date <= endStr
  );
  const income = inCycle
    .filter((t) => t.type === 'income')
    .reduce((s, t) => s + Number(t.amount), 0);
  const expense = inCycle
    .filter((t) => t.type === 'expense')
    .reduce((s, t) => s + Number(t.amount), 0);

  return {
    startStr,
    endStr,
    income,
    expense,
    balance: income - expense,
  };
}

export function getReportDateRange(
  preset: ReportPreset,
  now = new Date()
): { fromStr: string; toStr: string; label: string } {
  if (preset === 'limitPeriod') {
    const p = getLimitPeriod(now);
    return { fromStr: p.startStr, toStr: p.endStr, label: 'Ліміт (15–14)' };
  }
  if (preset === 'thisMonth') {
    return {
      fromStr: toISODate(new Date(now.getFullYear(), now.getMonth(), 1)),
      toStr: toISODate(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
      label: 'Цей місяць',
    };
  }
  if (preset === 'lastMonth') {
    return {
      fromStr: toISODate(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      toStr: toISODate(new Date(now.getFullYear(), now.getMonth(), 0)),
      label: 'Минулий місяць',
    };
  }
  if (preset === 'week') {
    const dayOfWeek = now.getDay() === 0 ? 6 : now.getDay() - 1;
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    return {
      fromStr: toISODate(monday),
      toStr: toISODate(sunday),
      label: 'Цей тиждень',
    };
  }
  return { fromStr: '', toStr: '', label: 'Весь час' };
}

export function groupExpensesByCategory(expenses: Transaction[]): GroupedCategory[] {
  const grouped: Record<string, GroupedCategory> = {};

  for (const tx of expenses) {
    const key = tx.categoryName || 'Інше';
    if (!grouped[key]) {
      grouped[key] = {
        name: key,
        icon: tx.categoryIcon || '📦',
        color: sanitizeColor(tx.categoryColor, '#6366f1'),
        total: 0,
        items: [],
      };
    }
    grouped[key].total += Number(tx.amount) || 0;
    grouped[key].items.push(tx);
  }

  return Object.values(grouped).sort((a, b) => b.total - a.total);
}

export function makeTxDedupKey(tx: {
  date: string;
  type: TransactionType;
  amount: number;
  categoryName: string;
  note: string;
}): string {
  const normDate = String(tx.date || '').trim();
  const normType = tx.type === 'income' ? 'income' : 'expense';
  const normAmount = (Math.round(Math.abs(Number(tx.amount) || 0) * 100) / 100).toFixed(2);
  const normCat = String(tx.categoryName || '').trim().toLowerCase();
  const normNote = String(tx.note || '').trim().toLowerCase();
  return `${normDate}|${normType}|${normAmount}|${normCat}|${normNote}`;
}

export function formatSyncTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const mon = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${hh}:${mm}, ${day}.${mon}.${year}`;
}
