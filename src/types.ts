export type TransactionType = 'expense' | 'income';
export type ThemeMode = 'light' | 'dark';
export type TabName = 'add' | 'reports' | 'history' | 'settings';
export type ReportPreset = 'limitPeriod' | 'thisMonth' | 'lastMonth' | 'week' | 'all';
export type HistoryFilter = 'all' | 'expense' | 'income';

export interface Category {
  id: string;
  name: string;
  icon: string;
  color: string;
  updatedAt: number;
  deletedAt?: number;
}

export interface CategoriesState {
  expense: Category[];
  income: Category[];
}

export interface Transaction {
  id: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
  type: TransactionType;
  amount: number;
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  categoryColor: string;
  date: string;
  note: string;
}

export interface CloudSettings {
  currency: string;
  monthlyLimit: number;
  theme: ThemeMode;
  settingsUpdatedAt: number;
}

export interface CloudBudgetDB {
  schemaVersion: 1;
  app: 'MyBudgetUA';
  updatedAt: number;
  settings: CloudSettings;
  categories: CategoriesState;
  transactions: Transaction[];
}

export type SyncStatus =
  | 'unconfigured'
  | 'disconnected'
  | 'synced'
  | 'syncing'
  | 'dirty'
  | 'auth_required'
  | 'offline'
  | 'error';

export interface SyncMeta {
  settingsUpdatedAt: number;
  driveFileId: string | null;
  lastRemoteModifiedTime: string | null;
  lastSyncedAt: number | null;
  dirty: boolean;
  wasConnected: boolean;
}

export interface SyncSnapshot {
  status: SyncStatus;
  lastSyncedAt: number | null;
  dirty: boolean;
  connected: boolean;
  hasToken: boolean;
  errorMessage: string | null;
  configured: boolean;
}

export interface AppState {
  theme: ThemeMode;
  currency: string;
  monthlyLimit: number;
  settingsUpdatedAt: number;
  limitEditorOpen: boolean;
  txType: TransactionType;
  selectedCategoryId: string;
  selectedEmoji: string;
  categories: CategoriesState;
  transactions: Transaction[];
  gasUrl: string;
  activeTab: TabName;
  reportPreset: ReportPreset;
  historyFilter: HistoryFilter;
  expandedCategories: Record<string, boolean>;
}

export interface LimitPeriod {
  startStr: string;
  endStr: string;
  totalDays: number;
  daysRemaining: number;
}

export interface LimitStats extends LimitPeriod {
  limit: number;
  spent: number;
  remaining: number;
  percent: number;
  dailyAllowance: number;
  baseDailyLimit: number;
}

export interface DailyControlStats {
  todayStr: string;
  limit: number;
  totalDays: number;
  daysRemaining: number;
  baseDailyLimit: number;
  spentToday: number;
  todayCount: number;
  remainingBeforeToday: number;
  calculatedDailyLimit: number;
  dailyRemaining: number;
  dailyPercent: number;
}

export interface CycleSummary {
  startStr: string;
  endStr: string;
  income: number;
  expense: number;
  balance: number;
}

export interface GroupedCategory {
  name: string;
  icon: string;
  color: string;
  total: number;
  items: Transaction[];
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  icon?: string;
  duration?: number;
  action?: ToastAction;
}
