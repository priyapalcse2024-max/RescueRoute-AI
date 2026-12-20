import { useEffect, useMemo, useState } from 'react'
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from 'react-leaflet'
import L from 'leaflet'
import './App.css'

const overpassEndpoints = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

const preparednessTips = [
  'If someone is in immediate danger, move to a safer place if possible and contact your local emergency services.',
  'Tell a trusted adult or emergency operator your location and describe what is happening as clearly as you can.',
  'Keep important contacts, essential medicines, and emergency supplies easy to find before you need them.',
]

const hospitalIcon = L.divIcon({
  className: 'hospital-marker',
  html: '<span>+</span>',
  iconSize: [34, 34],
  iconAnchor: [17, 17],
})

const currentLocationIcon = L.divIcon({
  className: 'current-marker',
  html: '<span></span>',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
})

function MapFocus({ center, zoom }) {
  const map = useMap()

  useEffect(() => {
    if (center) map.flyTo(center, zoom, { duration: 0.8 })
  }, [center, map, zoom])

  return null
}

function distanceKm(from, to) {
  const radians = (degrees) => (degrees * Math.PI) / 180
  const [lat1, lon1] = from
  const [lat2, lon2] = to
  const dLat = radians(lat2 - lat1)
  const dLon = radians(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) *
      Math.cos(radians(lat2)) *
      Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

async function geocodePlace(place) {
  const url = new URL('https://nominatim.openstreetmap.org/search')
  url.searchParams.set('q', place)
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('limit', '1')

  const response = await fetch(url)
  if (!response.ok) throw new Error('Location search is temporarily unavailable.')

  const results = await response.json()
  if (!results.length) throw new Error('Location not found. Try a nearby city or area.')

  return [Number(results[0].lat), Number(results[0].lon)]
}

async function fetchHospitals(center) {
  const [lat, lon] = center
  const query = `
    [out:json][timeout:25];
    (
      node["amenity"="hospital"](around:15000,${lat},${lon});
      way["amenity"="hospital"](around:15000,${lat},${lon});
      relation["amenity"="hospital"](around:15000,${lat},${lon});
    );
    out center tags;
  `

  let lastError

  for (const endpoint of overpassEndpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }),
      })

      if (!response.ok) throw new Error('Hospital search service is busy. Try again shortly.')

      const data = await response.json()
      const hospitals = data.elements
        .map((item) => {
          const tags = item.tags || {}
          const point = item.lat
            ? [item.lat, item.lon]
            : item.center
              ? [item.center.lat, item.center.lon]
              : null

          if (!point) return null

          return {
            id: item.id,
            name: tags.name || tags['name:en'] || 'Hospital (name not listed)',
            type: tags.healthcare || tags.amenity || 'Hospital',
            address: [tags['addr:suburb'], tags['addr:city']].filter(Boolean).join(', '),
            position: point,
            distance: distanceKm(center, point),
          }
        })
        .filter(Boolean)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 30)

      return hospitals
    } catch (error) {
      lastError = error
    }
  }

  throw lastError || new Error('Could not search OpenStreetMap right now.')
}

async function fetchRoute(from, to) {
  const [fromLat, fromLon] = from
  const [toLat, toLon] = to
  const url = `https://router.project-osrm.org/route/v1/driving/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson`

  const response = await fetch(url)
  if (!response.ok) throw new Error('Route service is unavailable. Please try again.')

  const data = await response.json()
  const route = data.routes?.[0]
  if (!route) throw new Error('No route found for these locations.')

  return {
    points: route.geometry.coordinates.map(([longitude, latitude]) => [latitude, longitude]),
    distanceKm: route.distance / 1000,
    durationMinutes: route.duration / 60,
  }
}

