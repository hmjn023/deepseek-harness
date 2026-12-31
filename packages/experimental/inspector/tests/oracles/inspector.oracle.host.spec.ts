import * as threads from 'node:worker_threads'
import { InspectorEndpoint } from '../../src/worker/bridge/endpoint.ts'
import { createCordisRuntimeTreeReader } from '../../src/shared/cordis/reader.ts'
import { ClientSourceRouter } from '../../src/worker/bridge/source-rpc.ts'
import { StallViewer } from '../../src/worker/bridge/stall-http.ts'
import { CordisDomBackend } from '../../src/worker/cdp/domains/dom/index.ts'
import { CdpSession } from '../../src/worker/cdp/session.ts'
import { InspectorRealmRegistry } from '../../src/worker/inspection/realm-store.ts'
import { HostInspectorRealm } from '../../src/worker/realms/host/index.ts'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { expect, it, vi } from 'vitest'
import { parseInspectorWorkerConfig } from '../../src/shared/bridge/control-codec.ts'
import { inspectorId } from '../../src/shared/bridge/ids.ts'
import { parseSourceFrame, parseWorkerSourceFrame, type WorkerToSourceFrame } from '../../src/shared/bridge/messages/observation.ts'
import { parseClientRuntimeCommand } from '../../src/shared/bridge/messages/runtime/command-codec.ts'
import { parseClientRuntimeRemoteObject } from '../../src/shared/bridge/messages/runtime/value-codec.ts'
import { parseClientSourceCommand } from '../../src/shared/bridge/messages/sources/codec.ts'
import { parseInspectorObjectReference } from '../../src/shared/cordis/object-reference.ts'
import { InspectorSourceRegistry, type SourceConnection } from '../../src/worker/bridge/hub.ts'
import { ClientRuntimeRouter } from '../../src/worker/bridge/runtime-rpc.ts'
import { NetworkDomain } from '../../src/worker/cdp/domains/network/session.ts'
import { parseCallFunction, parseReleaseObjectGroup } from '../../src/worker/cdp/domains/runtime/cdp-params.ts'
import { cdpNumericId } from '../../src/worker/cdp/ids.ts'
import { handleScaffold } from '../../src/worker/cdp/target.ts'
import { CordisTreeStore } from '../../src/worker/inspection/cordis-store.ts'
import { NetworkStore } from '../../src/worker/inspection/network-store.ts'
import { StallTracker } from '../../src/worker/inspection/stall-tracker.ts'
import { HostInspectorSession, type HostInspectorNotification } from '../../src/worker/realms/host/bridge.ts'
import { HostConsoleBackend } from '../../src/worker/realms/host/console.ts'
import { HostRuntimeBackend } from '../../src/worker/realms/host/runtime.ts'
import { HostSourceBackend } from '../../src/worker/realms/host/sources.ts'

const host = {
  sourceId: inspectorId<'InspectorSourceId'>('probe', 'sourceId'),
  generation: inspectorId<'InspectorSourceGeneration'>('first', 'generation'),
  kind: 'host', label: 'Host', timeOriginMs: performance.timeOrigin, capabilities: [],
} as const
const open = { v: 0, t: 'source/open', source: host, topics: ['probe'] }
const record = { topic: 'probe', monotonicMs: 1, payload: true }
type Step = 'append' | 'drop' | 'gap' | 'duplicate' | 'reconnect'

function model(history: Step[]) {
  let slots: Step[] = []
  return history.map((step) => {
    if (step === 'reconnect') slots = []
    if (step === 'drop') slots.push('drop')
    if (step === 'append' || step === 'drop') slots.push('append')
    const next = slots.length + 1
    return {
      next, dropped: slots.filter(slot => slot === 'drop').length,
      count: slots.filter(slot => slot === 'append').length,
      reply: step === 'reconnect' ? 'source/accepted'
        : step === 'duplicate' || step === 'gap' ? 'source/resnapshot' : 'source/append-acknowledged',
    }
  })
}

