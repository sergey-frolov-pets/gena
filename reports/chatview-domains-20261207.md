# ChatView: инвентаризация доменов (Фаза 0)

Дата: 2026-12-07 · Ветка: `sess/20261207-chatview-state` · Файл: `src/views/ChatView.vue`

## Baseline

| Метрика | Значение |
|---|---|
| Скрипт | 4016 строк (L1–4016) |
| Шаблон | **1102 строки** (L4018–5119) |
| Всего файл | 5128 строк (стили 5123–5128) |
| Топ-уровневых объявлений | 304 |
| Блоки >30 строк | 28 |
| Деструктуризация из стор/композаблов | 33 блока, **990 строк** (25% скрипта) |
| Содержательная логика (не wiring) | ~2805 строк |
| Тест-файлов в `src/` | 165 |

## Домены (по ключевым словам, верхняя оценка)

| Домен | Объявлений | Строк | Крупнейшее |
|---|---|---|---|
| project (проект, артефакты, summary, resume) | 51 | 846 | `onMarkdownClick` 57, `summarizeActiveProject` 54 |
| send (отправка, очередь, privacy) | 34 | 433 | `sendDialogToServer` 54, `send` 45 |
| composer (выделение, черновик, поле) | 29 | 426 | **`onComposerSelect` 171** |
| session (сессии, табы, теги) | 31 | 253 | `stopTurn` 26, `newSession` 17 |
| feed (лента, скролл) | 13 | 127 | `startEdit` 29 |
| history (sheet, токены, экспорт) | — | 57 | — |
| dictation / tts | — | 56 | — |
| chips (контекст, вложения) | 8 | 36 | — |
| прочее (wiring, хелперы) | 123 | 1561 | — |

## Ключевые факты для плана

1. **Четверть скрипта — деструктуризация** (`const { a, b } = useX()`), т.е. проводка, а не логика. Её не «вынести», её надо **сокращать**: домен-модуль сам должен владеть своими ref-ами, а не одалживать их в ChatView.
2. **`onComposerSelect` — 171 строка** и ~30 зависимостей: главный кандидат Фазы 2 (композер в `<ChatComposer>`).
3. **project — 846 строк**: это не «композер», но крупный связный домен → Фаза 4 (`useProjectActions` / `useArtifacts`).
4. Реальный потолок без переноса шаблонов: ~2805 строк логики. Значит цель «≤1200» достижима **только** при выносе и разметки (что разрешено), в 3–4 фазы.

## План фаз (уточнён по данным)

- **Ф1**: `useChatState` provider (ChatView) — контейнер ref-ов, без смены поведения.
- **Ф2**: `<ChatComposer>` — `onComposerSelect` + черновик + диктовка + send-стек (самый большой выигрыш: ~800–900 строк).
- **Ф3**: панели/листы (`TokenSheet`, `ContextPicker`, `HistorySheet`, `SessionTabs`).
- **Ф4**: `useProjectActions` / `useSessionActions` / `useArtifacts` (~1100 строк).

Остановка: фаза выигрывает <100 строк при зелёных проверках — не делаем, фиксируем причину.

## Проверки

`vue-tsc --noEmit`, `vitest run` (165 файлов), `node scripts/check-layers.mjs`, `verify_change.py --git`.

## Ф1–Ф2a: что сделано (20261207, ветка `sess/20261207-chatview-state`)

| Коммит | Что | Δ ChatView |
|---|---|---|
| `659c692` | провайдер состояния (`useChatState`, +2 теста) | +69 |
| `525b1ba` | разметка композера → `ChatComposer.vue` (L4661–4790) | −133 |

Проверки после 2a: `vue-tsc` 0, vitest 1552/1552 (база 936cdb3 = 1550 + 2 новых), `check-layers` новых нарушений 0.

## Ф2b: почему не одним куском

Разметка уехала целиком — все привязки резолвятся из провайдера. Логика — нет:
обработчики композера держат **чужие** состояния, поэтому перенос каждого тянет
новые члены контракта.

| Обработчик | Строки | Тянет с собой |
|---|---|---|
| `onComposerScroll` | 1026 | `syncMarksScroll` (useComposerMarks) |
| `toggleQuick` | 1585 | `quickOpen`, `agentMenuOpen` (уже в провайдере) |
| `toggleAgentMenu` | 1664 | `closeMdMenu` (меню md) |
| `guardBlur` | 1687 | `blurGuardUntil` — общий с `onPanelPress`, `onComposerBlur` |
| `openContextPicker` | 1905 | `refreshContextSources`, `projectScope`, `projectManageable` |
| `clearComposer` | 2863–2940 | images, docs, chips, draft, очередь |
| `send`/`stop` | 2651 / 3350 | очередь, privacy-гейт, сессии |
| `onComposerSelect` | 584–755 | occurrences, displayValues, fieldPick, privacy hits |

Вывод: правильный разрез — **компонент владеет своими композаблами** (`useComposerMarks`,
поле, диктовка), а не получает их функциими через провайдер. Иначе контракт растёт
быстрее, чем уходит код из ChatView.

## Ф2c (следующий срез)

1. `<ChatComposer>` инстанцирует `useComposerMarks` + поле сам; ChatView перестаёт
   провайдить `syncMarksScroll`, `marksScroll`, `marksGutter`, `fieldPick*`.
2. `send`/`stop` не двигать до Ф4: они завязаны на очередь и privacy-гейт, которые
   уходят в `useChatSend` отдельным слайсом.
3. Цель по скрипту — ≤1200 строк; сейчас файл 5072, скрипт 4089, шаблон 973 + 205 строк ChatComposer.
