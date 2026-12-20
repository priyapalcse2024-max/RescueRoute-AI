import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import './index.css'
import App from './App.jsx'
import GuideAssistant from './GuideAssistant.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <>
      <App />
      <GuideAssistant />
    </>
  </StrictMode>,
)