function App() {
  const [place, setPlace] = useState('')
  const [center, setCenter] = useState(null)
  const [userPosition, setUserPosition] = useState(null)
  const [hospitals, setHospitals] = useState([])
  const [selected, setSelected] = useState(null)
  const [route, setRoute] = useState(null)
  const [tipIndex, setTipIndex] = useState(0)
  const [loading, setLoading] = useState(false)
  const [routeLoading, setRouteLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const mapCenter = selected?.position || center || [20.5937, 78.9629]

  const routeSummary = useMemo(() => {
    if (!route) return ''
    return `${route.distanceKm.toFixed(1)} km · about ${Math.max(
      1,
      Math.round(route.durationMinutes),
    )} min by car`
  }, [route])

  async function searchAt(position, label) {
    setLoading(true)
    setError('')
    setNotice('')
    setRoute(null)
    setSelected(null)
    setCenter(position)

    try {
      const results = await fetchHospitals(position)
      setHospitals(results)
      setNotice(
        results.length
          ? `${results.length} OpenStreetMap hospital listing${results.length === 1 ? '' : 's'} found near ${label}. Check details with the facility.`
          : `No hospital listings found near ${label}. Try another area.`,
      )
    } catch (searchError) {
      setHospitals([])
      setError(searchError.message)
    } finally {
      setLoading(false)
    }
  }

  async function handleSearch(event) {
    event.preventDefault()
    if (!place.trim()) {
      setError('Enter a city or area to search.')
      return
    }

    setLoading(true)
    setError('')
    setNotice('Finding that place…')

    try {
      const position = await geocodePlace(place.trim())
      await searchAt(position, place.trim())
    } catch (searchError) {
      setError(searchError.message)
      setLoading(false)
    }
  }

  function handleMyLocation() {
    setError('')
    setNotice('Requesting permission to use your location…')

    if (!navigator.geolocation) {
      setNotice('')
      setError('Location is not available in this browser. Search by city or area instead.')
      return
    }

    navigator.geolocation.getCurrentPosition(
      async (result) => {
        const position = [result.coords.latitude, result.coords.longitude]
        setUserPosition(position)
        await searchAt(position, 'your location')
      },
      () => {
        setNotice('')
        setError('Location permission was not granted. You can search by city or area instead.')
      },
      { enableHighAccuracy: true, timeout: 12000 },
    )
  }

  async function handleRoute(hospital) {
    const origin = userPosition || center
    setSelected(hospital)
    setRoute(null)
    setError('')

    if (!origin) {
      setNotice('First search for a city or use your location, then preview a route.')
      return
    }

    setRouteLoading(true)
    setNotice('Loading a driving route preview…')

    try {
      const result = await fetchRoute(origin, hospital.position)
      setRoute(result)
      setNotice('Demo route only. Confirm directions and conditions independently; contact local emergency services for urgent help.')
    } catch (routeError) {
      setError(routeError.message)
      setNotice('')
    } finally {
      setRouteLoading(false)
    }
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#home">
          <span className="brand-mark">R</span>
          <span>RescueRoute <b>AI</b></span>
        </a>

        <p className="side-label">YOUR TOOLKIT</p>
        <a className="nav-item active" href="#resources">⌕ <span>Find resources</span></a>
        <a className="nav-item" href="#map">↗ <span>Map and route</span></a>
        <a className="nav-item" href="#guide">✳ <span>Preparedness guide</span></a>

        <div className="sidebar-bottom">
          <div className="help-card">
            <span className="help-icon">i</span>
            <b>Need urgent help?</b>
            <p>This website does not contact emergency services.</p>
            <a href="https://www.google.com/search?q=local+emergency+number" target="_blank" rel="noreferrer">
              Find your local emergency number ↗
            </a>
          </div>
          <p className="demo-note">Educational project · Open map data</p>
        </div>
      </aside>

      <section className="main-content" id="home">
        <header className="topbar">
          <div className="mobile-brand"><span className="brand-mark">R</span> RescueRoute AI</div>
          <span className="location-pill"><i /> OPEN MAP RESOURCE FINDER</span>
        </header>

        <div className="content-wrap">
          <section className="welcome">
            <div>
              <p className="eyebrow">A CLEARER WAY TO FIND HELP</p>
              <h1>Find support<br /><span>when it matters.</span></h1>
              <p className="welcome-copy">
                Search public map listings and preview a route. In an emergency,
                contact your local emergency services directly.
              </p>
            </div>
            <div className="welcome-art" aria-hidden="true"><span>✚</span></div>
          </section>

          <section className="search-panel" id="resources">
            <div className="search-heading">
              <div><p className="eyebrow">OPENSTREETMAP SEARCH</p><h2>Where do you need help?</h2></div>
              <button className="location-button" onClick={handleMyLocation}>◎ Use my location</button>
            </div>

            <form className="search-box" onSubmit={handleSearch}>
              <span className="search-icon">⌕</span>
              <input
                value={place}
                onChange={(event) => setPlace(event.target.value)}
                placeholder="Enter a city or neighborhood…"
                aria-label="City or neighborhood"
              />
              <button type="submit" disabled={loading}>{loading ? 'Searching…' : 'Find hospitals →'}</button>
            </form>

            {error && <p className="message error-message" role="alert">{error}</p>}
            {notice && <p className="message notice-message" role="status">{notice}</p>}
          </section>

          <section className="results-layout">
            <div className="results-column">
              <div className="section-heading">
                <div><p className="eyebrow">PUBLIC MAP LISTINGS</p><h2>Nearby hospitals <span className="count-badge">{hospitals.length}</span></h2></div>
                {hospitals.length > 0 && <span className="small-label">Sorted by distance</span>}
              </div>

              {loading ? (
                <div className="state-card"><span className="spinner" /> Searching OpenStreetMap…</div>
              ) : hospitals.length ? (
                <div className="hospital-list">
                  {hospitals.map((hospital) => (
                    <article className="hospital-card" key={`${hospital.id}-${hospital.name}`}>
                      <div className="hospital-icon">✚</div>
                      <div className="hospital-info">
                        <h3>{hospital.name}</h3>
                        <p>{hospital.type}{hospital.address ? ` · ${hospital.address}` : ''}</p>
                        <div className="hospital-meta">
                          <span>↗ {hospital.distance.toFixed(1)} km straight-line</span>
                          <span>OpenStreetMap data</span>
                        </div>
                      </div>
                      <button className="route-button" onClick={() => handleRoute(hospital)}>
                        {routeLoading && selected?.id === hospital.id ? 'Loading…' : 'Preview route →'}
                      </button>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="state-card">
                  {center
                    ? 'No results yet. Try another city or neighborhood.'
                    : 'Search a city or share your location to find nearby map listings.'}
                </div>
              )}

              <p className="data-note">
                Map listings may be incomplete or outdated. Names and locations are
                from OpenStreetMap contributors; confirm details directly.
              </p>

              {routeSummary && <p className="route-summary">Route preview: {routeSummary}</p>}
            </div>

            <aside className="map-card" id="map">
              <div className="map-topline">
                <div><p className="eyebrow">OPENSTREETMAP</p><h3>Interactive map</h3></div>
                <span className="map-badge">LIVE TILES</span>
              </div>
              <div className="live-map">
                <MapContainer center={mapCenter} zoom={center ? 12 : 5} scrollWheelZoom className="leaflet-map">
                  <MapFocus center={mapCenter} zoom={center ? 12 : 5} />
                  <TileLayer
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  />
                  {hospitals.map((hospital) => (
                    <Marker
                      key={hospital.id}
                      position={hospital.position}
                      icon={hospitalIcon}
                      eventHandlers={{ click: () => setSelected(hospital) }}
                    >
                      <Popup>
                        <b>{hospital.name}</b><br />
                        OpenStreetMap listing · verify details
                      </Popup>
                    </Marker>
                  ))}
                  {userPosition && <Marker position={userPosition} icon={currentLocationIcon}><Popup>Your device location</Popup></Marker>}
                  {route && <Polyline positions={route.points} pathOptions={{ color: '#8de0c1', weight: 5, opacity: 0.85 }} />}
                </MapContainer>
              </div>
              <p className="map-caption">
                {route ? routeSummary : 'Select a hospital to preview a driving route.'}
                {' '}Route previews are not for emergency navigation.
              </p>
            </aside>
          </section>

          <section className="guide-card" id="guide">
            <div className="guide-symbol">✳</div>
            <div className="guide-content">
              <p className="eyebrow">RESCUEROUTE GUIDE · GENERAL PREPAREDNESS</p>
              <h2>One practical preparedness reminder</h2>
              <p>{preparednessTips[tipIndex]}</p>
              <span className="guide-disclaimer">General information only · Not medical advice or a replacement for emergency services.</span>
            </div>
            <button className="guide-next" onClick={() => setTipIndex((tipIndex + 1) % preparednessTips.length)}>
              Another tip →
            </button>
          </section>

          <footer>
            <span>RescueRoute AI</span>
            <span>Educational project · OpenStreetMap contributors</span>
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">Map attribution ↗</a>
          </footer>
        </div>
      </section>
    </main>
  )
}

export default App