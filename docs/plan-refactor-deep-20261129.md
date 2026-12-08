# План глубокого рефакторинга Gena

_2026-11-29. Основание: замер кода ветки `main`, версия 0.2.136, рабочее дерево чистое._
_Автор плана: `ds-pro`. Ревью: `kimi-k2.7-code`. Правки по ревью внесены, расхождения разобраны в приложении._

Цель: разобрать `ChatView.vue` (10 121 строка) и плоский `src/lib` (181 файл) на слои с явными
границами импорта, одним автоматом хода и версионируемой схемой хранения — не меняя стек,
не переписывая криптоконверт и не объединяя протоколы, параллельно с фичами.

---

## 1. Диагноз

Проблемы по убыванию риска. Цифры — замер 29.11.2026.

1. **`ChatView.vue` = 10 121 строка** (script 6147, template 1480, scoped-стили ~2489 + глобальный блок).
   Внутри: отправка, очередь, черновик, pending, стрим, мысли, вложения, история, вкладки,
   клавиатура, visualViewport, privacy-панель, токены, экспорт в md, выделение в ленте.
   91 импорт, ~140 `ref/computed/reactive`. За 10 дней (19→29.11) файл вырос с ~4813 строк почти
   вдвое — предыдущий план рефакторинга (`docs/plan-refactor-20261121.md`) не выполнялся.
   Грозит: каждая правка может сломать несвязанное; UI не покрыт тестами, регрессии ловит пользователь.

2. **Несколько источников правды о «ходе в полёте»:** очередь в IndexedDB (`storage/queue.ts`),
   pending в localStorage, `busy/typing/streamingText` в компоненте, сокет в `pico-ws.ts`.
   Симптом: залипание «думает…», дубли, потерянный ответ при отмене/переключении сессии.

3. **`src/lib` — 70+ модулей в одном каталоге** (181 файл / 23 539 строк). Подкаталоги есть только
   у `privacy/`, `tokens/`, `transports/`. `turn-queue.ts`, `queue.ts`, `turns.ts`, `resume.ts`
   и `src/turn/` описывают одно и то же с разных сторон. Циклы импортов никто не измерял.

4. **Ветки по протоколу вместо таблицы возможностей.** `capabilities.ts` (28 строк) существует,
   но `agent.protocol === ...` встречается 15 раз: 2 в `ChatView.vue`, 8 в `ConnectionsView.vue`,
   3 в `BalancesView.vue`, остальное — в `gena-server.ts`/`provider-account.ts`.
   В форме настроек агента это законно, в выборе транспорта — нет: новый протокол требует правок
   в нескольких вью, а отсутствие возможности (media/resume) деградирует молча.

5. **Схема IndexedDB и бэкапа растёт полями без слоя миграций.** `storage/db.ts` (435 строк)
   держит `upgrade` целиком; `BACKUP_VERSION` живёт отдельно; теста «старый снимок открывается
   и мигрирует» нет.

6. **Гонка `loadMessages`** при быстром переключении сессий: `store.ts` — модульный синглтон
   (`agents`, `sessions`, `messages`, `activeSessionId`), загрузка без guard-а поколения.
   Потенциально — сообщения одной сессии мелькают в другой. Приватность.

7. **i18n: 9 локалей × 7 `.ts`-файлов, ~570 ключей, без типизации.** Отсутствие ключа ловит только
   `i18n.test.ts`, то есть после запуска тестов, а не при компиляции. Формат — не JSON, а
   `export const xMessages = {...}` с ручным слиянием в `index.ts`.

8. **Стили без слоя токенов:** `src/style.css` (223 строки), два `<style>` в ChatView (scoped ~2489
   + глобальный ~520 с префиксом `chat-panel__`). Тема и размеры правятся в трёх местах.

9. **Мусор и гигиена.** В git отслеживаются `server/gena-server.new` и
   `src/lib/tokens/highlight.ts.bak-review-20261128-222221`; рядом с исходниками лежат
   `*.bak-review-*` (в `.gitignore`, но не удалены). Нет маркеров TODO/FIXME — долги не помечены,
   значит их и не видно.

10. **Не определено место `analytics/` (985 строк) и фронтовых обёрток сервера**
    (`gena-server.ts` 462, `provider-account.ts` 454). Сейчас они импортируются прямо из вью.

---

## 2. Целевая архитектура

Правило зависимостей: **строго вниз, циклов нет**.

```
src/
  domain/                 # чистые типы и правила: без Vue, idb, fetch, DOM
    agent.ts              # Agent, AgentSettings
    session.ts            # Session, SessionSettings
    message.ts            # Message, Attachment, MessageKind
    protocol.ts           # Protocol + TransportCapabilities (таблица возможностей)
    privacy/              # detect, mask, mode (из lib/privacy)
    token/                # format, substitute, name-bases, labels (из lib/tokens)
    turn/                 # автомат хода: состояния и переходы (из src/turn)
    schema.ts             # SCHEMA_VERSION, BACKUP_VERSION, типы миграций
  shared/                 # утилиты без домена: time, id, sizes, errors, notices, ui-text, tooltip
  infrastructure/         # адаптеры к внешнему миру
    storage/              # db, migrations/, backup, snapshot, usage, occurrences
    transports/           # http-json, openai, pico-ws, history + facade
    server/               # gena-server, provider-account, server-access
    crypto/               # enc:v1 — НЕ трогаем
    analytics/            # GoatCounter-события
    reactivity/           # store.ts: низкоуровневые ref + CRUD, без UI
  application/            # сценарии, оркестрация, без DOM
    turn-runner.ts        # единственный владелец «хода в полёте»
    send.ts               # отправка + лимит вызовов
    export.ts             # экспорт в md
    history.ts            # фильтрация контекста
  ui/
    composables/          # useComposer, useKeyboard, useViewport, useFeedSelection, useTurn
    components/           # MessageFeed, ComposerPanel, MessageBubble, TokenSheet, ...
    views/                # ChatView (тонкий), ConnectionsView, SessionsView, TokensView
    styles/               # tokens.css, base.css
  i18n/                   # локали + типизированные ключи
```

Правила:
- `domain` не импортирует ничего из `infrastructure`, `application`, `ui` и `i18n`.
  Метки токенов передаются в domain параметрами, а не берутся из словаря.
