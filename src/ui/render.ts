import { ArcElement, Chart, DoughnutController, Legend, Tooltip } from 'chart.js';
import {
  buildRemainingAfterMap,
  escapeHtml,
  formatMoney,
  formatSyncTime,
  formatUkDate,
  getActiveCategories,
  getActiveTransactions,
  getCycleSummary,
  getDailyControlStats,
  getLimitStats,
  getReportDateRange,
  groupExpensesByCategory,
  pluralizeExpenses,
  sanitizeColor,
} from '../logic';
import { persistState } from '../storage';
import type { AppState, ReportPreset, SyncSnapshot, TabName, ThemeMode, TransactionType } from '../types';

Chart.register(DoughnutController, ArcElement, Tooltip, Legend);

let chartInstance: Chart<'doughnut'> | null = null;

export function applyTheme(
  state: AppState,
  themeName: ThemeMode,
  shouldPersist = true
): void {
  state.theme = themeName === 'dark' ? 'dark' : 'light';
  const htmlEl = document.documentElement;
  if (state.theme === 'dark') {
    htmlEl.classList.add('dark');
  } else {
    htmlEl.classList.remove('dark');
  }

  const quickIcon = document.getElementById('quick-theme-icon');
  if (quickIcon) {
    quickIcon.textContent = state.theme === 'dark' ? '☀️' : '🌙';
  }

  const btnLight = document.getElementById('btn-theme-light');
  const btnDark = document.getElementById('btn-theme-dark');
  if (btnLight && btnDark) {
    if (state.theme === 'light') {
      btnLight.className =
        'theme-choice-btn p-3 rounded-2xl border-2 border-indigo-600 bg-indigo-50 text-indigo-950 font-bold text-xs flex items-center justify-center gap-2 transition active:scale-95';
      btnDark.className =
        'theme-choice-btn p-3 rounded-2xl border-2 border-slate-200 bg-slate-50 text-slate-600 font-bold text-xs flex items-center justify-center gap-2 transition active:scale-95';
    } else {
      btnLight.className =
        'theme-choice-btn p-3 rounded-2xl border-2 border-slate-700 bg-slate-900 text-slate-300 font-bold text-xs flex items-center justify-center gap-2 transition active:scale-95';
      btnDark.className =
        'theme-choice-btn p-3 rounded-2xl border-2 border-indigo-500 bg-indigo-950/90 text-indigo-200 font-bold text-xs flex items-center justify-center gap-2 transition active:scale-95';
    }
  }

  if (shouldPersist) {
    state.settingsUpdatedAt = Date.now();
    persistState(state);
  }

  renderLimitCard(state);
  renderDailyControlCard(state);
  if (state.activeTab === 'reports') {
    renderReports(state);
  }
}

