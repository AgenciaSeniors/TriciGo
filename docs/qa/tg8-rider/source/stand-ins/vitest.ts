// The stand-ins of @tricigo/screen-test use vi.fn; in a browser a function that does nothing is enough.
const fn = (impl?: (...args: unknown[]) => unknown) => Object.assign((...args: unknown[]) => impl?.(...args), {
  mockImplementation: () => fn(), mockResolvedValue: () => fn(), mockReturnValue: () => fn(), mockClear: () => undefined, mockReset: () => undefined,
});
export const vi = { fn, spyOn: () => fn() };
export const beforeEach = () => undefined;
export const afterEach = () => undefined;
