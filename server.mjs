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

app.use(express.json({ limit: '20kb' }))

async function askGemini(apiKey, question, hospitals) {
  const hospitalContext = hospitals.length
    ? `Public OpenStreetMap hospital listings supplied for this request: ${JSON.stringify(hospitals)}. Listings may be incomplete or outdated. Use only these names and addresses; do not invent distances, opening status, phone numbers, services, or medical rankings.`
    : 'No nearby hospital listings were supplied. Do not invent a hospital list.'

  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{
            text: `You are RescueRoute Guide, an educational emergency-preparedness assistant. Reply briefly and calmly in the user's language. Never diagnose, prescribe treatment, or claim to contact emergency services. If someone may be in immediate danger, tell them to contact local emergency services and follow the operator's instructions. For hospital questions, use only supplied listings and say they may be incomplete or outdated. Context: ${hospitalContext}`,
          }],
        },
        contents: [{ role: 'user', parts: [{ text: question }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 400 },
      }),
    },
  )

  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.error?.message || `Gemini returned ${response.status}`)
  }

  const answer = data.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || '')
    .join('')
    .trim()

  if (!answer) throw new Error('Gemini returned an empty answer.')
  return answer
}

app.post('/api/guide', async (req, res) => {
  const question = String(req.body?.question || '').trim()
  const hospitals = Array.isArray(req.body?.hospitals)
    ? req.body.hospitals.slice(0, 12)
    : []

  if (!question || question.length > 1000) {
    return res.status(400).json({ error: 'Enter a question under 1000 characters.' })
  }

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return res.status(500).json({ error: 'Gemini key is missing from backend settings.' })
  }

  try {
    const answer = await askGemini(apiKey, question, hospitals)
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