export function renderLimitCard(state: AppState): void {
  const stats = getLimitStats(state.transactions, state.monthlyLimit);
  const cur = state.currency;

  const periodDatesEl = document.getElementById('limit-period-dates');
  const inputCurrEl = document.getElementById('limit-input-currency');
  if (periodDatesEl) {
    periodDatesEl.textContent = `${formatUkDate(stats.startStr)} – ${formatUkDate(stats.endStr)}`;
  }
  if (inputCurrEl) inputCurrEl.textContent = cur;

  const editorBox = document.getElementById('limit-editor-box');
  const dashboard = document.getElementById('limit-dashboard');
  const toggleBtn = document.getElementById('btn-toggle-limit-editor');
  const resetBtn = document.getElementById('btn-reset-limit');
  const inputEl = document.getElementById('limit-amount-input') as HTMLInputElement | null;
  if (!editorBox || !dashboard || !toggleBtn || !resetBtn || !inputEl) return;

  if (stats.limit <= 0) {
    editorBox.classList.remove('hidden');
    dashboard.classList.add('hidden');
    toggleBtn.textContent = 'Ліміт не задано';
    resetBtn.classList.add('hidden');
    if (document.activeElement !== inputEl) {
      inputEl.value = '';
    }
    return;
  }

  dashboard.classList.remove('hidden');
  resetBtn.classList.remove('hidden');
  if (state.limitEditorOpen) {
    editorBox.classList.remove('hidden');
    toggleBtn.textContent = '✕ Згорнути';
  } else {
    editorBox.classList.add('hidden');
    toggleBtn.textContent = '✏️ Змінити ліміт';
  }

  if (document.activeElement !== inputEl) {
    inputEl.value = String(stats.limit);
  }

  const totalEl = document.getElementById('limit-total-display');
  const spentEl = document.getElementById('limit-spent-display');
  const baseDailyEl = document.getElementById('limit-base-daily');
  const daysLeftEl = document.getElementById('limit-days-left');
  if (totalEl) totalEl.textContent = `${formatMoney(stats.limit)} ${cur}`;
  if (spentEl) spentEl.textContent = `${formatMoney(stats.spent)} ${cur}`;
  if (daysLeftEl) daysLeftEl.textContent = `${stats.daysRemaining} з ${stats.totalDays} дн.`;
  if (baseDailyEl) baseDailyEl.textContent = `База: ${formatMoney(stats.baseDailyLimit)} ${cur}/дн.`;

  const remCard = document.getElementById('limit-remaining-card');
  const remLabel = document.getElementById('limit-rem-label');
  const remAmount = document.getElementById('limit-rem-amount');
  const barFill = document.getElementById('limit-progress-fill');
  const statusHint = document.getElementById('limit-status-hint');
  const percentText = document.getElementById('limit-percent-text');
  if (!remCard || !remLabel || !remAmount || !barFill || !statusHint || !percentText) return;

  const clampedPercent = Math.min(100, Math.max(0, stats.percent));
  barFill.style.width = `${clampedPercent}%`;
  percentText.textContent = `${stats.percent}%`;

  if (stats.remaining < 0) {
    remCard.className =
      'rounded-2xl p-3.5 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 flex items-center justify-between';
    remLabel.className =
      'text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400';
    remLabel.textContent = 'Перевищення ліміту!';
    remAmount.className = 'text-2xl font-extrabold text-rose-700 dark:text-rose-300 mt-0.5';
    remAmount.textContent = `-${formatMoney(Math.abs(stats.remaining))} ${cur}`;
    barFill.className = 'h-full rounded-full bg-rose-500 transition-all duration-300';
    statusHint.textContent = 'Ліміт на поточний період вичерпано';
    statusHint.className = 'text-rose-600 dark:text-rose-400 font-bold';
  } else if (stats.percent >= 80) {
    remCard.className =
      'rounded-2xl p-3.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 flex items-center justify-between';
    remLabel.className =
      'text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400';
    remLabel.textContent = 'Залишок ліміту (увага)';
    remAmount.className = 'text-2xl font-extrabold text-amber-900 dark:text-amber-200 mt-0.5';
    remAmount.textContent = `${formatMoney(stats.remaining)} ${cur}`;
    barFill.className = 'h-full rounded-full bg-amber-500 transition-all duration-300';
    statusHint.textContent = 'Залишилось менше 20% ліміту';
    statusHint.className = 'text-amber-700 dark:text-amber-400 font-semibold';
  } else {
    remCard.className =
      'rounded-2xl p-3.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 flex items-center justify-between';
    remLabel.className =
      'text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400';
    remLabel.textContent = 'Залишок ліміту (15–14)';
    remAmount.className = 'text-2xl font-extrabold text-emerald-900 dark:text-emerald-200 mt-0.5';
    remAmount.textContent = `${formatMoney(stats.remaining)} ${cur}`;
    barFill.className = 'h-full rounded-full bg-emerald-500 transition-all duration-300';
    statusHint.textContent = 'Витрати в межах норми';
    statusHint.className = 'text-slate-600 dark:text-slate-300';
  }
}

