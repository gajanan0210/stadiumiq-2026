/* ══════════════════════════════════════════════════════════
   StadiumIQ 2026 — Frontend Application Logic
   FIFA World Cup 2026 GenAI Operations Platform
   ══════════════════════════════════════════════════════════ */

'use strict';

// ── State ──────────────────────────────────────────────────
let selectedLang = 'English';
let chatHistory = [];
let selectedNeed = '';
let selectedIncident = '';
let selectedSeverity = 'Medium';
let selectedRole = '';
let selectedTransportMode = 'Metro/Subway';

// Crowd sections — populated from /api/dashboard (Gemini-generated, no hardcoding)
let CROWD_SECTIONS = [];

// ── Panel Navigation ──────────────────────────────────────
function showPanel(panelId) {
  // Hide all panels
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  // Deactivate all nav items
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  // Show target panel
  const panel = document.getElementById('panel-' + panelId);
  if (panel) panel.classList.add('active');

  // Activate nav item
  const navItem = document.getElementById('nav-' + panelId);
  if (navItem) navItem.classList.add('active');

  // Close mobile sidebar
  document.getElementById('sidebar').classList.remove('open');

  // Panel-specific init
  if (panelId === 'crowd') { initCrowdMap(); renderSectionRows(); }

  // Scroll main to top
  document.getElementById('main').scrollTo(0, 0);
}

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
}

// ── Loading ───────────────────────────────────────────────
function showLoading(text = 'Analyzing with Gemini AI...') {
  const overlay = document.getElementById('loadingOverlay');
  document.getElementById('loadingText').textContent = text;
  overlay.classList.add('active');
}

function hideLoading() {
  document.getElementById('loadingOverlay').classList.remove('active');
}

