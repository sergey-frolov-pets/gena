/**
 * Сверка «моя сборка == сборка на сервере».
 *
 * Между деплоем и перезагрузкой вкладка живёт на старом коде: имя
 * хешированного бандла меняется, а страница об этом не знает. Смотрим
 * свежий `index.html` (сеть, cache-busting) и сравниваем имя файла с тем,
 * что реально исполняется.
 *
 * Модуль нужен в двух местах. `main.ts` по нему решает, показывать ли плашку.
 * `App.vue` — не показывать её лишний раз: `clients.claim()` нового service
 * worker поднимает `controllerchange` уже на обновлённой странице, и это
 * заставляло пользователя «обновиться» второй раз (первый клик плашки и был
 * обновлением).
 */

export interface BundleCheckOptions {
  fetchImpl?: typeof fetch;
  doc?: Document;
  baseUrl?: string;
}

function currentDocument(): Document | null {
  return typeof document === "undefined" ? null : document;
}

/** Имя исполняемого сейчас бандла: `index-abc123.js` или пустая строка. */
export function currentBundle(doc: Document | null = currentDocument()): string {
  if (!doc) return "";
  const src =
    doc.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.src ?? "";
  return src.split("/").pop() ?? "";
}

/**
 * `true`, если на сервере лежит другая сборка.
 *
 * Сеть недоступна, ответ не ok или на странице нет модульного скрипта —
 * `false`: молча ждём следующей проверки, ложная плашка хуже отсутствия.
 */
export async function isBundleStale(options: BundleCheckOptions = {}): Promise<boolean> {
  const {
    fetchImpl = fetch,
    doc = currentDocument(),
    baseUrl = import.meta.env.BASE_URL,
  } = options;

  const mine = currentBundle(doc);
  if (!mine) return false;

  try {
    // Cache-busting параметр обязателен: обычный `./index.html` перехватывает
    // service worker и отдаёт из Cache API (stale-while-revalidate), а
    // `no-store` на Cache API не действует. Уникальный адрес гарантирует
    // сеть; sw.js такие запросы не перехватывает (см. ветку bundle-check).
    const url = `${baseUrl}index.html?bundle-check=${Date.now()}`;
    const res = await fetchImpl(url, { cache: "no-store" });

    if (!res.ok) return false;
    const html = await res.text();
    const fresh = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html)?.[1] ?? "";
    return Boolean(fresh) && fresh !== mine;
  } catch {
    return false;
  }
}
