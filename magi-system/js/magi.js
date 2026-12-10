/* ═══════════════════════════════════════════════════════════
   MAGI SYSTEM — メインUIロジック
   起動シーケンス → 三賢者レンダリング → 合議フロー → 多数決表示
   ═══════════════════════════════════════════════════════════ */

import { NODES, classifyVote, ROUND_CONTEXT } from './personas.js';
import { loadConfig, saveConfig, deliberate, testConnection } from './api.js';

const $ = (sel) => document.querySelector(sel);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ═══════════════════════════ 音声合成 ═══════════════════════════ */
const AudioSys = {
  ctx: null,
  muted: localStorage.getItem('magi-audio-muted') === '1',
  init() {
    if (!this.ctx) {
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* no audio */ }
    }
    if (this.ctx?.state === 'suspended') this.ctx.resume();
  },
  beep(freq = 880, dur = 0.06, type = 'square', gain = 0.04) {
    if (this.muted || !this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type; osc.frequency.value = freq;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t); osc.stop(t + dur + 0.02);
  },
  key()      { this.beep(1200, 0.03, 'square', 0.02); },
  chime(f)   { this.beep(f, 0.25, 'sine', 0.06); this.beep(f * 2, 0.18, 'sine', 0.02); },
  approve()  { [523, 659, 784].forEach((f, i) => setTimeout(() => this.beep(f, 0.3, 'sine', 0.06), i * 90)); },
  reject()   { [440, 415, 440, 415].forEach((f, i) => setTimeout(() => this.beep(f, 0.22, 'square', 0.05), i * 160)); },
  boot()     { [220, 330, 440, 660].forEach((f, i) => setTimeout(() => this.beep(f, 0.15, 'sine', 0.04), i * 120)); },
};

/* ═══════════════════════ 六角形エンブレム ═══════════════════════ */
function hexSVG(size, num) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 3 * i - Math.PI / 2;
    pts.push(`${(size / 2 + size / 2 * 0.86 * Math.cos(a)).toFixed(1)},${(size / 2 + size / 2 * 0.86 * Math.sin(a)).toFixed(1)}`);
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <polygon points="${pts.join(' ')}" fill="none" stroke="var(--amber)" stroke-width="1.5"/>
    <polygon points="${pts.join(' ')}" fill="rgba(255,176,0,.07)" stroke="none" transform="translate(${size/2},${size/2}) scale(.72) translate(-${size/2},-${size/2})"/>
    <text x="50%" y="50%" dy="0.36em" text-anchor="middle" fill="var(--amber)"
      font-family="var(--mono)" font-size="${size * 0.32}" font-weight="bold">${num}</text>
  </svg>`;
}

/* ═══════════════════════ MAGI エンブレム（三賢者トポロジー図） ═══════════════════════ */
/* 外框の大六角形の中に三機の小六角形を正三角配置し、中央の多数決コアへ収束 */
function magiEmblemSVG(size = 44) {
  const hex = (cx, cy, r) => {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 90);
      pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
    }
    return pts.join(' ');
  };
  const tri = [[16.5, 19.7], [31.5, 19.7], [24, 32.7]];   // 正三角（重心=外框中心）
  const core = [24, 24];
  const spokes = tri.map(([x, y]) =>
    `<line x1="${x}" y1="${y}" x2="${core[0]}" y2="${core[1]}" stroke="var(--amber-dim)" stroke-width="1"/>`).join('');
  const minis = tri.map(([x, y]) =>
    `<polygon points="${hex(x, y, 5)}" fill="var(--panel)" stroke="var(--amber)" stroke-width="1.2"/>`).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" role="img" aria-label="MAGI emblem">
    <polygon points="${hex(24, 24, 21)}" fill="rgba(255,176,0,.06)" stroke="var(--amber)" stroke-width="1.6"/>
    ${spokes}
    ${minis}
    <polygon points="${hex(core[0], core[1], 3)}" fill="var(--amber)" stroke="none"/>
  </svg>`;
}

/* ═══════════════════════ 背景キャンバス ═══════════════════════ */
function initHexCanvas() {
  const cv = $('#hex-canvas');
  const ctx = cv.getContext('2d');
  let w, h;
  const draw = () => {
    w = cv.width = innerWidth;
    h = cv.height = innerHeight;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,176,0,.05)';
    ctx.lineWidth = 1;
    const r = 46, stepX = r * 3, stepY = r * Math.sqrt(3) / 2;
    for (let y = 0, row = 0; y < h + r; y += stepY, row++) {
      for (let x = (row % 2 ? stepX / 2 : 0); x < w + r; x += stepX) {
        ctx.beginPath();
        for (let i = 0; i <= 6; i++) {
          const a = Math.PI / 3 * i;
          const px = x + r * Math.cos(a), py = y + r * Math.sin(a);
          i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.stroke();
      }
    }
  };
  draw();
  addEventListener('resize', draw);
}

