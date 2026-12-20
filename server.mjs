import 'dotenv/config'
import express from 'express'

const app = express()
const port = process.env.PORT || 3001

const allowedOrigins = [
  'http://localhost:5173',
  process.env.FRONTEND_URL,
].filter(Boolean)

app.use((req, res, next) => {
  const origin = req.headers.origin

  if (allowedOrigins.includes(origin)) {
    res.header('Access-Control-Allow-Origin', origin)
  }

  res.header('Vary', 'Origin')
  res.header('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.header('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

app.use(express.json({ limit: '10kb' }))

async function findNearbyHospitals(latitude, longitude) {
  const query = `
    [out:json][timeout:20];
    (
      node["amenity"="hospital"](around:10000,${latitude},${longitude});
      way["amenity"="hospital"](around:10000,${latitude},${longitude});
      relation["amenity"="hospital"](around:10000,${latitude},${longitude});
    );
    out center tags;
  `

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ]

  let lastError

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }),
      })

      if (!response.ok) throw new Error(`Map service returned ${response.status}`)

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
            address: [tags['addr:suburb'], tags['addr:city']].filter(Boolean).join(', '),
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

  throw lastError || new Error('Hospital search services are unavailable.')
}

async function askGemini(apiKey, question, hospitalContext) {
  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent'

  const body = {
    systemInstruction: {
      parts: [{
        text: `You are RescueRoute Guide, an educational emergency-preparedness assistant. Reply briefly and calmly in the user's language. Never diagnose, prescribe treatment, or claim to contact emergency services. If someone may be in immediate danger, tell them to contact local emergency services and follow the operator's instructions. For hospital questions, use only supplied public listings. Say listings may be incomplete or outdated. Never invent details or claim results are medically ranked. Context: ${hospitalContext}`,
      }],
    },
    contents: [{ role: 'user', parts: [{ text: question }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 400 },
  }

  let lastMessage = ''

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1800))

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    })

    const data = await response.json()

    if (response.ok) {
      const answer = data.candidates?.[0]?.content?.parts
        ?.map((part) => part.text || '')
        .join('')
        .trim()

      if (answer) return answer
      lastMessage = 'Gemini returned an empty answer.'
    } else {
      lastMessage = data.error?.message || `Gemini returned ${response.status}`
      if (response.status !== 429 && response.status < 500) break
    }
  }

  throw new Error(lastMessage || 'Gemini is unavailable.')
}

app.post('/api/guide', async (req, res) => {
  const question = String(req.body?.question || '').trim()
  const location = req.body?.location

  if (!question || question.length > 1000) {
    return res.status(400).json({ error: 'Enter a question under 1000 characters.' })
  }

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return res.status(500).json({ error: 'Gemini key is missing from backend settings.' })
  }

  let hospitalContext = 'No location or hospital results were supplied.'

  if (location) {
    const latitude = Number(location.latitude)
    const longitude = Number(location.longitude)

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return res.status(400).json({ error: 'Location coordinates are invalid.' })
    }

    try {
      const hospitals = await findNearbyHospitals(latitude, longitude)
      hospitalContext = hospitals.length
        ? `Public OpenStreetMap hospital listings near the user's shared location: ${JSON.stringify(hospitals)}. Listings may be incomplete or outdated; tell the user to verify details directly.`
        : 'No hospital listings were returned near the shared location. Do not invent hospitals.'
    } catch (error) {
      console.error('OpenStreetMap search failed:', error.message)
      hospitalContext = 'Public hospital search services are unavailable. Do not invent a list.'
    }
  }

  try {
    const answer = await askGemini(apiKey, question, hospitalContext)
    return res.json({ answer })
  } catch (error) {
    console.error('Gemini request failed:', error.message)
    return res.status(502).json({
      error: 'The AI service is busy right now. Please try again shortly.',
    })
  }
})

app.listen(port, '0.0.0.0', () => {
  console.log(`RescueRoute AI backend running on port ${port}`)
})