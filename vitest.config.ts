import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/test/**/*.test.ts'],
    // Other styles are of no use in a test. These are read as text, for their colors.
    css: { include: [/(read|touch)\.css/] },
    execArgv: ['--disable-warning=ExperimentalWarning'],
  },
})
