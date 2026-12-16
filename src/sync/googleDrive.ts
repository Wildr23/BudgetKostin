import {
  buildCloudDB,
  cloneDefaultCategories,
  normalizeCategories,
  normalizeTransactions,
  persistSyncMeta,
} from '../storage';
import type {
  AppState,
  Category,
  CloudBudgetDB,
  SyncMeta,
  SyncSnapshot,
  SyncStatus,
  Transaction,
} from '../types';

const DRIVE_FILE_NAME = 'my-budget-db.json';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: TokenResponse) => void;
            error_callback?: (err: { type: string; message?: string }) => void;
          }) => TokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

export interface MergeResult {
  merged: CloudBudgetDB;
  localChanged: boolean;
  remoteChanged: boolean;
}

function transactionsEqual(a: Transaction, b: Transaction): boolean {
  return (
    a.id === b.id &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    (a.deletedAt ?? null) === (b.deletedAt ?? null) &&
    a.type === b.type &&
    a.amount === b.amount &&
    a.categoryId === b.categoryId &&
    a.categoryName === b.categoryName &&
    a.categoryIcon === b.categoryIcon &&
    a.categoryColor === b.categoryColor &&
    a.date === b.date &&
    a.note === b.note
  );
}

function categoriesEqual(a: Category, b: Category): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.icon === b.icon &&
    a.color === b.color &&
    a.updatedAt === b.updatedAt &&
    (a.deletedAt ?? null) === (b.deletedAt ?? null)
  );
}

function mergeCategoryList(
  localList: Category[],
  remoteList: Category[],
  defaultIds: string[]
): { merged: Category[]; localChanged: boolean; remoteChanged: boolean } {
  const localMap = new Map<string, Category>(localList.map((c) => [c.id, c]));
  const remoteMap = new Map<string, Category>(remoteList.map((c) => [c.id, c]));
  const allIds = new Set<string>([...defaultIds, ...localMap.keys(), ...remoteMap.keys()]);

  const merged: Category[] = [];
  let localChanged = false;
  let remoteChanged = false;

  for (const id of allIds) {
    const l = localMap.get(id);
    const r = remoteMap.get(id);

    if (l && !r) {
      merged.push(l);
      remoteChanged = true;
    } else if (!l && r) {
      merged.push(r);
      localChanged = true;
    } else if (l && r) {
      if (l.updatedAt > r.updatedAt) {
        merged.push(l);
        if (!categoriesEqual(l, r)) remoteChanged = true;
      } else if (r.updatedAt > l.updatedAt) {
        merged.push(r);
        if (!categoriesEqual(l, r)) localChanged = true;
      } else {
        // Tie-break: tombstone wins over active
        if (r.deletedAt && !l.deletedAt) {
          merged.push(r);
          localChanged = true;
        } else {
          merged.push(l);
          if (!categoriesEqual(l, r)) remoteChanged = true;
        }
      }
    }
  }

  return { merged, localChanged, remoteChanged };
}