- `application` может импортировать `domain` и `infrastructure` (сценарии знают про адаптеры).
- `infrastructure` импортирует `domain`, не импортирует `ui`/`application`.
- `ui` импортирует всё ниже, обратных импортов нет.
- `capabilities` живёт в `domain/protocol.ts` как описание протокола; фасад транспортов —
  в `infrastructure/transports/facade.ts`. Domain не тянет fetch/WebSocket.

Карта переноса `src/lib` (крупными группами):

| Сейчас | Куда |
|---|---|
| `privacy/*`, `tokens/*` | `domain/privacy`, `domain/token` |
| `transports/*` | `infrastructure/transports` |
| `store.ts`, `storage-state.ts`, `active-agent.ts` | `infrastructure/reactivity` |
| `gena-server.ts`, `provider-account.ts`, `server-access.ts`, `server-sessions.ts`, `server-settings-file.ts` | `infrastructure/server` |
| `queue.ts`, `turn-queue.ts`, `turns.ts`, `resume.ts` | `application/turn-runner` + `domain/turn` |
| `time.ts`, `id.ts`, `sizes.ts`, `errors.ts`, `notices.ts`, `ui-text.ts`, `tooltip.ts`, `press-guard.ts`, `longpress.ts` | `shared` |
| `composer.ts`, `composerLayout.ts` | `ui/composables/composer` (логика) + `shared` (чистые расчёты) |
| `session-*`, `projects.ts`, `project-scope.ts`, `agent-form.ts`, `model-fallback.ts`, `providers.ts` | `domain` + `application` по смыслу |

Каталог `src/lib` после переезда — не больше 15 мелких модулей; иначе он снова станет свалкой.

---

## 3. Этапы

Суммарно **16–18 человеко-дней**. Оценка из ревью Kimi: исходные 11 ч/д были оптимистичны
(этапы 3, 5, 7 недооценены вдвое). Работа идёт веткой `refactor/deep-20261129`, diff одного
коммита ≤ 400 строк, после каждого коммита — зелёные `vue-tsc` + `vitest`.

| # | Этап | Оценка, ч/д | Риск | Мержится параллельно с фичами |
|---|---|---|---:|---|
| 0 | Базовая линия + дизайн-токены | 0.5 | низкий | да |
| 0.5 | Уборка мусора | 0.25 | низкий | да |
| 1 | `domain/` + `shared/` | 1.0 | низкий | да |
| 2 | Протоколы и фасад транспортов | 1.5 | средний | да |
| 3 | Единый автомат хода | 2.5 | средний | с осторожностью |
| 4 | Миграции схемы и бэкапа | 1.5 | средний | да |
| 5 | Композер (4 подшага) | 4.0 | высокий | нет, заморозка ChatView |
| 6 | Типизация i18n | 1.0 | низкий | да |
| 7 | Лента и компоненты (4 подшага) | 4.0 | высокий | нет, заморозка ChatView |
| 8 | Аудит слоёв и циклов + CI | 0.5 | низкий | да |
| | **Итого** | **16.75** | | |

### Этап 0. Базовая линия (0.5 ч/д)
- `git tag refactor-baseline-20261129`.
- Зафиксировать в `docs/refactor-baseline.md`: число тестовых файлов (100) и пройденных тестов,
  время прогона, размер `dist/assets` (2.9 МБ), LOC топ-10 файлов, версию 0.2.136.
- Дополнить **существующие** `src/lib/composer.test.ts` и `src/lib/composerLayout.test.ts`
  характеризационными кейсами (gutter, перенос строк, монотонность автогроу, подпись), а не
  создавать дубли: тесты на эти функции уже есть.
- `mkdir -p src/ui/styles` → вынести CSS-переменные из `src/style.css` в `tokens.css`, подключить
  в `main.ts` перед `style.css`.
- **Критерий:** `npm run build` зелёный, визуально без изменений, baseline-файл записан.
- **Проверка:** `npx vue-tsc --noEmit && npx vitest run && npm run build`.

### Этап 0.5. Уборка мусора (0.25 ч/д)
- `git rm --cached server/gena-server.new` и удалить файл; в `.gitignore` добавить `server/*.new`.
- `git rm --cached src/lib/tokens/highlight.ts.bak-review-20261128-222221`, удалить файл.
- Удалить локальные `*.bak-review-*` старше трёх дней (они уже в `.gitignore`).
- **Критерий:** `git status` чистый, `git ls-files | grep -E 'bak|\.new$'` пусто.

### Этап 1. `domain/` + `shared/` (1.0 ч/д)
- `git mv src/turn src/domain/turn` (а не копирование — иначе два «turn»).
- `git mv src/lib/privacy src/domain/privacy`, `git mv src/lib/tokens src/domain/token`.
- `src/storage/types.ts` разделить по факту, а не «на глаз»: сначала выписать, что там чисто
  доменное (`Message`, `Agent`, `SessionSettings`), что — схема хранения (`DBSchema`,
  `BackupSnapshot`). Доменное → `domain/{agent,session,message}.ts`; `storage/types.ts` остаётся
  и реэкспортирует доменные типы. Без этого шага `storage/db.ts` и domain получат цикл.
- Метки токенов: проверить, что `domain/token` не импортирует `i18n` (проверено: не импортирует,
  `i18n/tokens.ts` — самостоятельный словарь). Метки, которые нужны domain, передаются параметром.
- **Критерий:** `vue-tsc` зелёный, тесты privacy/tokens/turn зелёные, `git log --follow` сохраняет
  историю перемещённых файлов.
- **Проверка:** `npx vue-tsc --noEmit`, `npx vitest run src/domain`, `git log --follow -3 <файл>`.

### Этап 2. Протоколы и фасад транспортов (1.5 ч/д)
- `capabilities.ts` → `domain/protocol.ts` (тип `Protocol`, `TransportCapabilities`, таблица
  `HTTP/OPENAI/PICO/...`). Никаких импортов из `infrastructure`.
- `src/lib/transports/*` → `infrastructure/transports/*`.
- `facade.ts`: единые `send/resume/cancel/stream`; неподдерживаемая операция бросает
  `NotSupportedError`, UI по `capabilities` **скрывает** кнопку, а не ловит ошибку после нажатия.
- Ветки `agent.protocol === ...` в выборе транспорта из `ChatView` убрать (их там 2). Ветки формы
  в `ConnectionsView`/`BalancesView` заменить на `protocolForm(protocol)` из domain — это описание
  полей, а не выбор транспорта.