// ── API Helper ────────────────────────────────────────────
async function apiPost(endpoint, body) {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Server error' }));
    throw new Error(err.details || err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

// ── Markdown Renderer ─────────────────────────────────────
function renderMarkdown(text) {
  let html = text
    // Escape HTML first
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    // Tables
    .replace(/\|(.+)\|\n\|[-| :]+\|\n((?:\|.+\|\n?)+)/g, (_, header, rows) => {
      const ths = header.split('|').filter(c => c.trim()).map(c => `<th>${c.trim()}</th>`).join('');
      const trs = rows.trim().split('\n').map(row => {
        const tds = row.split('|').filter(c => c.trim()).map(c => `<td>${c.trim()}</td>`).join('');
        return `<tr>${tds}</tr>`;
      }).join('');
      return `<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
    })
    // Headings
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^#### (.+)$/gm, '<h3>$1</h3>')
    // Bold
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    // Italic
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    // HR
    .replace(/^---+$/gm, '<hr/>')
    // Blockquote
    .replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>')
    // Unordered lists
    .replace(/^\s*[-*] (.+)$/gm, '<li>$1</li>')
    // Ordered lists
    .replace(/^\d+\. (.+)$/gm, '<li>$1</li>')
    // Wrap consecutive <li> in <ul>
    .replace(/((<li>.+<\/li>\n?)+)/g, '<ul>$1</ul>')
    // Paragraphs (double newlines)
    .replace(/\n\n+/g, '</p><p>')
    // Single newlines → breaks (except after block elements)
    .replace(/(?<!>)\n(?!<)/g, '<br/>');

  return `<div class="result-output"><p>${html}</p></div>`;
}

function showResult(elementId, content, isMarkdown = true) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.innerHTML = isMarkdown ? renderMarkdown(content) : content;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function showError(elementId, message) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.innerHTML = `
    <div class="result-placeholder" style="color: var(--red);">
      <i class="fas fa-triangle-exclamation" style="opacity:1; color:var(--red);"></i>
      <p style="color:var(--red);">${message}</p>
    </div>`;
}

// ── Stat bar helper ───────────────────────────────────────
function updateStatBar(id, pct) {
  const el = document.getElementById(id);
  if (el) el.style.width = Math.min(100, Math.max(0, pct)) + '%';
}

// ── 0a. Load Dashboard from Gemini AI (/api/dashboard) ───
async function loadDashboard() {
  try {
    const data = await fetch('/api/dashboard').then(r => r.json());
    if (data.error) throw new Error(data.error);

    // 1. Hero match
    const m = data.liveMatch;
    if (m) {
      const heroHome = document.getElementById('heroHome');
      const heroAway = document.getElementById('heroAway');
      const heroMeta = document.getElementById('heroMeta');
      if (heroHome) heroHome.textContent = `${m.homeFlag} ${m.homeTeam}`;
      if (heroAway) heroAway.textContent = `${m.awayFlag} ${m.awayTeam}`;
      if (heroMeta) heroMeta.textContent = `${m.group} · ${m.venue} · ${m.kickoff}`;
    }

    // 2. Stats counters
    const s = data.stats;
    if (s) {
      const fansEl = document.getElementById('statFans');
      if (fansEl) { fansEl.innerHTML = '0'; animateCounter(fansEl, s.attendance, 2200); }

      const densityEl = document.getElementById('statDensity');
      if (densityEl) densityEl.innerHTML = `${s.crowdDensity}<span>%</span>`;

      const volsEl = document.getElementById('statVols');
      if (volsEl) { volsEl.innerHTML = '0'; animateCounter(volsEl, s.volunteers, 1800); }

      const fanPct = Math.round((s.attendance / s.capacity) * 100);
      setTimeout(() => {
        updateStatBar('fanBarFill', fanPct);
        updateStatBar('densityBarFill', s.crowdDensity);
        updateStatBar('volsBarFill', Math.round((s.volunteers / 1500) * 100));
      }, 300);
    }

    // 3. Crowd sections (used for heatmap + section table)
    if (data.crowdSections && data.crowdSections.length > 0) {
      CROWD_SECTIONS.length = 0;
      data.crowdSections.forEach(sec => CROWD_SECTIONS.push(sec));
      renderSectionRows();
      const canvas = document.getElementById('crowdCanvas');
      if (canvas && canvas.offsetParent !== null) drawStadiumHeatmap(canvas, CROWD_SECTIONS);
    }

    // 4. Alerts feed
    if (data.alerts && data.alerts.length > 0) {
      const feed = document.getElementById('alertsFeed');
      if (feed) {
        feed.innerHTML = '';
        data.alerts.forEach(a => {
          const item = document.createElement('div');
          item.className = 'alert-item';
          item.innerHTML = `
            <div class="alert-dot ${a.color}"></div>
            <div class="alert-content">
              <div class="alert-title">${a.message}</div>
              <div class="alert-time">${a.time}</div>
            </div>`;
          feed.appendChild(item);
        });
      }
      // Store for live ticker rotation
      window._liveAlerts = data.alerts.map(a => ({ color: a.color, msg: a.message }));
    }

    // 5. Today's matches
    if (data.todaysMatches && data.todaysMatches.length > 0) {
      const list = document.getElementById('matchesList');
      if (list) {
        list.innerHTML = '';
        data.todaysMatches.forEach(mt => {
          const item = document.createElement('div');
          const cls = mt.status === 'final' ? 'done' : mt.status === 'live' ? 'live-match' : '';
          item.className = `match-item ${cls}`;

          const timeSlot = mt.status === 'live'
            ? `<span class="live-tag">LIVE</span>`
            : mt.time;

          let scoreHtml = '';
          if (mt.status === 'final') {
            scoreHtml = `<span class="match-score">Final: ${mt.score}</span>`;
          } else if (mt.status === 'live') {
            scoreHtml = `<span class="match-score live">${mt.minute}' — ${mt.score}</span>`;
          } else {
            scoreHtml = `<span class="match-score upcoming">${mt.group}</span>`;
          }

          item.innerHTML = `
            <div class="match-time-slot">${timeSlot}</div>
            <div class="match-detail">
              <span>${mt.homeFlag} ${mt.homeTeam} vs ${mt.awayFlag} ${mt.awayTeam}</span>
              ${scoreHtml}
            </div>
            <div class="match-venue-tag">${mt.venueCode}</div>`;
          list.appendChild(item);
        });
      }
    }

  } catch (err) {
    console.error('Dashboard load error:', err.message);
    const feed = document.getElementById('alertsFeed');
    if (feed) feed.innerHTML = `<div class="feed-loading" style="color:var(--red)"><i class="fas fa-exclamation-triangle"></i> Live data unavailable: ${err.message}</div>`;
    const heroHome = document.getElementById('heroHome');
    if (heroHome) heroHome.textContent = '⚠️ Could not load match data';
  }
}

