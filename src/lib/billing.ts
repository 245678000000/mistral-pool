import type { BudgetBucket, KeyBudgetInfo, MistralKeyType } from '../types';

const VIBE_WHOAMI_URL = 'https://console.mistral.ai/api/vibe/whoami';

/** 安全解析单个官方预算桶（vibe_budget 或 api_budget） */
export function parseBudgetBucket(raw: unknown): BudgetBucket | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawPct = typeof obj.usage_percentage === 'number' && Number.isFinite(obj.usage_percentage)
    ? obj.usage_percentage
    : null;
  const rawInitial = typeof obj.initial_budget === 'number' && Number.isFinite(obj.initial_budget)
    ? obj.initial_budget
    : null;

  // 若既没有百分比也没有初始预算，视为无效空对象
  if (rawPct === null && rawInitial === null) return null;

  const usagePercentage = rawPct !== null ? Math.min(100, Math.max(0, rawPct)) : 0;
  const remainingPercentage = Number(Math.max(0, 100 - usagePercentage).toFixed(2));
  const remainingBudget =
    rawInitial !== null
      ? Number(Math.max(0, rawInitial * (1 - usagePercentage / 100)).toFixed(4))
      : null;

  return {
    usagePercentage,
    remainingPercentage,
    initialBudget: rawInitial,
    remainingBudget,
    currency: typeof obj.currency === 'string' && obj.currency.trim() ? obj.currency.trim().toUpperCase() : null,
    resetAt: typeof obj.reset_at === 'string' && obj.reset_at.trim() ? obj.reset_at.trim() : null,
    paygEnabled: typeof obj.payg_enabled === 'boolean' ? obj.payg_enabled : null,
  };
}

/** 安全反序列化数据库中存储的 budget_info JSON 字符串 */
export function parseStoredBudgetInfo(raw: string | null | undefined): KeyBudgetInfo | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<KeyBudgetInfo>;
    if (!parsed || typeof parsed !== 'object') return null;
    const keyType: MistralKeyType =
      parsed.keyType === 'vibe' || parsed.keyType === 'studio' ? parsed.keyType : 'unknown';
    return {
      keyType,
      planName: typeof parsed.planName === 'string' ? parsed.planName : null,
      vibeBudget: parsed.vibeBudget ?? null,
      apiBudget: parsed.apiBudget ?? null,
      fetchedAt: typeof parsed.fetchedAt === 'number' ? parsed.fetchedAt : 0,
    };
  } catch {
    return null;
  }
}

/** 根据 Key 类型挑选其真正消耗的主预算桶（Vibe Key 对应 $300 池，Studio Key 对应 $30 池） */
export function getActiveBudgetBucket(
  info: KeyBudgetInfo | null | undefined,
): { kind: 'vibe' | 'api'; bucket: BudgetBucket } | null {
  if (!info) return null;
  if (info.keyType === 'vibe') {
    if (info.vibeBudget) return { kind: 'vibe', bucket: info.vibeBudget };
    if (info.apiBudget) return { kind: 'api', bucket: info.apiBudget };
    return null;
  }
  if (info.keyType === 'studio') {
    if (info.apiBudget) return { kind: 'api', bucket: info.apiBudget };
    if (info.vibeBudget) return { kind: 'vibe', bucket: info.vibeBudget };
    return null;
  }
  // 未知类型时优先按有值的预算展示（倾向 API 预算）
  if (info.apiBudget) return { kind: 'api', bucket: info.apiBudget };
  if (info.vibeBudget) return { kind: 'vibe', bucket: info.vibeBudget };
  return null;
}

/**
 * 并发请求 Mistral 官方预算接口（/v1/billing/budget）与 Vibe 身份接口（/api/vibe/whoami）：
 * - 自动判定该 Key 属于 Vibe Key（消耗 $300 池）还是 Studio/API Key（消耗 $30 池）
 * - 获取实时已用百分比、初始金额、剩余金额及重置日期
 * - 任一接口无权限（401/403/404）均平滑降级，绝不影响正常聊天或测活
 */
