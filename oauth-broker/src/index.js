const LOCAL_CALLBACK = 'http://127.0.0.1:2790/oauth/notion/return';
const encoder = new TextEncoder();

const toBase64Url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
const fromBase64Url = (value) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

async function stateKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function issueState(nonce, secret) {
  const payload = toBase64Url(encoder.encode(JSON.stringify({ nonce, callback: LOCAL_CALLBACK, issuedAt: Date.now() })));
  const signature = toBase64Url(await crypto.subtle.sign('HMAC', await stateKey(secret), encoder.encode(payload)));
  return `${payload}.${signature}`;
}

async function readState(value, secret) {
  const [payload, signature, extra] = String(value || '').split('.');
  if (!payload || !signature || extra) return null;
  try {
    const valid = await crypto.subtle.verify('HMAC', await stateKey(secret), fromBase64Url(signature), encoder.encode(payload));
    if (!valid) return null;
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    if (data.callback !== LOCAL_CALLBACK || Date.now() - data.issuedAt > 10 * 60_000 || data.issuedAt > Date.now() + 30_000) return null;
    return data;
  } catch { return null; }
}

function redirectLocal(state, payload) {
  const url = new URL(LOCAL_CALLBACK);
  url.hash = toBase64Url(encoder.encode(JSON.stringify({ nonce: state.nonce, ...payload })));
  return Response.redirect(url.toString(), 302);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/oauth/notion/start') {
      if (!env.NOTION_CLIENT_ID || !env.NOTION_CLIENT_SECRET || !env.OAUTH_STATE_SECRET) return json({ error: 'OAuth broker secrets are not configured' }, 503);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'Invalid request body' }, 400); }
      if (!/^[a-f0-9]{64}$/.test(body.nonce || '')) return json({ error: 'Invalid authorization nonce' }, 400);
      const redirectUri = env.NOTION_REDIRECT_URI || `${url.origin}/oauth/notion/callback`;
      const state = await issueState(body.nonce, env.OAUTH_STATE_SECRET);
      const authorize = new URL('https://api.notion.com/v1/oauth/authorize');
      authorize.search = new URLSearchParams({
        owner: 'user', client_id: env.NOTION_CLIENT_ID, redirect_uri: redirectUri,
        response_type: 'code', state,
      }).toString();
      return json({ authorizationUrl: authorize.toString() });
    }

    if (request.method === 'GET' && url.pathname === '/oauth/notion/callback') {
      const state = await readState(url.searchParams.get('state'), env.OAUTH_STATE_SECRET || '');
      if (!state) return new Response('This Notion authorization link is invalid or expired. Return to Kairos and start again.', { status: 400, headers: { 'Cache-Control': 'no-store' } });
      const denied = url.searchParams.get('error');
      if (denied) return redirectLocal(state, { error: denied === 'access_denied' ? 'Notion authorization was cancelled.' : 'Notion authorization failed.' });
      const code = url.searchParams.get('code');
      if (!code || !env.NOTION_CLIENT_ID || !env.NOTION_CLIENT_SECRET) return redirectLocal(state, { error: 'Notion did not return an authorization code.' });

      const redirectUri = env.NOTION_REDIRECT_URI || `${url.origin}/oauth/notion/callback`;
      let response;
      try {
        response = await fetch('https://api.notion.com/v1/oauth/token', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${btoa(`${env.NOTION_CLIENT_ID}:${env.NOTION_CLIENT_SECRET}`)}`,
            'Content-Type': 'application/json', Accept: 'application/json',
          },
          body: JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
        });
      } catch {
        return redirectLocal(state, { error: 'Could not reach Notion to finish authorization.' });
      }
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.access_token !== 'string') return redirectLocal(state, { error: 'Notion rejected the authorization code. Return to Kairos and try again.' });

      // The token exists only in this request and the browser fragment, then is handed directly
      // to the loopback Kairos engine. This worker does not persist tokens or proxy Notion data.
      return redirectLocal(state, {
        accessToken: result.access_token,
        workspaceName: result.workspace_name || 'Notion',
        botId: result.bot_id || null,
      });
    }

    if (request.method === 'GET' && url.pathname === '/') return new Response('Kairos Notion OAuth broker is running.', { headers: { 'Cache-Control': 'no-store' } });
    return json({ error: 'Not found' }, 404);
  },
};