// ── 0b. Load Real Weather from Open-Meteo (/api/weather) ─
async function loadWeather() {
  try {
    const data = await fetch('/api/weather?venue=metlife').then(r => r.json());
    if (data.error) throw new Error(data.error);

    const weatherEl    = document.getElementById('statWeather');
    const weatherLabel = document.getElementById('statWeatherLabel');
    const weatherIcon  = document.getElementById('weatherIcon');

    if (weatherEl) weatherEl.innerHTML = `${data.temperature}°<span>F</span>`;
    if (weatherLabel) weatherLabel.textContent = `Weather · ${data.description}`;
    if (weatherIcon) {
      weatherIcon.className = '';
      weatherIcon.classList.add('fas', data.icon);
    }

    // Comfort-based bar: ideal is 65-75°F
    const comfort = Math.max(0, 100 - Math.abs(data.temperature - 70) * 2);
    setTimeout(() => updateStatBar('weatherBarFill', comfort), 300);

  } catch (err) {
    console.error('Weather load error:', err.message);
    const weatherEl = document.getElementById('statWeather');
    if (weatherEl) weatherEl.innerHTML = 'N/A';
    const weatherLabel = document.getElementById('statWeatherLabel');
    if (weatherLabel) weatherLabel.textContent = 'Weather · Unavailable';
  }
}

// ── 1. Fan Assistant Chat ─────────────────────────────────
function selectLang(btn, lang) {
  document.querySelectorAll('.lang-chip').forEach(c => {
    c.classList.remove('active');
    c.setAttribute('aria-pressed', 'false');
  });
  btn.classList.add('active');
  btn.setAttribute('aria-pressed', 'true');
  selectedLang = lang;
}

function handleChatKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendChatMessage();
  }
}

function sendSuggestedPrompt(btn) {
  const text = btn.textContent.replace(/^[^\w]+/, '').trim();
  document.getElementById('chatInput').value = text;
  document.getElementById('suggestedPrompts').style.display = 'none';
  sendChatMessage();
}

function appendMessage(role, content) {
  const container = document.getElementById('chatMessages');
  const div = document.createElement('div');
  div.className = `chat-message ${role}`;

  const avatar = document.createElement('div');
  avatar.className = `chat-avatar ${role}`;
  avatar.innerHTML = role === 'ai'
    ? '<i class="fas fa-robot"></i>'
    : '<i class="fas fa-user"></i>';

  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';
  bubble.textContent = content;

  div.appendChild(avatar);
  div.appendChild(bubble);
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
  return div;
}