export function renderDailyControlCard(state: AppState): void {
  const card = document.getElementById('daily-control-card');
  if (!card) return;

  const stats = getDailyControlStats(state.transactions, state.monthlyLimit);
  if (stats.limit <= 0) {
    card.classList.add('hidden');
    return;
  }

  card.classList.remove('hidden');
  const cur = state.currency;

  const dateBadge = document.getElementById('daily-date-badge');
  const statusBadge = document.getElementById('daily-status-badge');
  const spentAmount = document.getElementById('daily-spent-amount');
  const spentCount = document.getElementById('daily-spent-count');
  const calcLimit = document.getElementById('daily-calc-limit');
  const basePlan = document.getElementById('daily-base-plan');
  const remStrip = document.getElementById('daily-remaining-strip');
  const remLabel = document.getElementById('daily-remaining-label');
  const remAmount = document.getElementById('daily-remaining-amount');
  const progressHint = document.getElementById('daily-progress-hint');
  const percentText = document.getElementById('daily-percent-text');
  const progressFill = document.getElementById('daily-progress-fill');

  if (dateBadge) {
    dateBadge.textContent = `Сьогодні (${formatUkDate(stats.todayStr).slice(0, 5)})`;
  }
  if (spentAmount) spentAmount.textContent = `${formatMoney(stats.spentToday)} ${cur}`;
  if (spentCount) spentCount.textContent = pluralizeExpenses(stats.todayCount);
  if (calcLimit) calcLimit.textContent = `${formatMoney(stats.calculatedDailyLimit)} ${cur}`;
  if (basePlan) basePlan.textContent = `План: ${formatMoney(stats.baseDailyLimit)} ${cur}/дн.`;
  if (percentText) percentText.textContent = `${stats.dailyPercent}%`;
  if (progressFill) {
    const clampedPercent = Math.min(100, Math.max(0, stats.dailyPercent));
    progressFill.style.width = `${clampedPercent}%`;
  }

  if (remLabel && remAmount) {
    if (stats.dailyRemaining < 0) {
      remLabel.textContent = 'Перевищення за день:';
      remAmount.textContent = `-${formatMoney(Math.abs(stats.dailyRemaining))} ${cur}`;
    } else {
      remLabel.textContent = 'Залишок ліміту на день:';
      remAmount.textContent = `${formatMoney(stats.dailyRemaining)} ${cur}`;
    }
  }

  if (progressHint) {
    if (stats.calculatedDailyLimit <= 0) {
      progressHint.textContent = 'Ліміт циклу вичерпано';
    } else if (stats.dailyRemaining < 0) {
      progressHint.textContent = 'Денний ліміт перевищено';
    } else {
      progressHint.textContent = `Використано ${stats.dailyPercent}% денного ліміту`;
    }
  }

  if (!statusBadge || !remStrip || !remLabel || !remAmount || !progressFill || !progressHint) {
    return;
  }

  if (stats.dailyRemaining < 0 || stats.remainingBeforeToday <= 0) {
    statusBadge.textContent = 'Перевищення';
    statusBadge.className =
      'text-[11px] font-bold px-2.5 py-0.5 rounded-full border shrink-0 bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/70';
    remStrip.className =
      'rounded-2xl px-3.5 py-2.5 flex items-center justify-between bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70';
    remLabel.className = 'text-xs font-bold text-rose-700 dark:text-rose-300';
    remAmount.className = 'text-sm font-extrabold text-rose-700 dark:text-rose-300';
    progressFill.className = 'h-full rounded-full bg-rose-500 transition-all duration-300';
    progressHint.className = 'text-rose-600 dark:text-rose-400 font-bold';
  } else if (stats.dailyPercent >= 80) {
    statusBadge.textContent = 'Увага';
    statusBadge.className =
      'text-[11px] font-bold px-2.5 py-0.5 rounded-full border shrink-0 bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/70';
    remStrip.className =
      'rounded-2xl px-3.5 py-2.5 flex items-center justify-between bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70';
    remLabel.className = 'text-xs font-bold text-amber-700 dark:text-amber-300';
    remAmount.className = 'text-sm font-extrabold text-amber-900 dark:text-amber-200';
    progressFill.className = 'h-full rounded-full bg-amber-500 transition-all duration-300';
    progressHint.className = 'text-amber-700 dark:text-amber-400 font-semibold';
  } else {
    statusBadge.textContent = 'В межах норми';
    statusBadge.className =
      'text-[11px] font-bold px-2.5 py-0.5 rounded-full border shrink-0 bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70';
    remStrip.className =
      'rounded-2xl px-3.5 py-2.5 flex items-center justify-between bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60';
    remLabel.className = 'text-xs font-bold text-emerald-700 dark:text-emerald-300';
    remAmount.className = 'text-sm font-extrabold text-emerald-900 dark:text-emerald-200';
    progressFill.className = 'h-full rounded-full bg-emerald-500 transition-all duration-300';
    progressHint.className = 'text-slate-600 dark:text-slate-300';
  }
}

