require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const https = require('https');
const fs   = require('fs');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const app = express();

// Secure Express headers (allow fonts, styles and CDN scripts)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com", "https://kit.fontawesome.com", "https://ka-f.fontawesome.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://cdnjs.cloudflare.com", "https://ka-f.fontawesome.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com", "https://ka-f.fontawesome.com"],
      connectSrc: ["'self'", "https://api.open-meteo.com", "https://generativelanguage.googleapis.com", "https://ka-f.fontawesome.com"],
      imgSrc: ["'self'", "data:", "https://*"],
    }
  }
}));

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Rate limiter: 100 requests per minute per IP to secure endpoints
const limiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 100,
  message: { error: 'Too many requests from this IP, please try again after 60 seconds.' }
});
app.use('/api/', limiter);

// ── Gemini Setup (with multi-key fallback) ────────────────────────────────────
const rawKeys = [];
if (process.env.GEMINI_API_KEY) {
  process.env.GEMINI_API_KEY.split(',').forEach(k => rawKeys.push(k.trim()));
}

const API_KEYS = rawKeys.filter(Boolean).filter((val, idx, self) => self.indexOf(val) === idx);

if (API_KEYS.length === 0) {
  console.error('\n❌  No GEMINI_API_KEY found – please add it and restart.\n');
  process.exit(1);
}

console.log(`\n🔑 Initialized API key pool with ${API_KEYS.length} key(s).`);

let currentKeyIndex = 0;

/**
 * Rotates the API key pool index to the next available key.
 * @returns {number} The updated current key index.
 */
function getNextKeyIndex() {
  currentKeyIndex = (currentKeyIndex + 1) % API_KEYS.length;
  return currentKeyIndex;
}

/**
 * Executes a Gemini model operation with automatic key rotation and model failover retry logic.
 * Cycles through the API key pool first. If a model fails entirely across all keys, 
 * downscales/fails over to alternative lightweight models in the modelsToTry array.
 * 
 * @param {Function} operation - The async callback function executing the Gemini action.
 * @param {boolean} [isJson=false] - Whether to request the model response in JSON mode.
 * @returns {Promise<any>} Resolves with the result of the successfully executed operation callback.
 * @throws {Error} Throws if all keys and fallback models are completely exhausted.
 */
async function runWithRetry(operation, isJson = false) {
  const modelsToTry = [
    'gemini-2.0-flash',
    'gemini-3.1-flash-lite',
    'gemini-2.0-flash-lite'
  ];

  for (const modelName of modelsToTry) {
    let attempts = 0;
    const maxAttempts = API_KEYS.length;

    while (attempts < maxAttempts) {
      const keyIdx = currentKeyIndex;
      const key = API_KEYS[keyIdx];
      const masked = key ? (key.substring(0, 10) + '...' + key.substring(key.length - 5)) : 'NONE';

      try {
        console.log(`🤖 Requesting model "${modelName}" with key index ${keyIdx} (${masked})...`);
        const client = new GoogleGenerativeAI(key);
        let targetModel = client.getGenerativeModel({ model: modelName });

        if (isJson) {
          targetModel = client.getGenerativeModel({
            model: modelName,
            generationConfig: { responseMimeType: 'application/json' },
          });
        }

        return await operation(targetModel, client);
      } catch (err) {
        console.error(`❌ Gemini Error [${modelName}] using key index ${keyIdx} (${masked}):`, err.message);

        const isQuotaError = 
          err.message.includes('429') || 
          err.message.includes('quota') || 
          err.message.includes('ResourceExhausted') || 
          err.message.includes('limit') ||
          err.message.includes('User Location is not supported') ||
          err.message.includes('Service Unavailable') ||
          err.message.includes('demand');

        if (isQuotaError && API_KEYS.length > 1) {
          const nextIdx = getNextKeyIndex();
          console.warn(`🔄 Rate limit/Quota/Error hit. Rotating key index from ${keyIdx} to ${nextIdx}...`);
          attempts++;
        } else {
          // If only 1 key or not a quota error, break to try the next model
          break;
        }
      }
    }
    console.warn(`⚠️ Model "${modelName}" exhausted or failed on all keys. Trying next fallback model...`);
  }
  throw new Error('All models and Gemini API keys in the fallback pool have been rate limited or exhausted.');
}

