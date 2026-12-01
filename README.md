# ROE monitor — черга 3.1 → Slack

Перевіряє https://www.roe.vsei.ua/disconnections/ і шле в Slack значення черги **3.1**, коли воно змінюється.

## Розклад (київський час)
- 12:00–19:00 — раз на 60 хв;
- після 19:00, якщо сьогодні змін ще не було, — кожні 15 хв;
- після виявленої зміни — уточнююча перевірка через 60 хв (і далі раз на годину);
- після 23:00 — нічого.

GitHub запускає workflow кожні 15 хв, а `check.js` сам вирішує, чи настав час. Стан (останні значення, час перевірки) зберігається в `state.json` і комітиться в репозиторій.

## Встановлення
1. Створіть **приватний** репозиторій на GitHub і завантажте ці файли (разом із папкою `.github`).
2. Slack: https://api.slack.com/apps → Create New App → From scratch → **Incoming Webhooks** → увімкнути → **Add New Webhook to Workspace** → оберіть канал → скопіюйте URL.
3. GitHub: репозиторій → Settings → Secrets and variables → Actions → **New repository secret**: `SLACK_WEBHOOK_URL` = URL з кроку 2.
4. Settings → Actions → General → Workflow permissions → **Read and write permissions** (щоб зберігати `state.json`).
5. Actions → «ROE monitor» → **Run workflow**: перший запуск одразу надішле поточний графік у Slack.

## Локальна перевірка
```bash
npm install
npm test                     # тест парсера і розкладу
node check.js --force --dry-run   # реальний запит, без Slack
```

## Налаштування
- Інша черга: змініть `QUEUE` у `.github/workflows/roe-monitor.yml`.
- Години й інтервали: константи на початку `check.js`.

## Набори даних data.gov.ua
`datasets.js` (workflow `.github/workflows/datasets.yml`, щогодини запускає cron-job.org) перевіряє `metadata_modified` 7 наборів і пише в той самий Slack:
- 🟡 якщо набір не оновлювався 30+ год, 🔴 якщо 36+ год, ✅ коли знову оновився;
- поки проблема триває, одне нагадування на день (після 10:00);
- ⚠️ якщо API не відповідає 2 перевірки поспіль.

Стан — у `datasets-state.json`. Список наборів і пороги — на початку `datasets.js`.
```bash
node datasets.js --dry-run   # реальні запити, без Slack і без запису стану
```

## Відомі обмеження
- Cron у GitHub Actions може запізнюватись на 5–15 хв.
- Якщо сайт блокує запити з серверів GitHub або рендерить таблицю JavaScript-ом, скрипт впаде з помилкою «Не знайшов таблицю» — тоді див. лог запуску.
- У неактивних репозиторіях GitHub вимикає розклад через 60 днів; коміти `state.json` зазвичай це запобігають, але якщо прийде лист від GitHub — просто увімкніть workflow знову.
