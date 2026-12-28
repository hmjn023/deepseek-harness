/** Evaluate Typert's Host and Client artifacts with the source protocol factory and Zod. */
import { executableRemoteModule } from '../packages/typert/generator/tests/remote-module.ts'

function collect(schemas, face, descriptors) {
  for (const descriptor of descriptors) {
    const { namespace, method, invocation, parameters, result, uplink } = descriptor
    const prefix = `${face}:${namespace}/${method}`
    if (invocation.kind === 'context') {
      register(schemas, `${prefix}:context`, invocation.codec)
    } else {
      register(schemas, `${prefix}:input`, descriptor.input())
      register(schemas, `${prefix}:strictInput`, descriptor.input({ strict: true }))
    }
    for (const { wire, codec, strictCodec } of parameters) {
      register(schemas, `${prefix}:parameter:${wire}`, codec)
      register(schemas, `${prefix}:strictParameter:${wire}`, strictCodec)
    }
    if (uplink) register(schemas, `${prefix}:uplink`, uplink.codec)
    register(schemas, `${prefix}:result`, result)
  }
}

function register(schemas, key, factory) {
  if (schemas.has(key)) throw new Error(`Duplicate Typert schema: ${key}`)
  const schema = factory.create()
  if (typeof schema?.safeParse !== 'function') throw new Error(`No parser for Typert schema: ${key}`)
  schemas.set(key, schema)
}

/**
 * Execute only trusted snapshots generated locally. Module bodies are executable JavaScript.
 * @param {object} snapshot - Parsed verify-typert-parity output.
 * @returns {Promise<Map<string, Map<string, import('zod').ZodType>>>} Parsers keyed by package and public boundary.
 */
export async function loadSchemas(snapshot) {
  const packages = new Map()
  for (const artifact of snapshot.artifacts) {
    const name = artifact.package
    if (packages.has(name) || artifact.face !== 'host') throw new Error(`Unexpected Typert artifact for ${name}`)
    const schemas = new Map()
    const { TYPERT: host } = await executableRemoteModule(artifact.js)
    if (host.package !== name) throw new Error(`Wrong Host module for ${name}`)
    for (const schema of host.schemas) register(schemas, `host:schema:${schema.name}`, schema)
    collect(schemas, 'host', host.invocations)
    if (artifact.remote) {
      const { TYPERT_REMOTE: remote } = await executableRemoteModule(artifact.remote.js)
      if (remote.package !== name) throw new Error(`Wrong Remote module for ${name}`)
      collect(schemas, 'remote', remote.descriptors)
    } else if (host.invocations.length) {
      throw new Error(`Missing Remote module for ${name}`)
    }
    if (!schemas.size) throw new Error(`No runtime schemas for ${name}`)
    packages.set(name, schemas)
  }
  if (!packages.size) throw new Error('Empty Typert snapshot')
  return packages
}
