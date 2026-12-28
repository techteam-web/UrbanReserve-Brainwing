import { AMENITY_LEVELS, AMENITY_RENDERS, GALLERY, comparison, FLOOR_PLANS, img, isFinder, LANDING, LOCATION, OVERVIEW, towerFloor, unitOf, UNITS } from './content.js'
import { BUILDING, pickedFloor } from './residences.js'

// What the page transition (src/app/Navigator.jsx) needs to know of each screen. A value that is a
// function reads the screen's query (the floor a home's view opens on, the step Residences is at).

// The colour each screen opens on, for the page transition to fade through. Location opens on its
// preloader's veil, which is as pale as paper whatever the map beneath it.
const PAPER = 'var(--color-paper)'
const FOREST = 'var(--color-forest-950)'
export const ROUTE_GROUND = {
  landing: FOREST,
  overview: PAPER,
  // the towers are dark; a floor, the unit finder and its comparisons paper
  residences: (search) => (comparison(search) || isFinder(search) || pickedFloor(search) ? PAPER : FOREST),
  amenities: 'var(--color-forest-900)',
  gallery: 'var(--color-forest-900)',
  views: FOREST,
  location: PAPER,
}

// Which of a page's screens an address opens, where a page has several (Residences' towers, a
// floor, the comparison of plans and of views): moving between two runs the curtain like a new
// page, while a change within one (a floor, a home, a tower) happens in place. Pages not listed are
// told apart by their colour.
export const ROUTE_STEP = {
  residences: (search) => {
    const compared = comparison(search)
    if (compared) return compared.views ? 'views' : 'plans'
    if (isFinder(search)) return 'finder'
    return pickedFloor(search) ? 'floor' : 'towers'
  },
}

// Images decoded behind the curtain before each screen is revealed.
// (Features' are every picture its slides' own data name, found there so the list can't go stale as
// they change, and the sun's felt (art/SunBirds.jsx); not the closing pages', the promised and the
// delivered, the last of its slides)
const picturesIn = (value) =>
  typeof value === 'string' ? (value.startsWith('/assets/img/') ? [value] : []) : value && typeof value === 'object' ? Object.values(value).flatMap(picturesIn) : []
export const ROUTE_IMAGES = {
  landing: [LANDING.image],
  overview: [...new Set([...picturesIn(OVERVIEW), img('sun-felt')])],
  residences: (search) => {
    const compared = comparison(search)
    if (compared) return compared.homes.map((h) => (compared.views ? `${h.floor.tiles}/preview.jpg` : h.unit.plan))
    if (isFinder(search)) return UNITS.map((u) => u.plan)
    const at = pickedFloor(search)
    if (!at) return [BUILDING.image]
    // a floor's plan, the towers for its key, and the home open on it
    const plans = [FLOOR_PLANS.find((p) => p.id === at.tower.id).plan, BUILDING.image]
    return at.flat ? [...plans, unitOf(at.flat).plan] : plans
  },
  // a level's plan, or the render the slideshow is on (see Amenities' address)
  amenities: (search) => {
    const q = new URLSearchParams(search)
    const level = AMENITY_LEVELS.find((l) => l.plan && l.id === q.get('level'))
    if (level) return [level.plan]
    return [(AMENITY_RENDERS[Number(q.get('see'))] ?? AMENITY_RENDERS[0]).image]
  },
  // a level's plan, or the render a gallery tab is on (see the Gallery's address)
  gallery: (search) => {
    const q = new URLSearchParams(search)
    const level = AMENITY_LEVELS.find((l) => l.plan && l.id === q.get('level'))
    if (level) return [level.plan]
    const photos = (GALLERY.find((t) => t.id === q.get('tab')) ?? GALLERY[0]).photos
    return [(photos[Number(q.get('see'))] ?? photos[0]).image]
  },
  views: (search) => [`${towerFloor(search).floor.tiles}/preview.jpg`],
  location: [LOCATION.map],
}