// ── Shared FIFA 2026 Context ──────────────────────────────────────────────────
const FIFA_CONTEXT = `
You are StadiumIQ 2026, the official AI operations intelligence assistant for FIFA World Cup 2026.

TOURNAMENT OVERVIEW:
- Event: FIFA World Cup 2026 (June 11 – July 19, 2026)
- Host Nations: United States, Canada, Mexico (first three-nation hosting)
- Format: 48 teams, 104 matches (expanded from 32 teams)
- Expected Attendance: 5.4 million fans across all matches
- Grand Final: MetLife Stadium, East Rutherford, NJ — July 19, 2026

USA VENUES:
- MetLife Stadium (NY/NJ): 82,500 cap | Host of Final
- SoFi Stadium (Los Angeles): 70,240 cap
- AT&T Stadium (Dallas): 80,000 cap
- Levi's Stadium (San Francisco): 68,500 cap
- Lumen Field (Seattle): 68,740 cap
- Gillette Stadium (Boston): 65,878 cap
- Lincoln Financial Field (Philadelphia): 68,532 cap
- Arrowhead Stadium (Kansas City): 76,416 cap
- Hard Rock Stadium (Miami): 64,767 cap
- NRG Stadium (Houston): 72,220 cap
- Mercedes-Benz Stadium (Atlanta): 71,000 cap

CANADA VENUES:
- BC Place (Vancouver): 54,000 cap
- BMO Field (Toronto): 45,000 cap (expanded)

MEXICO VENUES:
- Estadio Akron (Guadalajara): 49,850 cap
- Estadio Azteca (Mexico City): 87,523 cap | Largest venue
- Estadio BBVA (Monterrey): 53,500 cap

FIFA 2026 GREEN GOALS: 30% carbon reduction vs 2018, zero single-use plastics, 100% renewable energy at venues.
`;

// ── Helper: wrap generate call with error details and multi-key fallback ───
async function geminiGenerate(prompt) {
  return await runWithRetry(async (model) => {
    const result = await model.generateContent(prompt);
    return result.response.text();
  });
}

// ── 1. Fan Assistant Chat (Multilingual) ──────────────────────────────────────
app.post('/api/chat', async (req, res) => {
  try {
    const { message, language = 'English', history = [] } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }

    const systemIntro = `${FIFA_CONTEXT}

You are a warm, helpful multilingual fan assistant for FIFA World Cup 2026.
CRITICAL: Respond ONLY in ${language}. Do not switch languages.

Your expertise covers:
- Seat finding and section navigation inside any FIFA 2026 venue
- Food & beverage stalls, halal/vegan/dietary options
- Match schedules, results, and bracket information
- Lost & found procedures
- Medical services and first-aid locations
- Merchandise stores and official FIFA items
- Photography and fan rules inside stadiums
- Ticket scanning and entry procedures
- Transportation to/from stadiums
- Accessibility services and special needs support
- Weather and what to bring to the stadium
- Emergency procedures

Keep responses friendly, concise (3-5 sentences unless detailed info is needed), and always specific to FIFA World Cup 2026.`;

    const chatHistory = [
      { role: 'user', parts: [{ text: systemIntro }] },
      {
        role: 'model',
        parts: [{ text: `Understood! I am StadiumIQ 2026, your FIFA World Cup assistant. I will respond in ${language}. How can I help you today?` }]
      },
      ...history.map((m) => ({
        role: m.role === 'ai' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }))
    ];

    const responseText = await runWithRetry(async (model) => {
      const chat = model.startChat({ history: chatHistory });
      const result = await chat.sendMessage(message.trim());
      return result.response.text();
    });

    res.json({ response: responseText });
  } catch (err) {
    console.error('Chat error:', err.message);
    res.status(500).json({ error: 'AI chat failed', details: err.message });
  }
});

// ── 2. Smart Navigation ───────────────────────────────────────────────────────
app.post('/api/navigate', async (req, res) => {
  try {
    const { from, to, accessibility = false, stadium = 'MetLife Stadium' } = req.body;
    if (!from || !to) return res.status(400).json({ error: 'From and To locations are required' });

    const prompt = `${FIFA_CONTEXT}

You are a precision navigation expert inside ${stadium} during FIFA World Cup 2026.

NAVIGATION REQUEST:
- Starting Point: ${from}
- Destination: ${to}
- Stadium: ${stadium}
- Accessibility Mode: ${accessibility ? 'YES — provide ONLY wheelchair/mobility-accessible route with ramps and elevators' : 'Standard walking route'}

REQUIRED OUTPUT FORMAT (use exactly these headers):

## 📍 Route Overview
[1-line summary of the route]

## 🚶 Step-by-Step Directions
[Numbered list of precise steps. Each step includes direction (turn left/right), landmark, and estimated walking time]

## ⏱️ Estimated Time
[Total walking time and distance]

## 🏷️ Key Landmarks
[Bullet list of notable landmarks/signs to look for along the route]
${
  accessibility
    ? `
## ♿ Accessibility Features
[All elevators, ramps, accessible restrooms, and support stations along this route]`
    : ''
}

## ⚠️ Important Notes
[Any warnings: congested areas, construction, ticketed zones requiring credential checks]

Be very specific. Use real stadium geography terms (concourse levels, gate letters, section numbers).`;

    const directions = await geminiGenerate(prompt);
    res.json({ directions });
  } catch (err) {
    console.error('Navigation error:', err.message);
    res.status(500).json({ error: 'Navigation failed', details: err.message });
  }
});

