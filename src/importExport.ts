import {
  buildRemainingAfterMap,
  getActiveCategories,
  getActiveTransactions,
  makeTxDedupKey,
  normalizeToISO,
  parseDecimal,
  toISODate,
} from './logic';
import {
  PALETTE,
  generateId,
  normalizeCategories,
  normalizeTransactions,
} from './storage';
import type { AppState, Category, ThemeMode, ToastOptions, Transaction, TransactionType } from './types';

export const GAS_SCRIPT_CODE = `function doGet() {
  const rows = SpreadsheetApp.getActiveSheet().getDataRange().getValues();
  return ContentService.createTextOutput(JSON.stringify({rows})).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  const sheet = SpreadsheetApp.getActiveSheet();
  const data = JSON.parse(e.postData.contents);
  sheet.clearContents();
  sheet.getRange(1,1,data.rows.length,data.rows[0].length).setValues(data.rows);
  return ContentService.createTextOutput(JSON.stringify({ok:true})).setMimeType(ContentService.MimeType.JSON);
}`;

export interface ImportExportCallbacks {
  applyTheme: (theme: ThemeMode, persist?: boolean) => void;
  persistAndSync: (settingsChanged?: boolean) => void;
  renderAll: () => void;
  showToast: (text: string, options?: string | ToastOptions) => void;
}

function downloadFile(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below
    }
  }

  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export function exportJSON(state: AppState, showToast: ImportExportCallbacks['showToast']): void {
  const activeTx = getActiveTransactions(state.transactions);
  const payload = {
    app: 'MyBudgetUA',
    version: 3,
    exportedAt: new Date().toISOString(),
    theme: state.theme,
    currency: state.currency,
    monthlyLimit: state.monthlyLimit,
    gasUrl: state.gasUrl,
    categories: {
      expense: getActiveCategories(state.categories.expense),
      income: getActiveCategories(state.categories.income),
    },
    transactions: activeTx,
  };
  downloadFile(
    JSON.stringify(payload, null, 2),
    `budget_backup_${toISODate(new Date())}.json`,
    'application/json'
  );
  showToast('Повний бекап JSON завантажено!', '💾');
}

export function importJSONFile(
  file: File,
  state: AppState,
  callbacks: ImportExportCallbacks
): void {
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      const text = typeof ev.target?.result === 'string' ? ev.target.result : '';
      const data = JSON.parse(text) as Record<string, unknown>;
      if (data && Array.isArray(data.transactions)) {
        const now = Date.now();
        const imported = normalizeTransactions(data.transactions, now).map((tx) => ({
          ...tx,
          updatedAt: now,
          deletedAt: undefined,
        }));
        const importedIds = new Set(imported.map((t) => t.id));

        // Tombstone existing active transactions not present in backup so Drive sync doesn't resurrect them
        const tombstones = state.transactions
          .filter((t) => !importedIds.has(t.id))
          .map((t) => ({
            ...t,
            deletedAt: t.deletedAt ?? now,
            updatedAt: now,
          }));

        state.transactions = [...imported, ...tombstones];

        if (data.categories && typeof data.categories === 'object') {
          const cats = data.categories as Record<string, unknown>;
          if (Array.isArray(cats.expense) && Array.isArray(cats.income)) {
            state.categories = normalizeCategories(cats, now);
          }
        }
        if (typeof data.currency === 'string' && data.currency) {
          state.currency = data.currency;
        }
        if (typeof data.monthlyLimit === 'number' && Number.isFinite(data.monthlyLimit)) {
          state.monthlyLimit = data.monthlyLimit;
          state.limitEditorOpen = state.monthlyLimit <= 0;
        }
        if (data.theme === 'dark' || data.theme === 'light') {
          callbacks.applyTheme(data.theme, false);
        }
        if (typeof data.gasUrl === 'string') {
          state.gasUrl = data.gasUrl;
          const gasInput = document.getElementById('gsheets-webapp-url') as HTMLInputElement | null;
          if (gasInput) gasInput.value = state.gasUrl;
        }

        callbacks.persistAndSync(true);
        callbacks.renderAll();
        callbacks.showToast(`Імпортовано ${imported.length} записів із JSON!`, '✅');
      } else {
        callbacks.showToast('Невірна структура JSON файлу', '⚠️');
      }
    } catch {
      callbacks.showToast('Помилка читання JSON файлу', '⚠️');
    }
  };
  reader.readAsText(file);
}

