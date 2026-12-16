import type {
  AppState,
  CategoriesState,
  Category,
  CloudBudgetDB,
  SyncMeta,
  ThemeMode,
  Transaction,
  TransactionType,
} from './types';

export const KEYS = {
  TX: 'ua_budget_tx_v2',
  CATS: 'ua_budget_cats_v2',
  CURR: 'ua_budget_curr_v2',
  LIMIT: 'ua_budget_limit_v2',
  THEME: 'ua_budget_theme_v2',
  GAS_URL: 'ua_budget_gas_url_v2',
  SYNC_META: 'ua_budget_sync_meta_v3',
} as const;

export const DEFAULT_CATEGORIES: CategoriesState = {
  expense: [
    { id: 'food', name: 'Продукти', icon: '🛒', color: '#10b981', updatedAt: 0 },
    { id: 'home', name: 'Житло', icon: '🏠', color: '#6366f1', updatedAt: 0 },
    { id: 'car', name: 'Авто / Пальне', icon: '⛽', color: '#f59e0b', updatedAt: 0 },
    { id: 'transport', name: 'Транспорт', icon: '🚌', color: '#3b82f6', updatedAt: 0 },
    { id: 'cafe', name: 'Кафе / Їжа', icon: '☕', color: '#ec4899', updatedAt: 0 },
    { id: 'health', name: 'Здоровʼя', icon: '💊', color: '#ef4444', updatedAt: 0 },
    { id: 'clothes', name: 'Одяг / Дім', icon: '👕', color: '#8b5cf6', updatedAt: 0 },
    { id: 'fun', name: 'Розваги', icon: '🎬', color: '#14b8a6', updatedAt: 0 },
    { id: 'other_exp', name: 'Інше', icon: '📦', color: '#64748b', updatedAt: 0 },
  ],
  income: [
    { id: 'salary', name: 'Зарплата', icon: '💼', color: '#10b981', updatedAt: 0 },
    { id: 'freelance', name: 'Підробіток', icon: '💻', color: '#3b82f6', updatedAt: 0 },
    { id: 'gift', name: 'Подарунок', icon: '🎁', color: '#f59e0b', updatedAt: 0 },
    { id: 'other_inc', name: 'Інше', icon: '💰', color: '#6366f1', updatedAt: 0 },
  ],
};

export const EMOJI_CHOICES = [
  '🛒', '🏠', '⛽', '🚌', '☕', '💊', '👕', '🎬', '🏋️',
  '✈️', '🐾', '📱', '🎓', '🎁', '🔧', '💅', '🍕', '📦',
];

export const PALETTE = [
  '#6366f1', '#10b981', '#f59e0b', '#ef4444', '#ec4899',
  '#8b5cf6', '#14b8a6', '#3b82f6', '#f97316', '#64748b',
];

export const safeStorage = (() => {
  const mem: Record<string, string> = {};
  return {
    get(key: string): string | null {
      try {
        const val = window.localStorage.getItem(key);
        if (val !== null) {
          mem[key] = val;
          return val;
        }
      } catch {
        // Fallback to in-memory storage when localStorage is unavailable
      }
      return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null;
    },
    set(key: string, val: string): void {
      const str = String(val);
      mem[key] = str;
      try {
        window.localStorage.setItem(key, str);
      } catch {
        // Ignore storage quota/security errors
      }
    },
  };
})();

export function cloneDefaultCategories(): CategoriesState {
  return {
    expense: DEFAULT_CATEGORIES.expense.map((c) => ({ ...c })),
    income: DEFAULT_CATEGORIES.income.map((c) => ({ ...c })),
  };
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function parseDecimalLocal(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw !== 'string') return NaN;
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  if (!cleaned) return NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : NaN;
}

export function normalizeCategory(raw: unknown, fallbackTime = 0): Category | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id ?? '').trim();
  const name = String(obj.name ?? '').trim();
  if (!id || !name) return null;

  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
      ? obj.updatedAt
      : fallbackTime;
  const deletedAt =
    typeof obj.deletedAt === 'number' && Number.isFinite(obj.deletedAt)
      ? obj.deletedAt
      : undefined;

  const cat: Category = {
    id,
    name,
    icon: typeof obj.icon === 'string' && obj.icon.trim() ? obj.icon : '📦',
    color: typeof obj.color === 'string' && obj.color.trim() ? obj.color : '#64748b',
    updatedAt,
  };
  if (deletedAt !== undefined) cat.deletedAt = deletedAt;
  return cat;
}

