// No React here: the root layout is a server component and cannot import the
// hooks of webTheme.ts.

export const THEME_STORAGE_KEY = 'tricigo-theme';
export const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * Runs inline in <head> (app/layout.tsx). It repeats resolveTheme() of webTheme.ts because it
 * has to finish before any bundle downloads; webTheme.test.ts runs both.
 * The CSP of next.config.ts already allows inline scripts, which Next needs.
 * Do not add a hash or a nonce for this one: with either of them the browser
 * ignores 'unsafe-inline' and blocks the scripts of Next.
 */
export const THEME_SCRIPT = `(function(){var t=null;try{t=localStorage.getItem('${THEME_STORAGE_KEY}')}catch(e){}if(t!=='dark'&&t!=='light'){t='light';try{if(matchMedia('${DARK_QUERY}').matches)t='dark'}catch(e){}}document.documentElement.setAttribute('data-theme',t)})()`;
