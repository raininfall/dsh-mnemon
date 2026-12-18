import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startIdleSweep, type IdleSweepHost } from '../src/host/idle-sweep.ts'

interface Harness {
  sweep: () => Promise<void>
  reviewed: string[]
  errors: unknown[]
  advance(ms: number): Promise<void>
}

const CANDIDATES = ['session-a', 'session-b', 'session-c', 'session-d', 'session-e']

function harness(overrides: Partial<IdleSweepHost> = {}): Harness & { stop: () => void } {
  const reviewed: string[] = []
  const errors: unknown[] = []
  const stop = startIdleSweep({
    at: () => '00:00',
    enabled: () => true,
    parallel: () => 3,
    deadline: () => '23:00',
    candidates: async () => CANDIDATES.slice(0, 3),
    review: async sessionId => { reviewed.push(sessionId); return 'reviewed' },
    onError: error => { errors.push(error) },
    now: () => Date.now(),
    ...overrides,
  })
  return {
    stop,
    reviewed,
    errors,
    sweep: async () => { await vi.advanceTimersByTimeAsync(60_000) },
    advance: async ms => { await vi.advanceTimersByTimeAsync(ms) },
  }
}

describe('startIdleSweep', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-24T23:59:00+08:00'))
  })
  afterEach(() => { vi.useRealTimers() })

  it('reviews every candidate once the wall-clock time arrives', async () => {
    const run = harness()
    expect(run.reviewed).toEqual([])
    await run.sweep()
    expect(run.reviewed.sort()).toEqual(['session-a', 'session-b', 'session-c'])
    run.stop()
  })

  it('never runs more reviews concurrently than the parallel cap', async () => {
    let inFlight = 0
    let peak = 0
    const gates: (() => void)[] = []
    const run = harness({
      parallel: () => 2,
      candidates: async () => CANDIDATES,
      review: async sessionId => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise<void>(resolve => { gates.push(resolve) })
        inFlight -= 1
        run.reviewed.push(sessionId)
        return 'reviewed'
      },
    })
    await run.sweep()
    expect(run.reviewed).toEqual([])
    expect(inFlight).toBe(2)
    gates.shift()?.()
    await run.advance(1)
    expect(inFlight).toBe(2)
    while (gates.length > 0) {
      gates.shift()?.()
      await run.advance(1)
    }
    await run.advance(1)
    expect(peak).toBe(2)
    expect(run.reviewed.sort()).toEqual(CANDIDATES)
    run.stop()
  })

  it('stops launching reviews once the deadline passes and awaits running ones', async () => {
    const started: string[] = []
    const finished: string[] = []
    const run = harness({
      parallel: () => 1,
      deadline: () => '01:00',
      candidates: async () => ['session-a', 'session-b', 'session-c'],
      review: async sessionId => {
        started.push(sessionId)
        await new Promise<void>(resolve => { setTimeout(resolve, 6 * 60 * 60 * 1000) })
        finished.push(sessionId)
        return 'reviewed'
      },
    })
    // Sweep starts at 00:00 with a 01:00 deadline and a pool of one. session-a
    // runs 00:00-06:00; when it finishes the deadline has passed, so b and c
    // never start.
    await run.sweep()
    await run.advance(7 * 60 * 60 * 1000)
    expect(started).toEqual(['session-a'])
    expect(finished).toEqual(['session-a'])
    run.stop()
  })

  it('treats a deadline earlier than the sweep start as the next day', async () => {
    const started: string[] = []
    const run = harness({
      at: () => '22:00',
      parallel: () => 2,
      deadline: () => '01:00',
      candidates: async () => ['session-a', 'session-b', 'session-c'],
      review: async sessionId => {
        started.push(sessionId)
        // Each review runs four hours, so the pool empties only at 02:00.
        await new Promise<void>(resolve => { setTimeout(resolve, 4 * 60 * 60 * 1000) })
        run.reviewed.push(sessionId)
        return 'reviewed'
      },
    })
    // Sweep starts 22:00 the next day; the 01:00 deadline is the morning after that.
    await run.advance(23 * 60 * 60 * 1000)
    expect(started.sort()).toEqual(['session-a', 'session-b'])
    // Both finish at 02:00, past the deadline, so session-c never starts.
    await run.advance(5 * 60 * 60 * 1000)
    expect(started.sort()).toEqual(['session-a', 'session-b'])
    expect(run.reviewed.sort()).toEqual(['session-a', 'session-b'])
    run.stop()
  })

  it('skips the sweep while it is disabled', async () => {
    const run = harness({ enabled: () => false })
    await run.sweep()
    expect(run.reviewed).toEqual([])
    run.stop()
  })

  it('continues with later candidates after one review fails', async () => {
    const run = harness({
      review: async sessionId => {
        if (sessionId === 'session-a') throw new Error('resume failed')
        run.reviewed.push(sessionId)
        return 'reviewed'
      },
    })
    await run.sweep()
    expect(run.reviewed.sort()).toEqual(['session-b', 'session-c'])
    expect(run.errors).toHaveLength(1)
    run.stop()
  })

  it('does not start a second sweep while one is still running', async () => {
    let release: (() => void) | undefined
    const reviewed: string[] = []
    const run = harness({
      candidates: async () => ['session-a'],
      review: async sessionId => {
        reviewed.push(sessionId)
        await new Promise<void>(resolve => { release = resolve })
        return 'reviewed'
      },
    })
    await run.sweep()
    expect(reviewed).toEqual(['session-a'])
    // The next daily tick arrives while the first sweep is still reviewing.
    await run.advance(24 * 60 * 60 * 1000)
    release?.()
    await run.advance(1_000)
    expect(reviewed).toEqual(['session-a'])
    run.stop()
  })

  it('stops reviewing after the disposer runs', async () => {
    const run = harness()
    run.stop()
    await run.advance(60_000)
    expect(run.reviewed).toEqual([])
  })
})