export function renderCategoriesGrid(state: AppState): void {
  const container = document.getElementById('categories-grid');
  if (!container) return;

  const list = getActiveCategories(state.categories[state.txType] || []);
  if (!list.some((c) => c.id === state.selectedCategoryId) && list.length > 0) {
    state.selectedCategoryId = list[0].id;
  }

  container.innerHTML = list
    .map((cat) => {
      const isSelected = cat.id === state.selectedCategoryId;
      const activeClasses = isSelected
        ? 'border-indigo-600 dark:border-indigo-400 bg-indigo-50/90 dark:bg-indigo-950/90 text-indigo-950 dark:text-indigo-200 ring-2 ring-indigo-500/20'
        : 'border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/80 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800';
      return `
        <button type="button" data-cat-id="${escapeHtml(cat.id)}" class="cat-item-btn flex flex-col items-center justify-center p-2.5 rounded-2xl border transition active:scale-95 ${activeClasses}">
          <span class="text-xl mb-1">${escapeHtml(cat.icon)}</span>
          <span class="text-[11px] font-bold leading-tight text-center line-clamp-1">${escapeHtml(cat.name)}</span>
        </button>
      `;
    })
    .join('');
}

export function setTransactionType(state: AppState, type: TransactionType): void {
  state.txType = type;
  const btnExp = document.getElementById('btn-type-expense');
  const btnInc = document.getElementById('btn-type-income');

  if (btnExp && btnInc) {
    if (type === 'expense') {
      btnExp.className =
        'py-2.5 rounded-xl font-bold text-sm transition-all bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 shadow-xs';
      btnInc.className =
        'py-2.5 rounded-xl font-bold text-sm transition-all text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200';
    } else {
      btnInc.className =
        'py-2.5 rounded-xl font-bold text-sm transition-all bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-xs';
      btnExp.className =
        'py-2.5 rounded-xl font-bold text-sm transition-all text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200';
    }
  }

  const list = getActiveCategories(state.categories[type] || []);
  if (list.length > 0) {
    state.selectedCategoryId = list[0].id;
  }
  renderCategoriesGrid(state);
}

export function renderCycleSummary(state: AppState): void {
  const summary = getCycleSummary(state.transactions);
  const cur = state.currency;

  const badgeEl = document.getElementById('summary-period-badge');
  const incEl = document.getElementById('card-cycle-income');
  const expEl = document.getElementById('card-cycle-expense');
  const balEl = document.getElementById('card-cycle-balance');

  if (badgeEl) {
    badgeEl.textContent = `${formatUkDate(summary.startStr).slice(0, 5)} – ${formatUkDate(
      summary.endStr
    ).slice(0, 5)}`;
  }
  if (incEl) incEl.textContent = `+${formatMoney(summary.income)} ${cur}`;
  if (expEl) expEl.textContent = `-${formatMoney(summary.expense)} ${cur}`;
  if (balEl) {
    balEl.textContent = `${summary.balance >= 0 ? '+' : ''}${formatMoney(summary.balance)} ${cur}`;
  }
}

