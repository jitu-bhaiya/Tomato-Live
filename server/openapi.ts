export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato Live API',
    version: '1.0.0',
    description:
      'Production REST API for Tomato Live: food ordering, intelligent rider dispatch with atomic concurrency control, Redis GEO spatial queries, HMAC-SHA256 payment webhooks, real-time SSE tracking, and Gemini tool-calling AI support.',
  },
  servers: [{ url: '/', description: 'Current host' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  paths: {
    '/api/health': {
      get: {
        summary: 'Health check',
        responses: { '200': { description: 'Service healthy' } },
      },
    },
    '/api/auth/register': {
      post: {
        summary: 'Register customer, restaurant, or rider account',
        responses: { '201': { description: 'User created with JWT tokens' } },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Authenticate and receive JWT access + refresh tokens',
        responses: { '200': { description: 'Authenticated session' } },
      },
    },
    '/api/orders': {
      post: {
        summary: 'Create a new order (supports Idempotency-Key header)',
        security: [{ bearerAuth: [] }],
        responses: { '201': { description: 'Order created with PLACED status' } },
      },
    },
    '/api/orders/{id}': {
      get: {
        summary: 'Retrieve order details',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Order object' } },
      },
    },
    '/api/orders/{id}/status': {
      post: {
        summary: 'Transition order status (triggers async dispatch when READY)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Order status updated' } },
      },
    },
    '/api/orders/{id}/track': {
      get: {
        summary: 'Get real-time tracking coordinates, ETA, and timeline events',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Tracking snapshot' } },
      },
    },
    '/api/orders/{id}/stream': {
      get: {
        summary: 'Subscribe to Server-Sent Events (SSE) for live order updates',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'text/event-stream' } },
      },
    },
    '/api/riders/{id}/location': {
      post: {
        summary: 'Update rider GPS location in spatial GeoIndex',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Location recorded' } },
      },
    },
    '/api/riders/{id}/offers': {
      get: {
        summary: 'List active delivery offers for a rider',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ offers: [{ offer_id, order_id }] }' } },
      },
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: {
        summary: 'Atomically accept a delivery offer (race-safe, checks expiry and capacity)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Offer accepted and order assigned' },
          '409': { description: 'Order already assigned or rider capacity full' },
          '410': { description: 'Offer expired' },
        },
      },
    },
    '/api/payments/webhook': {
      post: {
        summary: 'HMAC-SHA256 verified idempotent payment webhook',
        parameters: [
          {
            name: 'X-Signature',
            in: 'header',
            required: true,
            schema: { type: 'string', example: 't=1735000000,v1=<hex>' },
          },
        ],
        responses: { '200': { description: 'Webhook processed' } },
      },
    },
    '/api/support/ask': {
      post: {
        summary: 'AI customer support grounded in real order/rider/ETA backend tools',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Grounded support reply' } },
      },
    },
    '/api/eval/actors': {
      post: {
        summary: 'Provision evaluation riders, restaurants, and customers near lat/lng with JWT tokens',
        responses: { '201': { description: 'Created actors with tokens' } },
      },
    },
  },
};

export function renderSwaggerHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Tomato Live — API Documentation</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #fafaf8; color: #202124; }
    header { background: #202124; color: #fff; padding: 20px 32px; display: flex; justify-content: space-between; align-items: center; }
    header h1 { margin: 0; font-size: 20px; font-weight: 700; }
    header a { color: #ff9f43; text-decoration: none; font-size: 13px; }
    main { max-width: 980px; margin: 32px auto; padding: 0 24px 64px; }
    .endpoint { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 16px 20px; margin-bottom: 12px; }
    .row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .method { font-family: monospace; font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 6px; text-transform: uppercase; }
    .get { background: #e6f4ea; color: #137333; }
    .post { background: #fce8e6; color: #c5221f; }
    .path { font-family: monospace; font-size: 14px; font-weight: 600; }
    .summary { color: #5f6368; font-size: 14px; margin-top: 6px; }
    pre { background: #141517; color: #f1f5f9; padding: 16px; border-radius: 10px; overflow-x: auto; font-size: 12px; }
    .meta { font-size: 13px; color: #5f6368; margin-bottom: 24px; }
  </style>
</head>
<body>
  <header>
    <h1>Tomato Live OpenAPI 3.0 Reference</h1>
    <div><a href="/docs/openapi.json">Download openapi.json</a> &nbsp;|&nbsp; <a href="/">Back to App</a></div>
  </header>
  <main>
    <p class="meta">Base URL: <code>/</code> &nbsp;·&nbsp; Auth: <code>Authorization: Bearer &lt;JWT&gt;</code> &nbsp;·&nbsp; Webhook Signature: <code>X-Signature: t=&lt;unix&gt;,v1=&lt;hmac-sha256-hex&gt;</code></p>
    <div id="list"></div>
    <h2 style="margin-top:32px;font-size:16px;">Full Specification JSON</h2>
    <pre id="spec"></pre>
  </main>
  <script>
    fetch('/docs/openapi.json')
      .then(r => r.json())
      .then(spec => {
        const list = document.getElementById('list');
        Object.entries(spec.paths).forEach(([path, methods]) => {
          Object.entries(methods).forEach(([method, def]) => {
            const card = document.createElement('div');
            card.className = 'endpoint';
            card.innerHTML = '<div class="row"><span class="method ' + method + '">' + method + '</span><span class="path">' + path + '</span></div><div class="summary">' + (def.summary || '') + '</div>';
            list.appendChild(card);
          });
        });
        document.getElementById('spec').textContent = JSON.stringify(spec, null, 2);
      });
  </script>
</body>
</html>`;
}