/* ═══════════════════════ ブートシーケンス ═══════════════════════ */
const BOOT_LINES = [
  'NERV HEADQUARTERS — SUPER BIO-COMPUTER DIVISION',
  'MAGI SYSTEM v3.0 起動シークエンス開始…',
  '  > MELCHIOR-1  [科学者人格] ………… ONLINE',
  '  > BALTHASAR-2 [母親人格]   ………… ONLINE',
  '  > CASPAR-3    [女人格]     ………… ONLINE',
  '人格同期率 99.99% — 三賢者合議制 稼働可能',
  'A.D. 2015 — "God\'s in his heaven. All\'s right with the world."',
];

async function runBoot() {
  const logEl = $('#boot-log');
  const enterEl = $('#boot-enter');
  let started = false;

  const typeLines = async () => {
    for (const line of BOOT_LINES) {
      logEl.textContent += line + '\n';
      AudioSys.key();
      await new Promise(r => setTimeout(r, 260 + Math.random() * 240));
    }
    enterEl.classList.remove('hidden');
  };

  // 最初のクリックで AudioContext を解禁しつつ起動ログを流す
  $('#boot-screen').addEventListener('click', async () => {
    AudioSys.init();
    if (!started) {
      started = true;
      AudioSys.boot();
      await typeLines();
      return;
    }
    // 2回目以降 → メイン画面へ
    $('#boot-screen').classList.add('hidden');
    $('#app').classList.remove('hidden');
    $('#query-input').focus();
  });
}

/* ═══════════════════════ 三賢者パネル（スリム）生成 ═══════════════════════ */
const nodeState = {}; // nodeId → {streamTimer, syncTimer}

function renderCouncil() {
  const council = $('#council');
  council.innerHTML = '';
  for (const node of NODES) {
    const el = document.createElement('div');
    el.className = 'node slim';
    el.id = `node-${node.id}`;
    el.innerHTML = `
      <span class="corner-b"></span>
      <div class="node-head">
        <div>
          <div class="node-name serif">${node.name}</div>
          <div class="node-name-jp">${node.nameJp}</div>
        </div>
        <div class="node-code">${node.code}</div>
      </div>
      <div class="node-persona">
        <div class="persona-hex">${hexSVG(28, node.order)}</div>
        <div>
          <div class="persona-label serif">${node.persona}</div>
          <div class="persona-en">${node.personaEn}</div>
        </div>
      </div>
      <div class="node-meters">
        <div class="meter-row">
          <span class="meter-label">SYNC RATE</span>
          <div class="seg-bar" id="sync-${node.id}">${'<i></i>'.repeat(20)}</div>
          <span class="meter-val" id="syncval-${node.id}">--%</span>
        </div>
        <div class="meter-row">
          <span class="meter-label">確信度</span>
          <div class="seg-bar green" id="conf-${node.id}">${'<i></i>'.repeat(20)}</div>
          <span class="meter-val" id="confval-${node.id}">--%</span>
        </div>
      </div>
      <div class="node-stream" id="stream-${node.id}"></div>
    `;
    council.appendChild(el);
  }
}

/* ═══════════════════════ 三角配置トポロジー ═══════════════════════ */
/* 正三角形配置：頂点間距離は全て 360、重心に多数決コアを置く */
const TOPO_POS = {
  melchior:  { x: 140, y: 140 },
  balthasar: { x: 500, y: 140 },
  caspar:    { x: 320, y: 452 },
};
const TOPO_CORE = { x: 320, y: 244 };  // 正三角形の重心（外接半径≈208）
const TOPO_R = 120, CORE_R = 54;

function hexPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 180 * (60 * i - 90);
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

/* 両六角形の縁で止まるリンク両端点 */
function linkEnds(a, b, ra, rb) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const ux = dx / d, uy = dy / d;
  return {
    x1: +(a.x + ux * ra).toFixed(1), y1: +(a.y + uy * ra).toFixed(1),
    x2: +(b.x - ux * rb).toFixed(1), y2: +(b.y - uy * rb).toFixed(1),
  };
}

