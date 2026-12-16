import type { HostAgentContext, HostToolExecutionInput } from './dsh.ts'

type HostTools = NonNullable<HostAgentContext['tools']>
type Outcome = { isError: boolean; error?: { info?: { code?: string } } }

export function usesToolBatchExecution(tools: HostTools): boolean {
  // DSH hosts with a batch call API expose root selection and guard checks;
  // hosts before the batch call offer one-execution input and neither method.
  return typeof tools.setExecutor === 'function' || typeof tools.setRoot === 'function'
}

export async function executeHostTool(tools: HostTools, input: HostToolExecutionInput): Promise<Outcome> {
  if (tools.execute === undefined) throw new Error('The DSH tool execution service is unavailable')
  if (!usesToolBatchExecution(tools)) return tools.execute(input)
  const batchTools = tools as unknown as {
    execute(input: {
      calls: { type: 'tool-call'; id: string; name: string; arguments: string }[]
      agent?: HostToolExecutionInput['agent']
      signal: AbortSignal
    }): Promise<{ results?: { callId?: string; result?: Outcome }[] } | undefined>
  }
  const batch = await batchTools.execute({
    calls: [{ type: 'tool-call', id: input.callId, name: input.name, arguments: JSON.stringify(input.arguments) }],
    ...(input.agent === undefined ? {} : { agent: input.agent }),
    signal: input.signal,
  })
  const results = batch?.results
  // A host batch returns one settled outcome per input call, identified by
  // call id; the requested call is matched by that id, and a batch carrying
  // that id more than once is malformed rather than ordered.
  const matches = Array.isArray(results) ? results.filter((entry) => entry?.callId === input.callId) : []
  const match = matches[0]
  if (matches.length !== 1 || typeof match?.result?.isError !== 'boolean') {
    throw new Error('The DSH tool batch did not return the requested call outcome')
  }
  return match.result
}