// ── 3. Crowd Intelligence ─────────────────────────────────────────────────────
app.post('/api/crowd-analysis', async (req, res) => {
  try {
    const { stadium = 'MetLife Stadium', sections, matchPhase = 'Pre-match' } = req.body;

    const defaultSections = [
      { name: 'North Gate Entry', current: 6800, capacity: 8000 },
      { name: 'South Gate Entry', current: 7600, capacity: 8000 },
      { name: 'East Wing — Sections 100-130', current: 5200, capacity: 6000 },
      { name: 'West Wing — Sections 200-230', current: 4100, capacity: 6000 },
      { name: 'VIP North Lounge', current: 2900, capacity: 3000 },
      { name: 'VIP South Lounge', current: 2100, capacity: 3000 },
      { name: 'Food Court — Level 2', current: 3900, capacity: 2000 },
      { name: 'Concourse A — Lower Bowl', current: 4800, capacity: 4000 },
      { name: 'Parking Lot A (Main)', current: 3200, capacity: 4500 },
      { name: 'Fan Zone Plaza', current: 8500, capacity: 10000 }
    ];
    const activeSections = sections || defaultSections;

    const prompt = `${FIFA_CONTEXT}

You are the Crowd Intelligence AI for ${stadium} during a FIFA World Cup 2026 match.
Current match phase: ${matchPhase}

REAL-TIME CROWD DENSITY DATA:
${activeSections
  .map(
    (s) =>
      `- ${s.name}: ${s.current.toLocaleString()} / ${s.capacity.toLocaleString()} (${Math.round((s.current / s.capacity) * 100)}% capacity)`
  )
  .join('\n')}

REQUIRED OUTPUT FORMAT:

## 🚨 Risk Level
[ONE of: 🟢 LOW | 🟡 MEDIUM | 🟠 HIGH | 🔴 CRITICAL] — [1-sentence justification]

## ⚡ Critical Areas (Immediate Attention Required)
[List only sections at ≥95% capacity with specific recommended actions]

## 🔄 Crowd Flow Optimization
[3-5 specific rerouting or redistribution actions with exact locations]

## 👮 Immediate Staff Actions (Next 5 Minutes)
[Numbered priority list for operations staff]

## 📈 15-Minute Forecast
[Predicted crowd movement based on match phase with specific expected increases/decreases]

## 🚨 Protocol Triggers
[List any emergency protocols that should be activated or kept on standby given current data]

Be authoritative, specific, and safety-first. Reference specific section names from the data.`;

    const analysis = await geminiGenerate(prompt);
    res.json({ analysis, sections: activeSections });
  } catch (err) {
    console.error('Crowd analysis error:', err.message);
    res.status(500).json({ error: 'Crowd analysis failed', details: err.message });
  }
});

// ── 4. Transport Planner ──────────────────────────────────────────────────────
app.post('/api/transport', async (req, res) => {
  try {
    const { location, matchTime, matchDate, preference, stadium = 'MetLife Stadium' } = req.body;
    if (!location || !matchTime) return res.status(400).json({ error: 'Location and match time are required' });

    const prompt = `${FIFA_CONTEXT}

You are a FIFA World Cup 2026 Transportation Intelligence Specialist.

FAN TRANSPORT REQUEST:
- Fan's Current Location: ${location}
- Destination Stadium: ${stadium}
- Match Date: ${matchDate || 'Today (July 2026)'}
- Kick-off Time: ${matchTime}
- Preferred Mode: ${preference || 'Any / Best Available'}

REQUIRED OUTPUT FORMAT:

## 🗓️ Journey Summary
[One-line overview of the recommended journey]

## ⏰ Departure Schedule
| Depart At | From | Via | Arrive |
|-----------|------|-----|--------|
[Fill with specific times and routes]

## 🚇 Step-by-Step Route
[Numbered steps with specific station/stop names, line names, transfer points]

## 💰 Cost Estimate
[Breakdown by transport segment in USD]

## 🔄 Backup Options
1. [Alternative 1 with time and cost]
2. [Alternative 2 with time and cost]

## 🏟️ Stadium Arrival Guide
- **Recommended Gate:** [Which gate based on section if known]
- **Security:** [Tips for faster security screening]
- **Parking:** [If applicable, parking lot info and shuttle info]
- **FIFA Match Day Tips:** [2-3 specific tips for this venue]

## 🔙 Return Journey
[Brief post-match transport plan with expected wait times]

Use real public transport routes specific to the area. Be very time-specific.`;

    const plan = await geminiGenerate(prompt);
    res.json({ plan });
  } catch (err) {
    console.error('Transport error:', err.message);
    res.status(500).json({ error: 'Transport planning failed', details: err.message });
  }
});

