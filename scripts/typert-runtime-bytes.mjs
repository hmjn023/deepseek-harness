/** Check generated binary result codecs using independent one-field attachment fixtures. */
import assert from 'node:assert/strict'
import { executableRemoteModule } from '../packages/typert/generator/tests/remote-module.ts'

const file = { offset: 0, eof: true, absolutePath: '/fixture', version: 'v1', bytes: 4 }
const fixtures = [
  { name: '@deepseek-ai/dsh-api-workspace-files', endpoint: 'workspaceFiles/readBytes', field: 'data', metadata: file },
  {
    name: '@deepseek-ai/dsh-client-ui-office-frame-forwarding',
    endpoint: 'officePreview/pagePreview',
    field: 'rgba',
    metadata: { width: 1, height: 1, documentId: 'preview', nativeView: { rx: 'view', frameTimeoutMs: 100 } },
  },
  {
    name: '@deepseek-ai/dsh-office-kit',
    endpoint: 'officeKit/render',
    field: 'data',
    metadata: { ...file, generation: 'g1', missingFonts: ['fixture'] },
  },
]

/**
 * Exercise Host encode, simulate the carrier's attachment reconstruction and execute Client decode.
 * @param {object} snapshot - Trusted, complete verify-typert-parity output.
 * @returns {Promise<object[]>} Comparable observations including raw attachment bytes and paths.
 */
export async function byteChecks(snapshot) {
  const observations = []
  for (const { name, endpoint, field, metadata } of fixtures) {
    const artifact = snapshot.artifacts.find(entry => entry.package === name)
    assert.ok(artifact, `Missing byte fixture package ${name}`)
    const { TYPERT } = await executableRemoteModule(artifact.js)
    const { TYPERT_REMOTE } = await executableRemoteModule(artifact.remote.js)
    const id = `${name}#${endpoint}`
    const host = TYPERT.invocations.find(entry => entry.id === id)?.result
    const client = TYPERT_REMOTE.methods[endpoint]?.result
    assert.ok(host?.encode && client?.decode, `Missing byte result codec ${id}`)

    // Include a nonzero view offset so accidentally copying the whole buffer is observable.
    const bytes = Uint8Array.of(17, 0, 127, 128, 255, 42).subarray(1, 5)
    const attachments = []
    const wire = host.encode({ ...structuredClone(metadata), [field]: bytes }, (value, path) => {
      attachments.push({ path: [...path], bytes: [...value] })
      return null
    })
    assert.deepEqual(attachments, [{ path: [field], bytes: [0, 127, 128, 255] }], id)
    assert.deepEqual(wire, { ...metadata, [field]: null }, id)
    const reconstructed = { ...JSON.parse(JSON.stringify(wire)), [field]: Uint8Array.from(attachments[0].bytes) }
    const parsed = client.decode(reconstructed)
    assert.ok(parsed[field] instanceof Uint8Array, id)
    const decoded = { ...parsed, [field]: [...parsed[field]] }
    assert.deepEqual(decoded, { ...metadata, [field]: attachments[0].bytes }, id)
    const rejected = [null, attachments[0].bytes].map((invalid) => {
      assert.throws(() => client.decode({ ...metadata, [field]: invalid }),
        error => error.issues?.some(issue => issue.path[0] === field), id)
      return invalid
    })
    observations.push({ package: name, id, field, wire, attachments, decoded, rejected })
  }
  return observations
}
