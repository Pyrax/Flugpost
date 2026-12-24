export const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Two frames later, what has changed is on the screen. */
export const drawn = () =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
