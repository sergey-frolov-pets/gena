# Базовая линия рефакторинга

_Замер: 2026-11-29T15:59+03:00, ветка `refactor/deep-20261129` от `main` (0.2.137, `dd8142c`)._
_Тег: `refactor-baseline-20261129`._

## Прогоны

| Проверка | Команда | Результат | Время |
|---|---|---|---:|
| Типы | `npx vue-tsc --noEmit` | exit 0, ошибок нет | 18 с |
| Тесты | `npx vitest run` | 100 файлов, 935 тестов, все passed | 83 с |
| Сборка | `npx vite build` | exit 0 | 13 с |

## Размер кода

| Метрика | Значение |
|---|---:|
| Файлов в `src` (ts/vue/css) | 329 |
| Строк в `src` | 57 205 |
| Тестовых файлов | 100 |
| Строк тестов | 10 101 |

Топ-10 файлов:

| Строк | Файл |
|---:|---|
| 10 121 | `src/views/ChatView.vue` |
| 1 681 | `src/views/ConnectionsView.vue` |
| 1 103 | `src/i18n/tokens.ts` |
| 938 | `src/App.vue` |
| 916 | `src/lib/transports/pico-ws.ts` |
| 859 | `src/views/SessionsView.vue` |
| 828 | `src/views/TokensView.vue` |
| 677 | `src/components/TokenSheet.vue` |
| 672 | `src/lib/transports/pico-ws.test.ts` |
| 593 | `src/components/MessageBubble.vue` |

## Сборка

| Артефакт | Размер | gzip |
|---|---:|---:|
| `dist/assets/index-*.js` | 1 133.68 кБ | 347.30 кБ |
| `dist/assets/pdf-*.js` | 458.39 кБ | 135.58 кБ |
| `dist/assets/pdf.worker.min-*.mjs` | 1 232.30 кБ | — |
| `dist/assets/index-*.css` | 107.64 кБ | 16.74 кБ |
| `dist/assets` целиком | 2.9 МБ | — |

## Как сравнивать после этапов

```bash
npx vue-tsc --noEmit && npx vitest run
npx vite build && du -sh dist/assets
wc -l src/views/ChatView.vue
find src -type f \( -name '*.ts' -o -name '*.vue' \) -print0 | xargs -0 cat | wc -l
```

Порог регрессии: тестов не меньше 935 (допустимо больше), время прогона не больше 150 с,
размер `dist/assets` не больше 3.1 МБ.

---

## После волн В1–В3 (ветка `refactor/deep-20261129`, после merge с `main` 0.2.149)

_Замер: 2026-11-30 21:20 +03:00._

| Проверка | Было (29.11) | Стало |
|---|---|---|
| `vue-tsc --noEmit` | 0 ошибок | 0 ошибок |
| Тесты фронтенда | 100 файлов / 935 тестов | **128 файлов / 1152 теста** |
| `go vet ./...` | — | 0 замечаний |
| `go test -race ./...` | — | ok, 3.6 с |
| Покрытие сервера | 71.5 % | **73.7 %** |
| Циклы импортов | не проверялись | **0** |
| Нарушения слоёв | не проверялись | 23 в базовой линии, новых 0 |
| Переводы интерфейса | 685/709 в 7 локалях | **797/797 во всех 9** |
| Файлов `ts/vue` в `src` | 329 | 417 |
| Строк `src` | 57 205 | 68 785 |

Размер `ChatView.vue`: 10 121 → **8 380** строк (после merge main вернул часть кода,
в ветке без него было 7 583). Критерий «< 1500» не достигнут — оркестратор не разобран,
вынесены только самостоятельные блоки.

Вынесено за волны: `MessageFeed.vue`, `ComposerPanel.vue`, `ComposerField.vue`,
`ComposerTokenBar.vue`, `ThoughtsBlock.vue`, `AttachmentsBlock.vue`, а также компоузблы
`useFeedScroll` (172), `useFeedSelection` (349), `useExport` (117), `usePrivacyPanel` (384),
`useOccurrences` (223), `useDraftStorage` (60), `useComposerKeys`.

### Новые проверки в CI

| Шаг | Команда | Что ловит |
|---|---|---|
| Translations | `npm run i18n:report -- --strict` | непереведённый ключ в любой локали |
| Layers | `npm run layers` | циклы импортов и новые нарушения слоёв (базовая линия — `scripts/layer-baseline.json`) |
| Server | `go vet ./...` + `go test -race ./...` | гонки и подозрительный Go-код |

Порог регрессии обновлён: тестов не меньше **1152**, время прогона не больше 180 с,
циклов — 0, новых нарушений слоёв — 0, непереведённых ключей — 0.