// ── 5. Accessibility Assistant ────────────────────────────────────────────────
app.post('/api/accessibility', async (req, res) => {
  try {
    const { needType, location = 'Main Entrance', stadium = 'MetLife Stadium' } = req.body;
    if (!needType) return res.status(400).json({ error: 'Need type is required' });

    const prompt = `${FIFA_CONTEXT}

You are an Accessibility & Inclusion Specialist for ${stadium} during FIFA World Cup 2026.
FIFA 2026 is committed to the most accessible World Cup in history.

ACCESSIBILITY REQUEST:
- Need Type: ${needType}
- Fan's Current Location: ${location}
- Stadium: ${stadium}

REQUIRED OUTPUT FORMAT:

## ♿ Immediate Services Available
[Specific services available RIGHT NOW for ${needType} at ${stadium}]

## 🗺️ Accessible Route from ${location}
[Step-by-step accessible directions, noting ALL elevators, ramps, wide corridors, and rest points]

## 🏟️ Stadium Accommodations
[Complete list of accommodations specifically for ${needType} — seating, facilities, services]

## 👥 Staff & Support
- **Accessibility Desk:** [Location and hours]
- **Dedicated Staff:** [How to identify and request help]
- **Companion Policy:** [Rules for support persons/companions]

## 🚻 Accessible Facilities Map
[List of accessible restrooms, first aid, prayer rooms, quiet spaces near the fan's location]

## 🚨 Emergency Procedures
[Specific evacuation plan and support available for ${needType}]

## 📞 Key Contacts
| Service | Contact / Location |
|---------|-------------------|
[Fill with relevant accessibility contacts]

Use a warm, respectful, empowering tone. Be very specific and practical.`;

    const assistance = await geminiGenerate(prompt);
    res.json({ assistance });
  } catch (err) {
    console.error('Accessibility error:', err.message);
    res.status(500).json({ error: 'Accessibility assistance failed', details: err.message });
  }
});

// ── 6. Sustainability Insights ────────────────────────────────────────────────
app.post('/api/sustainability', async (req, res) => {
  try {
    const {
      energy = 2400,
      water = 850000,
      waste = 18,
      recycling = 62,
      attendance = 75000,
      stadium = 'MetLife Stadium'
    } = req.body;

    const prompt = `${FIFA_CONTEXT}

You are the FIFA World Cup 2026 Sustainability Intelligence Analyst for ${stadium}.
FIFA 2026 Target: 30% carbon reduction vs Qatar 2022, zero single-use plastics, 100% renewable energy.

TODAY'S REAL-TIME SUSTAINABILITY METRICS:
- Energy Consumption: ${energy} MWh
- Water Usage: ${water.toLocaleString()} gallons
- Total Waste Generated: ${waste} metric tons
- Recycling Rate: ${recycling}%
- Today's Attendance: ${attendance.toLocaleString()} fans
- Stadium: ${stadium}
- Date: FIFA World Cup 2026 Match Day

REQUIRED OUTPUT FORMAT:

## 🌿 Sustainability Score: [X/100]
[Scoring breakdown with explanation for each metric]

## 📊 Benchmark vs. FIFA 2026 Targets
| Metric | Today | Target | Status |
|--------|-------|--------|--------|
[Fill table for each metric]

## 🚨 Sustainability Alerts
[Any metrics in red zone that need immediate operational response]

## ⚡ Top 5 Immediate Actions
[Numbered priority actions operations staff can take TODAY to improve scores]

## 🌍 Carbon Footprint Estimate
- Today's event CO2e: [X metric tons]
- Per fan CO2e: [X kg]
- Compared to typical FIFA match: [X% better/worse]

## 👥 Fan Engagement Initiatives
[3 specific actions fans can take today to help hit green goals]

## 📈 End-of-Day Projection
[Predicted final metrics by stadium closure]

Use specific numbers and percentages. Reference real FIFA 2026 Green Goal targets.`;

    const insights = await geminiGenerate(prompt);
    res.json({ insights });
  } catch (err) {
    console.error('Sustainability error:', err.message);
    res.status(500).json({ error: 'Sustainability insights failed', details: err.message });
  }
});

// ── 7. Operations Command ─────────────────────────────────────────────────────
app.post('/api/operations', async (req, res) => {
  try {
    const {
      incident,
      severity = 'Medium',
      location,
      resources = [],
      stadium = 'MetLife Stadium'
    } = req.body;
    if (!incident || !location) return res.status(400).json({ error: 'Incident and location are required' });

    const prompt = `${FIFA_CONTEXT}

You are the AI Operations Commander for ${stadium} during FIFA World Cup 2026.
You provide authoritative, life-safety-prioritized incident response protocols.

INCIDENT REPORT — ${new Date().toLocaleTimeString()}:
- Incident Type: ${incident}
- Severity: ${severity} (Low / Medium / High / Critical)
- Location: ${location}
- Stadium: ${stadium}
- Available Resources: ${resources.length > 0 ? resources.join(', ') : 'Standard stadium resources (security, medical, technical, crowd management)'}

REQUIRED OUTPUT FORMAT:

## 🚨 INCIDENT STATUS: ${severity.toUpperCase()}
[One-sentence situational assessment]

## ⚡ IMMEDIATE ACTIONS — T+0 to T+5 Minutes
[Numbered list of actions to execute RIGHT NOW, in priority order]

## 👥 RESOURCE DEPLOYMENT
| Resource | Quantity | Deployment Location | Action |
|----------|----------|--------------------|----|
[Fill with specific deployments]

## 📡 COMMUNICATIONS SEQUENCE
[Ordered list: who to notify, in what sequence, what to say, what channel/radio]

## 👤 FAN MANAGEMENT
[Specific crowd management actions for affected and adjacent areas]

## 📊 ESCALATION CRITERIA
[Specific conditions that trigger escalation to next severity level]

## ⏱️ ESTIMATED RESOLUTION
[Realistic timeline with milestones]

## 📝 DOCUMENTATION CHECKLIST
[Items to record for incident report — timestamps, actions, personnel involved]

Be direct, military-precise, and life-safety-first. Use command language.`;

    const protocol = await geminiGenerate(prompt);
    res.json({ protocol });
  } catch (err) {
    console.error('Operations error:', err.message);
    res.status(500).json({ error: 'Operations command failed', details: err.message });
  }
});