function renderTopology() {
  const ids = NODES.map(n => n.id);
  let s = '';

  // 三角の辺（三台相互データバス）
  for (const [a, b] of [['melchior', 'balthasar'], ['balthasar', 'caspar'], ['caspar', 'melchior']]) {
    const p = linkEnds(TOPO_POS[a], TOPO_POS[b], TOPO_R, TOPO_R);
    s += `<line class="topo-link edge" x1="${p.x1}" y1="${p.y1}" x2="${p.x2}" y2="${p.y2}"/>`;
  }
  // スポーク（各機 → 多数決コア）
  const spokes = {};
  for (const id of ids) {
    const p = linkEnds(TOPO_POS[id], TOPO_CORE, TOPO_R, CORE_R + 6);
    spokes[id] = p;
    s += `<line class="topo-link spoke" x1="${p.x1}" y1="${p.y1}" x2="${p.x2}" y2="${p.y2}"/>`;
  }

  // データパケット（審議中のみ表示）
  let pkt = '<g id="topo-packets" class="hidden">';
  for (const id of ids) {
    const p = spokes[id];
    pkt += `<circle class="pkt" r="3"><animateMotion dur="1.1s" repeatCount="indefinite" path="M${p.x1},${p.y1} L${p.x2},${p.y2}"/></circle>`;
    pkt += `<circle class="pkt pkt-rev" r="2"><animateMotion dur="1.6s" repeatCount="indefinite" path="M${p.x2},${p.y2} L${p.x1},${p.y1}"/></circle>`;
  }
  pkt += '</g>';

  // ノード六角形
  let nodes = '';
  for (const n of NODES) {
    const { x, y } = TOPO_POS[n.id];
    nodes += `
    <g class="topo-node" id="topo-${n.id}">
      <polygon class="hex-outer" points="${hexPoints(x, y, TOPO_R)}"/>
      <polygon class="hex-inner" points="${hexPoints(x, y, TOPO_R * 0.86)}"/>
      <text class="t-code" x="${x}" y="${y - 60}">${n.code}</text>
      <text class="t-name" x="${x}" y="${y - 30}">${n.name}</text>
      <text class="t-persona" x="${x}" y="${y - 6}">${n.persona} ${n.personaEn}</text>
      <text class="t-vote" x="${x}" y="${y + 40}">待機</text>
      <text class="t-conf" x="${x}" y="${y + 66}">--%</text>
    </g>`;
  }

  // 中央・多数決コア
  const core = `
    <g class="topo-core" id="topo-core">
      <polygon class="hex-core" points="${hexPoints(TOPO_CORE.x, TOPO_CORE.y, CORE_R)}"/>
      <text class="t-core-label" x="${TOPO_CORE.x}" y="${TOPO_CORE.y - 18}">多数決</text>
      <text class="t-core-status" x="${TOPO_CORE.x}" y="${TOPO_CORE.y + 10}">待機中</text>
      <text class="t-core-tally" x="${TOPO_CORE.x}" y="${TOPO_CORE.y + 32}"></text>
    </g>`;

  $('#topology-svg').innerHTML = s + pkt + nodes + core;
}

function setSegBar(id, pct) {
  const bar = document.getElementById(id);
  if (!bar) return;
  const n = Math.round(pct / 100 * bar.children.length);
  [...bar.children].forEach((seg, i) => seg.classList.toggle('on', i < n));
}

/* ═══════════════════════ データストリーム演出 ═══════════════════════ */
const HEXCHARS = '0123456789ABCDEF';
const KANA = 'アイウエオカキクケコサシスセソタチツテトナニヌネノ';
function randLine(len) {
  let s = '';
  for (let i = 0; i < len; i++) {
    s += Math.random() < 0.75 ? HEXCHARS[Math.random() * 16 | 0] : KANA[Math.random() * KANA.length | 0];
  }
  return s;
}
function startStream(nodeId) {
  const el = $(`#stream-${nodeId}`);
  stopStream(nodeId);
  nodeState[nodeId].streamTimer = setInterval(() => {
    el.textContent = (el.textContent + randLine(52) + '\n').split('\n').slice(-6).join('\n');
  }, 90);
  // 同期率をランダムに揺らす
  nodeState[nodeId].syncTimer = setInterval(() => {
    const v = 88 + Math.random() * 11.9;
    setSegBar(`sync-${nodeId}`, v);
    $(`#syncval-${nodeId}`).textContent = v.toFixed(1) + '%';
  }, 140);
}
function stopStream(nodeId) {
  clearInterval(nodeState[nodeId]?.streamTimer);
  clearInterval(nodeState[nodeId]?.syncTimer);
}

/* ═══════════════════════ ログ出力 ═══════════════════════ */
function log(msg, cls = '') {
  const el = $('#log');
  const time = new Date().toLocaleTimeString('ja-JP', { hour12: false });
  const line = document.createElement('div');
  line.innerHTML = `<span class="log-time">[${time}]</span> <span class="${cls}">${msg}</span>`;
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}

/* ═══════════════════════ 決議番号 ═══════════════════════ */
function nextCaseNumber() {
  const n = (Number(localStorage.getItem('magi-case-no') || 0) + 1);
  localStorage.setItem('magi-case-no', String(n));
  return String(n).padStart(4, '0');
}

/* ═══════════════════════ 決議履歴（永続化・出力・再生） ═══════════════════════ */
const HISTORY_KEY = 'magi-history-v1';

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []; } catch { return []; }
}

function saveHistoryRecord(rec) {
  const h = loadHistory();
  h.unshift(rec);
  h.splice(50); // 最大50件
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(h)); } catch { /* quota超過時は諦める */ }
  renderHistoryList();
}

function renderHistoryList() {
  const el = $('#history-list');
  const h = loadHistory();
  if (!h.length) {
    el.innerHTML = '<div class="hist-empty">履歴なし — 最初の議案を提出せよ。</div>';
    return;
  }
  el.innerHTML = '';
  for (const rec of h) {
    const item = document.createElement('div');
    item.className = 'hist-item';
    item.innerHTML = `
      <span class="hist-no">No.${rec.no}</span>
      <span class="hist-verdict ${rec.verdict.passed ? 'approve' : 'reject'}">${rec.verdict.passed ? '可決' : '否決'}</span>
      <span class="hist-query">${escapeHtml(rec.query)}</span>`;
    item.addEventListener('click', () => showHistoryRecord(rec));
    el.appendChild(item);
  }
}

