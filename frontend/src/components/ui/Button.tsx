import type { ComponentProps } from 'react';

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ComponentProps<'button'> & {
  variant?: 'primary' | 'outline';
}) {
  const colors =
    variant === 'primary'
      ? 'bg-terracotta text-white enabled:hover:bg-[#922c16] disabled:opacity-60'
      : 'border border-[#d3aa80] hover:bg-[#f8ecda]';
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors sm:gap-2 sm:px-4 ${colors} ${className}`}
      {...props}
    />
  );
}
