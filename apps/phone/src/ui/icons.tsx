import type { Colors } from '@flugpost/themes'
import type { IconNode } from 'lucide'
import { useColors } from '../look.ts'

const made = new Map<string, string>()

function draw(icon: IconNode, color: string, stroke: number, fill: string): string {
  const parts = icon.map(
    ([tag, attributes]) =>
      `<${tag} ${Object.entries(attributes)
        .map(([name, value]) => `${name}="${value}"`)
        .join(' ')}/>`,
  )
  const key = `${color} ${stroke} ${fill} ${parts.join('')}`
  let picture = made.get(key)
  if (!picture) {
    picture = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="${fill}" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${parts.join('')}</svg>`
    made.set(key, picture)
  }
  return picture
}

/** An icon of Lucide. Pictures cannot inherit a color in Lynx, so it is named here. */
export function Icon({
  icon,
  color = 'ink',
  size = 20,
  filled,
  className,
}: {
  icon: IconNode
  color?: keyof Colors
  size?: number
  filled?: boolean
  className?: string
}) {
  const value = useColors()[color]
  return (
    <svg
      className={className}
      style={{ width: `${size}px`, height: `${size}px`, flexShrink: 0 }}
      content={draw(icon, value, 1.9, filled ? value : 'none')}
      accessibility-element={false}
    />
  )
}
