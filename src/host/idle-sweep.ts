import { nextOccurrence } from './review-clock.ts'

/**
 * A daily sweep that reviews stored Sessions the per-agent clock cannot reach.
 * The per-agent clock only exists while a Session is loaded, so Sessions that
 * finished before the wall-clock time are never reviewed. The sweep re-reads
 * its settings on every tick so configuration changes apply without a restart.
 */
export interface IdleSweepHost {
  /** Local `HH:MM` wall-clock time the sweep runs at. */
  at(): string
  /** Whether the sweep may run at all. */
  enabled(): boolean
  /** Maximum Session reviews running at the same time during one sweep. */
  parallel(): number
  /** Local `HH:MM` time after which no new review may start this sweep. */
  deadline(): string
  /** Session ids eligible for review, longest-waiting first. */
  candidates(signal: AbortSignal): Promise<readonly string[]>
  /** Review one Session; concurrent runs must not overlap. */
  review(sessionId: string, signal: AbortSignal): Promise<IdleSweepReviewOutcome>
  /** Report a sweep or per-Session failure without stopping later Sessions. */
  onError?(error: unknown): void
  /** Injectable clock for tests. */
  now?(): number
}

/**
 * Result of one attempted Session review. `skipped` means the Session needed no
 * review at that moment, for example already handled by its own clock or not admitted.
 */
export type IdleSweepReviewOutcome = 'reviewed' | 'skipped' | 'failed'

/**
 * Run one sweep per day at {@link IdleSweepHost.at}; a start never runs a catch-up
 * sweep, so occurrences missed while the Host was down are not replayed. One sweep
 * runs at most {@link IdleSweepHost.parallel} reviews concurrently and stops launching
 * new reviews once {@link IdleSweepHost.deadline} has passed, so a long backlog drains
 * through the whole window instead of a fixed per-run count. Reviews already running
 * when the deadline passes are awaited.
 * @param host - sweep settings, candidate source, and per-Session review.
 * @returns a disposer that cancels the pending timer and the running sweep.
 */
export function startIdleSweep(host: IdleSweepHost): () => void {
  const now = host.now ?? Date.now
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let running = false

  const arm = (): void => {
    if (stopped) return
    if (timer !== undefined) clearTimeout(timer)
    // Look one second ahead so a sweep that runs exactly on the wall-clock time
    // arms the next day instead of re-arming itself.
    const due = nextOccurrence(host.at(), new Date(now() + 1_000)).getTime()
    timer = setTimeout(() => { void run() }, Math.max(0, due - now()))
    timer.unref?.()
  }

  const reviewOne = async (sessionId: string): Promise<void> => {
    try {
      await host.review(sessionId, controller.signal)
    } catch (error) {
      host.onError?.(error)
    }
  }

  const run = async (): Promise<void> => {
    if (stopped || controller.signal.aborted) return
    // A sweep longer than a day can still be running when the next tick arrives; one pass is enough.
    if (running) {
      arm()
      return
    }
    running = true
    try {
      if (host.enabled()) {
        const candidates = await host.candidates(controller.signal)
        const parallel = Math.max(1, host.parallel())
        // A deadline at or before the sweep start belongs to the following day,
        // so the launch window may cross midnight.
        const deadline = nextOccurrence(host.deadline(), new Date(now())).getTime()
        const inFlight = new Set<Promise<void>>()
        for (const sessionId of candidates) {
          if (stopped || controller.signal.aborted || now() >= deadline) break
          if (inFlight.size >= parallel) await Promise.race(inFlight)
          if (stopped || controller.signal.aborted || now() >= deadline) break
          const task = reviewOne(sessionId).finally(() => { inFlight.delete(task) })
          inFlight.add(task)
        }
        while (inFlight.size > 0) await Promise.race(inFlight)
      }
    } catch (error) {
      host.onError?.(error)
    } finally {
      running = false
      arm()
    }
  }

  arm()

  return () => {
    stopped = true
    controller.abort(new Error('idle sweep stopped'))
    if (timer !== undefined) clearTimeout(timer)
  }
}
