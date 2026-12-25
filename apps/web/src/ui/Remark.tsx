import type { ComponentProps, MouseEvent } from 'react'
import { cx } from './index.tsx'

/** A line about the text beside it, and what one can do about that. Without a `label` there is nothing to do. */
export const Remark = ({
  label,
  run,
  className,
  children,
  ...props
}: ComponentProps<'p'> & { label?: string | false; run: (event: MouseEvent) => void }) => (
  <p {...props} className={cx('text-[0.9375rem] text-muted', className)}>
    {children}{' '}
    {label && (
      <button
        type="button"
        className="ms-1 text-accent underline-offset-4 hover:underline"
        onClick={run}
      >
        {label}
      </button>
    )}
  </p>
)
