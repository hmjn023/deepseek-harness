/** Vite adapters for recording product chunk, asset, CSS, and worker inputs. */

import type { Plugin } from 'vite'
import { WebProductBundleIsolation } from '../../scripts/web-product-bundle-isolation.ts'

const DEPENDENCY_ANALYSIS_PLUGIN = 'dsh-browser-dependency-analysis'

/**
 * Identify a dependency-disclosure walk that deliberately leaves third-party imports external.
 * @returns Analysis intent that refuses builds which can write output.
 */
export function browserDependencyAnalysis(): Plugin {
  return {
    name: DEPENDENCY_ANALYSIS_PLUGIN,
    apply: 'build',
    configResolved(config) { requireNonWritingAnalysis(config.build.write) },
  }
}

function requireNonWritingAnalysis(write: boolean): void {
  if (write !== false) throw new Error('browser dependency analysis requires build.write: false')
}

/** Observe Vite's watch dependencies while preserving its plugin context and hook filters. */
function observeFiles<T extends { addWatchFile(file: string): void }>(context: T, watched: Set<string>): T {
  return new Proxy(context, {
    get(target, property) {
      if (property === 'addWatchFile') return (file: string): void => {
        watched.add(file)
        target.addWatchFile(file)
      }
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * Reject experimental inputs reachable from the built default Web page.
 * @param repository - repository root supplying package ownership.
 * @param webRoot - Vite root containing index.html and public assets.
 * @returns Build plugins that preserve Vite's output and fail before publication on a violation.
 */
export function productWebBundleIsolation(repository: string, webRoot: string): Plugin[] {
  const inputs = new WebProductBundleIsolation(repository, webRoot)
  let dependencyAnalysis = false
  return [{
    name: 'dsh-product-web-chunk-inputs',
    apply: 'build',
    generateBundle: {
      order: 'pre',
      handler(_options, bundle) {
        if (!dependencyAnalysis) inputs.captureChunks(bundle)
      },
    },
  }, {
    name: 'dsh-product-web-bundle-isolation',
    apply: 'build',
    enforce: 'post',
    config(config) {
      const renderBuiltUrl = config.experimental?.renderBuiltUrl
      const workerPlugins = config.worker?.plugins
      return {
        experimental: {
          renderBuiltUrl(filename, context) {
            inputs.assetReference(filename, context.hostId, context.type)
            return renderBuiltUrl?.(filename, context)
          },
        },
        worker: {
          plugins: () => [...workerPlugins?.() ?? [], {
            name: 'dsh-worker-build-inputs',
            generateBundle: {
              order: 'post',
              handler(_options, bundle) { inputs.workerBundle(bundle, this.getModuleIds()) },
            },
          }],
        },
      }
    },
    configResolved(config) {
      dependencyAnalysis = config.plugins.some(plugin => plugin.name === DEPENDENCY_ANALYSIS_PLUGIN)
      if (dependencyAnalysis) {
        requireNonWritingAnalysis(config.build.write)
        return
      }
      // Rolldown exposes worker module IDs in generateBundle. Vite forwards
      // worker and inline asset dependencies through the parent load or transform hook.
      for (const name of ['vite:css', 'vite:worker', 'vite:worker-import-meta-url', 'vite:asset-import-meta-url']) {
        const matches = config.plugins.filter(plugin => plugin.name === name)
        const plugin = matches[0]
        const missing = () => new Error(`Web product isolation: ${name} input instrumentation is unavailable`)
        if (matches.length !== 1 || !plugin) throw missing()
        if (name === 'vite:worker') {
          if (!plugin.load) throw missing()
          const load = typeof plugin.load === 'function' ? plugin.load : plugin.load.handler
          plugin.load = {
            ...typeof plugin.load === 'function' ? {} : plugin.load,
            handler(id, options) {
              return load.call(observeFiles(this, inputs.transformInputs(id, name)), id, options)
            },
          }
        } else {
          if (!plugin.transform) throw missing()
          const transform = typeof plugin.transform === 'function' ? plugin.transform : plugin.transform.handler
          plugin.transform = {
            ...typeof plugin.transform === 'function' ? {} : plugin.transform,
            handler(code, id, options) {
              return transform.call(observeFiles(this, inputs.transformInputs(id, name)), code, id, options)
            },
          }
        }
      }
    },
    buildStart() { inputs.reset() },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        if (!dependencyAnalysis) inputs.verify(bundle, id => this.getModuleInfo(id))
      },
    },
  }]
}