- **Критерий:** ни одного `if/switch` по `protocol` при выборе транспорта; матричный тест
  «протокол × возможность»; media/resume у `http_json` дают `NotSupportedError` и скрытый контрол.
- **Проверка:** `npx vitest run src/infrastructure/transports`, ручная отправка в `pico_ws` и `openai`.

### Этап 3. Единый автомат хода (2.5 ч/д)
- `application/turn-runner.ts` — единственный владелец: очередь, pending, abort, resume, лимит
  вызовов. Состояния: `idle → queued → sending → streaming → settling → idle`, плюс `resuming`
  и `failed`. Переходы — только чистые функции в `domain/turn`.
- Поглотить `storage/queue.ts`, `lib/queue.ts`, `lib/turn-queue.ts`, `lib/turns.ts`, `lib/resume.ts`.
  Pending из localStorage переезжает в автомат; `busy/typing/streamingText` в вью становятся
  `computed` от состояния.
- Guard поколения в `loadMessages` (счётчик `generation`, ответ устаревшей загрузки отбрасывается) —
  закрывает гонку переключения сессий из п. 6 диагноза.
- **Критерий:** один активный ход на сессию; «отмена → resume → один ответ»; переключение A→B→A
  не смешивает сообщения.
- **Проверка:** `npx vitest run src/application src/domain/turn` на fake timers, ручной сценарий
  «свернуть вкладку на телефоне → вернуться».

### Этап 4. Миграции схемы и бэкапа (1.5 ч/д)
- `infrastructure/storage/migrations/vN.ts`, каждая — чистая `(db, tx) => Promise<void>`;
  `db.ts` только прогоняет список по `SCHEMA_VERSION`.
- `BACKUP_VERSION` и `SCHEMA_VERSION` — рядом в `domain/schema.ts`.
- Тест-фикстура: снимок v1 + миграция до текущей; расширить `upgrade.test.ts`.
- **Критерий:** новое поле = новый модуль миграции + тест; старый снимок открывается.
- **Проверка:** `npx vitest run src/infrastructure/storage`.

### Этап 5. Композер (4.0 ч/д, 4 подшага)
| Подшаг | Что | ч/д |
|---|---|---:|
| 5a | `ui/composables/useComposer.ts`: автогроу, layout, gutter, подсветка токенов | 1.0 |
| 5b | `ui/components/ComposerPanel.vue`: поле, кнопки, плашки, облачка токенов | 1.0 |
| 5c | `useKeyboard.ts` (Enter/Shift, хоткеи) + `useViewport.ts` (visualViewport, safe-area) | 0.75 |
| 5d | Интеграция в ChatView + smoke-тест `@vue/test-utils` | 1.25 |

- **Критерий:** каждый подшаг — отдельный зелёный коммит; **ChatView < 7000 строк**; на телефоне
  автогроу, выделение и плавающая клавиатура ведут себя как раньше.
- **Проверка:** `npx vue-tsc --noEmit`, `npx vitest run`, ручной прогон на iOS Safari и Android Chrome.

### Этап 6. Типизация i18n (1.0 ч/д)
- Файлы локалей — `.ts`-объекты (`export const chatMessages = {...}`), не JSON.
- `domain`-независимая типизация: `type MessageKey = keyof typeof enMessages`, каждый словарь
  объявляется как `Record<MessageKey, string>`. Тогда пропущенный ключ в `hi`/`ar` — ошибка
  компиляции, а не теста.
- `scripts/i18n-report.mjs` — только отчёт о расхождениях (лишние/недостающие ключи) для CI.
- **Критерий:** удалить ключ из `hi/chat.ts` → `vue-tsc` краснеет; CI падает.
- **Проверка:** `npx vue-tsc --noEmit`, `npx vitest run src/i18n`.

### Этап 7. Лента и компоненты (4.0 ч/д, 4 подшага)
| Подшаг | Что | ч/д |
|---|---|---:|
| 7a | `MessageFeed.vue` + `useFeedScroll` (окно 80 сообщений, скролл, «показать раньше») | 1.25 |
| 7b | `ThoughtsBlock.vue`, `AttachmentsBlock.vue` | 1.0 |
| 7c | `useFeedSelection.ts` (выделение, выбор токена, плавающее меню, clamp) | 1.0 |
| 7d | `useExport.ts` (md, мини-меню с «размышлениями») + `HistorySheet`/вкладки | 0.75 |

- `PrivacyCheckPanel.vue` (368 строк) уже существует — переиспользуем, из ChatView уходит только
  состояние и обработчики (композабл `usePrivacyPanel`).
- **Критерий:** **ChatView < 1500 строк**; выделение, скролл и экспорт без регрессий.
- **Проверка:** `npx vue-tsc --noEmit`, `npx vitest run`, ручной прогон на телефоне.

### Этап 8. Аудит слоёв и циклов (08.12.2026, выполнено)
- `npx madge --circular --extensions ts,vue src` — циклов должно быть 0.
- `scripts/check-layers.mjs`: запрет импортов `domain → ui|application|infrastructure`,
  `infrastructure → ui`.
- Добавить шаги в `.github/workflows/deploy.yml` (typecheck → test → layers → build).
- **Критерий:** CI краснеет при нарушении правила слоёв.

Как сделано:

- `check-layers.mjs` умел больше, чем использовалось: строит граф импортов `src/**`, ищет циклы
  (сильные связные компоненты, Тарьян) и запрещённые направления слоёв, сравнивает с
  `scripts/layer-baseline.json`. Не хватало только запуска — руки.
- `madge` из плана не понадобился: циклы считает сам скрипт, новых зависимостей нет.
- `.github/workflows/deploy.yml`, job `build`, после `npm ci`: «Слои и циклы импортов» →
  «Полнота переводов» (`i18n:report --strict`) → «Типы» → «Тесты» → «Сборка» (`npx vite build`
  без повторного `vue-tsc`). Порядок — от дешёвых к дорогим: слои ~0.3 с, i18n ~0.4 с,
  типы ~22 с, тесты ~158 с.
- Замер на 0.2.253: 494 файла / 876 связей, циклов 0, нарушений слоёв 24 (новых 0);
  тесты 168 файлов / 1562 passed за 158 с; i18n 868/868 во всех 9 локалях.
- `AGENTS.md`: `npm run check` (typecheck + test + i18n `--strict` + layers) назван обязательным
  перед пушем, устаревшее «73 файла / 650+ тестов» заменено фактом.