export function applyReportPreset(state: AppState, preset: ReportPreset): void {
  state.reportPreset = preset;
  const { fromStr, toStr, label } = getReportDateRange(preset);

  const fromEl = document.getElementById('rep-from') as HTMLInputElement | null;
  const toEl = document.getElementById('rep-to') as HTMLInputElement | null;
  const labelEl = document.getElementById('report-active-label');
  if (fromEl) fromEl.value = fromStr;
  if (toEl) toEl.value = toStr;
  if (labelEl) labelEl.textContent = label;

  document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    const isAll = btn.dataset.preset === 'all';
    if (btn.dataset.preset === preset) {
      btn.className =
        'preset-btn py-2 px-2 rounded-xl text-xs font-bold bg-indigo-600 text-white shadow-xs transition' +
        (isAll ? ' col-span-2' : '');
    } else {
      btn.className =
        'preset-btn py-2 px-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition' +
        (isAll ? ' col-span-2' : '');
    }
  });

  renderReports(state);
}

export function renderReports(state: AppState): void {
  const fromVal = (document.getElementById('rep-from') as HTMLInputElement | null)?.value ?? '';
  const toVal = (document.getElementById('rep-to') as HTMLInputElement | null)?.value ?? '';
  const cur = state.currency;

  const filtered = getActiveTransactions(state.transactions).filter((tx) => {
    if (fromVal && tx.date < fromVal) return false;
    if (toVal && tx.date > toVal) return false;
    return true;
  });

  const incomeSum = filtered
    .filter((t) => t.type === 'income')
    .reduce((s, t) => s + Number(t.amount), 0);
  const expenses = filtered.filter((t) => t.type === 'expense');
  const expenseSum = expenses.reduce((s, t) => s + Number(t.amount), 0);
  const diff = incomeSum - expenseSum;

  const repInc = document.getElementById('rep-total-income');
  const repExp = document.getElementById('rep-total-expense');
  const repBal = document.getElementById('rep-total-balance');
  if (repInc) repInc.textContent = `+${formatMoney(incomeSum)} ${cur}`;
  if (repExp) repExp.textContent = `-${formatMoney(expenseSum)} ${cur}`;
  if (repBal) repBal.textContent = `${diff >= 0 ? '+' : ''}${formatMoney(diff)} ${cur}`;

  const sortedCats = groupExpensesByCategory(expenses);
  const canvas = document.getElementById('expenses-chart') as HTMLCanvasElement | null;
  const emptyBox = document.getElementById('chart-empty-state');
  const listBox = document.getElementById('report-categories-list');
  if (!canvas || !emptyBox || !listBox) return;

  if (sortedCats.length === 0) {
    canvas.classList.add('hidden');
    emptyBox.classList.remove('hidden');
    listBox.innerHTML =
      '<p class="text-xs text-slate-400 text-center py-4">За обраний період витрат не зафіксовано.</p>';
    if (chartInstance) {
      chartInstance.destroy();
      chartInstance = null;
    }
    return;
  }

  canvas.classList.remove('hidden');
  emptyBox.classList.add('hidden');

  const isDark = state.theme === 'dark';
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (chartInstance) {
      chartInstance.destroy();
    }
    chartInstance = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: sortedCats.map((c) => `${c.icon} ${c.name}`),
        datasets: [
          {
            data: sortedCats.map((c) => c.total),
            backgroundColor: sortedCats.map((c) => c.color),
            borderWidth: 2,
            borderColor: isDark ? '#1e293b' : '#ffffff',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        plugins: {
          legend: {
            position: 'right',
            labels: {
              boxWidth: 10,
              font: { family: 'Inter', size: 11, weight: 600 },
              color: isDark ? '#e2e8f0' : '#334155',
            },
          },
          tooltip: {
            callbacks: {
              label: (context) => {
                const val = Number(context.raw) || 0;
                const pct = expenseSum > 0 ? Math.round((val / expenseSum) * 100) : 0;
                return ` ${formatMoney(val)} ${cur} (${pct}%)`;
              },
            },
          },
        },
      },
    });
  }

  listBox.innerHTML = sortedCats
    .map((cat) => {
      const pct = expenseSum > 0 ? Math.round((cat.total / expenseSum) * 100) : 0;
      const isOpen = !!state.expandedCategories[cat.name];
      const safeColor = sanitizeColor(cat.color, '#6366f1');
      const itemsHtml = cat.items
        .slice()
        .sort((a, b) => b.date.localeCompare(a.date))
        .map(
          (it) => `
            <div class="flex items-center justify-between text-xs py-1.5 px-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-100 dark:border-slate-800">
              <div class="min-w-0 pr-2 truncate">
                <span class="font-semibold text-slate-700 dark:text-slate-200">${escapeHtml(it.note || cat.name)}</span>
                <span class="text-[10px] text-slate-400 ml-1.5">${escapeHtml(formatUkDate(it.date))}</span>
              </div>
              <span class="font-bold text-rose-600 dark:text-rose-400 shrink-0">-${escapeHtml(formatMoney(it.amount))} ${escapeHtml(cur)}</span>
            </div>
          `
        )
        .join('');

      return `
        <div class="rounded-2xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/60 overflow-hidden">
          <button type="button" data-expand-cat="${escapeHtml(cat.name)}" class="expand-cat-btn w-full p-3 text-left flex items-center justify-between gap-2 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-8 h-8 rounded-xl flex items-center justify-center text-base shrink-0" style="background-color: ${safeColor}25">${escapeHtml(cat.icon)}</span>
              <div class="min-w-0">
                <div class="text-xs font-bold text-slate-900 dark:text-white truncate">${escapeHtml(cat.name)}</div>
                <div class="text-[11px] text-slate-500 dark:text-slate-400">${cat.items.length} опер. • ${pct}%</div>
              </div>
            </div>
            <div class="text-right shrink-0">
              <div class="text-xs font-extrabold text-slate-900 dark:text-white">${escapeHtml(formatMoney(cat.total))} ${escapeHtml(cur)}</div>
              <div class="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold">${isOpen ? 'Згорнути ▲' : 'Деталі ▼'}</div>
            </div>
          </button>
          <div class="${isOpen ? 'block' : 'hidden'} px-3 pb-3 pt-1 space-y-1.5 border-t border-slate-200/60 dark:border-slate-700/60">
            ${itemsHtml}
          </div>
        </div>
      `;
    })
    .join('');
}

