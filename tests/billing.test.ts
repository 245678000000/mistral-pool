import { describe, expect, it } from 'vitest';
import {
  fetchKeyBudgetInfo,
  getActiveBudgetBucket,
  parseBudgetBucket,
  parseStoredBudgetInfo,
} from '../src/lib/billing';

describe('Mistral 官方预算采集与解析（billing.ts）', () => {
  it('能正确解析预算桶并计算出剩余金额与剩余百分比', () => {
    const bucket = parseBudgetBucket({
      usage_percentage: 15.5,
      initial_budget: 300,
      currency: 'usd',
      reset_at: '2027-01-01T00:00:00Z',
      payg_enabled: false,
    });

    expect(bucket).toEqual({
      usagePercentage: 15.5,
      remainingPercentage: 84.5,
      initialBudget: 300,
      remainingBudget: 253.5,
      currency: 'USD',
      resetAt: '2027-01-01T00:00:00Z',
      paygEnabled: false,
    });
  });

  it('能自动识别 Vibe Key（消耗 $300 池）与 Studio Key（消耗 $30 池）并匹配主预算桶', async () => {
    const mockVibeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/api/vibe/whoami')) {
        return new Response(JSON.stringify({ plan_name: 'INDIVIDUAL', plan_type: 'chat' }), { status: 200 });
      }
      if (url.includes('/v1/billing/budget')) {
        return new Response(
          JSON.stringify({
            api_budget: { usage_percentage: 10, initial_budget: 30, currency: 'USD', reset_at: '2027-01-01T00:00:00Z', payg_enabled: false },
            vibe_budget: { usage_percentage: 2, initial_budget: 300, currency: 'USD', reset_at: '2027-01-01T00:00:00Z', payg_enabled: false },
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    };

    const vibeInfo = await fetchKeyBudgetInfo('vibe-key-1', 'https://api.mistral.ai', mockVibeFetch, 1000);
    expect(vibeInfo?.keyType).toBe('vibe');
    expect(vibeInfo?.planName).toBe('INDIVIDUAL');
    expect(getActiveBudgetBucket(vibeInfo)?.kind).toBe('vibe');
    expect(getActiveBudgetBucket(vibeInfo)?.bucket.remainingBudget).toBe(294);

    // 模拟真实线上场景：普通 Studio API Key 调 whoami 也返回 200，但 plan_type 为 "api"（plan_name 为 FREE / PAY_AS_YOU_GO）
    const mockStudioFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/api/vibe/whoami')) {
        return new Response(JSON.stringify({ plan_name: 'PAY_AS_YOU_GO', plan_type: 'api' }), { status: 200 });
      }
      if (url.includes('/v1/billing/budget')) {
        return new Response(
          JSON.stringify({
            api_budget: { usage_percentage: 25, initial_budget: 30, currency: 'USD', reset_at: '2027-01-01T00:00:00Z', payg_enabled: false },
            vibe_budget: { usage_percentage: 0, initial_budget: 300, currency: 'USD', reset_at: '2027-01-01T00:00:00Z', payg_enabled: false },
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    };

    const studioInfo = await fetchKeyBudgetInfo('studio-key-1', 'https://api.mistral.ai', mockStudioFetch, 2000);
    expect(studioInfo?.keyType).toBe('studio');
    expect(getActiveBudgetBucket(studioInfo)?.kind).toBe('api');
    expect(getActiveBudgetBucket(studioInfo)?.bucket.remainingBudget).toBe(22.5);
  });

  it('无预算权限或网络失败时安全返回 null，不抛出异常', async () => {
    const failFetch: typeof fetch = async () => new Response('Forbidden', { status: 403 });
    const info = await fetchKeyBudgetInfo('no-perm', 'https://api.mistral.ai', failFetch);
    // whoami 403 仅识别出 studio，不崩溃
    expect(info?.keyType).toBe('studio');
    expect(info?.vibeBudget).toBeNull();
    expect(info?.apiBudget).toBeNull();
    expect(parseStoredBudgetInfo('invalid-json')).toBeNull();
  });
});