export function normalizeCategories(raw: unknown, fallbackTime = 0): CategoriesState {
  const defaults = cloneDefaultCategories();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Record<string, unknown>;

  const normalizeList = (input: unknown, fallbackList: Category[]): Category[] => {
    if (!Array.isArray(input)) return fallbackList;
    const normalized: Category[] = [];
    const seen = new Set<string>();
    for (const item of input) {
      const cat = normalizeCategory(item, fallbackTime);
      if (cat && !seen.has(cat.id)) {
        seen.add(cat.id);
        normalized.push(cat);
      }
    }
    return normalized.length > 0 ? normalized : fallbackList;
  };

  return {
    expense: normalizeList(obj.expense, defaults.expense),
    income: normalizeList(obj.income, defaults.income),
  };
}

export function normalizeTransaction(raw: unknown, fallbackTime: number): Transaction | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawId = obj.id;
  const id =
    rawId !== undefined && rawId !== null && String(rawId).trim() !== ''
      ? String(rawId).trim()
      : generateId();

  const numericLegacyId = typeof rawId === 'number' && Number.isFinite(rawId) ? rawId : null;
  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
      ? obj.createdAt
      : numericLegacyId ?? fallbackTime;
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
      ? obj.updatedAt
      : createdAt;
  const deletedAt =
    typeof obj.deletedAt === 'number' && Number.isFinite(obj.deletedAt)
      ? obj.deletedAt
      : undefined;

  const type: TransactionType = obj.type === 'income' ? 'income' : 'expense';
  const amountNum = Number(obj.amount);
  const amount = Number.isFinite(amountNum) ? Math.round(Math.abs(amountNum) * 100) / 100 : 0;

  const tx: Transaction = {
    id,
    createdAt,
    updatedAt,
    type,
    amount,
    categoryId: String(obj.categoryId ?? (type === 'income' ? 'other_inc' : 'other_exp')),
    categoryName: String(obj.categoryName ?? 'Інше'),
    categoryIcon: typeof obj.categoryIcon === 'string' && obj.categoryIcon ? obj.categoryIcon : '📦',
    categoryColor:
      typeof obj.categoryColor === 'string' && obj.categoryColor ? obj.categoryColor : '#64748b',
    date: typeof obj.date === 'string' && obj.date ? obj.date : new Date().toISOString().slice(0, 10),
    note: typeof obj.note === 'string' ? obj.note : '',
  };

  if (deletedAt !== undefined) tx.deletedAt = deletedAt;
  return tx;
}

export function normalizeTransactions(raw: unknown, fallbackTime: number): Transaction[] {
  if (!Array.isArray(raw)) return [];
  const result: Transaction[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const tx = normalizeTransaction(item, fallbackTime);
    if (tx && !seen.has(tx.id)) {
      seen.add(tx.id);
      result.push(tx);
    }
  }
  return result;
}

export function loadSyncMeta(): SyncMeta {
  const defaultMeta: SyncMeta = {
    settingsUpdatedAt: 0,
    driveFileId: null,
    lastRemoteModifiedTime: null,
    lastSyncedAt: null,
    dirty: false,
    wasConnected: false,
  };

  const raw = safeStorage.get(KEYS.SYNC_META);
  if (!raw) return defaultMeta;

  try {
    const parsed = JSON.parse(raw) as Partial<SyncMeta>;
    return {
      settingsUpdatedAt:
        typeof parsed.settingsUpdatedAt === 'number' && Number.isFinite(parsed.settingsUpdatedAt)
          ? parsed.settingsUpdatedAt
          : 0,
      driveFileId: typeof parsed.driveFileId === 'string' ? parsed.driveFileId : null,
      lastRemoteModifiedTime:
        typeof parsed.lastRemoteModifiedTime === 'string' ? parsed.lastRemoteModifiedTime : null,
      lastSyncedAt:
        typeof parsed.lastSyncedAt === 'number' && Number.isFinite(parsed.lastSyncedAt)
          ? parsed.lastSyncedAt
          : null,
      dirty: Boolean(parsed.dirty),
      wasConnected: Boolean(parsed.wasConnected),
    };
  } catch {
    return defaultMeta;
  }
}