export async function fetchKeyBudgetInfo(
  apiKey: string,
  upstreamBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
): Promise<KeyBudgetInfo | null> {
  const baseUrl = upstreamBaseUrl.replace(/\/+$/, '');
  const headers = {
    authorization: `Bearer ${apiKey}`,
    accept: 'application/json',
  };

  const budgetPromise = fetchImpl(`${baseUrl}/v1/billing/budget`, { method: 'GET', headers })
    .then(async (resp) => (resp.ok ? ((await resp.json().catch(() => null)) as Record<string, unknown> | null) : null))
    .catch(() => null);

  const subPromise = fetchImpl(`${baseUrl}/v1/billing/subscription`, { method: 'GET', headers })
    .then(async (resp) => (resp.ok ? ((await resp.json().catch(() => null)) as Record<string, unknown> | null) : null))
    .catch(() => null);

  // 通过官方 Vibe whoami 精确判定是否属于 Vibe Key（返回 200 即为 Vibe Key，401/403 则为普通 Studio API Key）
  const whoamiPromise = fetchImpl(VIBE_WHOAMI_URL, { method: 'GET', headers })
    .then(async (resp) => {
      if (resp.ok) {
        const json = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
        return { isVibe: true as const, data: json };
      }
      if (resp.status === 401 || resp.status === 403) {
        return { isVibe: false as const, data: null };
      }
      return { isVibe: null, data: null };
    })
    .catch(() => ({ isVibe: null, data: null }));

  const [budgetJson, subJson, whoamiRes] = await Promise.all([budgetPromise, subPromise, whoamiPromise]);

  const vibeBudget = budgetJson ? parseBudgetBucket(budgetJson.vibe_budget) : null;
  const apiBudget = budgetJson ? parseBudgetBucket(budgetJson.api_budget) : null;

  const rawPlanType =
    whoamiRes.data && typeof whoamiRes.data.plan_type === 'string'
      ? whoamiRes.data.plan_type.trim().toLowerCase()
      : null;

  const rawPlan =
    (whoamiRes.data && typeof whoamiRes.data.plan_name === 'string' ? whoamiRes.data.plan_name.trim() : null) ??
    (subJson && typeof subJson.plan_name === 'string' ? subJson.plan_name.trim() : null) ??
    (subJson && typeof subJson.plan === 'string' ? subJson.plan.trim() : null) ??
    (subJson && typeof subJson.tier === 'string' ? subJson.tier.trim() : null);

  // 依据 Mistral 官方 AccountPlanKind (api / chat / mistral_code) 精准识别 Key 归属的扣费池：
  // - chat / mistral_code => Vibe API Key（消耗 $300 / €255 Vibe 池）
  // - api                 => 普通 Studio API Key（消耗 $30 / €25.50 API 池）
  let keyType: MistralKeyType = 'unknown';
  if (rawPlanType === 'chat' || rawPlanType === 'mistral_code') {
    keyType = 'vibe';
  } else if (rawPlanType === 'api') {
    keyType = 'studio';
  } else if (whoamiRes.isVibe === false) {
    keyType = 'studio';
  } else if (rawPlan) {
    const upperPlan = rawPlan.toUpperCase();
    if (upperPlan === 'FREE' || upperPlan === 'PAY_AS_YOU_GO' || upperPlan === 'EXPERIMENT' || upperPlan.startsWith('API')) {
      keyType = 'studio';
    } else if (
      upperPlan === 'INDIVIDUAL' ||
      upperPlan === 'PRO' ||
      upperPlan === 'TEAM' ||
      upperPlan === 'ENTERPRISE' ||
      upperPlan === 'EDUCATION'
    ) {
      keyType = 'vibe';
    }
  } else if (vibeBudget && !apiBudget) {
    keyType = 'vibe';
  }

  // 如果全部接口都没返回任何有效信息（例如自定义 Mock 环境或无预算权限），返回 null 保留原有展示
  if (keyType === 'unknown' && !vibeBudget && !apiBudget && !rawPlan) {
    return null;
  }

  return {
    keyType,
    planName: rawPlan,
    vibeBudget,
    apiBudget,
    fetchedAt: now,
  };
}
