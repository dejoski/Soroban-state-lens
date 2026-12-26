import type { RpcConfig, RpcError } from './types'

export async function callRpc<T = unknown>(
  config: RpcConfig,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T | RpcError> {
  const cancelled = {
    message: 'Request cancelled',
    code: 'CANCELLED',
    isTimeout: false,
  }
  if (signal?.aborted) return cancelled

  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  const timeoutId = setTimeout(() => controller.abort(), config.timeout)

  try {
    const response = await fetch(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...config.headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })

    // Cover the entire response, including reading a slow body.
    if (!response.ok) {
      const errorText = await response.text().catch((error: unknown) => {
        if (controller.signal.aborted) throw error
        return 'Unknown error'
      })
      return {
        message: `HTTP ${response.status}: ${response.statusText}`,
        code: response.status,
        details: errorText,
        isTimeout: false,
      }
    }

    const data = await response.json()
    return data as T
  } catch (error) {
    if (signal?.aborted) return cancelled
    if (
      (error instanceof Error && error.name === 'AbortError') ||
      (error instanceof DOMException && error.name === 'AbortError')
    ) {
      return {
        message: 'Request timeout',
        code: 'TIMEOUT',
        details: `Request timed out after ${config.timeout}ms`,
        isTimeout: true,
      }
    }

    if (error instanceof TypeError && error.message.includes('fetch')) {
      return {
        message: 'Network error',
        code: 'NETWORK_ERROR',
        details: error.message,
        isTimeout: false,
      }
    }

    return {
      message: error instanceof Error ? error.message : 'Unknown error',
      code: 'UNKNOWN_ERROR',
      details: error,
      isTimeout: false,
    }
  } finally {
    clearTimeout(timeoutId)
    signal?.removeEventListener('abort', cancel)
  }
}
