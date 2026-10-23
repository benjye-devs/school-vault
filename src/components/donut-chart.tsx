import type { ReactNode } from 'react';

export interface DonutSlice {
  label: string;
  value: number;
  /** Any CSS colour, e.g. `var(--color-accent)`. */
  color: string;
}

/**
 * A dependency-free donut chart.
 *
 * Rendered as SVG with one dashed circle per slice, so it works in a server
 * component and stays crisp at any size.
 */
export function DonutChart({
  slices,
  centerValue,
  centerLabel,
  size = 160,
  thickness = 18,
  ariaLabel = 'Distribution chart',
}: {
  slices: DonutSlice[];
  centerValue?: ReactNode;
  centerLabel?: string;
  size?: number;
  thickness?: number;
  ariaLabel?: string;
}) {
  const total = slices.reduce((sum, slice) => sum + Math.max(slice.value, 0), 0);
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  const visible = slices.filter((slice) => slice.value > 0);

  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg
          viewBox={`0 0 ${size} ${size}`}
          width={size}
          height={size}
          role="img"
          aria-label={ariaLabel}
          className="-rotate-90"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--color-surface-2)"
            strokeWidth={thickness}
          />
          {visible.map((slice) => {
            const length = (Math.max(slice.value, 0) / total) * circumference;
            // Leave a hairline gap between slices, but never eat a tiny slice.
            const gap = visible.length > 1 ? Math.min(2.5, length / 2) : 0;
            const dash = Math.max(length - gap, 0.5);
            const circle = (
              <circle
                key={slice.label}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={slice.color}
                strokeWidth={thickness}
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={-offset}
              />
            );
            offset += length;
            return circle;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-2xl font-semibold tabular-nums text-navy">
            {centerValue ?? total}
          </span>
          {centerLabel ? (
            <span className="text-[11px] font-medium uppercase tracking-wide text-faint">
              {centerLabel}
            </span>
          ) : null}
        </div>
      </div>

      <ul className="w-full space-y-2 text-sm">
        {slices.map((slice) => {
          const percent = total > 0 ? Math.round((Math.max(slice.value, 0) / total) * 100) : 0;
          return (
            <li key={slice.label} className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: slice.color }}
                  aria-hidden="true"
                />
                <span className="truncate text-muted">{slice.label}</span>
              </span>
              <span className="shrink-0 tabular-nums font-medium text-navy">
                {slice.value}
                <span className="ml-1 text-xs font-normal text-faint">{percent}%</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
