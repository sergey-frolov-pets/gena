# AGENTS.md — gena

Серверлесс SPA-чат (Vue 3 + Vite + TS) к локальным LLM-агентам и PicoClaw. Прод —
GitHub Pages, домен `https://gena-ai.space/`. Репозиторий: `sergey-frolov-pets/gena`.

## Команды

```bash
npm run typecheck     # vue-tsc --noEmit
npm test              # vitest run (168 файлов / 1562 теста, ~2.5 мин)
npm run build         # typecheck + vite build
npm run layers        # слои и циклы импортов; известные нарушения — scripts/layer-baseline.json
npm run i18n:report   # отчёт по полноте локалей
npm run check         # всё разом: typecheck + test + i18n --strict + layers
```

Перед пушем: `npm run check` — это же гоняет CI до сборки. `npm run build`
проверяет только типы: тесты, циклы импортов и полнота переводов в него не входят,
поэтому зелёная сборка их не заменяет. Версию бампает CI после деплоя,
локально `build:release` не нужен.

## Структура

- `src/domain/` — типы и чистая логика (протокол, сессии, токены), без DOM.
- `src/application/` — сервисы/сценарии поверх domain.
- `src/infrastructure/` — транспорты (`pico-ws.ts`, HTTP-провайдеры), хранилище.
- `src/ui/` — компоненты и composables (`components/`, `composables/`).
- `src/storage/` — IndexedDB (схема с версиями, миграции).
- `src/lib/` — утилиты + их тесты рядом (`*.test.ts`).
- `src/i18n/` — 9 локалей (ru/en + ar/de/es/hi/ja/pt/zh).
- `server/` — Go-сервис `gena-server` (агенты на сервере, SSE, коды доступа).
- `docs/` — планы и разборы по темам (`plan-*.md`, `stability-*.md`).
- `scripts/` — служебные node-скрипты (bump-version, i18n-report, gen-morph).

## Деплой

- Пуш в `main` → `deploy.yml`: `npm ci` → build → `cp dist/index.html dist/404.html`
  → upload-pages-artifact → deploy-pages. Pages настроен на `build_type: workflow`.
- `ci.yml` — typecheck + test + build на все ветки.
- Релизный воркфлоу бампает версию в `main` после деплоя, поэтому первый пуш часто
  отклоняется: `git fetch origin main` → мерж → пуш.
- Если голова пуша — bump-коммит с `[skip ci]`, GitHub не запускает ни CI, ни Deploy.
  Лечится пустым коммитом: `git commit --allow-empty -m "ci: пересборка Pages"`.
- `/srv/gena` сайт не публикует (DNS → GitHub Pages), это только резерв.
- Статус CI: `curl https://api.github.com/repos/sergey-frolov-pets/gena/actions/runs?per_page=3`.

## Жёсткие правила

- **UI — только с явного «да» Сергея.** Любая правка интерфейса (кнопки, плашки,
  расположение) — после подтверждения конкретного макета; «опция А» согласием не считается.
- **Секреты не покидают устройство.** Агент и модель видят только `⟦имя⟧`. Единственная
  точка отправки — `src/lib/tokens/outgoing.ts` (`forAgent`, `historyForAgent`);
  `sendToAgent` повторяет подстановку сам (`sealRequest`), файлы — `safe-document.ts`;
  возвращать `restoreValues()` в путь отправки нельзя (утечка 0.1.65). Нет справочника
  или есть нерасшифрованные записи — отправка блокируется (`chat.tokenGuard`).
  Формат записей БД менять только с миграцией; строки UI — сразу во все 9 локалей.

## Не ломать

- **Токены/маски** — единый термин «маска»; автоскрытие создаёт настоящие маски
  с сохранённым значением. Формат записей и версии БД менять только с миграцией.
- **Морфология** — правила движка в `src/lib/tokens/morph/` (имя собственное не первым
  словом и после предлога не склоняются; вн. падеж = им. для неодуш. муж.; `variants`
  важнее словаря; добавляются написания без «ё»). Ассет `public/morph/ru-morph-v1.json`
  пересобирается `scripts/gen-morph.py`, проверяется `scripts/check-morph.mjs`.
- **Восстановление сокета** — `LinkRecovery` в `transports/pico-recovery.ts`: 6 попыток, паузы
  0.5→15 с, `turn.resume` с момента отправки реплики (`listen` — с запасом 60 с); флаг `linkUp`
  в `pico-turn.ts` отделяет свой `close`.
- **Формат кадров Pico** — `transports/pico-frames.ts`; примеры в `src/test/fixtures/pico/`
  записаны с кода GenaClaw, сверка: `node scripts/pico-fixtures.mjs <папка GenaClaw> --check`.
- **Композер** — Enter = перенос строки, Ctrl/⌘+Enter = отправка (`type="button"`); JSON на 11k записей нельзя импортировать в TS-тест — проверять node-скриптом.

## Сервер

- `server/` — Go, служба `gena-server`, бинарник `/opt/gena-server/gena-server`,
  состав агентов — `/etc/gena-server/agents.json` (0640 gena:gena).
- Срок доступа: `-access-until` / `GENA_ACCESS_UNTIL` в `/etc/systemd/system/gena-server.service`
  → `systemctl daemon-reload && systemctl restart gena-server`.
- Домены: `api.gena-ai.space` → 127.0.0.1:8787, `stats.gena-ai.space` (GoatCounter + `/pico/ws`),
  `files.gena-ai.space` (share-server).

## Git

- Одна тема = одна ветка = один worktree (`/root/work/gena-*`); в чужом дереве не править.
- Коммит только по путям (`git add <пути>`); `git add -A` / `commit -a` запрещены.
- Safety guard режет прямые `git push`/`git checkout` — обёртывать в `tmp/*.sh`.
- Ветки `cursor/*` и старые фичи почти всегда отстают: при конфликте сначала искать ту же
  функциональность в `main`, брать `--ours`, из ветки — только то, чего в main нет.
