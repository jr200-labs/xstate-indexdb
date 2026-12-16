export function indexedDbInterruptionReason(
  error: unknown,
): 'transaction_gone' | 'process_suspended' | undefined {
  if (!(error instanceof DOMException) || error.name !== 'UnknownError') return undefined
  if (error.message.endsWith('without an in-progress transaction')) return 'transaction_gone'
  if (error.message === 'Transaction was aborted while its process was suspended')
    return 'process_suspended'
  return undefined
}