function showTypingIndicator() {
  const container = document.getElementById('chatMessages');
  const div = document.createElement('div');
  div.className = 'typing-indicator';
  div.id = 'typingIndicator';

  const avatar = document.createElement('div');
  avatar.className = 'chat-avatar ai';
  avatar.innerHTML = '<i class="fas fa-robot"></i>';

  const dots = document.createElement('div');
  dots.className = 'typing-dots';
  dots.innerHTML = '<span></span><span></span><span></span>';

  div.appendChild(avatar);
  div.appendChild(dots);
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function removeTypingIndicator() {
  const el = document.getElementById('typingIndicator');
  if (el) el.remove();
}

async function sendChatMessage() {
  const input = document.getElementById('chatInput');
  const sendBtn = document.getElementById('chatSendBtn');
  const message = input.value.trim();
  if (!message) return;

  // Show suggested prompts is hidden after first message
  const sp = document.getElementById('suggestedPrompts');
  if (sp) sp.style.display = 'none';

  input.value = '';
  input.disabled = true;
  sendBtn.disabled = true;

  appendMessage('user', message);
  chatHistory.push({ role: 'user', content: message });

  showTypingIndicator();

  try {
    const data = await apiPost('/api/chat', {
      message,
      language: selectedLang,
      history: chatHistory.slice(0, -1) // exclude current message (already sent)
    });
    removeTypingIndicator();
    const aiMsg = data.response || 'Sorry, I could not generate a response.';
    appendMessage('ai', aiMsg);
    chatHistory.push({ role: 'ai', content: aiMsg });
  } catch (err) {
    removeTypingIndicator();
    appendMessage('ai', `Sorry, I encountered an error: ${err.message}. Please try again.`);
  } finally {
    input.disabled = false;
    sendBtn.disabled = false;
    input.focus();
  }
}

// ── 2. Navigation ──────────────────────────────────────────
async function getNavigation() {
  const from = document.getElementById('navFrom').value;
  const to = document.getElementById('navTo').value;
  const accessibility = document.getElementById('accessToggle').checked;
  const stadiumRaw = document.getElementById('navStadium').value;
  const stadium = stadiumRaw.split(' (')[0];

  if (!from || !to) {
    showError('navResult', 'Please select both a starting point and destination.');
    return;
  }

  const btn = document.getElementById('getDirectionsBtn');
  btn.disabled = true;
  showLoading('Generating AI directions...');

  try {
    const data = await apiPost('/api/navigate', { from, to, accessibility, stadium });
    showResult('navResult', data.directions);
  } catch (err) {
    showError('navResult', `Navigation failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    hideLoading();
  }
}

// ── 3. Crowd Intelligence ─────────────────────────────────
function initCrowdMap() {
  const canvas = document.getElementById('crowdCanvas');
  if (!canvas) return;
  drawStadiumHeatmap(canvas, CROWD_SECTIONS);
}

function renderSectionRows() {
  const container = document.getElementById('sectionRows');
  if (!container) return;

  container.innerHTML = '';
  CROWD_SECTIONS.slice(0, 8).forEach(sec => {
    const pct = Math.round((sec.current / sec.capacity) * 100);
    const clampedPct = Math.min(pct, 100);
    let cls = pct >= 100 ? 'pct-red' : pct >= 90 ? 'pct-orange' : pct >= 75 ? 'pct-yellow' : 'pct-green';
    let fillColor = pct >= 100 ? 'var(--red)' : pct >= 90 ? 'var(--orange)' : pct >= 75 ? 'var(--gold)' : 'var(--green)';

    const row = document.createElement('div');
    row.className = 'section-row';
    row.innerHTML = `
      <div class="section-row-header">
        <span class="section-row-name">${sec.name}</span>
        <span class="section-row-pct ${cls}">${pct}%</span>
      </div>
      <div class="section-mini-bar">
        <div class="section-mini-fill" style="width:${clampedPct}%; background:${fillColor};"></div>
      </div>
    `;
    container.appendChild(row);
  });
}

function drawStadiumHeatmap(canvas, sections) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  ctx.clearRect(0, 0, W, H);

  // Background
  ctx.fillStyle = '#0a1628';
  ctx.fillRect(0, 0, W, H);

  // Outer stadium oval
  ctx.beginPath();
  ctx.ellipse(W / 2, H / 2, W / 2 - 10, H / 2 - 10, 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(59,130,246,0.3)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Pitch (inner rectangle)
  const pitchX = W * 0.22, pitchY = H * 0.18, pitchW = W * 0.56, pitchH = H * 0.64;
  ctx.fillStyle = '#0d3b20';
  ctx.fillRect(pitchX, pitchY, pitchW, pitchH);

  // Pitch lines
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(pitchX + 4, pitchY + 4, pitchW - 8, pitchH - 8);
  // Centre line
  ctx.beginPath();
  ctx.moveTo(W / 2, pitchY + 4);
  ctx.lineTo(W / 2, pitchY + pitchH - 4);
  ctx.stroke();
  // Centre circle
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 28, 0, Math.PI * 2);
  ctx.stroke();
  // Centre dot
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 4, 0, Math.PI * 2);
  ctx.fill();

  // Penalty boxes
  const pbW = 80, pbH = 50;
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  // Left penalty box
  ctx.strokeRect(pitchX + 4, H / 2 - pbH / 2, pbW, pbH);
  // Right penalty box
  ctx.strokeRect(pitchX + pitchW - pbW - 4, H / 2 - pbH / 2, pbW, pbH);

  // Draw sections around the pitch
  function getColor(pct) {
    if (pct >= 100) return { fill: 'rgba(239,68,68,0.75)', stroke: 'rgba(239,68,68,1)' };
    if (pct >= 90)  return { fill: 'rgba(249,115,22,0.7)', stroke: 'rgba(249,115,22,1)' };
    if (pct >= 75)  return { fill: 'rgba(245,158,11,0.65)', stroke: 'rgba(245,158,11,1)' };
    return { fill: 'rgba(16,185,129,0.6)', stroke: 'rgba(16,185,129,1)' };
  }

  function drawSection(x, y, w, h, label, pct) {
    const { fill, stroke } = getColor(pct);
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, w, h);

    // Label
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${pct}%`, x + w / 2, y + h / 2);

    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '9px Inter, sans-serif';
    ctx.fillText(label.split('—')[0].trim().substring(0, 12), x + w / 2, y + h / 2 + 13);
  }

  const margin = 12;
  const sideH = (H - 2 * margin) / 3;
  const sideW = pitchX - margin - 10;
  const topH = pitchY - margin;
  const bottomH = H - (pitchY + pitchH) - margin;
  const topW = (W - 2 * margin) / 3;

  // North (top)
  const ns = sections[0];
  const nsPct = Math.round((ns.current / ns.capacity) * 100);
  drawSection(margin, margin, W - 2 * margin, topH - 4, ns.name, nsPct);

  // South (bottom)
  const ss = sections[1];
  const ssPct = Math.round((ss.current / ss.capacity) * 100);
  drawSection(margin, pitchY + pitchH + 4, W - 2 * margin, bottomH - 4, ss.name, ssPct);

  // East Wing
  const es = sections[2];
  const esPct = Math.round((es.current / es.capacity) * 100);
  drawSection(pitchX + pitchW + 10, pitchY, sideW - 10, pitchH / 2 - 4, es.name, esPct);

  // West Wing
  const ws = sections[3];
  const wsPct = Math.round((ws.current / ws.capacity) * 100);
  drawSection(margin, pitchY, sideW, pitchH / 2 - 4, ws.name, wsPct);

  // VIP North
  const vs = sections[4];
  const vsPct = Math.round((vs.current / vs.capacity) * 100);
  drawSection(pitchX + pitchW + 10, pitchY + pitchH / 2 + 2, sideW - 10, pitchH / 4 - 4, vs.name, vsPct);

  // VIP South
  const vss = sections[5];
  const vssPct = Math.round((vss.current / vss.capacity) * 100);
  drawSection(margin, pitchY + pitchH / 2 + 2, sideW, pitchH / 4 - 4, vss.name, vssPct);

  // Food Court & Concourse (bottom strip labels)
  const fc = sections[6];
  const ca = sections[7];
  const fcPct = Math.round((fc.current / fc.capacity) * 100);
  const caPct = Math.round((ca.current / ca.capacity) * 100);
  drawSection(margin, pitchY + pitchH * 3/4 + 4, sideW, pitchH / 4 - 4, fc.name, fcPct);
  drawSection(pitchX + pitchW + 10, pitchY + pitchH * 3/4 + 4, sideW - 10, pitchH / 4 - 4, ca.name, caPct);

  // "PITCH" label
  ctx.fillStyle = 'rgba(255,255,255,0.3)';
  ctx.font = 'bold 14px Space Grotesk, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PITCH', W / 2, H / 2 - 18);
  ctx.font = '10px Inter, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.fillText('FIFA World Cup 2026', W / 2, H / 2 + 18);
}

