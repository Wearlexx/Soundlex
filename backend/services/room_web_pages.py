from __future__ import annotations

import html
import json
from typing import Any


def render_room_guest_html(code: str) -> str:
    safe_code = html.escape(code.upper())
    tpl = """<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Soundlex — Комната __CODE__</title>
<style>
  :root { --accent: #7c5cff; --bg: #08090f; --panel: rgba(18, 20, 32, 0.72); --border: rgba(255,255,255,0.1); }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; font-family: 'Segoe UI', Inter, system-ui, sans-serif; background: var(--bg); color: #f4f4f5; }
  body {
    background:
      radial-gradient(ellipse 65% 45% at 15% 5%, rgba(124,92,255,0.28), transparent 65%),
      radial-gradient(ellipse 55% 45% at 88% 90%, rgba(29,185,84,0.18), transparent 65%),
      #08090f;
    min-height: 100vh;
    padding: 18px;
  }
  .wrap { max-width: 1080px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
  .glass {
    background: var(--panel);
    backdrop-filter: blur(22px) saturate(140%);
    border: 1px solid var(--border);
    border-radius: 22px;
    box-shadow: 0 18px 46px rgba(0,0,0,0.45);
  }
  .topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; }
  .brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 12px #22c55e; }
  .dot.off { background: #f59e0b; box-shadow: none; }
  .pill { padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.1); font-size: 12px; color: #d4d4d8; }
  .grid { display: grid; grid-template-columns: 1.35fr 1fr; gap: 16px; }
  @media (max-width: 820px) { .grid { grid-template-columns: 1fr; } }
  .player { padding: 20px; display: flex; flex-direction: column; gap: 16px; }
  .hero { display: flex; align-items: center; gap: 18px; }
  .cover { width: 104px; height: 104px; border-radius: 18px; overflow: hidden; flex-shrink: 0; background: linear-gradient(135deg,#2a214a,#0f2d24); border: 1px solid rgba(255,255,255,0.12); display:flex; align-items:center; justify-content:center; font-size: 32px; }
  .cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .title { font-size: 22px; font-weight: 700; line-height: 1.2; }
  .artist { margin-top: 4px; font-size: 14px; color: #a1a1aa; }
  .bar-wrap { height: 6px; border-radius: 999px; background: rgba(255,255,255,0.12); overflow: hidden; cursor: pointer; }
  .bar-fill { height: 100%; width: 0%; background: linear-gradient(90deg, #7c5cff, #22c55e); transition: width 120ms linear; }
  .times { display: flex; justify-content: space-between; font-size: 11px; color: #a1a1aa; font-variant-numeric: tabular-nums; margin-top: 6px; }
  .controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
  .btn { cursor: pointer; border: 1px solid rgba(255,255,255,0.12); background: rgba(255,255,255,0.07); color: #fff; padding: 8px 14px; border-radius: 12px; font-size: 13px; font-weight: 600; transition: 0.15s; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
  .btn:hover { background: rgba(255,255,255,0.14); }
  .btn.primary { background: linear-gradient(135deg, #7c5cff, #22c55e); border: none; color: #05060a; }
  .reactions { display: flex; flex-wrap: wrap; gap: 6px; }
  .react-btn { cursor: pointer; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.05); border-radius: 999px; padding: 5px 10px; font-size: 16px; transition: transform 0.12s; }
  .react-btn:hover { transform: scale(1.15); background: rgba(255,255,255,0.12); }
  .section-title { font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #a1a1aa; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; }
  .queue { padding: 18px; display: flex; flex-direction: column; gap: 10px; max-height: 460px; }
  .queue-list { overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
  .q-item { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 14px; background: rgba(255,255,255,0.03); border: 1px solid transparent; transition: 0.15s; }
  .q-item.active { background: rgba(124,92,255,0.18); border-color: rgba(124,92,255,0.45); }
  .q-thumb { width: 38px; height: 38px; border-radius: 8px; overflow: hidden; flex-shrink: 0; background: #1e1e2e; display:flex; align-items:center; justify-content:center; }
  .q-thumb img { width:100%; height:100%; object-fit:cover; }
  .q-meta { min-width: 0; flex: 1; }
  .q-t { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .q-a { font-size: 11px; color: #a1a1aa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chat { padding: 18px; display: flex; flex-direction: column; height: 460px; }
  .msgs { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 4px; }
  .msg { padding: 8px 12px; border-radius: 12px; background: rgba(255,255,255,0.05); font-size: 13px; line-height: 1.35; }
  .msg.system { background: rgba(124,92,255,0.12); color: #c4b5fd; font-size: 12px; text-align: center; }
  .msg b { color: #a78bfa; margin-right: 6px; }
  .chat-form { margin-top: 10px; display: flex; gap: 8px; }
  input[type=text] { flex: 1; min-width: 0; background: rgba(0,0,0,0.4); border: 1px solid rgba(255,255,255,0.12); color: #fff; border-radius: 12px; padding: 9px 12px; font-size: 13px; outline: none; }
  input[type=range] { accent-color: #7c5cff; width: 100px; }
  .modal-bg { position: fixed; inset: 0; background: rgba(5,6,12,0.82); backdrop-filter: blur(12px); display: flex; align-items: center; justify-content: center; padding: 18px; z-index: 50; }
  .modal { width: 100%; max-width: 390px; padding: 26px; display: flex; flex-direction: column; gap: 14px; text-align: center; }
  .floats { position: fixed; right: 24px; bottom: 24px; display: flex; flex-direction: column; gap: 6px; pointer-events: none; z-index: 40; }
  .float-em { padding: 6px 12px; border-radius: 999px; background: rgba(20,22,36,0.85); border: 1px solid rgba(255,255,255,0.14); font-size: 14px; animation: pop 2.2s ease forwards; }
  @keyframes pop { 0% { opacity: 0; transform: translateY(14px) scale(0.85); } 15% { opacity: 1; transform: translateY(0) scale(1); } 85% { opacity: 1; } 100% { opacity: 0; transform: translateY(-28px); } }
</style>
</head>
<body>
  <div id="joinModal" class="modal-bg">
    <div class="glass modal">
      <div style="font-size:24px;font-weight:800">Soundlex Together</div>
      <div style="font-size:13px;color:#a1a1aa">Комната <b>__CODE__</b> • Синхронное прослушивание в реальном времени</div>
      <input id="nickInput" type="text" placeholder="Ваш никнейм (например, Alex)" maxlength="28" />
      <button id="joinBtn" class="btn primary" style="justify-content:center;padding:11px">Подключиться и включить звук</button>
    </div>
  </div>

  <div class="wrap">
    <div class="glass topbar">
      <div class="brand">
        <span id="statusDot" class="dot off"></span>
        <div>
          <div id="roomTitle" style="font-weight:700;font-size:16px">Комната __CODE__</div>
          <div id="roomSub" style="font-size:12px;color:#a1a1aa">Подключение...</div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <span id="pingPill" class="pill">— мс</span>
        <span id="usersPill" class="pill">1 участник</span>
        <span id="effectPill" class="pill" style="display:none">Normal</span>
      </div>
    </div>

    <div class="glass player">
      <div class="hero">
        <div id="coverBox" class="cover">♪</div>
        <div style="min-width:0;flex:1">
          <div id="trackTitle" class="title">Ожидание трека...</div>
          <div id="trackArtist" class="artist">Хост ещё не запустил музыку</div>
          <div style="margin-top:10px">
            <div id="seekBar" class="bar-wrap"><div id="barFill" class="bar-fill"></div></div>
            <div class="times"><span id="curTime">0:00</span><span id="durTime">0:00</span></div>
          </div>
        </div>
      </div>
      <div class="controls">
        <div style="display:flex;align-items:center;gap:10px">
          <button id="playToggleBtn" class="btn primary" style="display:none">Пауза</button>
          <a id="downloadCurBtn" class="btn" style="display:none" download>⬇ Скачать MP3</a>
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:#a1a1aa">
            🔊 <input id="volSlider" type="range" min="0" max="1" step="0.02" value="0.75" />
          </label>
        </div>
        <div class="reactions">
          <button class="react-btn" data-em="🔥">🔥</button>
          <button class="react-btn" data-em="💜">💜</button>
          <button class="react-btn" data-em="🎧">🎧</button>
          <button class="react-btn" data-em="✨">✨</button>
          <button class="react-btn" data-em="👏">👏</button>
          <button class="react-btn" data-em="💀">💀</button>
        </div>
      </div>
    </div>

    <div class="grid">
      <div class="glass queue">
        <div class="section-title">
          <span>Общая очередь</span>
          <label id="uploadWrap" class="btn" style="padding:5px 10px;font-size:11px;cursor:pointer">
            + Свой MP3
            <input id="fileUpload" type="file" accept="audio/*" style="display:none" />
          </label>
        </div>
        <div id="queueList" class="queue-list"></div>
      </div>

      <div class="glass chat">
        <div class="section-title"><span>Чат комнаты</span></div>
        <div id="msgs" class="msgs"></div>
        <form id="chatForm" class="chat-form">
          <input id="chatInput" type="text" placeholder="Написать сообщение..." maxlength="350" />
          <button class="btn primary" type="submit">→</button>
        </form>
      </div>
    </div>
  </div>
  <div id="floats" class="floats"></div>
  <audio id="audio" preload="auto" crossorigin="anonymous"></audio>

<script>
(() => {
  const CODE = __CODE_JSON__;
  const audio = document.getElementById('audio');
  audio.preservesPitch = false;
  let state = null;
  let ws = null;
  let nickname = localStorage.getItem('soundlex.guestNick') || '';
  document.getElementById('nickInput').value = nickname;
  let clockOffsetMs = 0;
  let currentItemId = null;
  let joined = false;
  let audioCtx = null;
  let dryGain = null;
  let wetGain = null;

  function ensureAudioFx() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      const src = audioCtx.createMediaElementSource(audio);
      const convolver = audioCtx.createConvolver();
      const sr = audioCtx.sampleRate;
      const len = Math.floor(sr * 2.8);
      const impulse = audioCtx.createBuffer(2, len, sr);
      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const decay = Math.pow(1 - i / len, 2.7);
          data[i] = (Math.random() * 2 - 1) * decay;
        }
      }
      convolver.buffer = impulse;
      dryGain = audioCtx.createGain();
      wetGain = audioCtx.createGain();
      dryGain.gain.value = 1;
      wetGain.gain.value = 0;
      src.connect(dryGain);
      dryGain.connect(audioCtx.destination);
      src.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(audioCtx.destination);
    } catch {}
  }

  function applyReverbMix(reverbPct) {
    const clamped = Math.max(0, Math.min(80, Number(reverbPct) || 0));
    if (!audioCtx || !dryGain || !wetGain) return;
    const wet = Math.min(0.85, (clamped / 100) * 1.15);
    const dry = 1 - wet * 0.35;
    const now = audioCtx.currentTime;
    try {
      dryGain.gain.setTargetAtTime(dry, now, 0.05);
      wetGain.gain.setTargetAtTime(wet, now, 0.05);
    } catch {
      dryGain.gain.value = dry;
      wetGain.gain.value = wet;
    }
  }

  const fmt = (s) => {
    const n = Math.max(0, Math.floor(s || 0));
    return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
  };

  function spawnFloat(sender, emoji) {
    const box = document.getElementById('floats');
    const el = document.createElement('div');
    el.className = 'float-em';
    el.textContent = emoji + ' ' + sender;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2200);
  }

  function renderState(next) {
    if (!next) return;
    state = next;
    document.getElementById('roomTitle').textContent = next.name || ('Комната ' + CODE);
    document.getElementById('roomSub').textContent = 'Хост: ' + (next.host_name || 'Host') + ' • Код: ' + next.code;
    document.getElementById('usersPill').textContent = (next.participants || []).length + ' участн.';
    document.getElementById('uploadWrap').style.display = next.allow_guest_queue ? 'inline-flex' : 'none';
    document.getElementById('playToggleBtn').style.display = next.allow_guest_control ? 'inline-flex' : 'none';
    document.getElementById('playToggleBtn').textContent = next.playback?.is_playing ? 'Пауза' : 'Играть';

    const msgs = document.getElementById('msgs');
    msgs.innerHTML = '';
    for (const m of (next.messages || [])) {
      const div = document.createElement('div');
      div.className = 'msg' + (m.kind === 'system' ? ' system' : '');
      if (m.kind === 'system') div.textContent = m.text;
      else {
        const b = document.createElement('b'); b.textContent = m.sender + ':';
        div.appendChild(b); div.appendChild(document.createTextNode(m.text));
      }
      msgs.appendChild(div);
    }
    msgs.scrollTop = msgs.scrollHeight;

    const qList = document.getElementById('queueList');
    qList.innerHTML = '';
    for (const item of (next.queue || [])) {
      const row = document.createElement('div');
      row.className = 'q-item' + (item.item_id === next.playback?.current_item_id ? ' active' : '');
      const th = document.createElement('div'); th.className = 'q-thumb';
      if (item.cover_url) { const im = document.createElement('img'); im.src = item.cover_url; th.appendChild(im); } else th.textContent = '♪';
      const meta = document.createElement('div'); meta.className = 'q-meta';
      const t = document.createElement('div'); t.className = 'q-t'; t.textContent = item.title;
      const a = document.createElement('div'); a.className = 'q-a'; a.textContent = item.artist + ' • от ' + item.added_by;
      meta.appendChild(t); meta.appendChild(a);
      const dl = document.createElement('a'); dl.className = 'btn'; dl.style.padding = '5px 9px'; dl.style.fontSize = '11px'; dl.href = item.audio_url + '?download=1'; dl.textContent = '⬇';
      row.appendChild(th); row.appendChild(meta);
      if (next.allow_guest_control) {
        const pb = document.createElement('button'); pb.className = 'btn'; pb.style.padding = '5px 9px'; pb.style.fontSize = '11px'; pb.textContent = '▶';
        pb.onclick = () => sendWs({ type: 'control', action: 'play_item', payload: { item_id: item.item_id } });
        row.appendChild(pb);
      }
      row.appendChild(dl);
      qList.appendChild(row);
    }

    syncPlayback(next.playback);
  }

  function syncPlayback(pb) {
    if (!state || !pb) return;
    state.playback = pb;
    const item = (state.queue || []).find(x => x.item_id === pb.current_item_id) || null;
    const coverBox = document.getElementById('coverBox');
    const dlBtn = document.getElementById('downloadCurBtn');
    const effPill = document.getElementById('effectPill');
    const playToggleBtn = document.getElementById('playToggleBtn');
    if (playToggleBtn) {
      playToggleBtn.textContent = pb.is_playing ? 'Пауза' : 'Играть';
    }

    const speedVal = Math.max(0.7, Math.min(1.4, Number(pb.speed) || 1));
    const reverbVal = Math.max(0, Math.min(80, Number(pb.reverb) || 0));
    const isCustomEff = Math.abs(speedVal - 1) > 0.01 || reverbVal > 1;
    if (pb.preset && pb.preset !== 'normal') {
      effPill.style.display = 'inline-block';
      if (pb.preset === 'slowed') effPill.textContent = 'Slowed + Reverb';
      else if (pb.preset === 'nightcore') effPill.textContent = 'Nightcore';
      else effPill.textContent = reverbVal > 1
        ? (speedVal.toFixed(2) + 'x • Reverb ' + Math.round(reverbVal) + '%')
        : (speedVal.toFixed(2) + 'x');
    } else if (isCustomEff) {
      effPill.style.display = 'inline-block';
      effPill.textContent = reverbVal > 1
        ? (speedVal.toFixed(2) + 'x • Reverb ' + Math.round(reverbVal) + '%')
        : (speedVal.toFixed(2) + 'x');
    } else {
      effPill.style.display = 'none';
    }

    if (!item) {
      document.getElementById('trackTitle').textContent = 'Ожидание трека...';
      document.getElementById('trackArtist').textContent = 'Добавьте трек в очередь';
      coverBox.innerHTML = '♪';
      dlBtn.style.display = 'none';
      audio.pause();
      currentItemId = null;
      return;
    }

    document.getElementById('trackTitle').textContent = item.title;
    document.getElementById('trackArtist').textContent = item.artist;
    dlBtn.href = item.audio_url + '?download=1';
    dlBtn.style.display = 'inline-flex';
    if (item.cover_url) coverBox.innerHTML = '<img src="' + item.cover_url + '" alt="">';
    else coverBox.innerHTML = '♪';

    if (!joined) return;
    if (currentItemId !== item.item_id) {
      currentItemId = item.item_id;
      audio.src = item.audio_url;
      audio.load();
    }

    const speed = Math.max(0.7, Math.min(1.4, Number(pb.speed) || 1));
    const reverb = Math.max(0, Math.min(80, Number(pb.reverb) || 0));
    audio.preservesPitch = false;
    audio.playbackRate = speed;
    ensureAudioFx();
    applyReverbMix(reverb);

    const serverNow = Date.now() + clockOffsetMs;
    const elapsed = pb.is_playing ? Math.max(0, (serverNow - (pb.updated_at_ms || serverNow)) / 1000) * speed : 0;
    const target = Math.max(0, (Number(pb.position) || 0) + elapsed);

    if (audio.readyState >= 1) {
      const dur = Number.isFinite(audio.duration) ? audio.duration : (item.duration || 0);
      const clamped = dur > 0 ? Math.min(dur, target) : target;
      if (Math.abs((audio.currentTime || 0) - clamped) > 0.45) {
        try { audio.currentTime = clamped; } catch {}
      }
    }
    if (pb.is_playing) { audio.play().catch(() => {}); } else { audio.pause(); }
  }

  function sendWs(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }

  function connectWs() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = proto + '//' + location.host + '/ws/room/' + encodeURIComponent(CODE) + '?name=' + encodeURIComponent(nickname || 'Гость') + '&role=guest';
    ws = new WebSocket(url);
    ws.onopen = () => {
      document.getElementById('statusDot').classList.remove('off');
      sendWs({ type: 'ping', client_ts: Date.now() });
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'room_state') renderState(msg.state);
        else if (msg.type === 'playback') syncPlayback(msg.playback);
        else if (msg.type === 'participants' && state) {
          state.participants = msg.participants;
          document.getElementById('usersPill').textContent = (msg.participants || []).length + ' участн.';
        } else if (msg.type === 'chat' && state) {
          state.messages = [...(state.messages || []), msg.message];
          const msgs = document.getElementById('msgs');
          const div = document.createElement('div');
          div.className = 'msg';
          const b = document.createElement('b'); b.textContent = msg.message.sender + ':';
          div.appendChild(b); div.appendChild(document.createTextNode(msg.message.text));
          msgs.appendChild(div);
          msgs.scrollTop = msgs.scrollHeight;
        } else if (msg.type === 'reaction') {
          spawnFloat(msg.sender, msg.emoji);
        } else if (msg.type === 'pong') {
          const rtt = Math.max(0, Date.now() - msg.client_ts);
          clockOffsetMs = msg.server_ts - (msg.client_ts + rtt / 2);
          document.getElementById('pingPill').textContent = Math.round(rtt) + ' мс';
        } else if (msg.type === 'room_closed') {
          audio.pause();
          document.getElementById('roomSub').textContent = 'Хост закрыл комнату';
        }
      } catch {}
    };
    ws.onclose = () => {
      document.getElementById('statusDot').classList.add('off');
      setTimeout(connectWs, 3000);
    };
  }

  document.getElementById('joinBtn').onclick = () => {
    nickname = (document.getElementById('nickInput').value || 'Гость').trim().slice(0, 28);
    localStorage.setItem('soundlex.guestNick', nickname);
    joined = true;
    document.getElementById('joinModal').style.display = 'none';
    audio.volume = Number(document.getElementById('volSlider').value);
    ensureAudioFx();
    connectWs();
  };
  document.getElementById('volSlider').oninput = (e) => { audio.volume = Number(e.target.value); };
  document.getElementById('playToggleBtn').onclick = () => sendWs({ type: 'control', action: 'toggle_play' });
  document.getElementById('chatForm').onsubmit = (e) => {
    e.preventDefault();
    const inp = document.getElementById('chatInput');
    if (inp.value.trim()) { sendWs({ type: 'chat', text: inp.value.trim() }); inp.value = ''; }
  };
  document.querySelectorAll('.react-btn').forEach(btn => {
    btn.onclick = () => sendWs({ type: 'reaction', emoji: btn.dataset.em });
  });
  document.getElementById('seekBar').onclick = (e) => {
    if (!state?.allow_guest_control || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    sendWs({ type: 'control', action: 'seek', payload: { position: ratio * audio.duration } });
  };
  document.getElementById('fileUpload').onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f);
    fd.append('added_by', nickname || 'Гость');
    await fetch('/api/rooms/' + encodeURIComponent(CODE) + '/queue/upload', { method: 'POST', body: fd });
    e.target.value = '';
  };

  setInterval(() => {
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const cur = audio.currentTime || 0;
    document.getElementById('curTime').textContent = fmt(cur / (audio.playbackRate || 1));
    document.getElementById('durTime').textContent = fmt(dur / (audio.playbackRate || 1));
    document.getElementById('barFill').style.width = dur > 0 ? ((cur / dur) * 100).toFixed(2) + '%' : '0%';
  }, 200);
  setInterval(() => sendWs({ type: 'ping', client_ts: Date.now() }), 10000);
})();
</script>
</body>
</html>"""
    return tpl.replace("__CODE__", safe_code).replace("__CODE_JSON__", json.dumps(code.upper()))


