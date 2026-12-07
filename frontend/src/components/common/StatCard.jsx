import { TrendingUp, TrendingDown, Minus } from 'lucide-react';

export function StatCard({
  title,
  value,
  subvalue,
  change,
  trend = 'up',
  period,
  icon: Icon,
  badgeText,
}) {
  return (
    <div className="card kpi-tile">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="space-y-1 min-w-0">
          <p className="eyebrow truncate">{title}</p>
          <div className="flex items-baseline gap-2 flex-wrap">
            <h3 className="kpi-value">{value}</h3>
            {subvalue && (
              <span className="text-xs text-muted font-medium">{subvalue}</span>
            )}
          </div>
        </div>
        {Icon && (
          <div className="p-2.5 rounded-xl bg-accent/10 border border-accent/15 text-accent shrink-0">
            <Icon className="w-5 h-5" strokeWidth={1.8} />
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between text-xs border-t border-dashed border-line pt-2.5">
        {change && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium text-xs border ${
                trend === 'up'
                  ? 'text-good bg-good/10 border-good/25'
                  : trend === 'down'
                  ? 'text-warn bg-warn/10 border-warn/25'
                  : 'text-muted bg-surface2 border-line'
              }`}
            >
              {trend === 'up' && <TrendingUp className="w-3 h-3" strokeWidth={1.8} />}
              {trend === 'down' && <TrendingDown className="w-3 h-3" strokeWidth={1.8} />}
              {trend === 'neutral' && <Minus className="w-3 h-3" strokeWidth={1.8} />}
              {change}
            </span>
            {period && <span className="text-muted text-[11px]">{period}</span>}
          </div>
        )}
        {badgeText && <span className="chip text-[11px]">{badgeText}</span>}
      </div>
    </div>
  );
}

export default StatCard;