async function drive(history: Step[], observe: (name: string, state: unknown) => void) {
  const registry = new InspectorSourceRegistry([], 4096, 4)
  const replies: WorkerToSourceFrame[] = []
  const connection: SourceConnection = { kind: 'host', send: frame => replies.push(frame), close: vi.fn() }
  let generation = 'first'
  registry.receive(connection, open)
  try {
    for (const [index, step] of history.entries()) {
      const cursor = registry.describe()[0]!.expectedSequence
      if (step === 'reconnect') {
        generation = 'epoch-' + index
        registry.receive(connection, { ...open, source: { ...host, generation } })
      } else {
        const delta = step === 'duplicate' ? -1 : step === 'append' ? 0 : 1
        registry.receive(connection, {
          v: 0, t: 'source/append', sourceId: host.sourceId, generation,
          firstSequence: cursor + delta, droppedBefore: Number(step === 'drop'), records: [record],
        })
      }
      const reply = parseWorkerSourceFrame(replies.at(-1))
      const state = registry.describe()[0]!
      observe(String(index), {
        next: state.expectedSequence, dropped: state.dropped, count: state.topics.probe ?? 0, reply: reply.t,
      })
    }
  } finally {
    registry.close()
  }
}

const law = 'Only records with accounted-for gaps advance the cursor. A new generation starts at one.'
oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'inspector-source-sequence',
  owns: ['packages/experimental/inspector/src/worker/bridge/hub.ts'],
  law: {
    statement: law,
    authority: 'packages/experimental/inspector/README.md',
    limits: 'One host, one topic, single-record appends with at most one dropped slot per frame.',
  },
  histories: {
    arbitrary: fc.array(fc.constantFrom<Step>('append', 'drop', 'gap', 'duplicate', 'reconnect'), { minLength: 1, maxLength: 15 }),
    runs: 48, fixedSeeds: [8201],
    fixed: [{ name: 'a rejected gap leaves room for an explicit drop', history: ['append', 'gap', 'drop', 'duplicate', 'reconnect', 'append'] }],
  },
  model, driver: drive,
  check: (_, trace, expected) => {
    for (const [index, state] of expected.entries()) {
      const mismatch = differs(String(index), law, trace[index]?.value, state)
      if (mismatch) return mismatch
    }
    return pass
  },
})

it('rejects undeclared topics before delivering any part of the batch', () => {
  const append = vi.fn()
  const registry = new InspectorSourceRegistry([{ topics: new Set(['probe']), append, replace: vi.fn(), close: vi.fn() }], 4096, 4)
  const connection: SourceConnection = { kind: 'host', send: vi.fn(), close: vi.fn() }
  registry.receive(connection, open)
  registry.receive(connection, {
    v: 0, t: 'source/append', sourceId: host.sourceId, generation: host.generation,
    firstSequence: 1, droppedBefore: 0, records: [record, { ...record, topic: 'other' }],
  })
  expect(connection.close).toHaveBeenCalledWith(1008, expect.stringContaining('did not declare topic'))
  expect(append).not.toHaveBeenCalled()
  registry.close()
})

it('admits a client capability only once and validates both rejection fields', () => {
  const capability = { type: 'client-console' }
  const source = { ...host, kind: 'client', capabilities: [capability] }
  expect(parseSourceFrame({ ...open, source }, 1)).toMatchObject({ source })
  expect(() => parseSourceFrame({ ...open, source: { ...source, capabilities: [capability, capability] } }, 1))
    .toThrow('more than once')
  const rejected = { v: 0, t: 'source/rejected', code: 'unauthorized', message: 'wrong token' }
  expect(parseWorkerSourceFrame(rejected)).toEqual(rejected)
  expect(() => parseWorkerSourceFrame({ ...rejected, code: 'unknown' })).toThrow('invalid source/rejected')
  expect(() => parseWorkerSourceFrame({ ...rejected, message: 7 })).toThrow('invalid source/rejected')
})

const config = {
  host: '127.0.0.1', startPort: 0, targetId: 'probe', clientToken: 'fixture', clientOrigins: [],
  maxSourceFrameBytes: 4096, maxSourceRecordsPerFrame: 64, maxRetainedRequests: 32, maxJournalBytes: 8192,
  clientRuntimeTimeoutMs: 10, maxCordisNodes: 8, maxDisconnectedCordisTrees: 1, maxClientSourceBytes: 128, stall: null,
}