def render_share_track_html(share_meta: dict[str, Any], token: str) -> str:
    title = html.escape(str(share_meta.get("title") or "Untitled"))
    artist = html.escape(str(share_meta.get("artist") or "Unknown Artist"))
    album = html.escape(str(share_meta.get("album") or ""))
    cover_url = share_meta.get("cover_url") or ""
    cover_html = f'<img src="{html.escape(cover_url)}" alt="">' if cover_url else "♪"
    audio_url = f"/api/share/{html.escape(token)}/audio"
    download_url = f"{audio_url}?download=1"

    tpl = """<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>__ARTIST__ — __TITLE__ | Soundlex</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    font-family: 'Segoe UI', Inter, system-ui, sans-serif;
    color: #fff;
    background:
      radial-gradient(circle at 20% 20%, rgba(124,92,255,0.34), transparent 55%),
      radial-gradient(circle at 80% 80%, rgba(29,185,84,0.22), transparent 55%),
      #08090f;
  }
  .card {
    width: 100%;
    max-width: 420px;
    padding: 28px;
    border-radius: 28px;
    background: rgba(18, 20, 32, 0.78);
    border: 1px solid rgba(255,255,255,0.14);
    backdrop-filter: blur(24px);
    box-shadow: 0 24px 60px rgba(0,0,0,0.6);
    text-align: center;
  }
  .badge { display: inline-block; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #c4b5fd; background: rgba(124,92,255,0.18); border: 1px solid rgba(124,92,255,0.4); padding: 4px 10px; border-radius: 999px; margin-bottom: 18px; }
  .cover { width: 220px; height: 220px; margin: 0 auto 20px; border-radius: 22px; overflow: hidden; background: linear-gradient(135deg,#2a214a,#0f2d24); border: 1px solid rgba(255,255,255,0.12); display:flex; align-items:center; justify-content:center; font-size: 64px; box-shadow: 0 18px 40px rgba(0,0,0,0.55); }
  .cover img { width:100%; height:100%; object-fit:cover; }
  h1 { font-size: 22px; font-weight: 800; line-height: 1.25; }
  .artist { margin-top: 6px; font-size: 15px; color: #a1a1aa; }
  .album { margin-top: 3px; font-size: 12px; color: #71717a; }
  audio { width: 100%; margin: 20px 0 14px; }
  .modes { display: flex; justify-content: center; gap: 8px; margin-bottom: 18px; }
  .mode-btn { cursor: pointer; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; border: 1px solid rgba(255,255,255,0.12); background: rgba(255,255,255,0.05); color: #d4d4d8; }
  .mode-btn.active { background: rgba(124,92,255,0.3); border-color: rgba(124,92,255,0.7); color: #fff; }
  .actions { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
  .btn { cursor: pointer; padding: 11px 18px; border-radius: 14px; font-size: 13px; font-weight: 700; text-decoration: none; border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.07); color: #fff; }
  .btn.primary { background: linear-gradient(135deg,#7c5cff,#22c55e); border: none; color: #05060a; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">Поделились из Soundlex</div>
    <div class="cover">__COVER__</div>
    <h1>__TITLE__</h1>
    <div class="artist">__ARTIST__</div>
    <div class="album">__ALBUM__</div>
    <audio id="aud" controls preload="metadata" src="__AUDIO__"></audio>
    <div class="modes">
      <button class="mode-btn active" data-rate="1">Normal</button>
      <button class="mode-btn" data-rate="0.85">Slowed 0.85x</button>
      <button class="mode-btn" data-rate="1.22">Nightcore 1.22x</button>
    </div>
    <div class="actions">
      <a class="btn primary" href="__DOWNLOAD__" download>⬇ Скачать MP3</a>
      <button id="copyBtn" class="btn">📋 Копировать ссылку</button>
    </div>
  </div>
<script>
  const aud = document.getElementById('aud');
  aud.preservesPitch = false;
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      aud.preservesPitch = false;
      aud.playbackRate = Number(btn.dataset.rate) || 1;
    };
  });
  document.getElementById('copyBtn').onclick = async () => {
    await navigator.clipboard.writeText(location.href);
    document.getElementById('copyBtn').textContent = '✓ Скопировано!';
    setTimeout(() => { document.getElementById('copyBtn').textContent = '📋 Копировать ссылку'; }, 1800);
  };
</script>
</body>
</html>"""
    return (
        tpl.replace("__TITLE__", title)
        .replace("__ARTIST__", artist)
        .replace("__ALBUM__", album)
        .replace("__COVER__", cover_html)
        .replace("__AUDIO__", audio_url)
        .replace("__DOWNLOAD__", download_url)
    )
