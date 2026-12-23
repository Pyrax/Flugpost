import type { SoundName } from '@flugpost/themes'

type Player = (name: SoundName) => void
let player: Player | undefined

/** Each app brings its own way to play the sounds of the themes. */
export const setPlayer = (next: Player) => {
  player = next
}

export const play: Player = (name) => player?.(name)