function showHistoryRecord(rec) {
  const el = $('#log');
  el.innerHTML = '';
  log(`── 履歴再生 決議番号 No.${rec.no}（${rec.time}） ──`, 'log-dim');
  log(`議案：「${escapeHtml(rec.query)}」`);
  rec.rounds.forEach((round, i) => {
    if (rec.rounds.length > 1) log(`── 第${i + 1}ラウンド ──`, 'log-dim');
    for (const node of NODES) {
      const v = round[node.id];
      if (!v) continue;
      log(`  <span class="log-node">${node.name}</span> ── ${escapeHtml(v.vote)}（確信度 ${v.confidence}%）`);
      log(`    └ ${escapeHtml(v.reason)}`, 'log-dim');
    }
  });
  const t = rec.verdict;
  log(`多数決：${t.passed ? '可決' : '否決'}（賛成 ${t.approve} / 反対 ${t.reject} / 保留 ${t.hold}）`, t.passed ? '' : 'log-warn');
  $('#query-input').value = rec.query;
  AudioSys.key();
}

function exportHistory() {
  const h = loadHistory();
  if (!h.length) { log('履歴なし — 出力対象がありません。', 'log-warn'); return; }
  const lines = [
    '═══════════════════════════════════════════',
    '  MAGI SYSTEM — 議事録アーカイブ',
    `  出力日時: ${new Date().toLocaleString('ja-JP')}`,
    '═══════════════════════════════════════════',
    '',
  ];
  for (const rec of [...h].reverse()) {
    lines.push(`決議番号 No.${rec.no}  ${rec.time}`);
    lines.push(`議案: 「${rec.query}」`);
    rec.rounds.forEach((round, i) => {
      if (rec.rounds.length > 1) lines.push(`  ── 第${i + 1}ラウンド ──`);
      for (const node of NODES) {
        const v = round[node.id];
        if (v) lines.push(`  [${node.name}] ${v.vote} (${v.confidence}%) — ${v.reason}`);
      }
    });
    const t = rec.verdict;
    lines.push(`多数決: ${t.passed ? '可決' : '否決'}（賛${t.approve} 否${t.reject} 保${t.hold}）`);
    lines.push('───────────────────────────────────────────');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `magi-minutes-${Date.now()}.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
  log('議事録アーカイブを出力しました。');
  AudioSys.chime(659);
}

/* ═══════════════════════ 音声 ON/OFF ═══════════════════════ */
function updateAudioBtn() {
  const b = $('#btn-audio');
  b.textContent = AudioSys.muted ? '音声 OFF' : '音声 ON';
  b.classList.toggle('off', AudioSys.muted);
}
function toggleAudio() {
  AudioSys.muted = !AudioSys.muted;
  localStorage.setItem('magi-audio-muted', AudioSys.muted ? '1' : '0');
  updateAudioBtn();
  if (!AudioSys.muted) { AudioSys.init(); AudioSys.key(); }
}

/* ═══════════════════════ 接続ステータス表示・自動検出 ═══════════════════════ */
function updateLinkStatus(cfg, configured = null) {
  const el = $('#link-status');
  if (cfg.mode === 'proxy') el.textContent = `NEURAL LINK ${configured ?? 0}/3`;
  else if (cfg.mode === 'direct') {
    const n = NODES.filter(nd => cfg.nodes[nd.id]?.baseUrl && cfg.nodes[nd.id]?.model).length;
    el.textContent = `DIRECT LINK ${n}/3`;
  } else el.textContent = 'DEMO MODE';
}

async function refreshLinkStatus() {
  const cfg = loadConfig();
  let configured = 0;
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    configured = (data.configured || []).length;
  } catch { configured = 0; }
  // ユーザー未設定の初期状態かつサーバに設定済ノードがあれば自動でプロキシ化
  if (cfg.mode === 'mock' && !localStorage.getItem('magi-config-v1') && configured > 0) {
    cfg.mode = 'proxy';
    saveConfig(cfg);
    log(`サーバ側に ${configured}/3 ノード設定を検出 — 自動的にプロキシモードへ切替。`);
  }
  const cur = loadConfig();
  updateLinkStatus(cur, cur.mode === 'proxy' ? configured : null);
}

/* ═══════════════════════ 合議フロー ═══════════════════════ */
let deliberating = false;
const MAX_ROUNDS = 3;

function resetNode(nodeId) {
  stopStream(nodeId);
  // スリムパネル
  $(`#node-${nodeId}`).className = 'node slim';
  setSegBar(`sync-${nodeId}`, 0);
  setSegBar(`conf-${nodeId}`, 0);
  $(`#syncval-${nodeId}`).textContent = '--%';
  $(`#confval-${nodeId}`).textContent = '--%';
  // トポロジー六角形
  const g = $(`#topo-${nodeId}`);
  g.classList.remove('active', 'vote-approve', 'vote-reject', 'vote-hold');
  const vt = g.querySelector('.t-vote');
  vt.textContent = '待機';
  vt.setAttribute('class', 't-vote');
  vt.style.fontSize = '';
  g.querySelector('.t-conf').textContent = '--%';
}

let voteCount = 0;
const lastResults = {}; // nodeId → 最新の投票結果（単機ビュー用）

function tallyText(results) {
  let approve = 0, reject = 0, hold = 0;
  for (const node of NODES) {
    const cls = classifyVote(results[node.id]?.vote);
    if (cls === 'approve') approve++;
    else if (cls === 'reject') reject++;
    else hold++;
  }
  return { approve, reject, hold, text: `賛${approve} − 否${reject} − 保${hold}` };
}

/* 賛否が分かれているか（再審議トリガー） */
function isSplitDecision(results) {
  const cls = NODES.map(n => classifyVote(results[n.id]?.vote));
  return cls.includes('approve') && cls.includes('reject');
}

/* 再審議ラウンド開始時に各機を再武装 */
function rearmRound() {
  voteCount = 0;
  for (const node of NODES) {
    const el = $(`#node-${node.id}`);
    el.className = 'node slim active';
    setSegBar(`conf-${node.id}`, 0);
    $(`#confval-${node.id}`).textContent = '--%';
    startStream(node.id);
    const g = $(`#topo-${node.id}`);
    g.classList.remove('vote-approve', 'vote-reject', 'vote-hold');
    g.classList.add('active');
    const vt = g.querySelector('.t-vote');
    vt.textContent = '再審';
    vt.setAttribute('class', 't-vote');
    vt.style.fontSize = '';
    g.querySelector('.t-conf').textContent = '--%';
  }
  $('#topology-svg').classList.add('topology-active');
  document.querySelectorAll('.topo-link').forEach(l => l.classList.add('flow'));
  $('#topo-packets').classList.remove('hidden');
  const core = $('#topo-core');
  core.classList.remove('vote-approve', 'vote-reject');
  core.classList.add('thinking');
  const st = core.querySelector('.t-core-status');
  st.setAttribute('class', 't-core-status');
  st.textContent = '再審中';
  core.querySelector('.t-core-tally').textContent = '';
}

function revealVote(nodeId, result) {
  const node = NODES.find(n => n.id === nodeId);
  const cls = classifyVote(result.vote);
  lastResults[nodeId] = result;

  // トポロジー六角形に票を開示
  const g = $(`#topo-${nodeId}`);
  g.classList.remove('active');
  g.classList.add(cls === 'approve' ? 'vote-approve' : cls === 'reject' ? 'vote-reject' : 'vote-hold');
  const vt = g.querySelector('.t-vote');
  vt.textContent = result.vote;
  vt.setAttribute('class', `t-vote reveal ${cls}`);
  vt.style.fontSize = result.vote.length > 4 ? '18px' : result.vote.length > 2 ? '28px' : '36px';
  g.querySelector('.t-conf').textContent = `確信度 ${result.confidence}%`;

  // スリムパネル
  const nodeEl = $(`#node-${nodeId}`);
  nodeEl.classList.remove('active');
  nodeEl.classList.add(cls === 'approve' ? 'vote-approve' : cls === 'reject' ? 'vote-reject' : 'vote-hold');
  setSegBar(`conf-${nodeId}`, result.confidence);
  $(`#confval-${nodeId}`).textContent = result.confidence + '%';
  stopStream(nodeId);
  setSegBar(`sync-${nodeId}`, 99.9);
  $(`#syncval-${nodeId}`).textContent = '99.9%';

  // 多数決コア集計表示
  voteCount++;
  const st = $('#topo-core .t-core-status');
  if (!st.classList.contains('verdict')) st.textContent = `集計中 ${voteCount}/3`;

  AudioSys.chime(node.chime);
  log(`<span class="log-node">${node.name}</span> 投票完了 ── ${result.vote}（確信度 ${result.confidence}%）`);
  log(`  └ ${result.reason}`, result.error ? 'log-warn' : 'log-dim');
}

/* ═══════════════════════ 結果共有カード ═══════════════════════ */
let currentShareCard = '';

function buildShareCard(query, meta, results, v) {
  const lines = [
    `【MAGI SYSTEM 議事録】決議番号 No.${meta.caseNo ?? '----'}`,
    `議案：「${query}」`,
    ...NODES.map(n => {
      const r = results[n.id];
      return `${n.name}（${n.persona}）: ${r?.vote ?? '—'} 確信度${r?.confidence ?? 0}% — ${r?.reason ?? ''}`;
    }),
    `多数決：${v.passed ? '可決' : '否決'}（賛${v.approve} − 否${v.reject} − 保${v.hold}）${(meta.rounds?.length ?? 1) > 1 ? ` ／ 再審議×${meta.rounds.length - 1}` : ''}`,
    location.origin + '/?q=' + encodeURIComponent(query),
  ];
  return lines.join('\n');
}

function showVerdict(query, results, meta = {}) {
  const { approve, reject, hold, text } = tallyText(results);
  const tallyParts = NODES.map(n => `${n.name} ${results[n.id]?.vote ?? '—'}`);
  const passed = approve > reject;

  // 履歴保存
  if (meta.caseNo) {
    saveHistoryRecord({
      no: meta.caseNo,
      time: new Date().toLocaleString('ja-JP'),
      query,
      mode: meta.mode || 'mock',
      rounds: (meta.rounds || [results]).map(r => Object.fromEntries(
        NODES.map(n => [n.id, {
          vote: r[n.id]?.vote ?? '—',
          confidence: r[n.id]?.confidence ?? 0,
          reason: r[n.id]?.reason ?? '',
        }])
      )),
      verdict: { passed, approve, reject, hold },
    });
  }
  currentShareCard = buildShareCard(query, meta, results, { passed, approve, reject, hold });

  // 中央コアに多数決を刻印
  const core = $('#topo-core');
  core.classList.remove('thinking');
  core.classList.add(passed ? 'vote-approve' : 'vote-reject');
  const st = core.querySelector('.t-core-status');
  st.textContent = passed ? '可決' : '否決';
  st.setAttribute('class', `t-core-status verdict ${passed ? 'approve' : 'reject'}`);
  core.querySelector('.t-core-tally').textContent = `賛${approve} − 否${reject} − 保${hold}`;

  // データバスを沈静化
  document.querySelectorAll('.topo-link.flow').forEach(l => l.classList.remove('flow'));
  $('#topo-packets').classList.add('hidden');
  $('#topology-svg').classList.remove('topology-active');

  const kanji = $('#verdict-kanji');
  kanji.textContent = passed ? '可決' : '否決';
  kanji.className = 'serif ' + (passed ? 'approved' : 'rejected');
  $('#verdict-en').textContent = passed ? 'APPROVED' : 'REJECTED';
  $('#verdict-tally').textContent = `${tallyParts.join(' ／ ')}  （賛${approve} - 否${reject} - 保${hold}）`;

  $('#verdict-overlay').classList.remove('hidden');
  $('#case-status').textContent = passed ? '可決 APPROVED' : '否決 REJECTED';

  if (passed) AudioSys.approve(); else AudioSys.reject();

  log(`多数決：${passed ? '可決' : '否決'}（賛成 ${approve} / 反対 ${reject} / 保留 ${hold}）`, passed ? '' : 'log-warn');

  setTimeout(() => $('#verdict-overlay').classList.add('hidden'), 5200);
}

async function startDeliberation() {
  const input = $('#query-input');
  const query = input.value.trim();
  if (!query || deliberating) return;

  deliberating = true;
  $('#btn-submit').disabled = true;
  input.disabled = true;

  const caseNo = nextCaseNumber();
  $('#case-number').textContent = `決議番号 No.${caseNo}`;
  $('#case-status').textContent = '審議中 DELIBERATING';

  log(`決議番号 No.${caseNo} ── 議案受理`);
  log(`議案：「${escapeHtml(query)}」`);
  log('三賢者による審議を開始……');

  const cfg = loadConfig();
  if (cfg.mode === 'mock') log('（デモモード：模擬人格応答を使用中 — 接続設定で実LLMに切替可能）', 'log-dim');
  else if (cfg.mode === 'proxy') log('（プロキシモード：server.mjs 経由で実LLMに接続）', 'log-dim');
  else log('（直接モード：ブラウザから各LLM APIに接続）', 'log-dim');

  // 第1ラウンドへ武装
  voteCount = 0;
  for (const node of NODES) {
    $(`#node-${node.id}`).classList.add('active');
    $(`#topo-${node.id}`).classList.add('active');
    startStream(node.id);
  }
  // データバス全線開通
  $('#topology-svg').classList.add('topology-active');
  document.querySelectorAll('.topo-link').forEach(l => l.classList.add('flow'));
  $('#topo-packets').classList.remove('hidden');
  const core = $('#topo-core');
  core.classList.add('thinking');
  core.querySelector('.t-core-status').textContent = '審議中';
  AudioSys.beep(660, 0.12, 'sine', 0.05);

  const rounds = [];
  try {
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      if (round > 1) {
        log(`意見対立を検出 ── 第${round}ラウンド 再審議（最大${MAX_ROUNDS}ラウンド）`, 'log-warn');
        $('#case-status').textContent = `再審議 ROUND ${round}/${MAX_ROUNDS}`;
        await new Promise(r => setTimeout(r, 800));
        rearmRound();
        AudioSys.beep(880, 0.15, 'square', 0.05);
      }

      const context = round > 1 ? ROUND_CONTEXT(rounds, round) : '';
      const results = await deliberate(query, cfg, null, { context, round });
      rounds.push(results);

      // 劇的開示：01 → 02 → 03
      for (const node of NODES) {
        await new Promise(r => setTimeout(r, 620));
        revealVote(node.id, results[node.id]);
      }
      await new Promise(r => setTimeout(r, 900));

      if (!isSplitDecision(results) || round === MAX_ROUNDS) {
        showVerdict(query, results, { caseNo, rounds, mode: cfg.mode });
        break;
      }
      log(`第${round}ラウンド集計：${tallyText(results).text} — 一致に至らず`, 'log-dim');
    }
  } catch (err) {
    log(`システムエラー：${err.message}`, 'log-warn');
    for (const node of NODES) stopStream(node.id);
    $('#case-status').textContent = 'エラー ERROR';
  } finally {
    deliberating = false;
    $('#btn-submit').disabled = false;
    input.disabled = false;
    input.focus();
  }
}

