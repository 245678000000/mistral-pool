import { Activity, Gauge, Layers, Zap } from 'lucide-react';
import { formatMoney, formatTokens } from '../api';
import type { DashboardSummary } from '../types';

interface SummaryStripProps {
  summary: DashboardSummary;
}

export function SummaryStrip({ summary }: SummaryStripProps) {
  // 三级智能汇总：优先展示官方真实美元/欧元剩余预算 -> 月度剩余 Token -> 每分钟剩余 TPM
  const byCurrency = summary.budgetTotalsByCurrency ?? [];
  const useBudget = summary.keysWithBudget > 0 && (byCurrency.length > 0 || summary.totalBudgetLimit > 0);
  const useMonth = !useBudget && summary.keysWithMonthQuota > 0;
  const useMinute = !useBudget && !useMonth && summary.keysWithMinuteQuota > 0;

  const quotaTitle = useBudget
    ? '汇总官方剩余预算'
    : useMonth
      ? '汇总本月剩余 Token'
      : useMinute
        ? '汇总分钟剩余额度 (TPM)'
        : '汇总剩余额度';

  const primaryDisplay = useBudget
    ? byCurrency.length > 1
      ? byCurrency.map((b) => formatMoney(b.remaining, b.currency)).join(' + ')
      : formatMoney(summary.totalBudgetRemaining, summary.budgetCurrency)
    : useMonth
      ? formatTokens(summary.totalMonthRemaining)
      : useMinute
        ? formatTokens(summary.totalMinuteRemaining)
        : '待刷新';

  const pct = useBudget
    ? byCurrency.length > 0
      ? (() => {
          const sumRem = byCurrency.reduce((acc, b) => acc + b.remaining, 0);
          const sumLim = byCurrency.reduce((acc, b) => acc + b.limit, 0);
          return sumLim > 0 ? Math.min(100, Math.max(0, (sumRem / sumLim) * 100)) : null;
        })()
      : Math.min(100, Math.max(0, (summary.totalBudgetRemaining / summary.totalBudgetLimit) * 100))
    : useMonth && summary.totalMonthLimit > 0
      ? Math.min(100, Math.max(0, (summary.totalMonthRemaining / summary.totalMonthLimit) * 100))
      : useMinute && summary.totalMinuteLimit > 0
        ? Math.min(100, Math.max(0, (summary.totalMinuteRemaining / summary.totalMinuteLimit) * 100))
        : null;

  const subCaption = useBudget
    ? byCurrency.length > 1
      ? `已采集 ${summary.keysWithBudget}/${summary.enabledKeys} 个 · 总预算 ${byCurrency
          .map((b) => formatMoney(b.limit, b.currency))
          .join(' + ')}`
      : `已采集 ${summary.keysWithBudget}/${summary.enabledKeys} 个 · 总预算 ${formatMoney(summary.totalBudgetLimit, summary.budgetCurrency)}`
    : useMonth
      ? `已采集 ${summary.keysWithMonthQuota}/${summary.enabledKeys} 个 · 总限额 ${formatTokens(summary.totalMonthLimit)}`
      : useMinute
        ? `已采集 ${summary.keysWithMinuteQuota}/${summary.enabledKeys} 个 · 总限额 ${formatTokens(summary.totalMinuteLimit)}`
        : '点击“全部测活刷新”获取官方剩余';

  return (
    <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      {/* 可用账号 */}
      <div className="bg-white border border-[#E6E4DD] rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between text-xs text-[#6B6860] mb-2">
          <span>可用账号</span>
          <Layers className="w-4 h-4 text-[#9C978D]" />
        </div>
        <div className="flex items-baseline gap-1.5 tabular-nums">
          <span className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1B18]">
            {summary.availableKeys}
          </span>
          <span className="text-sm text-[#78746B]">/ {summary.totalKeys}</span>
        </div>
        <p className="mt-1.5 text-[11px] text-[#78746B]">
          已启用 {summary.enabledKeys} 个 · 自动容错切号
        </p>
      </div>

      {/* 汇总剩余额度（官方预算 / 月度 / 分钟自动适配） */}
      <div className="bg-white border border-[#E6E4DD] rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between text-xs text-[#6B6860] mb-2">
          <span>{quotaTitle}</span>
          <Gauge className="w-4 h-4 text-[#E05A2B]" />
        </div>
        <div className="flex items-baseline justify-between gap-2 tabular-nums">
          <span
            className={`${
              byCurrency.length > 1 ? 'text-lg sm:text-xl' : 'text-2xl sm:text-3xl'
            } font-semibold tracking-tight text-[#1C1B18] truncate`}
          >
            {primaryDisplay}
          </span>
          {pct !== null && (
            <span className="text-xs font-medium text-[#E05A2B]">{pct.toFixed(1)}%</span>
          )}
        </div>
        {pct !== null ? (
          <div className="mt-2.5">
            <div className="h-1.5 w-full bg-[#EFECE6] rounded-full overflow-hidden">
              <div
                className="h-full rounded-full bg-[#E05A2B] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="mt-1 text-[11px] text-[#78746B] tabular-nums">{subCaption}</p>
          </div>
        ) : (
          <p className="mt-1.5 text-[11px] text-[#78746B]">{subCaption}</p>
        )}
      </div>

      {/* 今日请求次数 */}
      <div className="bg-white border border-[#E6E4DD] rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between text-xs text-[#6B6860] mb-2">
          <span>今日调用</span>
          <Activity className="w-4 h-4 text-[#9C978D]" />
        </div>
        <div className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1B18] tabular-nums">
          {summary.today.requests}
        </div>
        <p className="mt-1.5 text-[11px] text-[#78746B] tabular-nums">
          历史累计 {summary.totalAllTimeRequests} 次请求
        </p>
      </div>

      {/* 今日 Token 消耗 */}
      <div className="bg-white border border-[#E6E4DD] rounded-2xl p-4 sm:p-5">
        <div className="flex items-center justify-between text-xs text-[#6B6860] mb-2">
          <span>今日 Token 消耗</span>
          <Zap className="w-4 h-4 text-[#9C978D]" />
        </div>
        <div className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1C1B18] tabular-nums">
          {formatTokens(summary.today.totalTokens)}
        </div>
        <p className="mt-1.5 text-[11px] text-[#78746B] tabular-nums">
          历史累计 {formatTokens(summary.totalAllTimeTokens)}
        </p>
      </div>
    </section>
  );
}