export function renderHistory(state: AppState): void {
  const searchEl = document.getElementById('history-search-input') as HTMLInputElement | null;
  const query = searchEl ? searchEl.value.trim().toLowerCase() : '';
  const clearBtn = document.getElementById('btn-clear-search');
  if (clearBtn) clearBtn.classList.toggle('hidden', query.length === 0);

  const remainingMap = buildRemainingAfterMap(state.transactions, state.monthlyLimit);
  const cur = state.currency;

  const filtered = getActiveTransactions(state.transactions)
    .filter((tx) => {
      if (state.historyFilter !== 'all' && tx.type !== state.historyFilter) return false;
      if (query) {
        const hay = `${tx.categoryName} ${tx.note || ''} ${formatUkDate(tx.date)}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
      return b.id.localeCompare(a.id);
    });

  const badgeEl = document.getElementById('history-total-badge');
  if (badgeEl) badgeEl.textContent = `${filtered.length} записів`;

  const listEl = document.getElementById('history-items-list');
  if (!listEl) return;

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="text-center py-8">
        <div class="text-3xl mb-1.5">🧾</div>
        <p class="text-xs font-semibold text-slate-500 dark:text-slate-400">Записів не знайдено</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = filtered
    .map((tx) => {
      const isExp = tx.type === 'expense';
      const hasRemBadge = isExp && Object.prototype.hasOwnProperty.call(remainingMap, tx.id);
      const remVal = hasRemBadge ? remainingMap[tx.id] : 0;

      let remBadgeHtml = '';
      if (hasRemBadge) {
        const badgeColor =
          remVal < 0
            ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
            : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-100 dark:border-indigo-800/70';
        remBadgeHtml = `
          <div class="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${badgeColor}">
            <span>Залишок ліміту після трати:</span>
            <span>${remVal < 0 ? '-' : ''}${escapeHtml(formatMoney(Math.abs(remVal)))} ${escapeHtml(cur)}</span>
          </div>
        `;
      }

      return `
        <div class="py-3 flex items-start justify-between gap-2.5">
          <div class="flex items-start gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-900 flex items-center justify-center text-lg shrink-0 mt-0.5">
              ${escapeHtml(tx.categoryIcon || '📦')}
            </div>
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-900 dark:text-white truncate">${escapeHtml(tx.categoryName)}</div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                ${escapeHtml(formatUkDate(tx.date))}${tx.note ? ' • ' + escapeHtml(tx.note) : ''}
              </div>
              ${remBadgeHtml}
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span class="text-xs sm:text-sm font-extrabold ${isExp ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}">
              ${isExp ? '-' : '+'}${escapeHtml(formatMoney(tx.amount))} ${escapeHtml(cur)}
            </span>
            <button type="button" data-del-id="${escapeHtml(tx.id)}" title="Видалити" class="del-tx-btn w-7 h-7 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60 flex items-center justify-center transition">
              ✕
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

export function renderSyncStatus(snapshot: SyncSnapshot): void {
  const headerBtn = document.getElementById('btn-cloud-sync');
  const headerIcon = document.getElementById('cloud-sync-icon');
  const headerDot = document.getElementById('cloud-sync-dot');

  const badgeEl = document.getElementById('drive-sync-badge');
  const statusTextEl = document.getElementById('drive-sync-status-text');
  const lastTimeEl = document.getElementById('drive-sync-last-time');
  const unconfiguredHint = document.getElementById('drive-unconfigured-hint');
  const btnSignIn = document.getElementById('btn-drive-signin');
  const btnSyncNow = document.getElementById('btn-drive-sync-now');
  const btnDisconnect = document.getElementById('btn-drive-disconnect');

  let title = 'Google Drive не підключено';
  let dotClass = 'bg-slate-400';
  let iconSpin = false;
  let badgeText = 'Не підключено';
  let badgeClass = 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300';
  let statusDesc = 'Увійдіть через Google, щоб синхронізувати базу у файл my-budget-db.json.';

  switch (snapshot.status) {
    case 'unconfigured':
      title = 'Google Drive Sync не налаштовано (VITE_GOOGLE_CLIENT_ID)';
      dotClass = 'bg-slate-300 dark:bg-slate-600';
      badgeText = 'Локальний режим';
      statusDesc = 'Додаток працює повністю локально.';
      break;
    case 'synced':
      title = 'Синхронізовано з Google Drive';
      dotClass = 'bg-emerald-500';
      badgeText = 'Синхронізовано';
      badgeClass = 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300';
      statusDesc = 'Локальна база та Google Drive (my-budget-db.json) синхронізовані.';
      break;
    case 'syncing':
      title = 'Синхронізація з Google Drive...';
      dotClass = 'bg-indigo-500 animate-pulse';
      iconSpin = true;
      badgeText = 'Синхронізація...';
      badgeClass = 'bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300';
      statusDesc = 'Обмін даними з Google Drive...';
      break;
    case 'dirty':
      title = 'Є несинхронізовані зміни';
      dotClass = 'bg-amber-500';
      badgeText = 'Очікує синку';
      badgeClass = 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300';
      statusDesc = 'Є локальні зміни, які буде надіслано на Drive.';
      break;
    case 'auth_required':
      title = 'Натисніть, щоб оновити сесію Google і досинхронізувати';
      dotClass = 'bg-amber-500';
      badgeText = 'Потрібен вхід';
      badgeClass = 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300';
      statusDesc = snapshot.dirty
        ? 'Сесія Google завершилась. Зміни збережено локально — натисніть для досинхронізації.'
        : 'Сесія Google завершилась. Натисніть для оновлення доступу.';
      break;
    case 'offline':
      title = 'Офлайн-режим (зміни збережено локально)';
      dotClass = 'bg-slate-400';
      badgeText = 'Офлайн';
      badgeClass = 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200';
      statusDesc = 'Немає інтернету. Усі зміни зберігаються локально і синхронізуються пізніше.';
      break;
    case 'error':
      title = snapshot.errorMessage || 'Помилка синхронізації Google Drive';
      dotClass = 'bg-rose-500';
      badgeText = 'Помилка';
      badgeClass = 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300';
      statusDesc = snapshot.errorMessage || 'Не вдалося синхронізуватися з Google Drive.';
      break;
    case 'disconnected':
    default:
      break;
  }

  if (headerBtn) headerBtn.title = title;
  if (headerDot) {
    headerDot.className = `absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2 ring-white dark:ring-slate-900 ${dotClass}`;
  }
  if (headerIcon) {
    headerIcon.classList.toggle('animate-spin', iconSpin);
  }

  if (badgeEl) {
    badgeEl.textContent = badgeText;
    badgeEl.className = `text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${badgeClass}`;
  }
  if (statusTextEl) {
    statusTextEl.textContent = statusDesc;
  }
  if (lastTimeEl) {
    if (snapshot.lastSyncedAt) {
      lastTimeEl.textContent = `Остання синхронізація: ${formatSyncTime(snapshot.lastSyncedAt)}`;
      lastTimeEl.classList.remove('hidden');
    } else {
      lastTimeEl.classList.add('hidden');
    }
  }

  if (unconfiguredHint) {
    unconfiguredHint.classList.toggle('hidden', snapshot.configured);
  }

  if (btnSignIn && btnSyncNow && btnDisconnect) {
    if (!snapshot.configured) {
      btnSignIn.classList.add('hidden');
      btnSyncNow.classList.add('hidden');
      btnDisconnect.classList.add('hidden');
    } else if (!snapshot.hasToken) {
      btnSignIn.classList.remove('hidden');
      btnSignIn.textContent = snapshot.connected
        ? '🔄 Оновити сесію Google'
        : '🔐 Увійти через Google';
      btnSyncNow.classList.add('hidden');
      btnDisconnect.classList.toggle('hidden', !snapshot.connected);
    } else {
      btnSignIn.classList.add('hidden');
      btnSyncNow.classList.remove('hidden');
      btnDisconnect.classList.remove('hidden');
    }
  }
}

export function switchTab(state: AppState, tabName: TabName): void {
  state.activeTab = tabName;
  (['add', 'reports', 'history', 'settings'] as TabName[]).forEach((name) => {
    const panel = document.getElementById(`view-${name}`);
    if (panel) panel.classList.toggle('hidden', name !== tabName);
  });

  document.querySelectorAll<HTMLButtonElement>('.nav-tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.className = active
      ? 'nav-tab-btn flex flex-col items-center justify-center py-1.5 px-1 rounded-2xl text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/80 transition-all'
      : 'nav-tab-btn flex flex-col items-center justify-center py-1.5 px-1 rounded-2xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-all';
  });

  if (tabName === 'add') {
    renderLimitCard(state);
    renderDailyControlCard(state);
  }
  if (tabName === 'reports') renderReports(state);
  if (tabName === 'history') renderHistory(state);
}

export function renderAll(state: AppState): void {
  const headerCurr = document.getElementById('header-currency-icon');
  const badgeCurr = document.getElementById('badge-currency');
  const settingsCurr = document.getElementById('settings-currency-val');
  const txCurr = document.getElementById('tx-currency-symbol');
  if (headerCurr) headerCurr.textContent = state.currency;
  if (badgeCurr) badgeCurr.textContent = state.currency;
  if (settingsCurr) settingsCurr.textContent = state.currency;
  if (txCurr) txCurr.textContent = state.currency;

  renderLimitCard(state);
  renderDailyControlCard(state);
  renderCategoriesGrid(state);
  renderCycleSummary(state);
  renderReports(state);
  renderHistory(state);
}