- Цена решения: новая строка интерфейса без перевода в любой из 9 локалей теперь валит деплой.
  Это осознанно — локаль молча берёт английский, и без `--strict` регрессия невидима.

---

## 4. Разбор ChatView.vue

Порядок — от листьев к корню, каждый шаг отдельный зелёный коммит. Цифры — ожидаемый объём
вынесенного кода.

| # | Что выносим | Куда | Строк | Этап |
|---|---|---|---:|---|
| 1 | Дизайн-токены, базовые стили | `ui/styles/tokens.css` | ~220 | 0 |
| 2 | Автогроу, layout, gutter, подсветка | `ui/composables/useComposer.ts` | ~300 | 5a |
| 3 | Поле, кнопки, плашки, токен-облачка | `ui/components/ComposerPanel.vue` | ~500 | 5b |
| 4 | Enter/Shift, хоткеи | `ui/composables/useKeyboard.ts` | ~120 | 5c |
| 5 | visualViewport, safe-area | `ui/composables/useViewport.ts` | ~100 | 5c |
| 6 | Отправка, очередь, resume, отмена | `application/turn-runner.ts` | ~400 | 3 |
| 7 | Стрим, typing, мысли | `ui/composables/useTurn.ts` | ~250 | 3 |
| 8 | Черновик + pending | `application/send.ts` | ~150 | 3 |
| 9 | Вложения (изображения, документы) | `ui/components/AttachmentsBlock.vue` | ~200 | 7b |
| 10 | Лента, скролл, окно 80 | `ui/components/MessageFeed.vue` | ~350 | 7a |
| 11 | Блок мыслей в сообщении | `ui/components/ThoughtsBlock.vue` | ~150 | 7b |
| 12 | Выделение в ленте, выбор токена | `ui/composables/useFeedSelection.ts` | ~150 | 7c |
| 13 | Экспорт в md + мини-меню | `application/export.ts` | ~120 | 7d |
| 14 | Privacy-панель: состояние и обработчики | `ui/composables/usePrivacyPanel.ts` | ~200 | 5d |
| 15 | История, вкладки диалога | `ui/components/HistorySheet.vue` (дополнить) | ~200 | 7d |
| 16 | Ветки по протоколу | `domain/protocol.ts` + `infrastructure/transports/facade.ts` | ~100 | 2 |

Контрольные точки по строкам ChatView:

| После этапа | ChatView, не больше |
|---|---:|
| старт | 10 121 |
| 3 (автомат хода) | 9 000 |
| 5 (композер) | 7 000 |
| 7 (лента) | 1 500 |

Итог: из ~7600 строк script+template остаётся оркестратор ~1200–1500 строк, остальное —
в `ui/` и `application/`. Стили уходят в `ui/styles` и scoped-блоки компонентов.

---

## 5. Контракты и инварианты

- **Автомат хода** (`domain/turn/machine.ts`): переходы только чистые; владелец — `turn-runner`.
  Вью читает проекцию, но не пишет статус. Инвариант: один активный ход на сессию.
- **Возможности протокола** (`domain/protocol.ts`): `{ media, stream, resume, cancel, tools, llm }`.
  Фасад проверяет до вызова, неподдерживаемое — `NotSupportedError`, контрол скрыт.
- **Схема** (`domain/schema.ts`): `SCHEMA_VERSION`, `BACKUP_VERSION`, список миграций.
  Добавление поля = новая миграция + тест открытия старого снимка.
- **Стор** (`infrastructure/reactivity/store.ts`): только ref + CRUD, без UI и без сети;
  `loadMessages(sessionId)` защищён guard-ом поколения.
- **Ошибки** (`shared/errors.ts`): единый тип с кодом и текстом; UI переводит код, а не строку.

---

## 6. Тестовая стратегия

- **До переезда** — характеризационные тесты на существующие чистые функции (`composer`,
  `composerLayout`, `privacy/detect|mask`, `tokens/format|substitute`, `turn/machine`). Тесты
  на composer и composerLayout **уже есть** — дополняем, не дублируем.
- **UI без e2e:** логика из template уходит в composables; composables тестируются в vitest +
  `fake-indexeddb`. Добавить `@vue/test-utils` (dev) и smoke-тесты `ComposerPanel`, `MessageFeed`,
  `PrivacyCheckPanel`: рендер с мок-состоянием, клики по кнопкам, скрытие неподдерживаемых контролов.
- **Компонентные тесты не заменяют ручную проверку на телефоне** — автогроу, выделение и
  visualViewport проверяются руками на iOS Safari и Android Chrome.
- **CI:** `vue-tsc --noEmit` → `vitest run` → `check-layers` → `vite build`. Покрытие
  (`vitest --coverage`) считать для `domain`, `application`, `infrastructure/storage` — цель ≥ 80%.
- **Матричный тест протоколов:** для каждой пары «протокол × возможность» — ожидаемое поведение.

---

## 7. Метрики до/после

| Метрика | До (29.11) | Цель |
|---|---:|---:|
| Крупнейший файл | `ChatView.vue` 10 121 | < 1500 |
| Второй по размеру | `ConnectionsView.vue` 1 681 | < 900 (этап 2, частично) |
| Доля кода в `views/` | 14 110 / 56 964 ≈ 25% | < 8% |
| Файлов в корне `src/lib` | 70+ | ≤ 15 |
| Циклы импортов | не измерялись | 0 |
| Ветки `protocol` при выборе транспорта | 2 в ChatView + косвенно | 0 |
| Источников «хода в полёте» | 3–4 | 1 |
| Пропущенный ключ i18n | ловит тест | ловит компилятор |
| Тестовых файлов | 100 | 115–120 (+компонентные) |
| Bundle `dist/assets` | 2.9 МБ | без роста (не цель) |

---

## 8. Риски и стоп-условия

1. **Стоп, если** характеризационные тесты не воспроизводят текущее поведение — базовая линия
   не зафиксирована, дальше идти слепо нельзя.
2. **Стоп, если** на этапе 5 регрессия автогроу/выделения не откатывается одним коммитом —
   значит, связь скрытая, нужен разбор, а не «дожать».
3. **Стоп, если** на этапе 3 теряется или дублируется ответ при переключении сессий —
   это приватность и данные, чинится сразу, до продолжения.
