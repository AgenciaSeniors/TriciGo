// next/navigation for the fixture: the address is the fixture's own (?path=).
const params = () => new URLSearchParams(window.location.search);
export const usePathname = () => params().get('path') ?? '/drivers';
export const useSearchParams = params;
export const useParams = () => ({});
export const useRouter = () => ({ push: go, replace: go, refresh() {}, back() {}, prefetch() {} });

/** Where the page would have gone: the test reads it. */
export function go(href: string) {
  document.documentElement.dataset.wentTo = href;
}