it('reports the resolved Worker endpoint before accepting shutdown', async () => {
  const control = new threads.MessageChannel()
  const source = new threads.MessageChannel()
  const workerData = { config, hostSourcePort: source.port1, stallHeartbeat: new SharedArrayBuffer(8) }
  vi.doMock('node:worker_threads', () => ({ ...threads, parentPort: control.port1, workerData }))
  const endpoint = { host: config.host, port: 9234, targetId: config.targetId }
  const start = vi.spyOn(InspectorEndpoint.prototype, 'start').mockResolvedValue(endpoint)
  const close = vi.spyOn(InspectorEndpoint.prototype, 'close').mockResolvedValue()
  const post = vi.spyOn(control.port1, 'postMessage')
  try {
    await import('../../src/worker/entry.ts')
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(post).toHaveBeenCalledWith({ type: 'ready', ...endpoint })
    control.port2.postMessage({ type: 'shutdown' })
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith({ type: 'stopped' }))
    expect(close).toHaveBeenCalledOnce()
  } finally {
    post.mockRestore()
    start.mockRestore()
    close.mockRestore()
    vi.doUnmock('node:worker_threads')
    for (const channel of [source, control]) {
      channel.port1.close()
      channel.port2.close()
    }
  }
})

it('preserves journal limits and rejects non-string client origins', () => {
  expect(parseInspectorWorkerConfig(config)).toEqual(config)
  expect(() => parseInspectorWorkerConfig({ ...config, clientOrigins: [null] })).toThrow('clientOrigins')
})

it('retains client exception details and rejects ambiguous bigint representations', () => {
  const details = { text: 'unhandled', lineNumber: 0, columnNumber: 4 }
  const frame = {
    v: 0, t: 'client-console/event', sourceId: 'browser', generation: 'first', sessionId: 'tab',
    event: { type: 'exception', event: { timestamp: 42, details } },
  }
  expect(parseSourceFrame(frame, 1)).toEqual(frame)
  const descriptor = { type: 'bigint', unserializableValue: '42n' }
  expect(parseClientRuntimeRemoteObject({ descriptor })).toEqual({ descriptor })
  expect(() => parseClientRuntimeRemoteObject({ descriptor: { ...descriptor, value: 42 } })).toThrow('invalid bigint')
  expect(() => parseClientRuntimeRemoteObject({ descriptor: { type: 'object', preview: null } })).toThrow('object preview')
})

it('keeps object handles and validates the CDP argument and source chunk field sets', () => {
  const command = { op: 'call-function', functionDeclaration: 'function(){}', arguments: [{ kind: 'object', handle: 'obj' }] }
  expect(parseClientRuntimeCommand(command)).toEqual(command)
  expect(() => parseCallFunction({ objectId: 'obj', functionDeclaration: 'function(){}', arguments: [{ bogus: 1 }] }))
    .toThrow('unknown field')
  expect(parseReleaseObjectGroup({ objectGroup: 'group' })).toBe('group')
  expect(() => parseClientSourceCommand({ op: 'get-content-chunk', scriptKey: 'script', content: 'source', offset: -1, maxBytes: 1 }))
    .toThrow('offset must be a non-negative integer')
  expect(() => cdpNumericId(0, 'nodeId')).toThrow('positive integer')
  expect(handleScaffold({ method: 'Page.getFrameTree', id: 1, params: {} }, { title: 'Host', targetId: 'page' }))
    .toMatchObject({ frameTree: { frame: { mimeType: 'text/html' } } })
})

it('does not attribute a heartbeat gap to a rotation before the first rotation', () => {
  const tracker = new StallTracker({ thresholdNs: 5n, windowNs: 40n, maxCaptureNs: 20n }, 0n)
  expect(tracker.rotationStall(false, 12n)).toBeUndefined()
  tracker.rotated(40n, 48n)
  expect(tracker.rotationStall(false, 12n)).toBe(8n)
})

it('keeps source monotonic seconds distinct from wall-clock seconds', () => {
  const store = new NetworkStore({ maxRetainedRequests: 4, maxJournalBytes: 4096 })
  const domain = new NetworkDomain(store)
  const sendEvent = vi.fn()
  domain.enable({ sendEvent })
  try {
    const request = { requestId: 'probe', url: 'https://example.test/', headers: [] }
    store.append(host, [
      { sequence: 1, monotonicMs: 2500, topic: 'fetch/start', payload: { ...request, method: 'GET', hasBody: false, wallTimeMs: 9000 } },
      { sequence: 2, monotonicMs: 2600, topic: 'fetch/response', payload: { ...request, status: 200, statusText: 'OK', mimeType: 'text/plain' } },
    ])
    expect(sendEvent).toHaveBeenCalledWith('Network.requestWillBeSent', expect.objectContaining({ timestamp: 2.5, wallTime: 9 }))
  } finally {
    domain.close()
  }
})