// ── 8. Volunteer Briefing Generator ──────────────────────────────────────────
app.post('/api/volunteer-brief', async (req, res) => {
  try {
    const {
      role,
      zone,
      matchDetails = 'FIFA World Cup 2026 Match',
      experience = 'First-time volunteer'
    } = req.body;
    if (!role || !zone) return res.status(400).json({ error: 'Role and zone are required' });

    const prompt = `${FIFA_CONTEXT}

You are the FIFA World Cup 2026 Volunteer Operations Director.
Generate an official, comprehensive match-day briefing document.

VOLUNTEER PROFILE:
- Role: ${role}
- Assigned Zone/Area: ${zone}
- Match: ${matchDetails}
- Experience Level: ${experience}
- Briefing Date: ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}

REQUIRED OUTPUT FORMAT:

---
# 🏆 FIFA WORLD CUP 2026 — VOLUNTEER BRIEFING
## Role: ${role} | Zone: ${zone}
---

## 👋 Welcome Message
[Warm, motivating welcome from the Volunteer Director — 2-3 sentences]

## 🎯 Your Mission Today
[Clear purpose statement for this specific role]

## 📋 Duties & Responsibilities
[Detailed bulleted list of specific tasks for ${role} in ${zone}]

## ⏰ Today's Schedule
| Time | Activity |
|------|----------|
[Full shift schedule from arrival to departure]

## 📞 Key Contacts — Quick Reference
| Situation | Contact | How to Reach |
|-----------|---------|-------------|
[At least 6 specific contact scenarios]

## ✅ DO's
[Bulleted list of best practices and required actions]

## ❌ DON'Ts
[Bulleted list of prohibited behaviors and common mistakes]

## 🚨 Emergency Protocols
- **Medical:** [Specific action]
- **Security:** [Specific action]
- **Evacuation:** [Specific action]
- **Lost Fan/Child:** [Specific action]

## 🌍 FIFA Code of Conduct (Key Points)
[5 bullet points of most relevant conduct standards]

## 💪 Closing Note
[2-3 sentences of genuine inspiration — you are part of history]

---
*Generated by StadiumIQ 2026 AI Operations Platform*

Format as a professional PDF-ready briefing document.`;

    const briefing = await geminiGenerate(prompt);
    res.json({ briefing });
  } catch (err) {
    console.error('Volunteer briefing error:', err.message);
    res.status(500).json({ error: 'Volunteer briefing failed', details: err.message });
  }
});

// ──────────────────────────────────────────────────────
// DISK CACHE SYSTEM
// - Responses stored in ./data/*.json
// - TTL configured via .env (DASHBOARD_CACHE_TTL_MINUTES, WEATHER_CACHE_TTL_MINUTES)
// - On every request: serve cache if fresh, call API only when stale
// - No background polling; API only called when a user opens the page AND cache is stale
// - Stale cache served as fallback if API fails
// ──────────────────────────────────────────────────────
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const CACHE_CFG = {
  dashboard: {
    file: path.join(DATA_DIR, 'dashboard-cache.json'),
    ttl:  parseInt(process.env.DASHBOARD_CACHE_TTL_MINUTES || '30'),
  },
  weather: {
    dir: DATA_DIR,
    ttl: parseInt(process.env.WEATHER_CACHE_TTL_MINUTES  || '15'),
  },
};

/**
 * Reads and parses cached JSON data from disk.
 * @param {string} file - Absolute file path to cache target.
 * @returns {Object|null} Parses cached payload or returns null if missing/malformed.
 */
function readCache(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { return null; }
}

/**
 * Checks if the cached payload is still within its TTL timeframe.
 * @param {Object} cache - Loaded cache container with fetchedAt timestamp.
 * @param {number} ttlMin - Time-to-live parameter in minutes.
 * @returns {boolean} True if the cache is still fresh, false otherwise.
 */
