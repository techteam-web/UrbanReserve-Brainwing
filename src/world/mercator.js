// A point on the Web Mercator plane (x east, y south, 0..1 round the world; z metres up in the same
// units), as MapLibre's MercatorCoordinate was: the camera eases its moves across this plane.
const CIRC = 40075016.686
const RAD = Math.PI / 180

export class MercatorCoordinate {
  constructor(x, y, z = 0) {
    this.x = x
    this.y = y
    this.z = z
  }

  static fromLngLat([lng, lat], altitude = 0) {
    const y = (1 - Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)) / Math.PI) / 2
    const c = new MercatorCoordinate((lng + 180) / 360, y)
    c.z = altitude * c.meterInMercatorCoordinateUnits()
    return c
  }

  toLngLat() {
    const lat = (2 * Math.atan(Math.exp(Math.PI * (1 - 2 * this.y))) - Math.PI / 2) / RAD
    const at = [this.x * 360 - 180, lat]
    return { lng: at[0], lat: at[1], toArray: () => at }
  }

  meterInMercatorCoordinateUnits() {
    const lat = 2 * Math.atan(Math.exp(Math.PI * (1 - 2 * this.y))) - Math.PI / 2
    return 1 / (CIRC * Math.cos(lat))
  }
}