it('rejects stale object routes even if a new generation reuses the same handle', () => {
  const store = new CordisTreeStore({ maxNodes: 8, maxDisconnectedTrees: 1 })
  const reference = parseInspectorObjectReference({ registryId: 'registry', handle: 'root' })
  const current = inspectorId<'InspectorSourceGeneration'>('second', 'generation')
  store.replace({ ...host, generation: current }, [{
    sequence: 1, monotonicMs: 0, topic: 'cordis/tree',
    payload: {
      schemaVersion: 0, revision: 1, objectRegistryId: 'registry', truncated: false,
      root: { kind: 'context', objectHandle: 'root', children: [] },
    },
  }])
  expect(store.resolveObjectIdentity(host.sourceId, current, reference)).toBeDefined()
  expect(store.resolveObjectIdentity(host.sourceId, host.generation, reference)).toBeUndefined()
})

it('cancels a reply from another source with matching generation, request and session IDs', async () => {
  const registry = new InspectorSourceRegistry([], 4096, 4)
  const router = new ClientRuntimeRouter(registry, 1000)
  const frames: WorkerToSourceFrame[] = []
  const connection: SourceConnection = { kind: 'client', send: frame => frames.push(frame), close: vi.fn() }
  try {
    for (const sourceId of ['a', 'b']) {
      const source = { ...host, sourceId, kind: 'client', capabilities: [{ type: 'client-runtime', origin: 'https://example.test' }] }
      registry.receive(connection, { ...open, source })
    }
    const sessionId = inspectorId<'ClientRuntimeSessionId'>('tab', 'sessionId')
    const op = 'global-lexical-scope-names'
    const pending = router.request(router.targets()[0]!, sessionId, { op })
    const request = frames.at(-1)
    if (request?.t !== 'client-runtime/request') throw new Error('expected a runtime request')
    registry.receive(connection, {
      v: 0, t: 'client-runtime/response', sourceId: 'b', generation: host.generation,
      sessionId, requestId: request.requestId, outcome: { ok: true, result: { op, names: [] } },
    })
    await expect(pending).rejects.toThrow('correlation mismatch')
    expect(frames.filter(frame => frame.t === 'client-runtime/cancel').map(frame => frame.sourceId).sort()).toEqual(['a', 'b'])
  } finally {
    router.close()
    registry.close()
  }
})

it('forwards table notifications, separates object handles and ignores incomplete script notifications', async () => {
  const target = new HostInspectorSession('fixture')
  const listeners = new Set<(event: HostInspectorNotification) => void>()
  vi.spyOn(target, 'subscribe').mockImplementation((listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  })
  vi.spyOn(target, 'request').mockResolvedValue({})
  const runtime = new HostRuntimeBackend(target)
  const sources = new HostSourceBackend(target)
  const consoleBackend = new HostConsoleBackend(target, runtime)
  try {
    const receive = vi.fn()
    consoleBackend.subscribe(receive)
    for (const listener of listeners) {
      listener({ method: 'Debugger.scriptParsed' })
      listener({ method: 'Runtime.consoleAPICalled', params: { type: 'table', timestamp: 12, args: [{ type: 'object', objectId: 'native' }] } })
    }
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(await sources.listScripts()).toEqual([])
    expect(receive).toHaveBeenCalledWith({
      type: 'console-api',
      event: { type: 'table', timestamp: 12, arguments: [{ descriptor: { type: 'object' }, object: { handle: 'native' } }] },
    })
  } finally {
    consoleBackend.close()
    sources.close()
    runtime.close()
    target.close()
  }
})