function isFresh(cache, ttlMin) {
  if (!cache?.fetchedAt) return false;
  return (Date.now() - new Date(cache.fetchedAt).getTime()) < ttlMin * 60_000;
}

/**
 * Writes data payload to disk as JSON along with the current fetch timestamp.
 * @param {string} file - Absolute file path to cache target.
 * @param {Object} data - Raw data payload to store.
 * @returns {string} The ISO string timestamp when the data was saved.
 */
function saveCache(file, data) {
  const payload = { fetchedAt: new Date().toISOString(), data };
  fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
  return payload.fetchedAt;
}

/**
 * Calculates the exact age of a cached entry in minutes.
 * @param {Object} cache - Loaded cache container with fetchedAt timestamp.
 * @returns {number|null} The age in minutes, or null if cache is invalid.
 */
function cacheAge(cache) {
  if (!cache?.fetchedAt) return null;
  return Math.round((Date.now() - new Date(cache.fetchedAt).getTime()) / 60_000);
}

// Dedup lock — prevents simultaneous Gemini calls when many users open the page at once
const _lock = {};

// ──────────────────────────────────────────────────────
// Open-Meteo helpers
// ──────────────────────────────────────────────────────
function httpsGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); }
        catch (e) { reject(new Error('JSON parse: ' + e.message)); }
      });
    }).on('error', reject);
  });
}

const WEATHER_CODES = {
  0:'Clear Sky',1:'Mainly Clear',2:'Partly Cloudy',3:'Overcast',
  45:'Foggy',48:'Icy Fog',
  51:'Light Drizzle',53:'Moderate Drizzle',55:'Dense Drizzle',
  61:'Light Rain',63:'Moderate Rain',65:'Heavy Rain',
  71:'Light Snow',73:'Moderate Snow',75:'Heavy Snow',77:'Snow Grains',
  80:'Rain Showers',81:'Heavy Showers',82:'Violent Showers',
  95:'Thunderstorm',96:'Thunderstorm w/ Hail',99:'Heavy Thunderstorm',
};

function weatherIcon(code) {
  if (code <= 1)  return 'fa-sun';
  if (code <= 3)  return 'fa-cloud-sun';
  if (code <= 67) return 'fa-cloud-rain';
  if (code <= 77) return 'fa-snowflake';
  if (code <= 82) return 'fa-cloud-showers-heavy';
  return 'fa-cloud-bolt';
}

const VENUES = {
  metlife:   { lat:40.8135, lon:-74.0745,  name:'MetLife Stadium, NJ' },
  sofi:      { lat:33.9535, lon:-118.3392, name:'SoFi Stadium, LA' },
  atnt:      { lat:32.7473, lon:-97.0945,  name:'AT&T Stadium, Dallas' },
  levis:     { lat:37.4033, lon:-121.9694, name:"Levi's Stadium, SF" },
  hardrock:  { lat:25.9580, lon:-80.2389,  name:'Hard Rock Stadium, Miami' },
  azteca:    { lat:19.3029, lon:-99.1506,  name:'Estadio Azteca, Mexico City' },
  bbva:      { lat:25.6692, lon:-100.3087, name:'Estadio BBVA, Monterrey' },
  lumen:     { lat:47.5952, lon:-122.3316, name:'Lumen Field, Seattle' },
  arrowhead: { lat:39.0489, lon:-94.4839,  name:'Arrowhead Stadium, Kansas City' },
  nrg:       { lat:29.6847, lon:-95.4107,  name:'NRG Stadium, Houston' },
};