async function analyzeCrowd() {
  const matchPhase = document.getElementById('matchPhase').value;
  const btn = document.getElementById('refreshCrowdBtn');
  btn.disabled = true;
  showLoading('Running crowd intelligence analysis...');

  try {
    const data = await apiPost('/api/crowd-analysis', {
      stadium: 'MetLife Stadium',
      sections: CROWD_SECTIONS,
      matchPhase
    });
    showResult('crowdResult', data.analysis);
  } catch (err) {
    showError('crowdResult', `Crowd analysis failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    hideLoading();
  }
}

// ── 4. Transport Planner ──────────────────────────────────
function selectTransport(btn) {
  document.querySelectorAll('.transport-opt').forEach(b => {
    b.classList.remove('active');
    b.setAttribute('aria-pressed', 'false');
  });
  btn.classList.add('active');
  btn.setAttribute('aria-pressed', 'true');
  selectedTransportMode = btn.dataset.mode;
}

async function planTransport() {
  const location = document.getElementById('fanLocation').value.trim();
  const matchTime = document.getElementById('kickoffTime').value;
  const matchDate = document.getElementById('matchDate').value;
  const stadiumRaw = document.getElementById('transportStadium').value;
  const stadium = stadiumRaw.split(' (')[0];

  if (!location) {
    showError('transportResult', 'Please enter your current location.');
    return;
  }

  const btn = document.getElementById('planTransportBtn');
  btn.disabled = true;
  showLoading('Planning your personalized journey...');

  try {
    const data = await apiPost('/api/transport', {
      location, matchTime, matchDate, preference: selectedTransportMode, stadium
    });
    showResult('transportResult', data.plan);
  } catch (err) {
    showError('transportResult', `Transport planning failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    hideLoading();
  }
}

// ── 5. Accessibility ──────────────────────────────────────
function selectNeed(btn) {
  document.querySelectorAll('.need-card').forEach(c => {
    c.classList.remove('active');
    c.setAttribute('aria-pressed', 'false');
  });
  btn.classList.add('active');
  btn.setAttribute('aria-pressed', 'true');
  selectedNeed = btn.dataset.need;
}

async function getAccessibility() {
  if (!selectedNeed) {
    showError('accResult', 'Please select your accessibility need first.');
    return;
  }
  const location = document.getElementById('accLocation').value.trim() || 'Main Entrance';
  const stadiumRaw = document.getElementById('accStadium').value;
  const stadium = stadiumRaw.split(' (')[0];

  const btn = document.getElementById('getAccBtn');
  btn.disabled = true;
  showLoading('Generating accessibility assistance guide...');

  try {
    const data = await apiPost('/api/accessibility', { needType: selectedNeed, location, stadium });
    showResult('accResult', data.assistance);
  } catch (err) {
    showError('accResult', `Accessibility assistance failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    hideLoading();
  }
}

// ── 6. Sustainability ──────────────────────────────────────
function updateMetricVal(type, val) {
  const num = parseInt(val);
  const formatted = num >= 1000 ? num.toLocaleString() : num;
  const map = {
    energy: 'energyVal',
    water: 'waterVal',
    waste: 'wasteVal',
    recycling: 'recyclingVal',
    attendance: 'attendanceVal'
  };
  const el = document.getElementById(map[type]);
  if (el) el.textContent = formatted;

  // Update gauges
  if (type === 'energy') {
    const pct = Math.min(Math.round((num / 5000) * 100), 100);
    updateGauge('gaugeFillEnergy', 'gaugeEnergyVal', pct);
  }
  if (type === 'water') {
    const pct = Math.min(Math.round((num / 2000000) * 100), 100);
    updateGauge('gaugeFillWater', 'gaugeWaterVal', pct);
  }
  if (type === 'recycling') {
    updateGauge('gaugeFillRecycle', 'gaugeRecycleVal', num);
  }
}

function updateGauge(fillId, valId, pct) {
  const circle = document.getElementById(fillId);
  const label = document.getElementById(valId);
  if (!circle || !label) return;
  const circumference = 2 * Math.PI * 40; // r=40
  const offset = circumference - (pct / 100) * circumference;
  circle.style.strokeDasharray = circumference;
  circle.style.strokeDashoffset = offset;
  if (label) label.textContent = pct + '%';
}

async function getSustainability() {
  const energy = parseInt(document.getElementById('energySlider').value);
  const water = parseInt(document.getElementById('waterSlider').value);
  const waste = parseInt(document.getElementById('wasteSlider').value);
  const recycling = parseInt(document.getElementById('recyclingSlider').value);
  const attendance = parseInt(document.getElementById('attendanceSlider').value);
  const stadiumRaw = document.getElementById('susStadium').value;
  const stadium = stadiumRaw.split(' (')[0];

  const btn = document.getElementById('getSusBtn');
  btn.disabled = true;
  showLoading('Generating sustainability intelligence report...');

  try {
    const data = await apiPost('/api/sustainability', { energy, water, waste, recycling, attendance, stadium });
    showResult('susResult', data.insights);
  } catch (err) {
    showError('susResult', `Sustainability report failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    hideLoading();
  }
}

// ── 7. Operations Command ─────────────────────────────────
function selectIncident(btn) {
  document.querySelectorAll('.incident-card').forEach(c => {
    c.classList.remove('active');
    c.setAttribute('aria-pressed', 'false');
  });
  btn.classList.add('active');
  btn.setAttribute('aria-pressed', 'true');
  selectedIncident = btn.dataset.incident;
}

function selectSeverity(btn) {
  document.querySelectorAll('.sev-btn').forEach(b => {
    b.classList.remove('active');
    b.setAttribute('aria-pressed', 'false');
  });
  btn.classList.add('active');
  btn.setAttribute('aria-pressed', 'true');
  selectedSeverity = btn.dataset.sev;
}

async function getOperations() {
  if (!selectedIncident) {
    showError('opsResult', 'Please select an incident type.');
    return;
  }
  const location = document.getElementById('incidentLocation').value.trim();
  if (!location) {
    showError('opsResult', 'Please enter the incident location.');
    return;
  }
  const stadiumRaw = document.getElementById('opsStadium').value;
  const stadium = stadiumRaw.split(' (')[0];

  const btn = document.getElementById('getProtocolBtn');
  btn.disabled = true;
  showLoading('Generating response protocol...');

  try {
    const data = await apiPost('/api/operations', {
      incident: selectedIncident,
      severity: selectedSeverity,
      location,
      stadium,
      resources: ['Security Team', 'Medical Unit', 'Crowd Management', 'Technical Support', 'Communications']
    });
    showResult('opsResult', data.protocol);
  } catch (err) {
    showError('opsResult', `Protocol generation failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    hideLoading();
  }
}

// ── 8. Volunteer Hub ──────────────────────────────────────
function selectRole(btn) {
  document.querySelectorAll('.role-card').forEach(c => {
    c.classList.remove('active');
    c.setAttribute('aria-pressed', 'false');
  });
  btn.classList.add('active');
  btn.setAttribute('aria-pressed', 'true');
  selectedRole = btn.dataset.role;
}

async function generateBriefing() {
  if (!selectedRole) {
    showError('volResult', 'Please select your volunteer role.');
    return;
  }
  const zone = document.getElementById('volZone').value;
  const matchDetails = document.getElementById('volMatch').value.trim();
  const experience = document.getElementById('volExperience').value;

  const btn = document.getElementById('getBriefingBtn');
  btn.disabled = true;
  showLoading('Generating your volunteer briefing...');

  try {
    const data = await apiPost('/api/volunteer-brief', {
      role: selectedRole, zone, matchDetails, experience
    });
    showResult('volResult', data.briefing);
  } catch (err) {
    showError('volResult', `Briefing generation failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    hideLoading();
  }
}

// ── Dashboard: Animated Counters ──────────────────────────
function animateCounter(element, target, duration = 2000) {
  const start = 0;
  const increment = target / (duration / 16);
  let current = start;

  const timer = setInterval(() => {
    current = Math.min(current + increment, target);
    element.textContent = Math.floor(current).toLocaleString();
    if (current >= target) clearInterval(timer);
  }, 16);
}

// ── Hero Particles ─────────────────────────────────────────
function initParticles() {
  const container = document.getElementById('heroParticles');
  if (!container) return;

  for (let i = 0; i < 30; i++) {
    const p = document.createElement('div');
    const size = Math.random() * 4 + 1;
    const x = Math.random() * 100;
    const y = Math.random() * 100;
    const delay = Math.random() * 4;
    const duration = Math.random() * 6 + 4;
    const opacity = Math.random() * 0.3 + 0.05;

    p.style.cssText = `
      position: absolute;
      width: ${size}px;
      height: ${size}px;
      left: ${x}%;
      top: ${y}%;
      background: ${Math.random() > 0.5 ? '#3b82f6' : '#f59e0b'};
      border-radius: 50%;
      opacity: ${opacity};
      animation: float ${duration}s ${delay}s ease-in-out infinite alternate;
    `;
    container.appendChild(p);
  }
}

// ── Gauges Initial Setup ──────────────────────────────────
function initGauges() {
  const circumference = 2 * Math.PI * 40;

  // Energy: 2400/5000 = 48%
  const energyPct = Math.round((2400 / 5000) * 100);
  const energyEl = document.getElementById('gaugeFillEnergy');
  if (energyEl) {
    energyEl.style.strokeDasharray = circumference;
    energyEl.style.strokeDashoffset = circumference - (energyPct / 100) * circumference;
  }
  const evEl = document.getElementById('gaugeEnergyVal');
  if (evEl) evEl.textContent = energyPct + '%';

  // Water: 850000/2000000 = 43%
  const waterPct = 43;
  const waterEl = document.getElementById('gaugeFillWater');
  if (waterEl) {
    waterEl.style.strokeDasharray = circumference;
    waterEl.style.strokeDashoffset = circumference - (waterPct / 100) * circumference;
  }
  const wvEl = document.getElementById('gaugeWaterVal');
  if (wvEl) wvEl.textContent = waterPct + '%';

  // Recycling: 62%
  const recEl = document.getElementById('gaugeFillRecycle');
  if (recEl) {
    recEl.style.strokeDasharray = circumference;
    recEl.style.strokeDashoffset = circumference - (62 / 100) * circumference;
  }
}

// ── Set default date ──────────────────────────────────────
function setDefaultDate() {
  const dateInput = document.getElementById('matchDate');
  if (dateInput) {
    const today = new Date().toISOString().split('T')[0];
    dateInput.value = today;
  }
}

// ── Init ──────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // Load all dynamic data from APIs (no hardcoded values)
  loadDashboard();
  loadWeather();

  initParticles();
  initGauges();
  setDefaultDate();

  // Initialize crowd panel if it's shown first
  if (document.getElementById('panel-crowd').classList.contains('active')) {
    initCrowdMap();
    renderSectionRows();
  }

  // Keyboard shortcut: Escape closes mobile sidebar
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.getElementById('sidebar').classList.remove('open');
    }
  });

  // Live feed ticker — rotates through Gemini-generated alerts
  setInterval(() => {
    const feed = document.getElementById('alertsFeed');
    if (!feed || !window._liveAlerts || window._liveAlerts.length === 0) return;
    const alerts = window._liveAlerts;
    const a = alerts[Math.floor(Math.random() * alerts.length)];
    const item = document.createElement('div');
    item.className = 'alert-item';
    item.style.animation = 'msgIn 0.3s ease';
    item.innerHTML = `
      <div class="alert-dot ${a.color}"></div>
      <div class="alert-content">
        <div class="alert-title">${a.msg}</div>
        <div class="alert-time">just now</div>
      </div>`;
    feed.insertBefore(item, feed.firstChild);
    if (feed.children.length > 6) feed.removeChild(feed.lastChild);
  }, 30000);

  console.log('%c🏟️ StadiumIQ 2026 — Initialized', 'color: #3b82f6; font-size: 14px; font-weight: bold;');
  console.log('%cFIFA World Cup 2026 AI Operations Platform', 'color: #f59e0b; font-size: 12px;');
});
