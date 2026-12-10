/* ═══════════════════════════════════════════════════════════
   MAGI SYSTEM — 零依赖 Node サーバ（静的配信 + LLM プロキシ）
   使い方:  node server.mjs        （PORT 環境変数で変更可、既定 8100）

   三賢者それぞれの LLM 接続先を環境変数で設定（OpenAI 互換 API）:
     MAGI1_URL / MAGI1_KEY / MAGI1_MODEL   → MELCHIOR（科学者）
     MAGI2_URL / MAGI2_KEY / MAGI2_MODEL   → BALTHASAR（母親）
     MAGI3_URL / MAGI3_KEY / MAGI3_MODEL   → CASPAR（女）

   三台共通のエンドポイントを使う場合のフォールバック:
     LLM_BASE_URL / LLM_API_KEY（MODEL は各ノード必須）

   例:
     MAGI1_URL=https://api.deepseek.com/v1 MAGI1_KEY=sk-xxx MAGI1_MODEL=deepseek-chat \
     MAGI2_URL=https://api.openai.com/v1   MAGI2_KEY=sk-yyy MAGI2_MODEL=gpt-4o \
     MAGI3_URL=https://dashscope.aliyuncs.com/compatible-mode/v1 \
     MAGI3_KEY=sk-zzz MAGI3_MODEL=qwen-max \
     node server.mjs
   ═══════════════════════════════════════════════════════════ */

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NODES, PERSONA_PROMPTS, USER_PROMPT } from './js/personas.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 8100);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.ico':  'image/x-icon',
};

/* ── ノード設定（環境変数 → ランタイム解決） ───────────── */
function nodeConfig(nodeId, idx) {
  const n = idx + 1;
  const baseUrl = process.env[`MAGI${n}_URL`] || process.env.LLM_BASE_URL || '';
  const apiKey  = process.env[`MAGI${n}_KEY`] || process.env.LLM_API_KEY  || '';
  const model   = process.env[`MAGI${n}_MODEL`] || '';
  return { nodeId, baseUrl, apiKey, model };
}
function configuredNodes() {
  return NODES.filter((_, i) => {
    const c = nodeConfig(NODES[i].id, i);
    return c.baseUrl && c.model;
  }).map(n => n.id);
}

/* ── OpenAI 互換呼出 ─────────────────────────────────── */
async function callNode(cfg, query, context = '', persona = '') {
  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.7,
        messages: [
          { role: 'system', content: persona || PERSONA_PROMPTS[cfg.nodeId] },
          { role: 'user',   content: USER_PROMPT(query, context) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content ?? '';
    const m = text.match(/\{[\s\S]*\}/);
    const obj = JSON.parse(m ? m[0] : text);
    return {
      vote: String(obj.vote ?? '保留'),
      confidence: Math.max(0, Math.min(100, Math.round(Number(obj.confidence) || 50))),
      reason: String(obj.reason ?? '（理由なし）'),
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ── リクエストボディ読取 ─────────────────────────────── */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 64 * 1024) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

/* ── サーバ本体 ─────────────────────────────────────── */
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, `http://${req.headers.host}`);

  // API: ヘルスチェック
  if (pathname === '/api/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, mode: 'proxy', configured: configuredNodes() }));
    return;
  }

  // API: 三賢者合議（三ノード並列 → 一括応答）
  if (pathname === '/api/deliberate' && req.method === 'POST') {
    try {
      const { query, context = '', personas = {} } = await readBody(req);
      if (!query || typeof query !== 'string') throw new Error('query required');
      const ctx = String(context || '').slice(0, 4000);

      const entries = await Promise.all(NODES.map(async (node, i) => {
        const cfg = nodeConfig(node.id, i);
        if (!cfg.baseUrl || !cfg.model) {
          return [node.id, { vote: '保留', confidence: 0, reason: 'サーバ側でノード未設定', error: 'not configured' }];
        }
        const persona = typeof personas?.[node.id] === 'string' ? personas[node.id].slice(0, 4000) : '';
        try {
          return [node.id, await callNode(cfg, query, ctx, persona)];
        } catch (e) {
          return [node.id, { vote: '保留', confidence: 0, reason: '応答エラー', error: String(e.message || e) }];
        }
      }));

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ results: Object.fromEntries(entries) }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(e.message || e) }));
    }
    return;
  }

  // 静的ファイル
  if (req.method !== 'GET') {
    res.writeHead(405); res.end('Method Not Allowed'); return;
  }
  let filePath = normalize(join(ROOT, pathname === '/' ? 'index.html' : pathname));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
  try {
    const content = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
    res.end(content);
  } catch {
    res.writeHead(404); res.end('Not Found');
  }
});

server.listen(PORT, () => {
  console.log(`MAGI SYSTEM online — http://localhost:${PORT}`);
  console.log(`configured nodes: ${configuredNodes().join(', ') || '(none — demo mode only)'}`);
});