4. **Стоп, если** `vue-tsc` красный больше одного коммита подряд.
5. **Стоп, если** миграция ломает открытие старого снимка бэкапа.
6. **Стоп, если** параллельная фича трогает тот же участок ChatView — сначала мерж фичи.
7. **Стоп, если** ветка живёт больше 5 дней без мержа в `main` — значит, коммиты слишком крупные.
8. **Стоп, если** на этапе 1 появляется цикл `storage ↔ domain` — пересмотреть разбиение
   `storage/types.ts`, а не отключать проверку.

---

## 9. Что НЕ делаем

- Не меняем стек: Vue 3.5, Vite 6, `idb` остаются. Без Pinia/Nuxt/новых стейт-менеджеров.
- Не переписываем криптоконверт `enc:v1` (`src/crypto`, 586 строк).
- Не объединяем протоколы (`pico_ws`, `openai`, `http_json`, `model_pool`, `model_mix`) —
  только таблица возможностей и фасад поверх существующих.
- Не трогаем Go-сервер (`server/`, 3.9k строк) — только фронтовые обёртки переезжают в
  `infrastructure/server`.
- Не делаем «большой взрыв»: никаких массовых `git mv` одним коммитом.
- Не добавляем e2e (Playwright) в этом плане — только vitest + vue-tsc + ручная проверка.
- Не оптимизируем bundle и `pdf.worker` — не цель рефакторинга.
- Не меняем `marked`, `pdfjs-dist`, `yaml` и логику рендера markdown/pdf.

---

## 10. Первые три коммита

**Коммит 1 — `test(baseline): характеризационные кейсы композера + baseline-метрики`**
```bash
git switch -c refactor/deep-20261129
npx vitest run                     # зафиксировать число тестов
npx vue-tsc --noEmit && npm run build
du -sh dist/assets
# дополнить src/lib/composer.test.ts, src/lib/composerLayout.test.ts
# записать docs/refactor-baseline.md
git tag refactor-baseline-20261129
```
Критерий: тесты зелёные, baseline-файл есть, поведение не менялось.

**Коммит 2 — `chore(styles): дизайн-токены из style.css`**
```bash
mkdir -p src/ui/styles
# перенести CSS-переменные из src/style.css в src/ui/styles/tokens.css
# подключить в src/main.ts перед style.css
npx vue-tsc --noEmit && npm run build
```
Критерий: визуально без изменений, сборка зелёная.

**Коммит 3 — `chore(repo): убрать мусор из git`**
```bash
git rm --cached server/gena-server.new
git rm --cached src/lib/tokens/highlight.ts.bak-review-20261128-222221
rm -f server/gena-server.new src/lib/tokens/highlight.ts.bak-review-20261128-222221
# .gitignore: добавить server/*.new
git status --short
```
Критерий: `git ls-files | grep -E 'bak-review|\.new$'` пусто.

После этих трёх можно начинать этапы 1–2 параллельно с фичами.

---

## 11. Продуктовый поток: проекты как папки сессий (запрос Сергея, 29.11.2026)

Сейчас проект — это «контекст сообщения»: группа сессий с общим саммари, которую собирают
вручную в `ContextPicker` и передают в промпт. В истории (`HistorySheet.vue`) проектов нет —
список плоский. Нужно, чтобы проект стал **папкой сессий**: сессия создаётся внутри проекта,
история показывает папки, «Добавить» кладёт новую сессию в активный проект.

### Что уже есть (факты, чтобы не переделывать)

| Место | Что делает |
|---|---|
| `domain/session.ts` | `Project { id, name, createdAt, updatedAt, sessionIds }`, `Session.projectId?` — модель готова, оба поля |
| `lib/projects.ts` (263 строки) | `createProject`, `setProjectSessions` — правит `session.projectId` и `project.sessionIds` разом (:58–80), при удалении сессии чистит состав (:118–120), зеркалит на сервер (`client.patch(serverId, { projectId })`, :215) |
| `ChatView.vue:3243`, `ContextPicker.vue:124` | проект создаётся только как контекст: выбрал сессии → «создать проект» |
| `components/HistorySheet.vue` (544 строки) | props `sessions / agents / servers / activeId / busyIds` — о проектах не знает |
| `lib/store.ts:179` `createSession(agentId, title)` | `projectId` не принимает |
| `ChatView.vue:4300` `newSession()` | просто чистое состояние; запись сессии — при первом сообщении (`:4716`), поэтому пустая сессия в БД не появляется |

### Проблема, которую надо решить в первую очередь

**Два источника правды о составе проекта:** `project.sessionIds` и `session.projectId`. Сейчас
их синхронизирует `setProjectSessions`, и это работает, пока проект меняют только оттуда.
Как только сессия создаётся «внутри проекта» и проектов становится много, рассинхрон
(сессия с `projectId` не в `sessionIds`, или наоборот) даёт «пропавшие» диалоги.

Решение: **канон — `session.projectId`**. `Project.sessionIds` становится вычисляемым индексом
(либо удаляется полем и заменяется селектором `sessions.filter(s => s.projectId === id)`).
Порядок шагов — в П1, миграция — через `storage/upgrade.ts` с бэкапом.

### Шаги

**П1. Хранилище и модель (0.5 ч/д)**

1. `createSession(agentId, title, projectId?)` — пишет `projectId` сразу, без ожидания первого сообщения.
2. Канон `session.projectId`; `sessionIds` у `Project` перестаёт быть полем хранения (читается как selector). Если оставляем поле для сервера — только как кэш, который перезаписывается из сессий, и это явно в комментарии.
3. Миграция схемы: за один проход проставить `projectId` из `sessionIds`, версия схемы +1, старый бэкап читается.
4. Удаление сессии/проекта: сессии проекта остаются, `projectId` снимается (как сейчас), тест на «состав после удаления».
5. Тесты: 5 кейсов в `lib/projects.test.ts` + миграция в `storage/upgrade.test.ts`.

**П2. Активный проект в UI (0.5 ч/д)**

1. Состояние `activeProjectId` (persist в localStorage, не в сессии).
2. Переключатель проекта в шапке/сайдбаре: «Без проекта» + список, у каждого — счётчик сессий.
3. `newSession()` передаёт `activeProjectId` → сессия с первого сообщения в папке; пустые сессии показываем только активную (иначе плодятся «Новые диалоги»).
4. Черновик (`restoreDraft`) ключуется проектом, а не только агентом.

**П3. История как папки (0.75 ч/д)**

