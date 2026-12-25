export const init = () => {};
export const wrap = (component) => component;
export const captureException = (error) => console.log('[sentry]', String(error?.message ?? error));
export const captureMessage = (message) => console.log('[sentry]', message);
export const addBreadcrumb = () => {};
export const setUser = () => {};
export const setTag = () => {};
export const setContext = () => {};
