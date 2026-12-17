import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import './styles.css';

import { registerSW } from 'virtual:pwa-register';
import {
  GAS_SCRIPT_CODE,
  copyGoogleSheetsTSV,
  copyTextToClipboard,
  exportGoogleSheetsCSV,
  exportJSON,
  importGoogleSheetsCSVFile,
  importJSONFile,
  pullFromGoogleSheetsWebApp,
  pushToGoogleSheetsWebApp,
} from './importExport';
import {
  formatMoney,
  getActiveCategories,
  getLimitPeriod,
  getLimitStats,
  parseDecimal,
  toISODate,
} from './logic';
import {
  EMOJI_CHOICES,
  PALETTE,
  cloneDefaultCategories,
  generateId,
  loadState,
  persistState,
} from './storage';
import { GoogleDriveSyncController } from './sync/googleDrive';
import type { Category, CloudBudgetDB, ReportPreset, TabName, Transaction } from './types';
import { closeModal, openModal } from './ui/modals';
import {
  applyReportPreset,
  applyTheme,
  renderAll,
  renderCategoriesGrid,
  renderDailyControlCard,
  renderHistory,
  renderLimitCard,
  renderReports,
  renderSyncStatus,
  setTransactionType,
  switchTab,
} from './ui/render';
import { showToast } from './ui/toast';

registerSW({ immediate: true });

