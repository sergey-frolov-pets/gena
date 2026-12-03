# Стабильность UI защищённого диалога

_2026-12-03. Ветка `cursor/privacy-ui-stability-0ac6`._

Продолжение плана `plan-privacy-dialogue-rework-20261203.md`: логика щита
уже на main; здесь — качество вёрстки и ясность кода.

## Цели

1. **Текст не прыгает** при появлении панели имени, чипов, `⟨ N ⟩`.
2. **Подсветка не смещается** относительно текста в поле и в ленте.
3. **Рефакторинг** без смены продуктовых правил (маски, outgoing, morph).

## Стабильная высота (план §1)

| Элемент | Проблема | Решение |
|---|---|---|
| `TokenNamePanel` | `min-height: 76px` меньше трёх рядов с чипами → рост при active | CSS grid на 3 ряда фиксированной высоты; чипы внутри, без роста оболочки |
| `PrivacyHitNav` | при N=0 не в DOM → сдвиг tokenbar | пустой слот той же высоты при N=0 |
| token-row | высота ряда зависит от nav | всегда 40px ряд (как кнопки на телефоне) |

## Подсветка = текст

| Риск | Решение |
|---|---|
| разные `font`/`letter-spacing` у marks и textarea | общие CSS-переменные `--composer-font-*` на оба слоя |
| `align-self: center` у textarea | top-align в token-mode |
| gutter только у textarea | `scrollbar-gutter: stable` + тот же padding у marks |
| `word-break` / `overflow-wrap` расходятся | один набор правил на marks и input |

## Рефакторинг кода

1. `PrivacyComposerChrome.vue` — TokenNamePanel + HitNav + TokenBar из ChatView.
2. `composer-marks.css` — единые правила подложки (или переменные в ComposerField).
3. Убрать мёртвый дубль `useMessageContent.markedContent` / оставить один путь.
4. `usePrivacyGuard`: вынести name/chips helpers в domain (уже частично в session-findings).

## Не трогать

- `outgoing.ts` / tokenGuard; формат БД без миграции; morph rules; recover() сокета.
