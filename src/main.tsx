import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import MapView from './world/map/MapView.tsx'

// `?view=map` opens the aerial planning map (src/world/map) instead of the game.
const isMapView = new URLSearchParams(window.location.search).get('view') === 'map'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isMapView ? <MapView /> : <App />}
  </StrictMode>,
)
