import { type DistantEngine, engineOver, type Reply } from '@flugpost/core/apart'
import type { Errand, ToWorker } from './desktop-engine.ts'

/** Where the engine runs: the app on a computer, the app on a phone, or a phone that shows nothing. */
export type Place = 'desktop' | 'phone' | 'background'

/** Starts the engine in a worker and runs its errands. */
export async function startWorker(
  place: Place,
  invoke: (command: string, args: unknown, options: unknown) => Promise<unknown>,
): Promise<DistantEngine> {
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
  await Promise.race([engine.ready(), failure])
  return engine
}
