# Kairos Notion OAuth broker

Kairos keeps WhatsApp, message processing, local documents, mapping, and ordinary Notion API
requests on the user's computer. Notion's OAuth code exchange requires a client secret, so this
small Cloudflare Worker performs only that exchange. It stores no tokens, has no database, and
does not proxy later Notion API calls. The exchanged access token is returned in a browser URL
fragment and handed directly to the Kairos engine at `127.0.0.1:2790`.

## One-time setup

1. Install Wrangler, sign in to the Cloudflare account on the free Workers plan, and deploy this
   folder to get its public `workers.dev` URL:

   ```sh
   cd oauth-broker
   npx wrangler login
   npx wrangler deploy
   ```

2. Create a Notion OAuth integration in the Notion developer portal. Register the deployed Worker
   URL plus `/oauth/notion/callback` as its redirect URI and enable the read, insert, and update
   content capabilities Kairos needs. The integration's client ID and secret are used by the
   Worker, not shipped in Kairos.
3. From `oauth-broker/`, enter the secrets when Wrangler prompts. They are stored in Cloudflare as
   Worker secrets and do not belong in chat, source files, or `wrangler.toml`:

   ```sh
   npx wrangler secret put NOTION_CLIENT_ID
   npx wrangler secret put NOTION_CLIENT_SECRET
   npx wrangler secret put OAUTH_STATE_SECRET
   ```

   Use a long random value for `OAUTH_STATE_SECRET`. If the callback URL differs from the default
   Worker origin, set `NOTION_REDIRECT_URI` in `wrangler.toml` to the exact registered URL.
4. Put the deployed Worker base URL (without the callback path) in the root `package.json` as
   `kairos.notionOAuthBroker`, or set `KAIROS_OAUTH_BROKER_URL` for local development.

No KV, Durable Object, database, or paid Notion proxy is required. Cloudflare account limits and
pricing can change; check its current Workers plan before publishing the desktop app.

## Local handoff protocol

- `POST /oauth/notion/start` accepts a 64-character random nonce and returns a Notion authorization
  URL. The Worker signs the nonce and fixed loopback callback URL into OAuth `state`.
- Notion calls `GET /oauth/notion/callback`. The Worker verifies the signature and age, exchanges
  the authorization code, then redirects to `http://127.0.0.1:2790/oauth/notion/return#...`.
- The fragment is not sent as an HTTP request or referrer. The local return page removes it from
  browser history and posts the token to the authenticated local engine, which validates the nonce.

The Worker must be served over HTTPS. It never accepts an arbitrary redirect target; the loopback
callback is fixed in its source.
