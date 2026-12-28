import { Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import Navigator from './app/Navigator'
import Chrome from './app/Chrome'
import FullscreenGate from './app/FullscreenGate'
import RotateHint from './app/RotateHint'
import Intro from './app/Intro'
import SoundSwitch from './app/SoundSwitch'
import { useNav } from './app/nav'
import { usePointerDrift } from './hooks/usePointerDrift'
import Landing from './screens/Landing'
import { SCREENS } from './app/screens'

const { overview: Overview, residences: Residences, amenities: Amenities, gallery: Gallery, views: Views, location: Location } = SCREENS

function Stage() {
  const { shown } = useNav()
  return (
    <main className="fixed inset-0 overflow-hidden">
      {/* renders the location the curtain has committed to, not the live URL; each page's code is its
          own file (app/screens.js), there before the curtain lifts, so nothing waits on it here
          but a page opened straight from its address */}
      <Suspense fallback={null}>
        <Routes location={shown}>
          <Route path="/" element={<Landing />} />
          <Route path="/overview" element={<Overview />} />
          <Route path="/residences" element={<Residences />} />
          <Route path="/amenities" element={<Amenities />} />
          <Route path="/gallery" element={<Gallery />} />
          <Route path="/views" element={<Views />} />
          <Route path="/location" element={<Location />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </main>
  )
}

function Watermark() {
  return (
    <img
      src="/brainwing-watermark.webp"
      alt=""
      aria-hidden="true"
      draggable="false"
      className="watermark"
    />
  )
}

export default function App() {
  usePointerDrift()
  return (
    <Navigator>
      <Stage />
      <Chrome />
      <Intro />
      <SoundSwitch />
      <FullscreenGate />
      <RotateHint />
      <Watermark />
      <div className="grain pointer-events-none fixed inset-0 z-95 hidden opacity-[0.22] mix-blend-soft-light pointer-fine:block" aria-hidden="true" />
    </Navigator>
  )
}