1. `HistorySheet` получает `projects` и `activeProjectId`; список: папки проектов (свёрнуты/развёрнуты, счётчик, «последняя активность»), ниже — «Без проекта».
2. Состояние свёрнутости persist; пустая папка — «пусто» с подсказкой «Создать сессию».
3. Поиск и фильтры (агент, сервер) работают внутри папок; при найденном совпадении папка раскрывается.
4. Пустое состояние: нет проектов — тот же плоский список, что сейчас (без миграции привычек).

**П4. Перенос и контекст (0.5 ч/д)**

1. Меню строки: «Переместить в проект…» → выбор из списка + «Убрать из проекта»; drag&drop — только десктоп, опционально.
2. `ContextPicker` берёт состав из `session.projectId`, а не из `sessionIds` (после П1 — одна строка).
3. Сервер: `patch(projectId)` при переносе, при конфликте — побеждает свежий `updatedAt`; гость без `manage` (`lib/project-scope.ts`) видит папки, но кнопок «создать/перенести/удалить» нет.

**П5. Проверки (0.25 ч/д)**

1. Unit: `projects.ts` (создание в проекте, перенос, удаление проекта), `store.test.ts` (createSession с projectId).
2. DOM: `HistorySheet` — группировка, счётчики, свёрнутость, «Без проекта», фильтр внутри папки.
3. Живая проверка: создать проект → «+» → отправить сообщение → папка в истории; перенести старую сессию; гость без прав.

**П6. UI под проекты (0.75 ч/д)** — отдельным шагом, потому что «папки» без видимого управления проектом
не работают: пользователь должен видеть, в каком проекте он находится, и менять его в один клик.

1. **Переключатель проекта** — новый `components/ProjectSwitcher.vue` в шапке чата: кнопка
   «📁 Имя проекта · 12» (иконка + имя + счётчик диалогов), по клику — меню: список проектов,
   «Без проекта», разделитель, «Новый проект…», «Управление проектами». Активный проект — галочка
   и `aria-current`. На узком экране — только иконка и первые 12 символов имени (`title` с полным).
2. **Хлебные крошки в шапке**: «Проект › Диалог» вместо голого названия диалога; тонкая полоска
   2 px цвета проекта — единственный акцент, больше цвет в шапке не использовать. Цвет — из
   ограниченной палитры 6 значений (`tokens.css`), контраст к тексту ≥ 4.5:1.
3. **`SessionTabs.vue`** (вкладки недавних диалогов, как в Cursor): точка-маркер цвета проекта
   слева от имени диалога у диалогов из проекта; кнопка «+» в полоске создаёт диалог в активном
   проекте; диалоги «Без проекта» — без маркера. Порядок вкладок и закрытые диалоги не меняем.
4. **`HistorySheet.vue` — папки**: секция-шеврон `▸ 📁 Проект · 12 · 29 ноя`, sticky-заголовок
   при прокрутке, пустая папка — «Пока пусто» + кнопка «Новый диалог в проекте». «Без проекта» —
   внизу, сворачиваемая, по умолчанию развёрнута, если в ней есть активный диалог.
5. **Контекстное меню строки** (`⋮`): Открыть · Переименовать · Переместить в проект ▸ (список
   проектов + «Без проекта») · Удалить. На мобильном — долгий тап открывает то же меню; тач-цели
   ≥ 44 px, меню не перекрывает строку и закрывается по Esc/тапу вне.
6. **`ProjectModal.vue`** (новый): создать/переименовать проект — имя (валидация 1–60 символов,
   уникальность, обрезка пробелов), цвет из 6 свотчей, описание (опционально, 200 символов),
   чекбокс «Использовать как контекст в промпте» (по умолчанию включён — текущее поведение).
   Удаление — через `ConfirmModal` с честным текстом: «12 диалогов останутся в истории, но без проекта».
7. **Состояния**: нет проектов (блок «Создать первый проект» в истории, не в каждом диалоге);
   1 проект; 30+ проектов — поиск по имени в меню переключателя, лимит 50 в выпадашке;
   длинные имена — ellipsis + `title`; проект без диалогов; диалог без проекта.
8. **Доступность и i18n**: папки — `role="tree"`/`treeitem`, `aria-expanded`, фокус-ловушка в меню,
   клавиши ↑↓ / Enter / Esc, `aria-current="true"` на активном диалоге. Все новые строки — в
   `i18n/{ru,en,es,pt,zh}/chat.ts` (4 языка проекта, не только ru/en).
9. **Границы**: только существующие токены из `src/ui/styles/tokens.css`, без новых теней,
   градиентов и «стеклянных» эффектов; отступы — текущая шкала; анимация раскрытия папки
   ≤ 160 мс, `prefers-reduced-motion` уважать.
10. **Метрика**: «новый диалог в проекте» — ≤ 2 клика от ленты; «переключить проект» — 1 клик;
    проект виден в истории без открытия меню. Проверка — живой проход по трём сценариям на
    десктопе и в мобильной ширине (390 px).

### Порядок и границы

- Делать **сразу после этапа 2**, не дожидаясь 3–8: правки локализованы (`lib/projects.ts`, `lib/store.ts`, `HistorySheet.vue`, `SessionTabs.vue`, `ChatView` — только «+» и шапка).
- П6 (UI) делать последним в потоке, после П3: папки уже есть в данных, остаётся довести вид и управление.
- Не трогать ленту и композер (этапы 5 и 7) — шапка и полоска вкладок меняются, центральная лента — нет.
- Если этап 3 (автомат хода) уже начат — П1 можно делать параллельно, он трогает только хранилище.
- Итого: П1–П6 ≈ 3.25 ч/д.

### Готово, когда

Проект создаётся из шапки и из истории и виден папкой; «Добавить/+/вкладка» внутри проекта даёт
сессию в этой папке; проект переключается в 1 клик, а хлебные крошки и маркер на вкладке показывают,
где находишься; старую сессию можно перенести и убрать через меню строки и на мобильном; у гостя
кнопок управления нет; все новые строки в 4 локалях; 948 тестов зелёные, `vue-tsc` 0 ошибок,
бандл без роста больше 8 КБ (с учётом нового компонента).

---

## Приложение. Ревью `kimi-k2.7-code`: что принято и что отклонено

Принято (исправлено в документе):

