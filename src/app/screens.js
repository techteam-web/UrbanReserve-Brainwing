import { lazy } from 'react'

/*
 * Each page's code, in a file of its own, fetched only when the page is first wanted: the curtain waits
 * for it as it does for the page's pictures (Navigator), and a pointer resting on its tab in the dock
 * fetches it ahead. Home's is in the app's own file, as the first screen. Fetched once, kept.
 */
const LOADERS = {
  overview: () => import('../screens/Overview'),
  residences: () => import('../screens/Residences'),
  amenities: () => import('../screens/Amenities'),
  gallery: () => import('../screens/Gallery'),
  views: () => import('../screens/Views'),
  location: () => import('../screens/Location'),
}
const loading = {}
// the page's code on its way (resolves at once for Home, and once a page has been fetched)
export const loadScreen = (id) => (LOADERS[id] ? (loading[id] ??= LOADERS[id]()) : Promise.resolve())
// the pages as React draws them, each from its own file
export const SCREENS = Object.fromEntries(Object.keys(LOADERS).map((id) => [id, lazy(() => loadScreen(id))]))
