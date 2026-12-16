# Мій Бюджет — Особисті фінанси (PWA)

Веб-додаток для обліку особистих доходів і витрат із контролем циклу ліміту **15–14 числа включно**, аналітикою Chart.js, роботою офлайн (PWA) та фоновою синхронізацією бази у файл `my-budget-db.json` на **Google Drive**.

## Основні можливості

- **Ліміт на період 15–14:** залишок ліміту, денний орієнтир, залишок днів, прогрес-бар (зелений / жовтий ≥80% / червоний при перевищенні).
- **Швидкий облік:** витрати та доходи, кастомні категорії з емодзі, зведення за активний цикл 15–14.
- **Звіти та історія:** пресети періодів, кільцева діаграма Chart.js, деталізація по категоріях, пошук, фільтри, бейдж залишку ліміту після кожної витрати, скасування видалення (Undo).
- **100% офлайн PWA:** локально зібрані Tailwind CSS v4, шрифт Inter та Chart.js, автоматичний Service Worker (`vite-plugin-pwa`).
- **Синхронізація Google Drive (опціонально):** OAuth 2.0 (Google Identity Services) без бекенду, детерміноване злиття змін (`updatedAt` + tombstone `deletedAt`), повна робота офлайн.
- **Резервні копії:** JSON експорт/імпорт, CSV/TSV для Google Таблиць із дедуплікацією при імпорті, опціональний Apps Script.

---

## Локальний запуск

```bash
npm install
```

За бажанням увімкнути синхронізацію з Google Drive створіть `.env` на основі `.env.example`:

```env
VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
```

> Якщо `VITE_GOOGLE_CLIENT_ID` не задано, додаток працює повністю локально без помилок.

Команди:

```bash
npm run dev       # Локальний сервер розробки
npm run build     # Перевірка TypeScript та збірка у dist/
npm run preview   # Перегляд зібраного PWA
```

---

## Налаштування Google Cloud Console (для Google Drive Sync)

1. Створіть або відкрийте проєкт у [Google Cloud Console](https://console.cloud.google.com/).
2. Увімкніть **Google Drive API** (`APIs & Services → Library`).
3. Налаштуйте **OAuth consent screen** (External, додайте скоуп `https://www.googleapis.com/auth/drive.file`, за потреби додайте свій email у Test users).
4. Створіть **OAuth 2.0 Client ID** типу **Web application** (`APIs & Services → Credentials`).
5. У полі **Authorized JavaScript origins** додайте:
   - `http://localhost:5173` (для `npm run dev`)
   - `http://localhost:4173` (для `npm run preview`)
   - `https://<username>.github.io` (для GitHub Pages)
6. Скопіюйте Client ID у `.env` (локально) або у змінні GitHub Actions.

---

## Деплой на GitHub Pages

1. У репозиторії GitHub перейдіть у **Settings → Pages** і виберіть **Source: GitHub Actions**.
2. За потреби увімкніть Google Drive Sync: перейдіть у **Settings → Secrets and variables → Actions → Variables** та створіть змінну `VITE_GOOGLE_CLIENT_ID` зі значенням вашого Client ID.
3. Відправте код у гілку `main` — workflow `.github/workflows/deploy.yml` автоматично збере проєкт і опублікує `dist/` на GitHub Pages.
