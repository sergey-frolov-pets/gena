/**
 * Бюджет — один остаток с необязательным потолком и моментом сброса.
 *
 * У провайдера их бывает несколько: деньги на счёте, лимит ключа, лимит
 * рабочего пространства, бесплатные запросы на день. Числа хранятся числами,
 * подписи и формат — забота экрана. Нет поля в ответе — нет и бюджета.
 */

export type BudgetKind =
  | "balance"
  | "granted"
  | "key"
  | "member"
  | "workspace"
  | "freeRequests"
  | "calls"
  | "other";

export type BudgetPeriod = "daily" | "weekly" | "monthly";

export interface Budget {
  kind: BudgetKind;
  /** К чему относится: провайдер за шлюзом или модель пула. */
  label?: string;
  unit: "money" | "requests";
  /** Валюта ISO 4217; только для денег. */
  currency?: string;
  remaining: number;
  /** Потолок. Нет — это просто остаток на счёте. */
  limit?: number;
  period?: BudgetPeriod;
  /** Когда лимит обновится, мс. */
  resetsAt?: number;
  /** Источник сам считает остаток низким. */
  low?: boolean;
}

/** Модель, которую шлюз не зовёт до сброса квоты. */
export interface BlockedModel {
  model: string;
  until: number;
}

type Row = Record<string, unknown>;

function asRecord(value: unknown): Row | null {
  return typeof value === "object" && value !== null ? (value as Row) : null;
}

/** Число из числа или числовой строки. `null`, пусто и мусор — `undefined`, а не 0. */
function num(value: unknown): number | undefined {
  if (typeof value === "string" ? value.trim() === "" : typeof value !== "number") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function time(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function period(value: unknown): BudgetPeriod | undefined {
  return value === "daily" || value === "weekly" || value === "monthly" ? value : undefined;
}

/** Ближайшая полночь UTC: по ней сбрасываются дневные лимиты Gena и OpenRouter. */
export function nextUtcMidnight(now: number): number {
  const day = 24 * 60 * 60 * 1000;
  return (Math.floor(now / day) + 1) * day;
}

const OPENROUTER_SCOPES: Record<string, BudgetKind> = {
  key_limit: "key",
  api_key: "key",
  workspace_default_key: "key",
  member: "member",
  workspace_default_member: "member",
  workspace: "workspace",
};

/** Все бюджеты OpenRouter: счёт, каждый лимит расходов и бесплатные запросы. */
export function openRouterBudgets(credits: unknown, keyInfo: unknown, now: number = Date.now()): Budget[] {
  const account = asRecord(asRecord(credits)?.data) ?? asRecord(credits);
  const key = asRecord(asRecord(keyInfo)?.data) ?? asRecord(keyInfo);
  const out: Budget[] = [];

  const total = num(account?.total_credits);
  const used = num(account?.total_usage);
  if (total !== undefined && used !== undefined) {
    out.push({ kind: "balance", unit: "money", currency: "USD", remaining: total - used });
  }

  const layers = Array.isArray(key?.budgets) ? key.budgets : [];
  let keyLimitSeen = false;
  for (const item of layers) {
    const row = asRecord(item);
    const remaining = num(row?.remaining_usd);
    if (!row || remaining === undefined) continue;
    if (row.scope === "key_limit") keyLimitSeen = true;
    out.push({
      kind: OPENROUTER_SCOPES[String(row.scope)] ?? "other",
      unit: "money",
      currency: "USD",
      remaining,
      limit: num(row.limit_usd),
      period: period(row.reset_interval),
      resetsAt: time(row.resets_at),
    });
  }
  const keyLeft = num(key?.limit_remaining);
  if (!keyLimitSeen && keyLeft !== undefined) {
    out.push({
      kind: "key",
      unit: "money",
      currency: "USD",
      remaining: keyLeft,
      limit: num(key?.limit),
      period: period(key?.limit_reset),
    });
  }

  const free = asRecord(key?.free_model_daily_requests);
  const freeLeft = num(free?.remaining);
  if (freeLeft !== undefined) {
    out.push({
      kind: "freeRequests",
      unit: "requests",
      remaining: freeLeft,
      limit: num(free?.limit),
      period: "daily",
      resetsAt: nextUtcMidnight(now),
    });
  }
  return out;
}

/** DeepSeek: счёт в каждой валюте и подаренная часть, если она есть. */
export function deepSeekBudgets(payload: unknown): Budget[] {
  const infos = asRecord(payload)?.balance_infos;
  const out: Budget[] = [];
  for (const item of Array.isArray(infos) ? infos : []) {
    const row = asRecord(item);
    if (!row) continue;
    const currency = typeof row.currency === "string" && row.currency ? row.currency : "USD";
    const total = num(row.total_balance);
    const granted = num(row.granted_balance);
    if (total !== undefined) out.push({ kind: "balance", unit: "money", currency, remaining: total });
    if (granted) out.push({ kind: "granted", unit: "money", currency, remaining: granted });
  }
  return out;
}

/** Moonshot (Kimi): доступный остаток и ваучеры. Валюта зависит от площадки. */
export function moonshotBudgets(payload: unknown, currency: string): Budget[] {
  const data = asRecord(asRecord(payload)?.data);
  const out: Budget[] = [];
  const available = num(data?.available_balance);
  const voucher = num(data?.voucher_balance);
  if (available !== undefined) out.push({ kind: "balance", unit: "money", currency, remaining: available });
  if (voucher) out.push({ kind: "granted", unit: "money", currency, remaining: voucher });
  return out;
}

export interface GatewayBudgets {
  budgets: Budget[];
  blocked: BlockedModel[];
  /** Когда шлюз последний раз проверял балансы, мс. */
  updatedAt?: number;
}

/** Ответ GenaClaw на `budget.get`. */
export function gatewayBudgets(payload: unknown): GatewayBudgets {
  const root = asRecord(payload);
  const budgets: Budget[] = [];
  for (const item of Array.isArray(root?.providers) ? root.providers : []) {
    const row = asRecord(item);
    const remaining = num(row?.balance_usd);
    if (!row || typeof row.provider !== "string" || remaining === undefined) continue;
    budgets.push({
      kind: "balance",
      label: row.provider,
      unit: "money",
      currency: "USD",
      remaining,
      low: row.low === true,
    });
  }
  const blocked: BlockedModel[] = [];
  for (const item of Array.isArray(root?.blocked) ? root.blocked : []) {
    const row = asRecord(item);
    const until = num(row?.blocked_until);
    if (row && typeof row.model === "string" && until !== undefined) blocked.push({ model: row.model, until });
  }
  return { budgets, blocked, updatedAt: num(root?.updated_at) };
}

export type BudgetLevel = "ok" | "low" | "empty";

/** Доля, ниже которой остаток лимита считается низким. */
const LOW_SHARE = 0.15;

export function budgetLevel(budget: Budget): BudgetLevel {
  if (budget.remaining <= 0) return "empty";
  if (budget.low) return "low";
  if (budget.limit && budget.remaining / budget.limit < LOW_SHARE) return "low";
  return "ok";
}

/** Остаток в процентах от потолка для полосы; без потолка полосы нет. */
export function budgetPercent(budget: Budget): number | null {
  if (budget.limit === undefined || budget.limit <= 0) return null;
  return Math.round(Math.min(1, Math.max(0, budget.remaining / budget.limit)) * 100);
}