| Замечание | Что сделано |
|---|---|
| P0-1: тесты composer/composerLayout уже есть | этап 0 — «дополнить существующие», а не писать заново |
| P0-2: `capabilities` переносился в infrastructure, что ломает слои | перенесён в `domain/protocol.ts`, фасад — в infrastructure |
| P0-3: `storage/types.ts` — не только доменные типы | этап 1 требует разложить по факту, storage-типы остаются на месте |
| P0-4/5: 2 ч/д на композер и ленту нереалистичны | разбито на 4 подшага, 4 ч/д каждый |
| P1-6: не учтены `analytics/` и `store.ts` | добавлены в целевую структуру и карту переноса |
| P1-7: `gena-server.ts`/`provider-account.ts` без места | `infrastructure/server` |
| P1-9: мусор в git | этап 0.5 + коммит 3 |
| P1-11: конфликт `src/turn` и `domain/turn` | `git mv src/turn src/domain/turn` |
| P1-12: нет промежуточных метрик | контрольные точки 9000 / 7000 / 1500 |
| P2-13: каталога `src/ui` нет | `mkdir -p` в коммите 2 |
| P2-14: i18n — `.ts`, не `.json` | этап 6 переписан под `.ts`-объекты |
| P2-15: критерий «ветки protocol = 0» непроверяем | уточнён: только выбор транспорта; формы — через `protocolForm` |
| P2-16: UX при `NotSupportedError` | контракт: контрол скрыт до нажатия |

Отклонено (проверено по коду):

- **P1-10 «i18n зависит от privacy/tokens»** — неверно: `src/lib/tokens/*` и `src/lib/privacy/*`
  не импортируют `i18n`, `src/i18n/tokens.ts` — самостоятельный словарь с type-only импортами.
  Цикла при переносе не возникает; метки всё равно передаются в domain параметром.
- **P1-8 «PrivacyCheckPanel надо создавать заново»** — компонент существует (368 строк) и уже
  используется; в плане он переиспользуется, из ChatView уходит только состояние.
- **P2 «добавить madge как зависимость»** — сначала пробуем `npx`, в `package.json` не фиксируем,
  пока не решим, что аудит нужен в каждом PR.

Итог ревью: план принят с правками; оценка поднята с 11 до 16–18 ч/д.

---

## Чек-лист перед стартом

- [ ] Ветка `refactor/deep-20261129` создана от `main` (0.2.136).
- [ ] `git tag refactor-baseline-20261129` стоит.
- [ ] `docs/refactor-baseline.md` записан (тесты, бандл, LOC).
- [ ] `npm run build` и `npx vitest run` зелёные до первой правки.
- [ ] Договорено окно заморозки ChatView на этапы 5 и 7 (по 2 дня).
- [ ] Проверено, что в `main` нет незакоммиченных правок ChatView.

---

## Ход работ

### Этап 0 — подготовка (29.11.2026, выполнено)

- Ветка `refactor/deep-20261129` от 0.2.137, тег `refactor-baseline-20261129`.
- Базовая линия: `docs/refactor-baseline.md` — 100 файлов / 935 тестов (83 с), типы 18 с, сборка 13 с, `dist/assets` 2.9 МБ, `src` 329 файлов / 57 205 строк, ChatView 10 121.
- Характеризационные тесты композера: +13 кейсов (устойчивость раскладки, порядок замеров, gutter, потолок строк, Alt+Enter, IME 229, мусорный `lineHeight`, монотонность) → 948 тестов.
- Из git сняты `server/gena-server.new` и `.bak-review` файл, `server/*.new` в `.gitignore`.
- Дизайн-токены: `src/ui/styles/tokens.css` (`:root` + `[data-theme="light"]`), `style.css` 223 → 161 строка.

### Этап 1 — домен (29.11.2026, выполнено)

| Что | Куда | Коммит |
|---|---|---|
| `src/turn` | `src/domain/turn` | `1a835dd` |
| чистые модули токенов (format, insert, substitute, selection, caret-point, dialog-alias, name-bases, trigger, morph/{analyze,format,sample}) | `src/domain/token` | `8b7d70b` |
| детект и маскировка ПД (detect, mask, mode, panel, gc, autotoken, declined) | `src/domain/privacy` | `6224f07` |
| 30 типов из `storage/types.ts` | `src/domain/{agent,session,message,token-record,audit}.ts` | `8f51cf7` |

Уточнение против плана: не всё из `lib/privacy` и `lib/tokens` — домен. Внутри лежат Vue-реактивность, crypto и сеть:

- остались в `lib/privacy`: `model-scan` (сеть), `model-settings` (vue + crypto), `scan` (оркестратор), `trusted-providers` (vue);
- остались в `lib/tokens`: `registry`, `transfer`, `outgoing`, `agent-lock`, `mode-intent`, `occurrences`, `session-mode`, `session-scope`, `morph/{loader,service}`;
- `storage/types.ts` 565 → 89 строк, типы ре-экспортируются — 100+ импортёров пока не трогаем;
- попутно убран дубль `UsageRecord` (`84b7227`).

Следующий шаг: этап 2 — `capabilities.ts` (768 строк) → `domain/protocol.ts` + провайдеры в `infrastructure/ai/`.
(Этап 2 и последующие уже выполнены — актуальный статус в разделе «Сверка с main 0.2.246» ниже.)

### Продуктовый поток «проекты» — П1–П6 (29.11.2026, выполнено)

| Шаг | Что | Коммит |
|---|---|---|
| П1 | канон `projectId`, активный проект в сторе, черновики по проектам | `78e0b4a` |
| П2 | переключатель в шапке, счётчики диалогов, i18n на 9 языков | `0d2ac4f` |
| П3 | точка проекта на вкладке диалога, общий цвет по id | `f62f61d` |
| П4 | фильтр по проектам в истории, удаление с подтверждением, модалка проекта (имя, цвет, описание, контекст) | `a490ec5` |
| П5 | модалка вынесена в ленивый чанк (`ProjectModal-*.js`, 4.0 кБ) — бандл не вырос | `a490ec5` |
| П6 | меню ⋮ в строке истории: перенести в проект / переименовать / удалить | `97d6ff1` |