export function mergeBudgetData(local: CloudBudgetDB, remote: CloudBudgetDB): MergeResult {
  let localChanged = false;
  let remoteChanged = false;

  // 1. Merge settings by settingsUpdatedAt
  let settings = local.settings;
  if (remote.settings.settingsUpdatedAt > local.settings.settingsUpdatedAt) {
    settings = { ...remote.settings };
    if (
      local.settings.currency !== remote.settings.currency ||
      local.settings.monthlyLimit !== remote.settings.monthlyLimit ||
      local.settings.theme !== remote.settings.theme ||
      local.settings.settingsUpdatedAt !== remote.settings.settingsUpdatedAt
    ) {
      localChanged = true;
    }
  } else if (local.settings.settingsUpdatedAt > remote.settings.settingsUpdatedAt) {
    remoteChanged = true;
  }

  // 2. Merge categories
  const defaults = cloneDefaultCategories();
  const expMerge = mergeCategoryList(
    local.categories.expense,
    remote.categories.expense,
    defaults.expense.map((c) => c.id)
  );
  const incMerge = mergeCategoryList(
    local.categories.income,
    remote.categories.income,
    defaults.income.map((c) => c.id)
  );
  if (expMerge.localChanged || incMerge.localChanged) localChanged = true;
  if (expMerge.remoteChanged || incMerge.remoteChanged) remoteChanged = true;

  // 3. Merge transactions by id (larger updatedAt wins; tie-break tombstone wins)
  const localTxMap = new Map<string, Transaction>(local.transactions.map((t) => [t.id, t]));
  const remoteTxMap = new Map<string, Transaction>(remote.transactions.map((t) => [t.id, t]));
  const allTxIds = new Set<string>([...localTxMap.keys(), ...remoteTxMap.keys()]);

  const mergedTransactions: Transaction[] = [];
  for (const id of allTxIds) {
    const l = localTxMap.get(id);
    const r = remoteTxMap.get(id);

    if (l && !r) {
      mergedTransactions.push(l);
      remoteChanged = true;
    } else if (!l && r) {
      mergedTransactions.push(r);
      localChanged = true;
    } else if (l && r) {
      if (l.updatedAt > r.updatedAt) {
        mergedTransactions.push(l);
        if (!transactionsEqual(l, r)) remoteChanged = true;
      } else if (r.updatedAt > l.updatedAt) {
        mergedTransactions.push(r);
        if (!transactionsEqual(l, r)) localChanged = true;
      } else if (r.deletedAt && !l.deletedAt) {
        mergedTransactions.push(r);
        localChanged = true;
      } else {
        mergedTransactions.push(l);
        if (!transactionsEqual(l, r)) remoteChanged = true;
      }
    }
  }

  mergedTransactions.sort((a, b) => {
    if (b.date !== a.date) return b.date.localeCompare(a.date);
    return b.createdAt - a.createdAt;
  });

  const merged: CloudBudgetDB = {
    schemaVersion: 1,
    app: 'MyBudgetUA',
    updatedAt: Math.max(local.updatedAt, remote.updatedAt, Date.now()),
    settings,
    categories: {
      expense: expMerge.merged,
      income: incMerge.merged,
    },
    transactions: mergedTransactions,
  };

  return { merged, localChanged, remoteChanged };
}

let gisLoadPromise: Promise<void> | null = null;

function loadGisScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    if (!navigator.onLine) {
      gisLoadPromise = null;
      reject(new Error('Немає підключення до інтернету'));
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_URL}"]`
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisLoadPromise = null;
          reject(new Error('Не вдалося завантажити Google Identity Services'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;

    const timer = window.setTimeout(() => {
      gisLoadPromise = null;
      reject(new Error('Таймаут завантаження Google авторизації'));
    }, 10000);

    script.onload = () => {
      window.clearTimeout(timer);
      if (window.google?.accounts?.oauth2) {
        resolve();
      } else {
        gisLoadPromise = null;
        reject(new Error('Google Identity Services недоступний'));
      }
    };

    script.onerror = () => {
      window.clearTimeout(timer);
      gisLoadPromise = null;
      reject(new Error('Не вдалося завантажити Google Identity Services'));
    };

    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

class DriveAuthError extends Error {}

export interface SyncControllerOptions {
  getState: () => AppState;
  syncMeta: SyncMeta;
  onApplyMerged: (merged: CloudBudgetDB) => void;
  onStatusChange: (snapshot: SyncSnapshot) => void;
  onNotify?: (text: string, icon?: string) => void;
}

export class GoogleDriveSyncController {
  private readonly clientId: string;
  private readonly getState: () => AppState;
  private readonly syncMeta: SyncMeta;
  private readonly onApplyMerged: (merged: CloudBudgetDB) => void;
  private readonly onStatusChange: (snapshot: SyncSnapshot) => void;
  private readonly onNotify?: (text: string, icon?: string) => void;

  private accessToken: string | null = null;
  private tokenExpiresAt = 0;
  private tokenClient: TokenClient | null = null;
  private debounceTimer: number | null = null;
  private syncInProgress = false;
  private pendingSync = false;
  private lastError: string | null = null;
  private status: SyncStatus = 'disconnected';

  constructor(options: SyncControllerOptions) {
    this.clientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
    this.getState = options.getState;
    this.syncMeta = options.syncMeta;
    this.onApplyMerged = options.onApplyMerged;
    this.onStatusChange = options.onStatusChange;
    this.onNotify = options.onNotify;
  }

  public isConfigured(): boolean {
    return this.clientId.length > 0;
  }

  private hasValidToken(): boolean {
    return Boolean(this.accessToken) && Date.now() < this.tokenExpiresAt - 60_000;
  }

  public getSnapshot(): SyncSnapshot {
    return {
      status: this.status,
      lastSyncedAt: this.syncMeta.lastSyncedAt,
      dirty: this.syncMeta.dirty,
      connected: this.syncMeta.wasConnected || this.hasValidToken(),
      hasToken: this.hasValidToken(),
      errorMessage: this.lastError,
      configured: this.isConfigured(),
    };
  }

  private computeIdleStatus(): SyncStatus {
    if (!this.isConfigured()) return 'unconfigured';
    if (!navigator.onLine) return 'offline';
    if (this.hasValidToken()) {
      return this.syncMeta.dirty ? 'dirty' : 'synced';
    }
    if (this.syncMeta.wasConnected) return 'auth_required';
    return 'disconnected';
  }

  private emitStatus(nextStatus?: SyncStatus): void {
    this.status = nextStatus ?? this.computeIdleStatus();
    this.onStatusChange(this.getSnapshot());
  }

  public init(): void {
    this.emitStatus();

    window.addEventListener('online', () => {
      this.lastError = null;
      this.emitStatus();
      if (this.hasValidToken()) {
        void this.syncNow(false);
      }
    });

    window.addEventListener('offline', () => {
      this.emitStatus('offline');
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine && this.hasValidToken()) {
        void this.syncNow(false);
      }
    });
  }

  public markDirtyAndSchedule(): void {
    this.syncMeta.dirty = true;
    this.syncMeta.settingsUpdatedAt = this.getState().settingsUpdatedAt;
    persistSyncMeta(this.syncMeta);
    this.lastError = null;
    this.emitStatus();

    if (!this.isConfigured() || !navigator.onLine || !this.hasValidToken()) {
      return;
    }

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow(false);
    }, 2000);
  }

  public async signInAndSync(): Promise<void> {
    if (!this.isConfigured()) {
      this.onNotify?.('Додайте VITE_GOOGLE_CLIENT_ID для синхронізації з Drive', 'ℹ️');
      this.emitStatus('unconfigured');
      return;
    }

    if (!navigator.onLine) {
      this.onNotify?.('Немає інтернету. Зміни збережено локально.', '📡');
      this.emitStatus('offline');
      return;
    }

    this.lastError = null;
    this.emitStatus('syncing');

    try {
      await loadGisScript();
      const token = await this.requestToken(this.syncMeta.wasConnected ? '' : 'consent');
      this.accessToken = token.accessToken;
      this.tokenExpiresAt = Date.now() + token.expiresIn * 1000;
      this.syncMeta.wasConnected = true;
      persistSyncMeta(this.syncMeta);
      await this.syncNow(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Помилка авторизації Google';
      this.lastError = msg;
      this.emitStatus(this.syncMeta.wasConnected ? 'auth_required' : 'error');
      this.onNotify?.(msg, '⚠️');
    }
  }

  private requestToken(promptValue: string): Promise<{ accessToken: string; expiresIn: number }> {
    return new Promise((resolve, reject) => {
      const oauth2 = window.google?.accounts?.oauth2;
      if (!oauth2) {
        reject(new Error('Google Identity Services недоступний'));
        return;
      }

      let settled = false;
      this.tokenClient = oauth2.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPE,
        callback: (resp: TokenResponse) => {
          if (settled) return;
          settled = true;
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error_description || resp.error || 'Авторизацію скасовано'));
            return;
          }
          resolve({
            accessToken: resp.access_token,
            expiresIn: Number(resp.expires_in) || 3600,
          });
        },
        error_callback: (err) => {
          if (settled) return;
          settled = true;
          reject(new Error(err.message || 'Вікно авторизації закрито'));
        },
      });

      this.tokenClient.requestAccessToken(promptValue ? { prompt: promptValue } : {});
    });
  }

  public async syncNow(force = false): Promise<void> {
    if (!this.isConfigured()) {
      this.emitStatus('unconfigured');
      return;
    }
    if (!navigator.onLine) {
      this.emitStatus('offline');
      return;
    }
    if (!this.hasValidToken()) {
      this.emitStatus(this.syncMeta.wasConnected ? 'auth_required' : 'disconnected');
      return;
    }

    if (this.syncInProgress) {
      this.pendingSync = true;
      return;
    }

    this.syncInProgress = true;
    this.lastError = null;
    this.emitStatus('syncing');

    try {
      do {
        this.pendingSync = false;
        await this.performSyncCycle(force);
        force = false;
      } while (this.pendingSync && navigator.onLine && this.hasValidToken());

      this.emitStatus('synced');
    } catch (err) {
      if (err instanceof DriveAuthError) {
        this.accessToken = null;
        this.tokenExpiresAt = 0;
        this.lastError = 'Сесія Google завершилась. Натисніть для оновлення.';
        this.emitStatus('auth_required');
      } else {
        const msg = err instanceof Error ? err.message : 'Помилка синхронізації з Google Drive';
        this.lastError = msg;
        this.emitStatus('error');
        this.onNotify?.(msg, '⚠️');
      }
    } finally {
      this.syncInProgress = false;
    }
  }

  private async performSyncCycle(force: boolean): Promise<void> {
    const fileInfo = await this.findDriveFile();
    const localDB = buildCloudDB(this.getState());

    if (fileInfo) {
      this.syncMeta.driveFileId = fileInfo.id;

      if (
        !force &&
        !this.syncMeta.dirty &&
        fileInfo.modifiedTime &&
        fileInfo.modifiedTime === this.syncMeta.lastRemoteModifiedTime
      ) {
        this.syncMeta.lastSyncedAt = Date.now();
        persistSyncMeta(this.syncMeta);
        return;
      }

      const remoteRaw = await this.downloadDriveFile(fileInfo.id);
      if (remoteRaw) {
        const { merged, localChanged, remoteChanged } = mergeBudgetData(localDB, remoteRaw);

        if (localChanged) {
          this.onApplyMerged(merged);
        }

        if (remoteChanged || this.syncMeta.dirty) {
          const updatedMeta = await this.patchDriveFile(fileInfo.id, merged);
          this.syncMeta.lastRemoteModifiedTime = updatedMeta.modifiedTime ?? null;
        } else {
          this.syncMeta.lastRemoteModifiedTime = fileInfo.modifiedTime ?? null;
        }
      } else {
        const updatedMeta = await this.patchDriveFile(fileInfo.id, localDB);
        this.syncMeta.lastRemoteModifiedTime = updatedMeta.modifiedTime ?? null;
      }
    } else {
      const created = await this.createDriveFile(localDB);
      this.syncMeta.driveFileId = created.id;
      this.syncMeta.lastRemoteModifiedTime = created.modifiedTime ?? null;
    }

    this.syncMeta.dirty = false;
    this.syncMeta.lastSyncedAt = Date.now();
    this.syncMeta.settingsUpdatedAt = this.getState().settingsUpdatedAt;
    persistSyncMeta(this.syncMeta);
  }

  private async driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
    if (!this.accessToken) {
      throw new DriveAuthError('Відсутній токен авторизації');
    }
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.accessToken}`);

    const res = await fetch(url, { ...init, headers });
    if (res.status === 401) {
      throw new DriveAuthError('Токен Google авторизації сплив');
    }
    return res;
  }

  private async findDriveFile(): Promise<{ id: string; modifiedTime?: string } | null> {
    if (this.syncMeta.driveFileId) {
      const checkUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        this.syncMeta.driveFileId
      )}?fields=id,modifiedTime,trashed`;
      const res = await this.driveFetch(checkUrl);
      if (res.ok) {
        const data = (await res.json()) as { id: string; modifiedTime?: string; trashed?: boolean };
        if (!data.trashed) {
          return { id: data.id, modifiedTime: data.modifiedTime };
        }
      } else if (res.status !== 404) {
        throw new Error(`Помилка перевірки файлу на Drive (${res.status})`);
      }
      this.syncMeta.driveFileId = null;
    }

    const q = encodeURIComponent(`name='${DRIVE_FILE_NAME}' and trashed=false`);
    const listUrl = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=1`;
    const listRes = await this.driveFetch(listUrl);
    if (!listRes.ok) {
      throw new Error(`Помилка пошуку файлу на Drive (${listRes.status})`);
    }
    const listData = (await listRes.json()) as {
      files?: Array<{ id: string; modifiedTime?: string }>;
    };
    const first = listData.files?.[0];
    return first ? { id: first.id, modifiedTime: first.modifiedTime } : null;
  }

  private async downloadDriveFile(fileId: string): Promise<CloudBudgetDB | null> {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
    const res = await this.driveFetch(url);
    if (!res.ok) {
      throw new Error(`Не вдалося завантажити базу з Drive (${res.status})`);
    }
    const text = await res.text();
    if (!text.trim()) return null;

    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const now = Date.now();
      const rawSettings = (parsed.settings as Record<string, unknown> | undefined) ?? {};
      const theme = rawSettings.theme === 'dark' ? 'dark' : 'light';
      const currency =
        typeof rawSettings.currency === 'string' && rawSettings.currency
          ? rawSettings.currency
          : '€';
      const monthlyLimit =
        typeof rawSettings.monthlyLimit === 'number' && Number.isFinite(rawSettings.monthlyLimit)
          ? rawSettings.monthlyLimit
          : 0;
      const settingsUpdatedAt =
        typeof rawSettings.settingsUpdatedAt === 'number' &&
        Number.isFinite(rawSettings.settingsUpdatedAt)
          ? rawSettings.settingsUpdatedAt
          : 0;

      return {
        schemaVersion: 1,
        app: 'MyBudgetUA',
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : now,
        settings: {
          currency,
          monthlyLimit,
          theme,
          settingsUpdatedAt,
        },
        categories: normalizeCategories(parsed.categories, 0),
        transactions: normalizeTransactions(parsed.transactions, now),
      };
    } catch {
      return null;
    }
  }

  private async patchDriveFile(
    fileId: string,
    db: CloudBudgetDB
  ): Promise<{ id: string; modifiedTime?: string }> {
    const url = `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
      fileId
    )}?uploadType=media&fields=id,modifiedTime`;
    const res = await this.driveFetch(url, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify(db),
    });
    if (!res.ok) {
      throw new Error(`Не вдалося оновити базу на Drive (${res.status})`);
    }
    return (await res.json()) as { id: string; modifiedTime?: string };
  }

  private async createDriveFile(db: CloudBudgetDB): Promise<{ id: string; modifiedTime?: string }> {
    const boundary = `budget_boundary_${Date.now()}`;
    const metadata = JSON.stringify({
      name: DRIVE_FILE_NAME,
      mimeType: 'application/json',
    });
    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metadata}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(db)}\r\n` +
      `--${boundary}--`;

    const url =
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime';
    const res = await this.driveFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`Не вдалося створити файл на Drive (${res.status})`);
    }
    return (await res.json()) as { id: string; modifiedTime?: string };
  }

  public disconnect(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.accessToken && window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(this.accessToken);
      } catch {
        // Ignore revoke errors
      }
    }
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.syncMeta.wasConnected = false;
    this.syncMeta.driveFileId = null;
    this.syncMeta.lastRemoteModifiedTime = null;
    this.syncMeta.dirty = false;
    persistSyncMeta(this.syncMeta);
    this.lastError = null;
    this.emitStatus('disconnected');
    this.onNotify?.('Google Drive відключено', 'ℹ️');
  }
}
