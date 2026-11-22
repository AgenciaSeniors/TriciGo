export type RideFinishAnswerError = 'obsolete' | 'retry' | 'unexpected';

/** A stale question is dismissed silently; only transport/lock failures invite a retry. */
export function classifyRideFinishAnswerError(error: unknown): RideFinishAnswerError {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined;
  switch (code) {
    case 'FINISH_RESPONSE_NO_REQUEST':
    case 'FINISH_RESPONSE_RIDE_NOT_ACTIVE':
    case 'FINISH_RESPONSE_NOT_YOUR_RIDE':
      return 'obsolete';
    case 'FINISH_RESPONSE_RETRY':
      return 'retry';
    default:
      return error instanceof Error && code === undefined ? 'retry' : 'unexpected';
  }
}
