export interface AlternateLocaleBadgeProps {
  label: string | null | undefined;
  size?: 'sm' | 'md';
  className?: string;
}

const BASE_CLASSES =
  'font-mono font-bold uppercase tracking-[0.18em] text-gold border border-gold/35 bg-gold/10 shrink-0';

const SIZE_CLASSES: Record<'sm' | 'md', string> = {
  sm: 'text-[10px] sm:text-[11px] px-2.5 py-1',
  md: 'text-xs px-3.5 py-1.5',
};

export function AlternateLocaleBadge({
  label,
  size = 'sm',
  className,
}: AlternateLocaleBadgeProps) {
  if (!label) return null;

  const classes = `${BASE_CLASSES} ${SIZE_CLASSES[size]}`;

  return (
    <span className={className ? `${classes} ${className}` : classes}>
      {label}
    </span>
  );
}

export default AlternateLocaleBadge;
