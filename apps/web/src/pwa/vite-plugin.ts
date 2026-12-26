import type { Plugin } from 'vite'
import { cacheVersion, swSource } from './sw-source.js'

/** Follow static imports only. Vite records extracted CSS separately from JS imports. */
export function pwaPlugin(): Plugin {
  return {
    name: 'krill-pwa',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      function assets(root: string) {
        const files = new Set<string>()
        function visit(name: string) {
          const chunk = bundle[name]
          if (chunk?.type !== 'chunk' || files.has('/' + name)) return
          files.add('/' + name)
          for (const css of chunk.viteMetadata?.importedCss ?? []) files.add('/' + css)
          chunk.imports.forEach(visit)
        }
        visit(root)
        return [...files]
      }

      const shell = new Set(['/', '/index.html'])
      const locales: Record<string, string[]> = {}
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        if (chunk.isEntry) assets(chunk.fileName).forEach((file) => shell.add(file))
        const lang = chunk.facadeModuleId?.match(/\/i18n\/(en|ko)\.ts$/)?.[1]
        if (lang) locales[lang] = assets(chunk.fileName)
      }
      if (!locales.en || !locales.ko) this.error('Missing language chunks for offline startup')
      const version = cacheVersion([...shell, ...locales.en, ...locales.ko])
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(version, [...shell], locales) })
    },
  }
}