document.addEventListener('DOMContentLoaded', () => {
  const { state, syncMeta } = loadState();

  const syncController = new GoogleDriveSyncController({
    getState: () => state,
    syncMeta,
    onApplyMerged: (merged: CloudBudgetDB) => {
      state.transactions = merged.transactions;
      state.categories = merged.categories;
      state.currency = merged.settings.currency;
      state.monthlyLimit = merged.settings.monthlyLimit;
      state.settingsUpdatedAt = merged.settings.settingsUpdatedAt;
      state.limitEditorOpen = state.monthlyLimit <= 0;
      applyTheme(state, merged.settings.theme, false);
      persistState(state);
      renderAll(state);
    },
    onStatusChange: (snapshot) => {
      renderSyncStatus(snapshot);
    },
    onNotify: (text, icon) => {
      showToast(text, icon ?? 'ℹ️');
    },
  });

  function persistAndSync(settingsChanged = false): void {
    if (settingsChanged) {
      state.settingsUpdatedAt = Date.now();
    }
    persistState(state);
    syncController.markDirtyAndSchedule();
  }

  const importExportCallbacks = {
    applyTheme: (theme: 'light' | 'dark', persist = false) => applyTheme(state, theme, persist),
    persistAndSync,
    renderAll: () => renderAll(state),
    showToast,
  };

  applyTheme(state, state.theme, false);
  syncController.init();

  const txDateEl = document.getElementById('tx-date') as HTMLInputElement | null;
  const gasUrlEl = document.getElementById('gsheets-webapp-url') as HTMLInputElement | null;
  if (txDateEl) txDateEl.value = toISODate(new Date());
  if (gasUrlEl) gasUrlEl.value = state.gasUrl || '';

  // Ініціалізація вибору емодзі
  const emojiGrid = document.getElementById('emoji-grid');
  if (emojiGrid) {
    emojiGrid.innerHTML = EMOJI_CHOICES.map(
      (em) =>
        `<button type="button" data-emoji="${em}" class="emoji-pick-btn p-1.5 rounded-lg text-lg hover:bg-indigo-100 dark:hover:bg-indigo-900 ${
          em === state.selectedEmoji ? 'bg-indigo-100 dark:bg-indigo-900 ring-2 ring-indigo-500' : ''
        }">${em}</button>`
    ).join('');

    emojiGrid.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.emoji-pick-btn');
      if (!btn || !btn.dataset.emoji) return;
      state.selectedEmoji = btn.dataset.emoji;
      emojiGrid.querySelectorAll<HTMLButtonElement>('.emoji-pick-btn').forEach((b) => {
        b.className = `emoji-pick-btn p-1.5 rounded-lg text-lg hover:bg-indigo-100 dark:hover:bg-indigo-900 ${
          b.dataset.emoji === state.selectedEmoji
            ? 'bg-indigo-100 dark:bg-indigo-900 ring-2 ring-indigo-500'
            : ''
        }`;
      });
    });
  }

  // Перемикання теми (у шапці та в Налаштуваннях)
  document.getElementById('btn-quick-theme')?.addEventListener('click', () => {
    const next = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(state, next, true);
    syncController.markDirtyAndSchedule();
    showToast(next === 'dark' ? 'Увімкнено темну тему' : 'Увімкнено світлу тему', next === 'dark' ? '🌙' : '☀️');
  });

  document.getElementById('btn-theme-light')?.addEventListener('click', () => {
    applyTheme(state, 'light', true);
    syncController.markDirtyAndSchedule();
    showToast('Обрано світлу тему', '☀️');
  });

  document.getElementById('btn-theme-dark')?.addEventListener('click', () => {
    applyTheme(state, 'dark', true);
    syncController.markDirtyAndSchedule();
    showToast('Обрано темну тему', '🌙');
  });

  // Google Drive Sync у хедері та Налаштуваннях
  const handleDrivePrimaryAction = () => {
    const snap = syncController.getSnapshot();
    if (!snap.configured) {
      switchTab(state, 'settings');
      showToast('Додайте VITE_GOOGLE_CLIENT_ID для синхронізації з Drive', 'ℹ️');
      return;
    }
    if (!snap.hasToken) {
      void syncController.signInAndSync();
    } else {
      void syncController.syncNow(true);
    }
  };

  document.getElementById('btn-cloud-sync')?.addEventListener('click', handleDrivePrimaryAction);
  document.getElementById('btn-drive-signin')?.addEventListener('click', () => {
    void syncController.signInAndSync();
  });
  document.getElementById('btn-drive-sync-now')?.addEventListener('click', () => {
    void syncController.syncNow(true);
  });
  document.getElementById('btn-drive-disconnect')?.addEventListener('click', () => {
    syncController.disconnect();
  });

  // Події ліміту
  const handleSaveLimit = () => {
    const inputEl = document.getElementById('limit-amount-input') as HTMLInputElement | null;
    if (!inputEl) return;
    const parsed = parseDecimal(inputEl.value);

    if (Number.isNaN(parsed) || parsed <= 0) {
      showToast('Введіть коректну суму ліміту більшу за 0', '⚠️');
      inputEl.focus();
      return;
    }

    state.monthlyLimit = Math.round(parsed * 100) / 100;
    state.limitEditorOpen = false;
    persistAndSync(true);
    renderLimitCard(state);
    renderDailyControlCard(state);
    renderHistory(state);

    const stats = getLimitStats(state.transactions, state.monthlyLimit);
    showToast(
      `Ліміт ${formatMoney(state.monthlyLimit)} ${state.currency} збережено! Залишок: ${formatMoney(
        stats.remaining
      )} ${state.currency}`,
      '🎯'
    );
  };

  document.getElementById('btn-save-limit')?.addEventListener('click', handleSaveLimit);
  document.getElementById('limit-amount-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveLimit();
    }
  });

  document.getElementById('btn-toggle-limit-editor')?.addEventListener('click', () => {
    const inp = document.getElementById('limit-amount-input') as HTMLInputElement | null;
    if (state.monthlyLimit <= 0) {
      inp?.focus();
      return;
    }
    state.limitEditorOpen = !state.limitEditorOpen;
    renderLimitCard(state);
    if (state.limitEditorOpen && inp) {
      inp.focus();
      inp.select();
    }
  });

  document.getElementById('btn-reset-limit')?.addEventListener('click', () => {
    state.monthlyLimit = 0;
    state.limitEditorOpen = true;
    persistAndSync(true);
    renderLimitCard(state);
    renderDailyControlCard(state);
    renderHistory(state);
    showToast('Місячний ліміт скинуто', 'ℹ️');
  });

  // Події форми транзакції
  document.getElementById('btn-type-expense')?.addEventListener('click', () => {
    setTransactionType(state, 'expense');
  });
  document.getElementById('btn-type-income')?.addEventListener('click', () => {
    setTransactionType(state, 'income');
  });

  const handleSaveTransaction = () => {
    const amountInput = document.getElementById('tx-amount') as HTMLInputElement | null;
    const dateInput = document.getElementById('tx-date') as HTMLInputElement | null;
    const noteInput = document.getElementById('tx-note') as HTMLInputElement | null;
    if (!amountInput || !dateInput || !noteInput) return;

    const amount = parseDecimal(amountInput.value);
    if (Number.isNaN(amount) || amount <= 0) {
      showToast('Введіть суму операції більшу за 0', '⚠️');
      amountInput.focus();
      return;
    }

    const now = Date.now();
    const dateVal = dateInput.value || toISODate(new Date());
    const catList = getActiveCategories(state.categories[state.txType] || []);
    const catObj: Category = catList.find((c) => c.id === state.selectedCategoryId) ||
      catList[0] || {
        id: 'other',
        name: 'Інше',
        icon: '📦',
        color: '#64748b',
        updatedAt: now,
      };

    const newTx: Transaction = {
      id: generateId(),
      createdAt: now,
      updatedAt: now,
      type: state.txType,
      amount: Math.round(amount * 100) / 100,
      categoryId: catObj.id,
      categoryName: catObj.name,
      categoryIcon: catObj.icon,
      categoryColor: catObj.color,
      date: dateVal,
      note: noteInput.value.trim(),
    };

    state.transactions.unshift(newTx);
    persistAndSync(false);

    amountInput.value = '';
    noteInput.value = '';

    renderAll(state);

    const { startStr, endStr } = getLimitPeriod();
    if (
      newTx.type === 'expense' &&
      state.monthlyLimit > 0 &&
      newTx.date >= startStr &&
      newTx.date <= endStr
    ) {
      const stats = getLimitStats(state.transactions, state.monthlyLimit);
      if (stats.remaining >= 0) {
        showToast(
          `Витрату додано! Залишок ліміту: ${formatMoney(stats.remaining)} ${state.currency}`,
          '✅'
        );
      } else {
        showToast(
          `Увага! Ліміт перевищено на ${formatMoney(Math.abs(stats.remaining))} ${state.currency}`,
          '🚨'
        );
      }
    } else {
      showToast(newTx.type === 'expense' ? 'Витрату збережено!' : 'Дохід збережено!', '✅');
    }
  };

  document.getElementById('btn-save-tx')?.addEventListener('click', handleSaveTransaction);
  document.getElementById('tx-amount')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveTransaction();
    }
  });

  // Сітка категорій
  document.getElementById('categories-grid')?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.cat-item-btn');
    if (!btn || !btn.dataset.catId) return;
    state.selectedCategoryId = btn.dataset.catId;
    renderCategoriesGrid(state);
  });

  // Модальне вікно нової категорії
  document.getElementById('btn-open-new-cat')?.addEventListener('click', () => {
    const titleEl = document.getElementById('new-cat-title') as HTMLInputElement | null;
    if (titleEl) titleEl.value = '';
    openModal('modal-new-cat');
    window.setTimeout(() => titleEl?.focus(), 50);
  });
  document
    .getElementById('btn-cancel-new-cat')
    ?.addEventListener('click', () => closeModal('modal-new-cat'));

  document.getElementById('btn-confirm-new-cat')?.addEventListener('click', () => {
    const titleEl = document.getElementById('new-cat-title') as HTMLInputElement | null;
    const title = titleEl ? titleEl.value.trim() : '';
    if (!title) {
      showToast('Введіть назву категорії', '⚠️');
      return;
    }
    const now = Date.now();
    const list = state.categories[state.txType];
    const newCat: Category = {
      id: `custom_${now}`,
      name: title,
      icon: state.selectedEmoji,
      color: PALETTE[list.length % PALETTE.length],
      updatedAt: now,
    };
    list.push(newCat);
    state.selectedCategoryId = newCat.id;
    persistAndSync(false);
    renderCategoriesGrid(state);
    closeModal('modal-new-cat');
    showToast(`Категорію «${title}» додано!`, '✅');
  });

  // Валюта
  document
    .getElementById('btn-open-currency')
    ?.addEventListener('click', () => openModal('modal-currency'));
  document
    .getElementById('btn-settings-currency')
    ?.addEventListener('click', () => openModal('modal-currency'));
  document
    .getElementById('btn-close-currency')
    ?.addEventListener('click', () => closeModal('modal-currency'));
  document.querySelectorAll<HTMLButtonElement>('.curr-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!btn.dataset.curr) return;
      state.currency = btn.dataset.curr;
      persistAndSync(true);
      renderAll(state);
      closeModal('modal-currency');
      showToast(`Валюту змінено на ${state.currency}`, '💱');
    });
  });

  // Нижня навігація
  document.querySelectorAll<HTMLButtonElement>('.nav-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab as TabName | undefined;
      if (tab) switchTab(state, tab);
    });
  });

  // Фільтри звітів
  document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset as ReportPreset | undefined;
      if (preset) applyReportPreset(state, preset);
    });
  });

  document.getElementById('rep-from')?.addEventListener('change', () => {
    const labelEl = document.getElementById('report-active-label');
    if (labelEl) labelEl.textContent = 'Довільний період';
    renderReports(state);
  });
  document.getElementById('rep-to')?.addEventListener('change', () => {
    const labelEl = document.getElementById('report-active-label');
    if (labelEl) labelEl.textContent = 'Довільний період';
    renderReports(state);
  });

  document.getElementById('report-categories-list')?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.expand-cat-btn');
    if (!btn || !btn.dataset.expandCat) return;
    const catName = btn.dataset.expandCat;
    state.expandedCategories[catName] = !state.expandedCategories[catName];
    renderReports(state);
  });

  // Пошук та фільтри історії + soft delete з Undo
  document.getElementById('history-search-input')?.addEventListener('input', () => {
    renderHistory(state);
  });
  document.getElementById('btn-clear-search')?.addEventListener('click', () => {
    const inp = document.getElementById('history-search-input') as HTMLInputElement | null;
    if (inp) inp.value = '';
    renderHistory(state);
  });

  document.querySelectorAll<HTMLButtonElement>('.hfilter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const filter = btn.dataset.hfilter as 'all' | 'expense' | 'income' | undefined;
      if (!filter) return;
      state.historyFilter = filter;
      document.querySelectorAll<HTMLButtonElement>('.hfilter-btn').forEach((b) => {
        b.className =
          b.dataset.hfilter === state.historyFilter
            ? 'hfilter-btn py-1.5 rounded-xl text-xs font-bold bg-indigo-600 text-white transition'
            : 'hfilter-btn py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 transition';
      });
      renderHistory(state);
    });
  });

  document.getElementById('history-items-list')?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.del-tx-btn');
    if (!btn || !btn.dataset.delId) return;
    const id = btn.dataset.delId;
    const tx = state.transactions.find((t) => t.id === id && !t.deletedAt);
    if (!tx) return;

    const now = Date.now();
    tx.deletedAt = now;
    tx.updatedAt = now;
    persistAndSync(false);
    renderAll(state);

    showToast('Запис видалено', {
      icon: '🗑️',
      duration: 5000,
      action: {
        label: 'Скасувати',
        onClick: () => {
          const target = state.transactions.find((t) => t.id === id);
          if (!target) return;
          delete target.deletedAt;
          target.updatedAt = Date.now();
          persistAndSync(false);
          renderAll(state);
          showToast('Запис відновлено', '↩️');
        },
      },
    });
  });

  // Налаштування: JSON, Google Таблиці, Демо, Очищення
  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    exportJSON(state, showToast);
  });
  document.getElementById('input-import-json')?.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.files?.[0]) importJSONFile(input.files[0], state, importExportCallbacks);
    input.value = '';
  });

  document.getElementById('btn-export-gsheets-csv')?.addEventListener('click', () => {
    exportGoogleSheetsCSV(state, showToast);
  });
  document.getElementById('input-import-gsheets-csv')?.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.files?.[0]) importGoogleSheetsCSVFile(input.files[0], state, importExportCallbacks);
    input.value = '';
  });
  document.getElementById('btn-copy-gsheets-tsv')?.addEventListener('click', () => {
    void copyGoogleSheetsTSV(state, showToast);
  });

  document.getElementById('gsheets-webapp-url')?.addEventListener('change', (e) => {
    state.gasUrl = (e.target as HTMLInputElement).value.trim();
    persistState(state);
  });
  document.getElementById('btn-push-gsheets-url')?.addEventListener('click', () => {
    void pushToGoogleSheetsWebApp(state, importExportCallbacks);
  });
  document.getElementById('btn-pull-gsheets-url')?.addEventListener('click', () => {
    void pullFromGoogleSheetsWebApp(state, importExportCallbacks);
  });

  document
    .getElementById('btn-show-gas-help')
    ?.addEventListener('click', () => openModal('modal-gas-help'));
  document
    .getElementById('btn-close-gas-help')
    ?.addEventListener('click', () => closeModal('modal-gas-help'));
  document.getElementById('btn-copy-gas-code')?.addEventListener('click', () => {
    void copyTextToClipboard(GAS_SCRIPT_CODE).then((ok) => {
      if (ok) {
        showToast('Код скрипта скопійовано!', '📋');
      } else {
        showToast('Не вдалося скопіювати код', '⚠️');
      }
    });
  });

  document.getElementById('btn-load-demo')?.addEventListener('click', () => {
    const { startStr } = getLimitPeriod();
    const base = new Date(`${startStr}T12:00:00`);
    const d1 = toISODate(base);
    const d2 = toISODate(new Date(base.getTime() + 2 * 86400000));
    const d3 = toISODate(new Date(base.getTime() + 4 * 86400000));
    const now = Date.now();

    const tombstones = state.transactions.map((t) => ({
      ...t,
      deletedAt: t.deletedAt ?? now,
      updatedAt: now,
    }));

    const demoTx: Transaction[] = [
      {
        id: generateId(),
        createdAt: now + 1,
        updatedAt: now + 1,
        type: 'income',
        amount: 2400,
        categoryId: 'salary',
        categoryName: 'Зарплата',
        categoryIcon: '💼',
        categoryColor: '#10b981',
        date: d1,
        note: 'Аванс / ЗП',
      },
      {
        id: generateId(),
        createdAt: now + 2,
        updatedAt: now + 2,
        type: 'expense',
        amount: 145.5,
        categoryId: 'food',
        categoryName: 'Продукти',
        categoryIcon: '🛒',
        categoryColor: '#10b981',
        date: d1,
        note: 'Супермаркет на тиждень',
      },
      {
        id: generateId(),
        createdAt: now + 3,
        updatedAt: now + 3,
        type: 'expense',
        amount: 65.0,
        categoryId: 'car',
        categoryName: 'Авто / Пальне',
        categoryIcon: '⛽',
        categoryColor: '#f59e0b',
        date: d2,
        note: 'Заправка повний бак',
      },
      {
        id: generateId(),
        createdAt: now + 4,
        updatedAt: now + 4,
        type: 'expense',
        amount: 38.0,
        categoryId: 'cafe',
        categoryName: 'Кафе / Їжа',
        categoryIcon: '☕',
        categoryColor: '#ec4899',
        date: d3,
        note: 'Обід у місті',
      },
    ];

    state.monthlyLimit = 1200;
    state.limitEditorOpen = false;
    state.transactions = [...demoTx, ...tombstones];
    persistAndSync(true);
    renderAll(state);
    showToast('Демонстраційні дані завантажено', '✨');
  });

  document
    .getElementById('btn-open-clear-modal')
    ?.addEventListener('click', () => openModal('modal-clear-confirm'));
  document
    .getElementById('btn-cancel-clear')
    ?.addEventListener('click', () => closeModal('modal-clear-confirm'));
  document.getElementById('btn-confirm-clear')?.addEventListener('click', () => {
    const now = Date.now();
    state.transactions = state.transactions.map((t) => ({
      ...t,
      deletedAt: t.deletedAt ?? now,
      updatedAt: now,
    }));

    const defaults = cloneDefaultCategories();
    const defaultExpIds = new Set(defaults.expense.map((c) => c.id));
    const defaultIncIds = new Set(defaults.income.map((c) => c.id));
    state.categories = {
      expense: [
        ...defaults.expense,
        ...state.categories.expense
          .filter((c) => !defaultExpIds.has(c.id))
          .map((c) => ({ ...c, deletedAt: c.deletedAt ?? now, updatedAt: now })),
      ],
      income: [
        ...defaults.income,
        ...state.categories.income
          .filter((c) => !defaultIncIds.has(c.id))
          .map((c) => ({ ...c, deletedAt: c.deletedAt ?? now, updatedAt: now })),
      ],
    };

    state.monthlyLimit = 0;
    state.limitEditorOpen = true;
    persistAndSync(true);
    renderAll(state);
    closeModal('modal-clear-confirm');
    showToast('Усі дані очищено', '🗑️');
  });

  // Перший рендер з фільтром звітів за періодом ліміту (15–14)
  applyReportPreset(state, 'limitPeriod');
  renderAll(state);
});
