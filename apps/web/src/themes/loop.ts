/** It moves for this long by itself. A window that nobody touches should not go on drawing. */
const wakeful = 50_000

/** Sees from the time between the pictures whether the device keeps up, and asks for less if it does not. */
function pace() {
  let times: number[] = []
  let share = 1
  let first = 0
  let isLimited = false
  /** How many times in a row it was fast enough, or too slow. */
  let good = 0
  let bad = 0
  /** After so many good times it tries more again, and after a failure it waits longer. */
  let patience = 10
  return {
    /** How much of the full sharpness it can have. */
    share: () => share,
    isTooSlow: () => share < 0.35,
    /** Answers whether the share has changed. */
    note(milliseconds: number): boolean {
      times.push(milliseconds)
      const isHopeless = times.length > 7 && Math.min(...times) > 100
      if (times.length < 24 && !isHopeless) return false
      // Nearly all pictures have to come in time, because one late picture in ten already looks like a stutter.
      const usual = times.sort((a, b) => a - b)[Math.floor(times.length * 0.85)] ?? 0
      times = []
      if (usual < 21) {
        bad = 0
        isLimited = false
        if (share === 1 || ++good < patience) return false
        good = 0
        patience *= 2
        share = Math.min(1, share / 0.72)
        return true
      }
      good = 0
      // Once may be the page, which is busy with something else.
      if (isLimited || ++bad < 2) return false
      bad = 0
      if (share === 1) first = usual
      // A phone that saves its battery shows only 30 pictures in a second, and fewer dots change nothing about that.
      isLimited = share < 0.55 && usual > first * 0.9 && usual < 40
      share = isLimited ? 1 : share * 0.72
      return true
    },
    forget() {
      times = []
    },
    /** It may have been busy with something else. */
    hope() {
      share = Math.min(1, share / 0.72)
    },
  }
}

interface Work {
  /** Goes on for some seconds and answers whether anything still moves. `life` is how much it may do of its own accord. */
  step(seconds: number, life: number): boolean
  /** Brings everything to where it would be in the end. */
  settle(): void
  draw(): void
  /** Takes this share of the full sharpness. */
  resize(share: number): void
  /** It moves with the page, so it goes on while someone scrolls, if the device is fast enough. */
  scrolls?: boolean
}

/** While an article opens or closes in the Android app, all of the time belongs to that, see glide.ts. */
const isGliding = () => 'glide' in document.documentElement.dataset

const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Draws as long as something moves and somebody sees it, and then rests. */
export function loop(canvas: HTMLCanvasElement, { step, settle, draw, resize, scrolls }: Work) {
  const speed = pace()
  let listeners: AbortController | undefined
  let isSeen = true
  let scrolling: ReturnType<typeof setTimeout> | undefined
  let frame = 0
  let isFirst = false
  let again = 0
  let last = 0
  let until = 0

  const isStill = () => isCalm() || speed.isTooSlow()
  /** For a picture that stays. WebKitGTK shows each one only together with the next, and the last one never. */
  const drawLast = () => {
    draw()
    cancelAnimationFrame(again)
    again = requestAnimationFrame(draw)
  }
  const stop = () => {
    cancelAnimationFrame(frame)
    frame = 0
  }
  const tick = (now: number) => {
    const passed = now - last
    frame = requestAnimationFrame(tick)
    if (isGliding()) return
    if (isFirst) {
      isFirst = false
      last = now
      speed.forget()
      if (!isStill()) resize(speed.share())
      return
    }
    // It turns so slowly that more than some 70 pictures in a second would be wasted.
    if (passed < 10) return
    last = now
    if (speed.note(passed)) resize(speed.share())
    const life = Math.min(1, Math.max(0, (until - now) / 4000))
    const goesOn = !isStill() && step(Math.min(0.05, passed / 1000), life)
    if (goesOn) return draw()
    stop()
    if (isStill()) settle()
    // There is time for all of its sharpness now.
    resize(1)
    drawLast()
  }
  /** Goes on where it was. */
  const start = () => {
    if (frame || !listeners || !isSeen || scrolling || document.hidden) return
    isFirst = true
    frame = requestAnimationFrame(tick)
  }
  /** Someone is here, so it moves for a while. */
  const wake = () => {
    until = performance.now() + wakeful
    start()
  }
  // While the page scrolls, all of the time belongs to that.
  const onScroll = () => {
    if (scrolls && (isStill() || speed.share() === 1)) {
      if (!isStill()) wake()
      return
    }
    stop()
    clearTimeout(scrolling)
    scrolling = setTimeout(() => {
      scrolling = undefined
      if (scrolls) wake()
      else start()
    }, 160)
  }
  const sight = new IntersectionObserver((entries) => {
    isSeen = entries.at(-1)?.isIntersecting ?? true
    if (isSeen) start()
    else stop()
  })

  return {
    wake,
    start,
    /** Whether it only shows a picture that stays. */
    isStill,
    resize(): void {
      resize(frame ? speed.share() : 1)
      if (!frame) drawLast()
    },
    begin(): void {
      listeners = new AbortController()
      const { signal } = listeners
      document.addEventListener('scroll', onScroll, { signal, capture: true, passive: true })
      document.addEventListener('visibilitychange', () => (document.hidden ? stop() : wake()), {
        signal,
      })
      // The night goes on, also when nothing else moves.
      const minutes = setInterval(() => !frame && isSeen && !document.hidden && drawLast(), 60_000)
      signal.addEventListener('abort', () => clearInterval(minutes))
      isSeen = true
      speed.hope()
      sight.observe(canvas)
      wake()
    },
    end(): void {
      stop()
      cancelAnimationFrame(again)
      clearTimeout(scrolling)
      scrolling = undefined
      sight.disconnect()
      listeners?.abort()
      listeners = undefined
    },
  }
}