it('publishes CDP contexts, stall entries and incremental Cordis children on the same connection', async () => {
  const sources = new InspectorSourceRegistry([], 16384, 4)
  const clients = new ClientRuntimeRouter(sources, 1000)
  const scripts = new ClientSourceRouter(sources, 1000, 16384, 16384)
  const realms = new InspectorRealmRegistry(new HostInspectorRealm('Host'), clients, scripts)
  const store = new CordisTreeStore({ maxNodes: 8, maxDisconnectedTrees: 1 })
  const dom = new CordisDomBackend(store)
  const journal = new NetworkStore({ maxRetainedRequests: 4, maxJournalBytes: 4096 })
  const network = new NetworkDomain(journal)
  const stalls = new StallViewer({
    retained: () => [{
      id: inspectorId<'StallProfileId'>('capture', 'id'), capturedAt: 11, durationMs: 250,
      title: 'Stall', profile: Buffer.from('{}'),
    }],
    subscribe: () => vi.fn(),
  }, () => 'http://localhost')
  const send = vi.fn()
  const session = new CdpSession({ send, close: vi.fn() }, { targetId: 'page', title: 'Host' },
    sources, network, realms, dom, createCordisRuntimeTreeReader(() => store.readTree()), stalls)
  const native = vi.spyOn(HostInspectorSession.prototype, 'request').mockResolvedValue({ names: ['local'] })
  const connection: SourceConnection = {
    kind: 'client',
    send(frame) {
      if (frame.t !== 'client-sources/request' || frame.command.op !== 'list-scripts') return
      const { sourceId, generation, requestId, sessionId } = frame
      const script = { scriptKey: 'client', url: 'https://example.test/client.js', hash: 'abc',
        startLine: 0, startColumn: 0, endLine: 1, endColumn: 0 }
      sources.receive(connection, {
        v: 0, t: 'client-sources/response', sourceId, generation, requestId, sessionId,
        outcome: { ok: true, result: { op: 'list-scripts', scripts: [script] } },
      })
    },
    close: vi.fn(),
  }
  const source = { ...host, kind: 'client', capabilities: [
    { type: 'client-runtime', origin: 'https://example.test' }, { type: 'client-sources' },
  ] }
  try {
    sources.receive(connection, { ...open, source })
    session.receive({ id: 1, method: 'Runtime.enable' })
    session.receive({ id: 2, method: 'Runtime.globalLexicalScopeNames' })
    session.receive({ id: 3, method: 'Log.enable' })
    session.receive({ id: 4, method: 'DOM.getDocument', params: { depth: 1 } })
    session.receive({ id: 5, method: 'Page.getFrameTree' })
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(send).toHaveBeenCalledWith({ id: 2, result: { names: ['local'] } })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ method: 'Log.entryAdded' }))
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: 5, result: { frameTree: expect.any(Object) } }))
    expect(send).toHaveBeenCalledWith({
      method: 'Runtime.executionContextCreated', params: { context: expect.objectContaining({ id: -1 }) },
    })
    session.receive({ id: 10, method: 'DOM.getOuterHTML', params: { nodeId: 1 } })
    session.receive({ id: 11, method: 'Debugger.searchInContent', params: { scriptId: 'client:1' } })
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(send).toHaveBeenCalledWith({
      id: 10, result: { outerHTML: '<#document>\n  <host />\n  <clients />\n</#document>' },
    })
    expect(send).toHaveBeenCalledWith({
      id: 11, error: { code: -32000, message: 'Debugger.searchInContent requires scriptId and query' },
    })
    session.receive({ id: 6, method: 'DOM.requestChildNodes', params: { nodeId: 1, depth: 2 } })
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(send).toHaveBeenCalledWith({ method: 'DOM.setChildNodes', params: expect.objectContaining({ parentId: 3 }) })
    const backendNodeId = dom.document().root.backendNodeId
    session.receive({ id: 7, method: 'DOM.describeNode', params: { backendNodeId } })
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(send).toHaveBeenCalledWith({ id: 7, result: { node: expect.objectContaining({ backendNodeId }) } })
    store.replace({ ...host, kind: 'client' }, [{
      sequence: 1, monotonicMs: 0, topic: 'cordis/tree',
      payload: { schemaVersion: 0, revision: 1, objectRegistryId: 'registry', truncated: false,
        root: { kind: 'context', objectHandle: 'root', children: [] } },
    }])
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ method: 'DOM.childNodeInserted' }))
    session.receive({ id: 8, method: 'Debugger.enable' })
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ method: 'Debugger.scriptParsed' }))
    session.receive({ id: 9, method: 'Debugger.setBreakpointByUrl', params: { urlRegex: 'client[.]js$', lineNumber: 0 } })
    expect(send).toHaveBeenCalledWith({ id: 9, error: { code: -32000, message: 'Client native debugging is unavailable' } })
    sources.disconnect(connection, 'closed')
    expect(send).toHaveBeenCalledWith({
      method: 'Runtime.executionContextDestroyed', params: expect.objectContaining({ executionContextId: -1 }),
    })
  } finally {
    session.close()
    native.mockRestore()
    network.close()
    journal.dispose()
    dom.close()
    realms.close()
    clients.close()
    scripts.close()
    sources.close()
  }
})
