export function Button({
  children,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  iconPosition = 'left',
  className = '',
  disabled = false,
  onClick,
  type = 'button',
  ...props
}) {
  const baseStyles =
    'inline-flex items-center justify-center font-medium rounded-full transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed select-none focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-bg';

  const variants = {
    primary:
      'bg-accent hover:opacity-90 active:scale-[0.98] text-on-accent font-semibold shadow-md',
    secondary:
      'bg-surface2 hover:bg-white/10 text-ink border border-line active:scale-[0.98]',
    outline:
      'bg-transparent hover:bg-surface2 text-ink border border-line active:scale-[0.98]',
    ghost:
      'bg-transparent hover:bg-white/5 text-muted hover:text-ink active:scale-[0.98]',
    danger:
      'bg-bad/20 hover:bg-bad/30 text-bad border border-bad/30 active:scale-[0.98]',
  };

  const sizes = {
    sm: 'text-xs px-3 py-1.5 gap-1.5',
    md: 'text-sm px-4 py-2 gap-2',
    lg: 'text-base px-6 py-2.5 gap-2.5',
  };

  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`${baseStyles} ${variants[variant] || variants.primary} ${sizes[size] || sizes.md} ${className}`}
      {...props}
    >
      {Icon && iconPosition === 'left' && <Icon className="w-4 h-4 shrink-0" strokeWidth={1.8} />}
      {children}
      {Icon && iconPosition === 'right' && <Icon className="w-4 h-4 shrink-0" strokeWidth={1.8} />}
    </button>
  );
}

export default Button;