export function persistSyncMeta(meta: SyncMeta): void {
  safeStorage.set(KEYS.SYNC_META, JSON.stringify(meta));
}

export function loadState(): { state: AppState; syncMeta: SyncMeta } {
  const now = Date.now();
  const hasExistingMeta = safeStorage.get(KEYS.SYNC_META) !== null;
  const syncMeta = loadSyncMeta();

  const savedTheme = safeStorage.get(KEYS.THEME);
  const savedCurr = safeStorage.get(KEYS.CURR);
  const savedLimit = safeStorage.get(KEYS.LIMIT);
  const savedGasUrl = safeStorage.get(KEYS.GAS_URL);
  const savedCats = safeStorage.get(KEYS.CATS);
  const savedTx = safeStorage.get(KEYS.TX);

  const hasLegacyData =
    savedTheme !== null ||
    savedCurr !== null ||
    savedLimit !== null ||
    savedCats !== null ||
    savedTx !== null;

  let theme: ThemeMode = 'light';
  if (savedTheme === 'dark' || savedTheme === 'light') {
    theme = savedTheme;
  } else if (
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    theme = 'dark';
  }

  let monthlyLimit = 0;
  if (savedLimit !== null) {
    const num = parseDecimalLocal(savedLimit);
    monthlyLimit = num > 0 ? num : 0;
  }

  let categories = cloneDefaultCategories();
  if (savedCats) {
    try {
      categories = normalizeCategories(JSON.parse(savedCats), 0);
    } catch {
      categories = cloneDefaultCategories();
    }
  }

  let transactions: Transaction[] = [];
  if (savedTx) {
    try {
      transactions = normalizeTransactions(JSON.parse(savedTx), now);
    } catch {
      transactions = [];
    }
  }

  // Seamless migration from v2 keys: preserve local data timestamps on first launch
  let settingsUpdatedAt = syncMeta.settingsUpdatedAt;
  if (!hasExistingMeta && hasLegacyData) {
    settingsUpdatedAt = now;
    syncMeta.settingsUpdatedAt = now;
    persistSyncMeta(syncMeta);
    safeStorage.set(KEYS.CATS, JSON.stringify(categories));
    safeStorage.set(KEYS.TX, JSON.stringify(transactions));
  }

  const state: AppState = {
    theme,
    currency: savedCurr || '€',
    monthlyLimit,
    settingsUpdatedAt,
    limitEditorOpen: monthlyLimit <= 0,
    txType: 'expense',
    selectedCategoryId: categories.expense.find((c) => !c.deletedAt)?.id ?? 'food',
    selectedEmoji: '🛒',
    categories,
    transactions,
    gasUrl: savedGasUrl || '',
    activeTab: 'add',
    reportPreset: 'limitPeriod',
    historyFilter: 'all',
    expandedCategories: {},
  };

  return { state, syncMeta };
}

export function persistState(state: AppState): void {
  safeStorage.set(KEYS.THEME, state.theme);
  safeStorage.set(KEYS.CURR, state.currency);
  safeStorage.set(KEYS.LIMIT, String(state.monthlyLimit || 0));
  safeStorage.set(KEYS.CATS, JSON.stringify(state.categories));
  safeStorage.set(KEYS.TX, JSON.stringify(state.transactions));
  safeStorage.set(KEYS.GAS_URL, state.gasUrl || '');
}

export function buildCloudDB(state: AppState): CloudBudgetDB {
  return {
    schemaVersion: 1,
    app: 'MyBudgetUA',
    updatedAt: Date.now(),
    settings: {
      currency: state.currency,
      monthlyLimit: state.monthlyLimit,
      theme: state.theme,
      settingsUpdatedAt: state.settingsUpdatedAt,
    },
    categories: state.categories,
    transactions: state.transactions,
  };
}
