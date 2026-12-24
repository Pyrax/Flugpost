import type { FormEvent } from 'react'

/** For `onSubmit`: a second tap does nothing while the first is at work. Otherwise it makes a second key or folder. */
export const once =
  (work: () => Promise<unknown>) =>
  async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const form = event.currentTarget
    if (form.ariaBusy) return
    form.ariaBusy = 'true'
    await work()
    form.ariaBusy = null
  }
