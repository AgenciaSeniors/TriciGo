/** Reject when `work` has not answered in `ms`. It keeps going: its late answer is ignored. */
export function limited<T>(work: () => T | Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
    void (async () => work())().then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