// Формування рядків таблиці для Google Sheets (Дата, Тип, Категорія, Сума, Коментар, Залишок ліміту)
export function buildGoogleSheetsRows(state: AppState): string[][] {
  const remainingMap = buildRemainingAfterMap(state.transactions, state.monthlyLimit);
  const headers = ['Дата', 'Тип', 'Категорія', 'Сума', 'Коментар', 'Залишок ліміту'];
  const sorted = getActiveTransactions(state.transactions)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));

  const rows = sorted.map((t) => {
    const hasRem =
      t.type === 'expense' && Object.prototype.hasOwnProperty.call(remainingMap, t.id);
    const remStr = hasRem ? remainingMap[t.id].toFixed(2) : '';
    return [
      t.date,
      t.type === 'expense' ? 'Витрата' : 'Дохід',
      t.categoryName || 'Інше',
      Number(t.amount).toFixed(2),
      t.note || '',
      remStr,
    ];
  });
  return [headers, ...rows];
}

export function exportGoogleSheetsCSV(
  state: AppState,
  showToast: ImportExportCallbacks['showToast']
): void {
  if (getActiveTransactions(state.transactions).length === 0) {
    showToast('Немає операцій для експорту', '⚠️');
    return;
  }
  const table = buildGoogleSheetsRows(state);
  const csvLines = table.map((row) =>
    row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')
  );
  const csvContent = '\uFEFF' + csvLines.join('\r\n');
  downloadFile(
    csvContent,
    `google_sheets_budget_${toISODate(new Date())}.csv`,
    'text/csv;charset=utf-8;'
  );
  showToast('CSV файл для Google Таблиць завантажено!', '📊');
}

export async function copyGoogleSheetsTSV(
  state: AppState,
  showToast: ImportExportCallbacks['showToast']
): Promise<void> {
  if (getActiveTransactions(state.transactions).length === 0) {
    showToast('Немає операцій для копіювання', '⚠️');
    return;
  }
  const table = buildGoogleSheetsRows(state);
  const tsv = table
    .map((row) => row.map((c) => String(c ?? '').replace(/\t|\n|\r/g, ' ')).join('\t'))
    .join('\n');

  const ok = await copyTextToClipboard(tsv);
  if (ok) {
    showToast('Скопійовано! Вставте (Ctrl+V) у Google Таблицю', '📋');
  } else {
    showToast('Не вдалося скопіювати таблицю', '⚠️');
  }
}

export function parseDelimitedText(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  const firstLine = clean.split(/\r?\n/)[0];
  const sep = firstLine.includes('\t')
    ? '\t'
    : firstLine.split(';').length > firstLine.split(',').length
      ? ';'
      : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === sep) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }
  return rows;
}

