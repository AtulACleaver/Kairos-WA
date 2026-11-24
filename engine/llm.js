// A lazily started llama-server running a small chat model, with JSON-schema constrained output.
// Starts on first use, unloads after idleMs (same pattern as Epsilon's embedding server).
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function createLlm({ bin, model, port, idleMs = 300_000 }) {
  const base = `http://127.0.0.1:${port}`;
  let proc = null;
  let starting = null;
  let lastUse = 0;

  async function ensure() {
    if (proc) return;
    if (starting) return starting;
    starting = (async () => {
      const threads = Math.max(2, Math.min(4, os.cpus().length >> 1)); // a few cores, briefly
      proc = spawn(bin, ['-m', path.resolve(model), '-c', '4096', '-np', '1', '-t', String(threads), '--jinja',
        '--host', '127.0.0.1', '--port', String(port), '--log-disable'], { cwd: path.dirname(bin), stdio: 'ignore', windowsHide: true });
      proc.on('exit', () => { proc = null; });
      const until = Date.now() + 120_000;
      while (Date.now() < until) {
        try { if ((await fetch(`${base}/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch {}
        if (!proc) throw new Error('llama-server exited while loading the model');
        await new Promise((r) => setTimeout(r, 300));
      }
      throw new Error('Model did not load in 120s');
    })().finally(() => { starting = null; });
    return starting;
  }

  async function chat(messages, schema) {
    lastUse = Date.now();
    await ensure();
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages, temperature: 0, max_tokens: 400,
        response_format: { type: 'json_schema', json_schema: { name: 'form', schema } },
        chat_template_kwargs: { enable_thinking: false }, // Qwen3: answer directly
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`llm ${res.status}: ${(await res.text()).slice(0, 200)}`);
    lastUse = Date.now();
    return JSON.parse((await res.json()).choices[0].message.content);
  }

  const timer = setInterval(() => { if (proc && Date.now() - lastUse > idleMs) proc.kill(); }, 30_000);
  timer.unref();
  return { chat, stop: () => proc?.kill(), loaded: () => !!proc };
}

module.exports = { createLlm };