Метрики после П1–П6 против базовой линии (`1 133.68 кБ` raw / `347.30 кБ` gzip):
`dist/assets/index-*.js` **1 156.9 кБ raw / 353.95 кБ gzip** — рост **+23.2 кБ raw, +6.7 кБ gzip**.
`ProjectModal` вынесен в отдельный чанк (4.0 кБ), CSS модалки — 2.1 кБ. Бюджет «≤ +8 кБ» держится по gzip,
по raw превышен втрое; если понадобится — сжать через ленивую загрузку i18n-словарей или project-store.
Типы `vue-tsc` 0 ошибок, тесты 973 passed (было 935; +13 характеризационных, +13 проектов, +12 протокола).

Меню ⋮: меню закрывается по клику вне, `Escape`, прокрутке списка и закрытию листа; у нижней строки
раскрывается вверх (`is-up`) — лист истории сам является скролл-контейнером; перенос делает
`addSessionToProject` → `removeSessionFromProject` (сначала привязка, потом снятие старой).



---

## Сверка с main 0.2.246 (07.12.2026)

_План отстал от кода: блоки «выполнено» ниже этапа 1 писались по ветке 0.2.158. Здесь — реальный
статус по `main` (`93e8ed1`, версия 0.2.246). Все цифры сняты с `main`, не с рабочего дерева._

### Статус этапов

| Этап | Статус | Факт в коде (main) |
|---|---|---|
| 0 Baseline | ✅ | тег `refactor-baseline-20261129`, `docs/refactor-baseline.md` |
| 0.5 Уборка мусора | ✅ | `git ls-tree -r main \| grep 'bak-review\|\.new$'` — пусто |
| 1 domain + shared | ✅ | `src/domain/` (agent, message, session, protocol, turn, privacy, token, token-record, audit, composer, providers…); **`src/shared/`** создан (time, id, sizes, notices, popover-clamp, press-guard, tooltip, bundle-version, version-update); корень `src/lib` = **0** `.ts` (цель ≤ 15), остальное — тематические подпапки `lib/{app,agent,context,io,markdown,project,server,session,ui}` |
| 2 Protocol + фасад | ✅ | `src/domain/protocol.ts` + `src/infrastructure/transports/` (capabilities, http-json, openai, pico-ws, history, index) |
| 3 Автомат хода | ✅ | `src/application/turn-runner.ts` (219 строк), `pending-turns.ts`, `queue-store.ts`; в ChatView импортируется |
| 4 Миграции схемы | ✅ | `src/storage/migrations/` v1…v11 + `migrations.test.ts` |
| 5 Композер | ✅ | `useComposer`, `useComposerHeight`, `useKeyboard`, `useViewport`; `ComposerField/ComposerPanel/ComposerTokenBar.vue` |
| 6 i18n типизация | ✅ | `LocaleKey` из `en`; каждая локаль объявлена `as const satisfies Record<LocaleKey, string>` → пропуск ключа ловит компилятор в файле локали (`hi/index.ts`), не только тест; `scripts/i18n-report.mjs --strict` в `npm run check` |
| 7 Лента и компоненты | ⚠️ частично | `MessageFeed/ThoughtsBlock/AttachmentsBlock.vue` + `useFeedScroll/useFeedSelection/useExport` есть; **ChatView = 5240 строк** (цель < 1500) — 4 `send*`-функции ещё inline |
| 8 Аудит слоёв | ✅ | `scripts/check-layers.mjs`: 494 файла, 876 связей, **циклов 0**, нарушений слоёв 24 (новых 0 — исторический долг `lib`); **подключён в CI** (`deploy.yml`: layers → i18n `--strict` → typecheck → test → build) |

Итог: полностью закрыты этапы **0, 0.5, 1, 2, 3, 4, 5, 6** (8 из 10). Остались **7, 8** — частично.

### Метрики (main)

| Метрика | План — «до» | Цель | Факт сейчас |
|---|---:|---:|---:|
| `ChatView.vue` | 10 121 | < 1500 | **5240** (script 4015) |
| Корень `src/lib` | 181 файл (70+ в корне) | ≤ 15 | **0** `.ts` в корне |
| Циклы импортов | не измерялись | 0 | **0** |
| Слои в CI | — | ломает при нарушении | **подключено** (`deploy.yml`, до сборки) |
| `src/ui/composables` | — | — | 19 (без тестов) |
| `src/ui/components` | — | — | 12 `.vue` |

### Что осталось сделать (в порядке)

1. ~~**Этап 1 — `src/shared/`.**~~ ✅ **Выполнено** (ветка `sess/20261207-shared-layer`, коммиты
   `4fe12b0`/`652a417`/`e83bc81`): `src/shared/` создан, чистые утилиты вынесены, корень `src/lib`
   доведён до **0** файлов (тематические подпапки). `vue-tsc` 0, полный `vitest` 1548 passed,
   `check-layers` — 0 циклов, 0 новых нарушений.
2. ~~**Этап 6 — i18n.**~~ ✅ **Выполнено**: каждая локаль — `as const satisfies Record<LocaleKey, string>`;
   пропуск ключа теперь ловится компилятором в файле локали (проверено: удаление `app.name` в `hi` →
   `TS1360` в `hi/index.ts`). `i18n-report.mjs --strict` в `npm run check`; i18n-тесты 15/15, все локали 868/868.
3. **Этап 7 — ChatView < 1500.** Вынести оставшиеся 4 inline `send*` в `useChatSend`/`useChatQueue`;
   довести контрольную точку по строкам.
4. ~~**Этап 8 — CI.**~~ ✅ **Выполнено** (ветка `sess/20261208-layers-ci`): в `deploy.yml` до сборки
   идут `npm run layers` → `i18n:report --strict` → `typecheck` → `npm test`, сборка — `npx vite build`
   без повторного `vue-tsc`; `npm run check` назван обязательным перед пушем в `AGENTS.md`.
   `madge` не понадобился — циклы (Тарьян) считает сам `check-layers.mjs`, лишняя зависимость не нужна.
   Нарушений слоёв 24, все исторические (`lib`), новых 0 — baseline остаётся.
5. Прогнать `vue-tsc --noEmit` + полный `vitest run` на main, записать актуальное число тестов
   (baseline было 935) в `docs/refactor-baseline.md`.

### Грабли

- Дерево `workspace/gena` часто в **detached HEAD** (было 0.2.171 при main 0.2.246) — статус
  и правки сверять по `main`, не по рабочему дереву.
- Ветка `refactor/deep-20261129` разошлась с main (0.2.158); мержить построчно не надо — сверять по коду.
- Готовые этапы 2–5 в `main` **не переделывать**, только дожать 1/6/7/8.
