import { fileURLToPath } from 'node:url'
import { pluginReactLynx } from '@lynx-js/react-rsbuild-plugin'
import { defineConfig } from '@lynx-js/rspeedy'
import { registrationsFrom } from '../../packages/core/src/clouds/registrations.ts'
import { normalTables } from './build/normal.ts'
import { unicode } from './build/unicode.ts'

export default defineConfig({
  resolve: {
    alias: {
      'cssomnom/parse': fileURLToPath(
        new URL('../../packages/core/src/content/no-styles.ts', import.meta.url),
      ),
    },
  },
  source: {
    entry: { main: './src/index.tsx' },
    // The JavaScript engine of Lynx is older than most libraries expect.
    include: [/node_modules/, /packages/],
    define: {
      __UNICODE__: JSON.stringify(unicode()),
      __NORMAL__: JSON.stringify(normalTables()),
      __CLOUDS__: JSON.stringify(registrationsFrom(process.env)),
    },
  },
  output: {
    assetPrefix: 'asset:///',
    filename: '[name].[platform].bundle',
    dataUriLimit: 0,
  },
  environments: {
    lynx: { source: { define: { __WEB__: 'false' } } },
    web: {
      source: { define: { __WEB__: 'true' } },
      output: { assetPrefix: '/' },
    },
  },
  tools: {
    rspack: {
      module: {
        // One file with everything: the app has it on the phone already, so there is nothing to load later.
        parser: { javascript: { dynamicImportMode: 'eager' } },
        rules: [
          {
            test: /\.[cm]?[jt]sx?$/,
            enforce: 'post',
            use: fileURLToPath(new URL('./build/patterns.mjs', import.meta.url)),
          },
          {
            test: /core[\\/]src[\\/]content[\\/]markdown\.ts$/,
            enforce: 'pre',
            use: fileURLToPath(new URL('./build/later.mjs', import.meta.url)),
          },
        ],
      },
    },
  },
  plugins: [
    pluginReactLynx({
      enableCSSInheritance: true,
      engineVersion: '4.0',
      // The screens hear of changes through "around", so not every one of them has to be drawn again.
      globalPropsMode: 'event',
    }),
  ],
})
