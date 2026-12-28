import { differs, oracleProperty, pass } from '@tanstack/oracles'
import * as fc from 'fast-check'
import { expect, it, vi } from 'vitest'
import { Reader } from '../../src/viewer-lists.ts'
import { bench, git, pullUrl, repository, scratch, shellTurn } from '../harness.ts'

type Round = { waitFirst: boolean; frames: number[]; abort: boolean }
const law = 'Each read takes only the latest frame in its burst. Cancellation ends a waiting read and all later reads.'

function model(history: Round[]) {
  const stop = history.findIndex(round => round.abort)
  return history.map((round, index) => stop >= 0 && index >= stop ? null : round.frames.at(-1))
}

async function drive(history: Round[], observe: (key: string, value: unknown) => void) {
  const controller = new AbortController()
  const reader = new Reader<number>(controller.signal)
  const stream = reader.frames()[Symbol.asyncIterator]()
  try {
    for (const [index, { waitFirst, frames, abort }] of history.entries()) {
      const waiting = waitFirst ? stream.next() : undefined
      for (const frame of frames) reader.push(frame)
      if (abort) controller.abort()
      const read = await (waiting ?? stream.next())
      observe(String(index), read.done ? null : read.value)
    }
  } finally {
    reader.dispose()
    await stream.return?.()
  }
}

oracleProperty<Round[], ReturnType<typeof model>>({
  id: 'forge-latest-viewer-frame',
  owns: ['packages/experimental/client-ui-forge/src/viewer-lists.ts'],
  law: {
    statement: law,
    authority: 'packages/experimental/client-ui-forge/src/viewer-lists.ts#Reader',
    limits: 'One consumer, one synchronous burst per read. No network polling or provider timing.',
  },
  histories: {
    arbitrary: fc.array(fc.record({
      waitFirst: fc.boolean(), frames: fc.array(fc.integer(), { minLength: 1, maxLength: 5 }),
      abort: fc.constantFrom(false, false, false, true),
    }), { minLength: 1, maxLength: 10 }),
    runs: 48, fixedSeeds: [7353],
    fixed: [{
      name: 'a waiting reader skips intermediate updates and cannot resume after abort',
      history: [
        { waitFirst: true, frames: [1, 2], abort: false },
        { waitFirst: false, frames: [3, 4], abort: true },
        { waitFirst: true, frames: [5], abort: false },
      ],
    }],
  },
  model, driver: drive,
  check: (_, trace, expected) => {
    for (const [index, frame] of expected.entries()) {
      const mismatch = differs(String(index), law, trace[index]?.value, frame)
      if (mismatch) return mismatch
    }
    return pass
  },
})

it('uses a one-shot cancellation listener and wakes an empty stream', async () => {
  const controller = new AbortController()
  const subscribe = vi.spyOn(controller.signal, 'addEventListener')
  const reader = new Reader<number>(controller.signal)
  try {
    const next = reader.frames()[Symbol.asyncIterator]().next()
    controller.abort()
    await expect(next).resolves.toMatchObject({ done: true })
    expect(subscribe).toHaveBeenCalledWith('abort', expect.any(Function), { once: true })
  } finally {
    reader.dispose()
    subscribe.mockRestore()
  }
})

it('checks cancellation before resolving the provider, preserves activity and surfaces stale merges', async ({ onTestFinished }) => {
  const { path, remove } = await scratch('forge-review-oracle-')
  onTestFinished(remove)
  const { ctx, session, provider } = await bench(path)
  onTestFinished(() => ctx.fiber.dispose())
  const url = pullUrl(7)
  const signal = new AbortController().signal
  const canceled = AbortSignal.abort(new Error('review closed'))
  const stream = ctx.forgePanel.reviewChangeRequest('unrecognized', canceled)
  await expect(stream[Symbol.asyncIterator]().next()).rejects.toThrow('review closed')

  const activity = { items: [], truncated: false, viewerCanComment: true }
  provider.discussion.readActivity = () => Promise.resolve(activity)
  await expect(ctx.forgePanel.reviewActivity(url, signal)).resolves.toEqual(activity)
  shellTurn(session, 1, [{ callId: 'create', command: 'gh pr create --fill', output: url + '\n' }])
  provider.actionResult = { code: 'stale', message: 'Head changed' }
  await expect(ctx.forgePanel.merge(session, url, 'squash', 'a'.repeat(40), signal))
    .rejects.toMatchObject({ code: 'forgePanel/stale-head', message: 'Head changed' })
})

it('resolves the branch tip independently of the checkout and clears inherited worktree selectors', async ({ onTestFinished }) => {
  const { path, remove } = await scratch('forge-branch-oracle-')
  onTestFinished(remove)
  const repo = await repository(path)
  await git(repo, 'checkout', '-q', '-b', 'topic')
  await git(repo, 'commit', '--allow-empty', '-m', 'topic-only')
  const tip = await git(repo, 'rev-parse', 'HEAD')
  await git(repo, 'checkout', '-q', 'main')
  const { ctx, session } = await bench(repo)
  onTestFinished(() => ctx.fiber.dispose())
  const spawn = vi.spyOn(ctx.subprocess, 'spawn')
  try {
    const result = await ctx.forgePanel.localCommits(session, 'refs/heads/topic', null, new AbortController().signal)
    expect(result.headSha).toBe(tip)
    expect(result.commits.map(commit => commit.title)).toEqual(['topic-only'])
    expect(spawn).toHaveBeenCalled()
    for (const [spec] of spawn.mock.calls) expect(spec.env).toHaveProperty('GIT_WORK_TREE', undefined)
  } finally {
    spawn.mockRestore()
  }
})