function resetAll() {
  for (const node of NODES) resetNode(node.id);
  for (const k of Object.keys(lastResults)) delete lastResults[k];
  // トポロジー復帰
  const core = $('#topo-core');
  core.classList.remove('thinking', 'vote-approve', 'vote-reject');
  const st = core.querySelector('.t-core-status');
  st.textContent = '待機中';
  st.setAttribute('class', 't-core-status');
  core.querySelector('.t-core-tally').textContent = '';
  document.querySelectorAll('.topo-link.flow').forEach(l => l.classList.remove('flow'));
  $('#topo-packets').classList.add('hidden');
  $('#topology-svg').classList.remove('topology-active');
  $('#verdict-overlay').classList.add('hidden');
  $('#case-status').textContent = '待機中 STANDBY';
  $('#query-input').value = '';
  $('#query-input').focus();
  AudioSys.key();
  log('システム初期化 — 待機状態に復帰。');
}

/* ═══════════════════════ 単機イマーシブビュー ═══════════════════════ */
let unitStreamTimer = null;

function openUnit(nodeId) {
  const node = NODES.find(n => n.id === nodeId);
  if (!node) return;
  const res = lastResults[nodeId];
  const cls = res ? classifyVote(res.vote) : null;

  // 大六角形（番号入り）
  const size = 220;
  $('#unit-hex').innerHTML = `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <polygon points="${hexPoints(size/2, size/2, size/2*0.94)}" fill="var(--bg)" stroke="var(--amber)" stroke-width="2"/>
      <polygon points="${hexPoints(size/2, size/2, size/2*0.78)}" fill="none" stroke="var(--amber-dim)" stroke-width="1"/>
      <text x="50%" y="50%" dy="0.34em" text-anchor="middle" fill="var(--amber)"
        font-family="var(--mono)" font-size="64" font-weight="bold">${node.order}</text>
    </svg>`;

  const voteCls = !res ? 'idle' : cls;
  const voteText = res ? res.vote : '待機中';
  const confText = res ? `確信度 ${res.confidence}%` : '——';
  $('#unit-info').innerHTML = `
    <div class="unit-code">${node.code} // NEURAL LINK ACTIVE</div>
    <div class="unit-name">${node.name}</div>
    <div class="unit-name-jp">${node.nameJp}</div>
    <div class="unit-persona">${node.persona} — ${node.personaEn}</div>
    <div class="unit-bio">${node.bio}</div>
    <div class="unit-divider"></div>
    <div class="unit-vote-row">
      <span class="unit-vote ${voteCls}">${voteText}</span>
      <span class="unit-conf">${confText}</span>
    </div>
    <div class="unit-reason">${res ? res.reason : ''}</div>
    <div class="unit-meters">
      <div class="meter-row">
        <span class="meter-label">SYNC RATE</span>
        <div class="seg-bar" id="unit-sync">${'<i></i>'.repeat(20)}</div>
        <span class="meter-val" id="unit-syncval">--%</span>
      </div>
    </div>
    <div class="unit-stream" id="unit-stream"></div>
  `;

  $('#unit-overlay').classList.remove('hidden');
  AudioSys.chime(node.chime);

  // 同期率の揺らぎ＋データストリーム演出
  clearInterval(unitStreamTimer);
  const streamEl = $('#unit-stream');
  let tick = 0;
  unitStreamTimer = setInterval(() => {
    tick++;
    const v = 90 + Math.random() * 9.9;
    setSegBar('unit-sync', v);
    $('#unit-syncval').textContent = v.toFixed(1) + '%';
    if (tick % 2 === 0) {
      streamEl.textContent = (streamEl.textContent + randLine(64) + '\n').split('\n').slice(-5).join('\n');
    }
  }, 120);
}