// ── 9. Weather with disk cache (Open-Meteo, no API key) ─────────────────
app.get('/api/weather', async (req, res) => {
  const venueKey = (req.query.venue || 'metlife').toLowerCase();
  const cacheFile = path.join(DATA_DIR, `weather-${venueKey}.json`);
  const ttl = CACHE_CFG.weather.ttl;

  // 1. Serve fresh cache immediately — NO API call
  const cached = readCache(cacheFile);
  if (isFresh(cached, ttl)) {
    const age = cacheAge(cached);
    console.log(`📦 Weather [${venueKey}]: from cache (${age} min old, TTL ${ttl} min)`);
    return res.json({ ...cached.data, _source:'cache', _cachedAt:cached.fetchedAt, _ageMin:age });
  }

  // 2. Cache stale/missing — fetch from Open-Meteo
  const v = VENUES[venueKey] || VENUES.metlife;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${v.lat}&longitude=${v.lon}` +
    `&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m,apparent_temperature` +
    `&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto`;

  try {
    console.log(`🌐 Weather [${venueKey}]: fetching from Open-Meteo (cache was ${cacheAge(cached) ?? 'missing'} min old)...`);
    const raw = await httpsGet(url);
    const cur = raw.current;
    const code = cur.weather_code;
    const data = {
      temperature: Math.round(cur.temperature_2m),
      feelsLike:   Math.round(cur.apparent_temperature),
      description: WEATHER_CODES[code] || 'Partly Cloudy',
      windSpeed:   Math.round(cur.wind_speed_10m),
      humidity:    Math.round(cur.relative_humidity_2m),
      icon:        weatherIcon(code),
      code, venue: v.name,
    };
    const savedAt = saveCache(cacheFile, data);
    console.log(`✅ Weather [${venueKey}]: saved to ./data/weather-${venueKey}.json (TTL: ${ttl} min)`);
    return res.json({ ...data, _source:'api', _cachedAt:savedAt });

  } catch (err) {
    console.error(`❌ Weather fetch error:`, err.message);
    // Fallback to stale cache if available
    if (cached) {
      console.log(`⚠️  Weather: serving stale cache (${cacheAge(cached)} min old) as fallback`);
      return res.json({ ...cached.data, _source:'stale-cache', _cachedAt:cached.fetchedAt });
    }
    return res.status(503).json({ error:'Weather unavailable', details:err.message });
  }
});

// ── 10. Dashboard Data — Gemini + disk cache ───────────────────────
app.get('/api/dashboard', async (req, res) => {
  const cacheFile  = CACHE_CFG.dashboard.file;
  const ttl        = CACHE_CFG.dashboard.ttl;
  const forceRefresh = req.query.refresh === '1';

  // 1. Serve fresh cache — no Gemini call at all
  if (!forceRefresh) {
    const cached = readCache(cacheFile);
    if (isFresh(cached, ttl)) {
      const age = cacheAge(cached);
      const expiresIn = ttl - age;
      console.log(`📦 Dashboard: from cache (${age} min old, expires in ~${expiresIn} min)`);
      return res.json({ ...cached.data, _source:'cache', _cachedAt:cached.fetchedAt, _expiresInMin:expiresIn });
    }
  }

  // 2. Dedup lock — if a Gemini call is already in-flight, wait 3s then serve cache
  if (_lock.dashboard) {
    console.log('⏳ Dashboard: fetch already in progress, waiting 3s...');
    await new Promise(r => setTimeout(r, 3000));
    const lockCache = readCache(cacheFile);
    if (lockCache) return res.json({ ...lockCache.data, _source:'cache', _cachedAt:lockCache.fetchedAt });
    // Lock holder failed and no cache — fall through to try again
    _lock.dashboard = false;
  }

  // 3. Call Gemini — only when cache is stale or missing
  _lock.dashboard = true;
  // Safety: auto-release lock after 30s to prevent permanent lockout
  const lockTimeout = setTimeout(() => { _lock.dashboard = false; }, 30000);
  const cached = readCache(cacheFile);
  console.log(`🤖 Dashboard: calling Gemini (cache was ${cacheAge(cached) ?? 'missing'} min old, TTL ${ttl} min)...`);

  const today   = new Date().toLocaleDateString('en-US', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
  const timeNow = new Date().toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit' });

  // Compact prompt to minimize input tokens
  const prompt = `FIFA World Cup 2026 match-day data for ${today} ${timeNow}. Return ONLY valid JSON, no markdown:
{"liveMatch":{"homeTeam":"Brazil","homeFlag":"🇧🇷","awayTeam":"France","awayFlag":"🇫🇷","group":"Group G","venue":"MetLife Stadium","kickoff":"20:00 ET","phase":"2nd Half","minute":67,"homeScore":1,"awayScore":1,"isLive":true},"stats":{"attendance":78420,"capacity":82500,"crowdDensity":88,"volunteers":1240,"securityPersonnel":820,"medicalStaff":110},"todaysMatches":[{"time":"14:00","homeTeam":"Germany","homeFlag":"🇩🇪","awayTeam":"Japan","awayFlag":"🇯🇵","score":"2-1","status":"final","venue":"AT&T Stadium","venueCode":"AT&T","group":"Group E","minute":null},{"time":"LIVE","homeTeam":"Brazil","homeFlag":"🇧🇷","awayTeam":"France","awayFlag":"🇫🇷","score":"1-1","status":"live","venue":"MetLife Stadium","venueCode":"MetLife","group":"Group G","minute":67},{"time":"23:00","homeTeam":"Spain","homeFlag":"🇪🇸","awayTeam":"Portugal","awayFlag":"🇵🇹","score":"","status":"upcoming","venue":"SoFi Stadium","venueCode":"SoFi","group":"Group B","minute":null}],"alerts":[{"color":"orange","message":"North Concourse — 93% Capacity","time":"3 min ago"},{"color":"green","message":"Gate B Security — All Clear","time":"5 min ago"},{"color":"blue","message":"Medical Station A — Fully Staffed","time":"8 min ago"},{"color":"orange","message":"Food Court Level 2 — High Demand","time":"12 min ago"},{"color":"green","message":"Sustainability Score: 76/100","time":"15 min ago"}],"crowdSections":[{"name":"North Stand","current":18200,"capacity":19000},{"name":"South Stand","current":17800,"capacity":18500},{"name":"East Lower Bowl","current":12100,"capacity":12000},{"name":"West Lower Bowl","current":11300,"capacity":12000},{"name":"East Upper Deck","current":6800,"capacity":7500},{"name":"West Upper Deck","current":5900,"capacity":7500},{"name":"VIP North Lounge","current":2850,"capacity":3000},{"name":"VIP South Lounge","current":2100,"capacity":3000},{"name":"Food Court Level 2","current":3800,"capacity":2500},{"name":"Fan Zone Plaza","current":7200,"capacity":8000}]}

IMPORTANT: Use the above only as structural reference. Generate FRESH, DIFFERENT, REALISTIC data with actual FIFA 2026 qualified nations, accurate emoji flags, and varied scenarios. Keep all numeric values realistic.`;

  try {
    let text = await runWithRetry(async (jsonModel) => {
      const result = await jsonModel.generateContent(prompt);
      return result.response.text();
    }, true);

    text = text.trim()
      .replace(/^```json\s*/i,'').replace(/^```\s*/i,'').replace(/```\s*$/i,'').trim();

    const data = JSON.parse(text);
    const savedAt = saveCache(cacheFile, data);
    clearTimeout(lockTimeout);
    console.log(`✅ Dashboard: Gemini data saved to ./data/dashboard-cache.json (next call in ${ttl} min)`);
    _lock.dashboard = false;
    return res.json({ ...data, _source:'api', _cachedAt:savedAt });

  } catch (err) {
    clearTimeout(lockTimeout);
    _lock.dashboard = false;
    console.error('❌ Dashboard Gemini error:', err.message);

    // Fallback: always serve stale cache rather than crashing
    const stale = readCache(cacheFile);
    if (stale) {
      const age = cacheAge(stale);
      console.log(`⚠️  Dashboard: Gemini failed — serving stale cache (${age} min old)`);
      return res.json({ ...stale.data, _source:'stale-cache', _cachedAt:stale.fetchedAt, _staleAgeMin:age });
    }

    const retryMatch = err.message.match(/(\d+\.?\d*)s\./i);
    const retryIn = retryMatch ? Math.ceil(parseFloat(retryMatch[1])) + 's' : '~60s';
    return res.status(503).json({
      error: 'Dashboard data temporarily unavailable',
      reason: err.message.includes('429') ? `Gemini rate limited — retry in ${retryIn}` : err.message,
      hint: 'Gemini API quota exceeded. App will auto-recover once quota resets. Cache will be populated on first successful call.'
    });
  }
});

