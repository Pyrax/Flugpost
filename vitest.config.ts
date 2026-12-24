import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts'],
    // Other styles are of no use in a test. This one is read as text, for its colors.
    css: { include: [/read\.css/] },
    execArgv: ['--disable-warning=ExperimentalWarning'],
  },
})