export function applyImportedTableRows(
  rows: unknown[][],
  state: AppState,
  callbacks: ImportExportCallbacks
): void {
  if (!Array.isArray(rows) || rows.length === 0) {
    callbacks.showToast('Таблиця порожня', '⚠️');
    return;
  }

  const header = rows[0].map((h) => String(h ?? '').toLowerCase());
  const hasHeader = header.some(
    (h) =>
      h.includes('дата') ||
      h.includes('date') ||
      h.includes('сума') ||
      h.includes('amount') ||
      h.includes('категор')
  );

  let idxDate = 0;
  let idxType = 1;
  let idxCat = 2;
  let idxAmount = 3;
  let idxNote = 4;

  if (hasHeader) {
    const findCol = (keys: string[], fallback: number): number => {
      const found = header.findIndex((h) => keys.some((k) => h.includes(k)));
      return found >= 0 ? found : fallback;
    };
    idxDate = findCol(['дата', 'date'], 0);
    idxType = findCol(['тип', 'type'], 1);
    idxCat = findCol(['категор', 'category'], 2);
    idxAmount = findCol(['сума', 'amount', 'значення'], 3);
    idxNote = findCol(['коментар', 'нотат', 'note', 'опис'], 4);
  }

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const importedTx: Transaction[] = [];
  const existingKeys = new Set<string>(
    getActiveTransactions(state.transactions).map((tx) => makeTxDedupKey(tx))
  );

  let skippedDuplicates = 0;
  const now = Date.now();

  dataRows.forEach((r, idx) => {
    if (!r || r.length < 2) return;
    const rawAmount = parseDecimal(String(r[idxAmount] ?? '').replace(/[^\d.,-]/g, ''));
    if (Number.isNaN(rawAmount) || rawAmount === 0) return;

    const rawType = String(r[idxType] ?? '').toLowerCase();
    const txType: TransactionType =
      rawType.includes('витрат') || rawType.includes('expense') || rawType.includes('-')
        ? 'expense'
        : rawType.includes('дохід') || rawType.includes('income') || rawType.includes('+')
          ? 'income'
          : 'expense';

    const absAmount = Math.round(Math.abs(rawAmount) * 100) / 100;
    const catName = String(r[idxCat] ?? '').trim() || 'Інше';
    const dateIso = normalizeToISO(r[idxDate]);
    const note = String(r[idxNote] ?? '').trim();

    const dedupKey = makeTxDedupKey({
      date: dateIso,
      type: txType,
      amount: absAmount,
      categoryName: catName,
      note,
    });
    if (existingKeys.has(dedupKey)) {
      skippedDuplicates++;
      return;
    }
    existingKeys.add(dedupKey);

    const list = state.categories[txType];
    let catObj: Category | undefined = list.find(
      (c) => !c.deletedAt && c.name.toLowerCase() === catName.toLowerCase()
    );
    if (!catObj) {
      catObj = {
        id: `gs_${now}_${idx}`,
        name: catName,
        icon: txType === 'income' ? '💰' : '📊',
        color: PALETTE[list.length % PALETTE.length],
        updatedAt: now,
      };
      list.push(catObj);
    }

    const ts = now + idx;
    importedTx.push({
      id: generateId(),
      createdAt: ts,
      updatedAt: ts,
      type: txType,
      amount: absAmount,
      categoryId: catObj.id,
      categoryName: catObj.name,
      categoryIcon: catObj.icon,
      categoryColor: catObj.color,
      date: dateIso,
      note,
    });
  });

  if (importedTx.length === 0) {
    if (skippedDuplicates > 0) {
      callbacks.showToast(`Усі ${skippedDuplicates} записів уже існують (дублікати пропущено)`, 'ℹ️');
    } else {
      callbacks.showToast('Не знайдено коректних записів у таблиці', '⚠️');
    }
    return;
  }

  state.transactions = [...importedTx, ...state.transactions];
  callbacks.persistAndSync(false);
  callbacks.renderAll();

  const dupSuffix = skippedDuplicates > 0 ? ` (пропущено дублікатів: ${skippedDuplicates})` : '';
  callbacks.showToast(`Імпортовано ${importedTx.length} записів із Google Таблиці${dupSuffix}!`, '✅');
}

export function importGoogleSheetsCSVFile(
  file: File,
  state: AppState,
  callbacks: ImportExportCallbacks
): void {
  const reader = new FileReader();
  reader.onload = (ev) => {
    const text = typeof ev.target?.result === 'string' ? ev.target.result : '';
    const rows = parseDelimitedText(text);
    applyImportedTableRows(rows, state, callbacks);
  };
  reader.readAsText(file, 'UTF-8');
}

export async function pushToGoogleSheetsWebApp(
  state: AppState,
  callbacks: ImportExportCallbacks
): Promise<void> {
  const input = document.getElementById('gsheets-webapp-url') as HTMLInputElement | null;
  const url = input ? input.value.trim() : '';
  if (!url) {
    callbacks.showToast('Вставте URL веб-додатку Google Apps Script', '⚠️');
    return;
  }
  state.gasUrl = url;
  callbacks.persistAndSync(false);

  try {
    const rows = buildGoogleSheetsRows(state);
    await fetch(url, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ rows }),
    });
    callbacks.showToast('Дані відправлено в Google Таблицю!', '☁️');
  } catch {
    callbacks.showToast('Помилка зʼєднання з Google Таблицею', '⚠️');
  }
}

export async function pullFromGoogleSheetsWebApp(
  state: AppState,
  callbacks: ImportExportCallbacks
): Promise<void> {
  const input = document.getElementById('gsheets-webapp-url') as HTMLInputElement | null;
  const url = input ? input.value.trim() : '';
  if (!url) {
    callbacks.showToast('Вставте URL веб-додатку Google Apps Script', '⚠️');
    return;
  }
  state.gasUrl = url;
  callbacks.persistAndSync(false);

  try {
    const res = await fetch(url);
    const data = (await res.json()) as { rows?: unknown[][] };
    if (data && Array.isArray(data.rows)) {
      applyImportedTableRows(data.rows, state, callbacks);
    } else {
      callbacks.showToast('Невірна відповідь від Google Apps Script', '⚠️');
    }
  } catch {
    callbacks.showToast('Не вдалося завантажити дані. Перевірте доступ «Усі» у скрипті', '⚠️');
  }
}