function closeUnit() {
  clearInterval(unitStreamTimer);
  $('#unit-overlay').classList.add('hidden');
  AudioSys.key();
}

/* ═══════════════════════ 設定モーダル ═══════════════════════ */
function openSettings() {
  const cfg = loadConfig();
  document.querySelectorAll('input[name="mode"]').forEach(r => { r.checked = r.value === cfg.mode; });

  const wrap = $('#node-configs');
  wrap.innerHTML = '';
  for (const node of NODES) {
    const n = cfg.nodes[node.id];
    const div = document.createElement('div');
    div.className = 'node-cfg';
    div.innerHTML = `
      <div class="node-cfg-title">${node.code} ${node.name}（${node.persona}）</div>
      <div class="cfg-row"><span>BASE URL</span><input type="text" data-node="${node.id}" data-field="baseUrl" value="${n.baseUrl}" placeholder="https://api.example.com/v1"></div>
      <div class="cfg-row"><span>API KEY</span><input type="password" data-node="${node.id}" data-field="apiKey" value="${n.apiKey}" placeholder="sk-..."></div>
      <div class="cfg-row"><span>MODEL</span><input type="text" data-node="${node.id}" data-field="model" value="${n.model}" placeholder="gpt-4o / deepseek-chat / qwen-max …"></div>
      <label class="cfg-label-persona">人格プロンプト PERSONA（空欄 = デフォルト「${node.persona}」）</label>
      <textarea data-node="${node.id}" data-field="persona" rows="2" placeholder="例：あなたは冷徹な経済学者として判断せよ…">${escapeHtml(n.persona || '')}</textarea>
    `;
    wrap.appendChild(div);
  }
  $('#test-result').textContent = '';
  $('#settings-modal').classList.remove('hidden');
}

