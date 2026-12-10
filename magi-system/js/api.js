/* ═══════════════════════════════════════════════════════════
   MAGI API アダプタ
   三つの接続モードを提供：
   ─ mock   : デモ用。外部接続なしで三賢者の応答をシミュレート
   ─ direct : ブラウザから各 LLM の OpenAI 互換 API を直接呼ぶ
   ─ proxy  : 同梱 server.mjs 経由（APIキーはサーバ環境変数で管理）
   ═══════════════════════════════════════════════════════════ */

import { NODES, PERSONA_PROMPTS, USER_PROMPT, MOCK_REASONS, VOTE, classifyVote } from './personas.js';

const LS_KEY = 'magi-config-v1';

const DEFAULT_CONFIG = {
  mode: 'mock',
  nodes: {
    melchior:  { baseUrl: '', apiKey: '', model: '', persona: '' },
    balthasar: { baseUrl: '', apiKey: '', model: '', persona: '' },
    caspar:    { baseUrl: '', apiKey: '', model: '', persona: '' },
  },
};

export function loadConfig() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return structuredClone(DEFAULT_CONFIG);
    const cfg = JSON.parse(raw);
    return { ...structuredClone(DEFAULT_CONFIG), ...cfg, nodes: { ...structuredClone(DEFAULT_CONFIG.nodes), ...(cfg.nodes || {}) } };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

export function saveConfig(cfg) {
  localStorage.setItem(LS_KEY, JSON.stringify(cfg));
}

/* ── LLM 応答パース ─────────────────────────────────── */
function parseVoteResponse(text) {
  if (!text) throw new Error('empty response');
  // JSON 部分を抽出（前後のノイズに耐える）
  const m = text.match(/\{[\s\S]*\}/);
  const obj = JSON.parse(m ? m[0] : text);
  const vote = typeof obj.vote === 'string' ? obj.vote : VOTE.HOLD;
  let confidence = Number(obj.confidence);
  if (!Number.isFinite(confidence)) confidence = 50;
  confidence = Math.max(0, Math.min(100, Math.round(confidence)));
  const reason = typeof obj.reason === 'string' ? obj.reason : '（理由なし）';
  return { vote, confidence, reason };
}

/* ── OpenAI 互換 chat/completions 呼出 ──────────────── */
async function callOpenAICompatible({ baseUrl, apiKey, model, persona }, nodeId, query, timeoutMs = 60000, context = '') {
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.7,
        messages: [
          { role: 'system', content: persona || PERSONA_PROMPTS[nodeId] },
          { role: 'user',   content: USER_PROMPT(query, context) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    return parseVoteResponse(text);
  } finally {
    clearTimeout(timer);
  }
}

/* ── デモモード：擬似審議 ───────────────────────────── */
function mockVote(nodeId, query, round = 1) {
  // クエリ・ラウンド・ノードから簡易ハッシュ → 再現性のある疑似乱数
  let h = 2166136261;
  const s = nodeId + '::' + round + '::' + query;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  const rnd = ((h >>> 0) % 1000) / 1000;

  let vote;
  if (rnd < 0.55)      vote = VOTE.APPROVE;
  else if (rnd < 0.70) vote = VOTE.CONDITIONAL;
  else if (rnd < 0.90) vote = VOTE.REJECT;
  else                 vote = VOTE.HOLD;

  const cls = classifyVote(vote);
  const pool = MOCK_REASONS[nodeId][cls] || MOCK_REASONS[nodeId].hold;
  const reason = pool[(h >>> 8) % pool.length];
  const confidence = 55 + ((h >>> 12) % 45); // 55–99
  return { vote, confidence, reason };
}

/* ═══════════════════════════════════════════════════
   メイン：三賢者合議
   query   : 議案テキスト
   cfg     : loadConfig() の結果
   onNode  : (nodeId, result) => void  完了したノードから順に通知
   opts    : { context: 再審議文脈, round: ラウンド番号（モック種に使用） }
   戻り値  : Promise<results: { nodeId: {vote,confidence,reason,error?} }>
   ═══════════════════════════════════════════════════ */
export async function deliberate(query, cfg, onNode, { context = '', round = 1 } = {}) {
  const results = {};

  const tasks = NODES.map((node) => (async () => {
    let out;
    try {
      if (cfg.mode === 'mock') {
        // デモ用に思考時間を演出（1.2〜3.0s）
        await new Promise(r => setTimeout(r, 1200 + Math.random() * 1800));
        out = mockVote(node.id, query, round);
      } else if (cfg.mode === 'direct') {
        const ncfg = cfg.nodes[node.id];
        if (!ncfg?.baseUrl || !ncfg?.model) throw new Error('ノード未設定');
        out = await callOpenAICompatible(ncfg, node.id, query, 60000, context);
      } else if (cfg.mode === 'proxy') {
        // proxy モードはサーバが一括応答。ここでは個別呼出しない。
        return;
      } else {
        throw new Error('unknown mode: ' + cfg.mode);
      }
    } catch (err) {
      out = { vote: VOTE.HOLD, confidence: 0, reason: '応答エラー', error: String(err.message || err) };
    }
    results[node.id] = out;
    onNode?.(node.id, out);
  })());

  // proxy: サーバが三賢者分をまとめて返す
  if (cfg.mode === 'proxy') {
    const personas = {};
    for (const node of NODES) {
      const p = cfg.nodes[node.id]?.persona;
      if (p) personas[node.id] = p;
    }
    const res = await fetch('/api/deliberate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, context, personas }),
    });
    if (!res.ok) throw new Error(`proxy HTTP ${res.status}`);
    const data = await res.json();
    for (const node of NODES) {
      const r = data.results?.[node.id];
      results[node.id] = r?.error
        ? { vote: VOTE.HOLD, confidence: 0, reason: '応答エラー', error: r.error }
        : parseVoteResponse(JSON.stringify(r));
      onNode?.(node.id, results[node.id]);
    }
    return results;
  }

  await Promise.all(tasks);
  return results;
}

/* ── 疎通試験 ───────────────────────────────────────── */
export async function testConnection(cfg) {
  const lines = [];
  if (cfg.mode === 'proxy') {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      lines.push(`PROXY: ${data.ok ? 'OK' : 'NG'} — 設定済ノード: ${(data.configured || []).join(', ') || 'なし'}`);
    } catch (e) {
      lines.push(`PROXY: 接続失敗 — ${e.message}（server.mjs が起動しているか確認）`);
    }
    return lines.join('\n');
  }
  if (cfg.mode === 'mock') return 'DEMO モード：外部接続は不要です。';

  for (const node of NODES) {
    const ncfg = cfg.nodes[node.id];
    if (!ncfg?.baseUrl || !ncfg?.model) { lines.push(`${node.name}: 未設定`); continue; }
    try {
      const t0 = performance.now();
      await callOpenAICompatible(ncfg, node.id, '疎通試験。「賛成」とだけ答えよ。', 30000);
      lines.push(`${node.name}: OK (${Math.round(performance.now() - t0)}ms)`);
    } catch (e) {
      lines.push(`${node.name}: NG — ${e.message}`);
    }
  }
  return lines.join('\n');
}
