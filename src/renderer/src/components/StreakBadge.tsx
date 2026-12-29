import React from 'react'

interface StreakBadgeProps {
  days: number
  bestDays?: number
  labelPrefix?: string
  compact?: boolean
  className?: string
}

/**
 * Custom Soundlex neon flame/soundwave streak badge.
 * Tiers:
 *   1-6 days   -> warm amber/orange
 *   7-29 days  -> violet/fuchsia neon
 *   30+ days   -> legendary cyan/emerald neon
 */
export function SoundlexStreakBadge({
  days,
  bestDays,
  labelPrefix = 'Серия',
  compact = false,
  className = ''
}: StreakBadgeProps): React.JSX.Element | null {
  if (!days || days <= 0) return null

  const tier =
    days >= 30
      ? {
          bg: 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.28)]',
          gradStart: '#22d3ee',
          gradEnd: '#34d399'
        }
      : days >= 7
        ? {
            bg: 'bg-fuchsia-500/15 border-fuchsia-400/40 text-fuchsia-200 shadow-[0_0_12px_rgba(217,70,239,0.26)]',
            gradStart: '#a78bfa',
            gradEnd: '#f472b6'
          }
        : {
            bg: 'bg-amber-500/15 border-amber-400/40 text-amber-200 shadow-[0_0_10px_rgba(251,146,60,0.22)]',
            gradStart: '#fb923c',
            gradEnd: '#facc15'
          }

  const gid = `sxFlame_${days >= 30 ? 'c' : days >= 7 ? 'v' : 'a'}`
  const titleText = bestDays
    ? `${labelPrefix}: ${days} дн. подряд • Рекорд: ${bestDays} дн.`
    : `${labelPrefix}: ${days} дн. подряд`

  return (
    <span
      title={titleText}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border font-semibold tabular-nums ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'
      } ${tier.bg} ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'}
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gid} x1="4" y1="22" x2="20" y2="2" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={tier.gradStart} />
            <stop offset="100%" stopColor={tier.gradEnd} />
          </linearGradient>
        </defs>
        <path
          d="M12.5 2C12.5 2 18 6.8 18 12.2C18 16.5 15.1 20 12 20C8.9 20 6 16.5 6 12.2C6 9.8 7.1 7.6 8.6 5.9C8.5 7.7 9.3 9 10.4 9.6C10.1 6.7 12.5 2 12.5 2Z"
          fill={`url(#${gid})`}
        />
        <rect x="10.2" y="12.2" width="1.5" height="4.8" rx="0.75" fill="#09090b" fillOpacity="0.55" />
        <rect x="12.6" y="10.8" width="1.5" height="6.2" rx="0.75" fill="#09090b" fillOpacity="0.55" />
      </svg>
      <span>{compact ? days : `${days} дн.`}</span>
    </span>
  )
}
