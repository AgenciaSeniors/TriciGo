/** The server's rule for a reason (ops_set_driver_status, the assist actions): 3 characters or more. */
export function isReasonValid(reason: string): boolean {
  return reason.trim().length >= 3;
}
