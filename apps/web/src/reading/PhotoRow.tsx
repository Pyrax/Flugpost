import { fit, type Size, sizeOf } from '@flugpost/app/gallery'
import type { Element } from '@flugpost/core'
import { type ReactNode, type SyntheticEvent, useState } from 'react'

const unknown: Size = [1, 1]
const shape = ([width, height]: Size) => width / height || 1

/**
 * One or two photos of a gallery. Two get as much of the width as makes both equally high, so nothing is cut off. Their
 * files have the last word, because many websites say nothing about the size, or something wrong.
 */
export function PhotoRow({ photos, children }: { photos: Element[]; children: ReactNode[] }) {
  const [sizes, setSizes] = useState(() => photos.map(sizeOf))
  const [first, second] = children
  if (!second) return first
  const measure = ({ currentTarget }: SyntheticEvent<HTMLElement>) => {
    const files = [...currentTarget.querySelectorAll('img')]
    // Nothing moves before both are here.
    if (files.length === 2 && files.every(({ naturalWidth }) => naturalWidth))
      setSizes(files.map(({ naturalWidth, naturalHeight }) => [naturalWidth, naturalHeight]))
  }
  const [one = unknown, other = unknown] = sizes
  const [a, b] = [shape(one), shape(other)]
  // Small ones do not become a blur.
  const widest = 1.5 * (a + b) * Math.min(one[1], other[1])
  return (
    <div
      className="pair"
      style={{
        gridTemplateColumns: fit(photos, sizes) ? `${a}fr ${b}fr` : '100%',
        maxWidth: widest ? `${widest}px` : undefined,
      }}
      onLoad={measure}
    >
      <div>{first}</div>
      <div>{second}</div>
    </div>
  )
}
