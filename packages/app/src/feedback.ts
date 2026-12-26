import type { SoundName } from '@flugpost/themes/sounds'

type Player = (name: SoundName) => void
let player: Player | undefined

/** The app brings its way to play the sounds of the themes. */
export const setPlayer = (next: Player) => {
  player = next
}

export const play: Player = (name) => player?.(name)
