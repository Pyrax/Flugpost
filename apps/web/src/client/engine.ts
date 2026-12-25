import { type DistantEngine, engineOver, type Reply } from '@flugpost/core/apart'
import { damage } from './damage.ts'
import type { Errand, ToWorker } from './desktop-engine.ts'
import { hasFront } from './front.ts'

/**
 * Where the engine runs: the app on a computer, the app on a phone, or a phone that shows nothing. For the rescue of a
 * damaged database, it does not run at all.
 */
export type Place = 'desktop' | 'phone' | 'background' | 'rescue'

/** Starts the engine in a worker and runs its errands. */
export async function startWorker(
  place: Place,
  invoke: (command: string, args: unknown, options: unknown) => Promise<unknown>,
): Promise<DistantEngine> {
  // Such a database waits for the person, and nothing else may write into the new one before all is there. That goes for
  // the page in the background of Android too.
  if (place !== 'rescue' && damage.now()) throw damage.error()
  const worker = new Worker(new URL('./desktop-engine.ts', import.meta.url), {
    type: 'module',
    name: place,
  })
  const send = (message: ToWorker) => worker.postMessage(message)
  const engine = engineOver(send)
  const run = async ({ errand, command, args, options }: Errand) => {
    try {
      send({ answer: errand, result: await invoke(command, args, options) })
    } catch (problem) {
      send({ answer: errand, problem })
    }
  }
  worker.addEventListener('message', ({ data }: MessageEvent<Errand | Reply>) => {
    if ('errand' in data) void run(data)
    else engine.receive(data)
  })
  const failure = new Promise<never>((_, reject) => {
    worker.addEventListener('error', ({ message }) => reject(new Error(message)))
  })
  const isNew = await Promise.race([engine.ready(), failure])
  // Where there were articles the last time, the file with everything is empty or gone.
  if (isNew && hasFront()) {
    damage.keep('gone')
    throw damage.error()
  }
  return engine
}