// ── Cache Status endpoint ─────────────────────────────────────────────────────
app.get('/api/cache-status', (req, res) => {
  const dashCache    = readCache(CACHE_CFG.dashboard.file);
  const weatherCache = readCache(path.join(DATA_DIR, 'weather-metlife.json'));

  function summarise(cache, ttl, label) {
    if (!cache) return { status: 'empty', message: `No ${label} cache yet — will call API on next request` };
    const ageMin = cacheAge(cache);
    const fresh  = isFresh(cache, ttl);
    return {
      status:      fresh ? 'fresh' : 'stale',
      fetchedAt:   cache.fetchedAt,
      ageMinutes:  ageMin,
      ttlMinutes:  ttl,
      expiresIn:   fresh ? `${ttl - ageMin} min` : 'Expired — will refresh on next request',
      file:        `./data/${label}-cache.json`,
    };
  }

  res.json({
    dashboard: summarise(dashCache, CACHE_CFG.dashboard.ttl, 'dashboard'),
    weather:   summarise(weatherCache, CACHE_CFG.weather.ttl, 'weather-metlife'),
    config: {
      dashboardTTL: `${CACHE_CFG.dashboard.ttl} min`,
      weatherTTL:   `${CACHE_CFG.weather.ttl} min`,
      hint: 'Add ?refresh=1 to /api/dashboard to force a Gemini refresh. Cache files are in ./data/'
    }
  });
});

// ── Health Check ──────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status: 'operational',
    service: 'StadiumIQ 2026',
    timestamp: new Date().toISOString(),
    model: 'gemini-2.0-flash',
    cacheDir: DATA_DIR,
    endpoints: [
      '/api/chat', '/api/navigate', '/api/crowd-analysis', '/api/transport',
      '/api/accessibility', '/api/sustainability', '/api/operations',
      '/api/volunteer-brief', '/api/weather', '/api/dashboard', '/api/cache-status'
    ]
  });
});

// ── Catch-all → SPA ───────────────────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ── Start Server ──────────────────────────────────────────────────────────────
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`
╔══════════════════════════════════════════════╗
║   🏟️  StadiumIQ 2026 — Operations AI         ║
║   FIFA World Cup 2026 Intelligence Platform  ║
╠══════════════════════════════════════════════╣
║   Server   : http://localhost:${PORT}           ║
║   Model    : gemini-2.0-flash                ║
║   Endpoints: 10 AI-powered APIs              ║
╚══════════════════════════════════════════════╝
    `);
  });
}

module.exports = app;
