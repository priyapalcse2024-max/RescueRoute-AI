import { useState } from 'react'

const API_BASE_URL =
  import.meta.env.VITE_API_URL || 'http://localhost:3001'

const hospitalSearchEndpoints = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

const buttonStyle = {
  position: 'fixed',
  right: 24,
  bottom: 24,
  zIndex: 1000,
  border: 0,
  borderRadius: 999,
  padding: '13px 18px',
  color: '#10201b',
  background: '#8de0c1',
  fontWeight: 700,
  boxShadow: '0 8px 28px #0008',
  cursor: 'pointer',
}

const panelStyle = {
  position: 'fixed',
  right: 24,
  bottom: 84,
  zIndex: 1000,
  width: 'min(380px, calc(100vw - 32px))',
  height: 'min(540px, calc(100vh - 120px))',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  border: '1px solid #375148',
  borderRadius: 16,
  color: '#edf5f1',
  background: '#101918',
  boxShadow: '0 16px 50px #0009',
  fontFamily: 'Arial, sans-serif',
}

async function loadHospitalsNear(latitude, longitude) {
  const query = `
    [out:json][timeout:20];
    (
      node["amenity"="hospital"](around:10000,${latitude},${longitude});
      way["amenity"="hospital"](around:10000,${latitude},${longitude});
      relation["amenity"="hospital"](around:10000,${latitude},${longitude});
    );
    out center tags;
  `

  let lastError

  for (const endpoint of hospitalSearchEndpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }),
      })

      if (!response.ok) throw new Error(`Map search returned ${response.status}`)

      const data = await response.json()

      return data.elements
        .map((item) => {
          const tags = item.tags || {}
          const point = item.lat
            ? [item.lat, item.lon]
            : item.center
              ? [item.center.lat, item.center.lon]
              : null

          if (!point) return null

          return {
            name: tags.name || tags['name:en'] || 'Hospital (name not listed)',
            address: [tags['addr:suburb'], tags['addr:city']]
              .filter(Boolean)
              .join(', '),
            latitude: point[0],
            longitude: point[1],
          }
        })
        .filter(Boolean)
        .slice(0, 12)
    } catch (error) {
      lastError = error
    }
  }

  throw lastError || new Error('Public hospital search is unavailable.')
}

export default function GuideAssistant() {
  const [open, setOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [sharingLocation, setSharingLocation] = useState(false)
  const [error, setError] = useState('')
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: 'Hi! I can help with general preparedness and public hospital listings. For urgent help, contact your local emergency services directly.',
    },
  ])

  async function sendQuestion(text, hospitals = []) {
    setMessages((current) => [...current, { role: 'user', text }])
    setQuestion('')
    setError('')
    setBusy(true)

    try {
      const response = await fetch(`${API_BASE_URL}/api/guide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text, hospitals }),
      })

      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'The guide is unavailable.')

      setMessages((current) => [
        ...current,
        { role: 'assistant', text: data.answer },
      ])
    } catch (requestError) {
      setError(
        requestError.message.includes('Failed to fetch')
          ? 'Could not reach the guide. Please try again shortly.'
          : requestError.message,
      )
    } finally {
      setBusy(false)
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const text = question.trim()
    if (!text || busy) return

    const asksForHospitals =
      /hospital|clinic|near me|nearby|closest|nearest|location|address/i.test(text)

    if (asksForHospitals) {
      setError('For nearby listings, choose “Share location & find hospitals”.')
      return
    }

    await sendQuestion(text)
  }

  function shareLocationAndSearch() {
    if (!navigator.geolocation) {
      setError('Location is not available. Use hospital search on the main page instead.')
      return
    }

    setError('')
    setSharingLocation(true)

    navigator.geolocation.getCurrentPosition(
      async (result) => {
        try {
          const hospitals = await loadHospitalsNear(
            result.coords.latitude,
            result.coords.longitude,
          )
          const text =
            question.trim() ||
            'Show nearby hospital listings and summarize the closest options.'

          setSharingLocation(false)
          await sendQuestion(text, hospitals)
        } catch {
          setSharingLocation(false)
          setError('Public hospital search is busy. Try the hospital search on the main page.')
        }
      },
      () => {
        setSharingLocation(false)
        setError('Location permission was not granted. You can search by area on the main page.')
      },
      { enableHighAccuracy: true, timeout: 12000 },
    )
  }

  return (
    <>
      {open && (
        <section style={panelStyle} aria-label="RescueRoute preparedness guide">
          <header style={{ padding: 16, borderBottom: '1px solid #293835', background: '#15221f' }}>
            <h2 style={{ margin: 0, fontSize: 15 }}>RescueRoute Guide</h2>
            <p style={{ margin: '6px 0 0', color: '#a4b6ae', fontSize: 11, lineHeight: 1.5 }}>
              General preparedness information and public map listings. Not medical advice.
            </p>
          </header>

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto', padding: 14 }} aria-live="polite">
            {messages.map((message, index) => (
              <div
                key={`${message.role}-${index}`}
                style={{
                  alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start',
                  maxWidth: '88%',
                  padding: '10px 12px',
                  borderRadius: 12,
                  background: message.role === 'user' ? '#28483c' : '#1b2a27',
                  color: '#e7f1ec',
                  fontSize: 12,
                  lineHeight: 1.55,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {message.text}
              </div>
            ))}
            {busy && <div style={{ color: '#a4b6ae', fontSize: 12 }}>Checking…</div>}
          </div>

          {error && <p role="alert" style={{ margin: '0 14px 8px', color: '#ffaaa5', fontSize: 11 }}>{error}</p>}

          <button
            type="button"
            onClick={shareLocationAndSearch}
            disabled={busy || sharingLocation}
            style={{ margin: '0 12px 10px', padding: 10, border: '1px solid #375148', borderRadius: 8, color: '#c4f0df', background: '#1b302a', cursor: 'pointer' }}
          >
            {sharingLocation ? 'Searching nearby…' : '◎ Share location & find hospitals'}
          </button>

          <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 8, padding: 12, borderTop: '1px solid #293835' }}>
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask a preparedness question…"
              aria-label="Ask the guide"
              maxLength={1000}
              style={{ flex: 1, minWidth: 0, padding: 11, border: '1px solid #344541', borderRadius: 8, color: '#edf5f1', background: '#0b1213', fontSize: 12 }}
            />
            <button type="submit" disabled={busy} style={{ border: 0, borderRadius: 8, padding: '0 13px', color: '#10201b', background: '#8de0c1', fontWeight: 700, cursor: 'pointer' }}>
              Send
            </button>
          </form>
        </section>
      )}

      <button style={buttonStyle} onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {open ? 'Close guide' : '✳ Ask RescueRoute Guide'}
      </button>
    </>
  )
}