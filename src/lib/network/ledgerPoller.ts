import { buildJsonRpcRequest } from '../rpc/buildJsonRpcRequest'
import { toRpcRequestId } from '../rpc/toRpcRequestId'
import { callRpc } from './rpcClient'
import type { LatestLedgerResult, RpcConfig, RpcError } from './types'

export interface LedgerHeadPollOptions {
  rpcConfig: RpcConfig
  intervalMs?: number
  onLedgerChange: (sequence: number) => void
}

const DEFAULT_INTERVAL_MS = 5000

function isRpcError(value: unknown): value is RpcError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof (value as RpcError).message === 'string'
  )
}

export function startLedgerHeadPoll(
  options: LedgerHeadPollOptions,
): () => void {
  const {
    rpcConfig,
    intervalMs = DEFAULT_INTERVAL_MS,
    onLedgerChange,
  } = options

  let lastSequence: number | null = null
  const lifetime = new AbortController()
  let inFlight = false

  const tick = async (): Promise<void> => {
    if (lifetime.signal.aborted || inFlight) return
    inFlight = true

    try {
      const body = buildJsonRpcRequest('getLatestLedger', {}, toRpcRequestId())
      const response = await callRpc<{ result?: LatestLedgerResult }>(
        rpcConfig,
        body,
        lifetime.signal,
      ).catch(() => null)

      // The poll may have stopped while the body was being read.
      if (lifetime.signal.aborted || !response || isRpcError(response)) return
      const sequence = response.result?.sequence
      if (
        typeof sequence !== 'number' ||
        !Number.isSafeInteger(sequence) ||
        sequence < 0
      ) {
        return
      }
      if (lastSequence === null || sequence > lastSequence) {
        lastSequence = sequence
        onLedgerChange(sequence)
      }
    } finally {
      inFlight = false
    }
  }

  // Overflowing delays otherwise become near-zero browser timers.
  const period =
    Number.isFinite(intervalMs) && intervalMs >= 1 && intervalMs <= 2147483647
      ? intervalMs
      : DEFAULT_INTERVAL_MS
  const intervalId = setInterval(tick, period)
  void tick()

  return function stop(): void {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    clearInterval(intervalId)
  }
}
