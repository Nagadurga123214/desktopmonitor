export function Badge({
  children,
  variant = 'default',
  pulse = false,
  size = 'md',
  className = '',
}) {
  const variantStyles = {
    active: 'bg-good/10 text-good border border-good/25',
    idle: 'bg-warn/10 text-warn border border-warn/25',
    offline: 'bg-bad/10 text-bad border border-bad/25',
    productive: 'bg-accent/10 text-accent border border-accent/25',
    warning: 'bg-bad/10 text-bad border border-bad/25',
    warn: 'bg-warn/10 text-warn border border-warn/25',
    info: 'bg-info/10 text-info border border-info/25',
    leave: 'bg-accent2/10 text-accent2 border border-accent2/25 font-semibold',
    violet: 'bg-accent2/10 text-accent2 border border-accent2/25 font-semibold',
    neutral: 'bg-surface2 text-muted border border-line',
    default: 'bg-surface2 text-muted border border-line',
  };

  const pulseColors = {
    active: 'bg-good',
    idle: 'bg-warn',
    offline: 'bg-bad',
    warning: 'bg-bad',
    warn: 'bg-warn',
    info: 'bg-info',
    productive: 'bg-accent',
    leave: 'bg-accent2',
    violet: 'bg-accent2',
    default: 'bg-muted',
  };

  const sizeStyles = {
    sm: 'text-xs px-2.5 py-0.5',
    md: 'text-xs px-2.5 py-1 font-medium',
    lg: 'text-sm px-3.5 py-1.5 font-medium',
  };

  const chosenStyle = variantStyles[variant] || variantStyles.default;
  const dotColor = pulseColors[variant] || pulseColors.default;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-medium transition-colors ${chosenStyle} ${sizeStyles[size]} ${className}`}
    >
      {pulse && (
        <span className="relative flex h-2 w-2">
          <span
            className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${dotColor}`}
          />
          <span
            className={`relative inline-flex rounded-full h-2 w-2 ${dotColor}`}
          />
        </span>
      )}
      {children}
    </span>
  );
}

export default Badge;
