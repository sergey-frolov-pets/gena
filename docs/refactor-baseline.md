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
