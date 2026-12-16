import type { ToastOptions } from '../types';

let toastTimer: number | null = null;
let currentActionHandler: (() => void) | null = null;

export function hideToast(): void {
  const box = document.getElementById('toast-box');
  const actionBtn = document.getElementById('toast-action-btn');
  if (!box) return;

  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }

  box.classList.add('opacity-0', '-translate-y-2', 'pointer-events-none');
  box.classList.remove('opacity-100', 'translate-y-0', 'pointer-events-auto');

  if (actionBtn) {
    if (currentActionHandler) {
      actionBtn.removeEventListener('click', currentActionHandler);
      currentActionHandler = null;
    }
    actionBtn.classList.add('hidden');
  }
}

export function showToast(text: string, options: string | ToastOptions = '✅'): void {
  const box = document.getElementById('toast-box');
  const iconEl = document.getElementById('toast-icon');
  const textEl = document.getElementById('toast-text');
  const actionBtn = document.getElementById('toast-action-btn');
  if (!box || !iconEl || !textEl) return;

  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }

  const opts: ToastOptions = typeof options === 'string' ? { icon: options } : options;
  const icon = opts.icon ?? '✅';
  const duration = opts.duration ?? (opts.action ? 5000 : 3200);

  iconEl.textContent = icon;
  textEl.textContent = text;

  if (actionBtn) {
    if (currentActionHandler) {
      actionBtn.removeEventListener('click', currentActionHandler);
      currentActionHandler = null;
    }

    if (opts.action) {
      actionBtn.textContent = opts.action.label;
      actionBtn.classList.remove('hidden');
      const userAction = opts.action.onClick;
      currentActionHandler = () => {
        hideToast();
        userAction();
      };
      actionBtn.addEventListener('click', currentActionHandler);
      box.classList.remove('pointer-events-none');
      box.classList.add('pointer-events-auto');
    } else {
      actionBtn.classList.add('hidden');
      box.classList.add('pointer-events-none');
      box.classList.remove('pointer-events-auto');
    }
  }

  box.classList.remove('opacity-0', '-translate-y-2');
  box.classList.add('opacity-100', 'translate-y-0');

  toastTimer = window.setTimeout(() => {
    hideToast();
  }, duration);
}
