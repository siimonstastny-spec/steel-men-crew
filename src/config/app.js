// STEEL MEN: Crew - application constants (name, version, link back to the RTS).
// All paths are relative: the project also runs as the lab `labs/crew/` inside the RTS.

/** Game name (brand shown in the menu title and the page title; not translated). "Brand: Subtitle" - the menu splits it at the colon */
export const GAME_NAME = 'STEEL MEN: Crew';
export const GAME_NAME_SEPARATOR = ': ';
export const CREW_VERSION = 'poc-0.24';

/** Page paths containing this part mean the project runs as a lab inside the RTS */
export const LAB_PATH_PART = '/labs/';
/** Back to STEEL MEN when running as a lab (relative to labs/crew/index.html) */
export const RTS_LAB_URL = '../../index.html';
/** Back to STEEL MEN when running on its own on this computer (the local RTS server) */
export const RTS_LOCAL_URL = 'http://localhost:8080/';
export const LOCAL_HOSTS = ['localhost', '127.0.0.1'];
/** Back to STEEL MEN from Crew's own web site (GitHub Pages; "site" in lab.json is the address of this one) */
export const RTS_WEB_URL = 'https://siimonstastny-spec.github.io/steel-men/';

/** Where the "Back to STEEL MEN" button leads (evaluated when called: needs `location`) */
export function rtsUrl(pathname = globalThis.location?.pathname ?? '', hostname = globalThis.location?.hostname ?? '') {
  if (pathname.includes(LAB_PATH_PART)) return RTS_LAB_URL;
  return LOCAL_HOSTS.includes(hostname) ? RTS_LOCAL_URL : RTS_WEB_URL;
}

/** Boot loader and other session-scoped keys (all browser storage keys of this project start with the prefix) */
export const STORAGE_PREFIX = 'steelMenCrew.';