function saveSettings() {
  const cfg = loadConfig();
  cfg.mode = document.querySelector('input[name="mode"]:checked')?.value || 'mock';
  document.querySelectorAll('#node-configs input, #node-configs textarea').forEach(inp => {
    cfg.nodes[inp.dataset.node][inp.dataset.field] = inp.value.trim();
  });
  saveConfig(cfg);
  $('#settings-modal').classList.add('hidden');
  log('接続設定を保存しました。');
  refreshLinkStatus();
  AudioSys.chime(659);
}

/* ═══════════════════════ 時計 ═══════════════════════ */
function startClock() {
  const tick = () => {
    $('#clock').textContent = new Date().toLocaleTimeString('ja-JP', { hour12: false });
  };
  tick();
  setInterval(tick, 1000);
}

/* ═══════════════════════ 初期化 ═══════════════════════ */
function init() {
  $('#top-emblem').innerHTML = magiEmblemSVG(44);
  initHexCanvas();
  renderCouncil();
  renderTopology();
  runBoot();
  startClock();

  for (const node of NODES) nodeState[node.id] = {};

  $('#btn-submit').addEventListener('click', startDeliberation);
  $('#btn-reset').addEventListener('click', resetAll);
  $('#btn-settings').addEventListener('click', openSettings);
  $('#btn-close-settings').addEventListener('click', () => $('#settings-modal').classList.add('hidden'));
  $('#btn-save-settings').addEventListener('click', saveSettings);
  $('#btn-test-conn').addEventListener('click', async () => {
    $('#test-result').textContent = '疎通試験中……';
    const cfg = loadConfig();
    cfg.mode = document.querySelector('input[name="mode"]:checked')?.value || 'mock';
    document.querySelectorAll('#node-configs input, #node-configs textarea').forEach(inp => {
      cfg.nodes[inp.dataset.node][inp.dataset.field] = inp.value.trim();
    });
    $('#test-result').textContent = await testConnection(cfg);
  });

  $('#query-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      startDeliberation();
    }
  });

  $('#verdict-overlay').addEventListener('click', () => $('#verdict-overlay').classList.add('hidden'));
  $('#btn-share').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!currentShareCard) return;
    const b = $('#btn-share');
    try {
      await navigator.clipboard.writeText(currentShareCard);
      b.textContent = 'コピー完了 ✓';
      setTimeout(() => { b.textContent = '結果共有 COPY'; }, 1600);
    } catch {
      log('クリップボードへのコピーに失敗しました。', 'log-warn');
    }
    AudioSys.key();
  });

  // 履歴・出力・音声
  $('#btn-history').addEventListener('click', () => {
    $('#history-list').classList.toggle('hidden');
    renderHistoryList();
    AudioSys.key();
  });
  $('#btn-export').addEventListener('click', exportHistory);
  $('#btn-audio').addEventListener('click', toggleAudio);

  // URL ?q= で議案を持ち込み（共有リンク）
  const q = new URLSearchParams(location.search).get('q');
  if (q) $('#query-input').value = q;

  // 単機ビュー：トポロジー六角形／スリムパネルのクリックで開く
  $('#topology-svg').addEventListener('click', (e) => {
    const g = e.target.closest?.('.topo-node');
    if (g) openUnit(g.id.replace('topo-', ''));
  });
  $('#council').addEventListener('click', (e) => {
    const el = e.target.closest?.('.node.slim');
    if (el) openUnit(el.id.replace('node-', ''));
  });
  $('#unit-close').addEventListener('click', closeUnit);
  $('#unit-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'unit-overlay') closeUnit();
  });
  document.addEventListener('keydown', (e) => {
    // 起動画面：Enter で進行（クリックと同等）
    if (e.key === 'Enter' && !$('#boot-screen').classList.contains('hidden')) {
      e.preventDefault();
      $('#boot-screen').click();
      return;
    }
    if (e.key === 'Escape') {
      if (!$('#unit-overlay').classList.contains('hidden')) closeUnit();
      else if (!$('#settings-modal').classList.contains('hidden')) $('#settings-modal').classList.add('hidden');
      else if (!$('#verdict-overlay').classList.contains('hidden')) $('#verdict-overlay').classList.add('hidden');
    }
  });

  updateAudioBtn();
  renderHistoryList();
  refreshLinkStatus();

  log('MAGI SYSTEM 待機中 — 議案の入力を待っています。');
}

document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', init) : init();
