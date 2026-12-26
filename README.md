# Tomato Live

AI-powered food delivery, intelligent rider dispatch, and real-time order tracking platform connecting **Customers**, **Restaurants**, **Riders**, and **Administrators**.

## Key Capabilities

- **Public Website** — Editorial landing page with food discovery, restaurant search, trending dishes, live tracking map showcase, AI support showcase, partner onboarding, and light/dark mode.
- **Role-Based Auth** — Custom `scrypt` password hashing, HS256 JWT access & refresh tokens, and protected routes for `CUSTOMER`, `RESTAURANT`, `RIDER`, and `ADMIN`.
- **Customer Ordering & Tracking** — Multi-filter discovery, customizable menus, promo codes (`TOMATO50`, `FIRST20`, `FEAST100`), idempotent checkout, HMAC-SHA256 verified payment webhooks, receipts, real-time SSE tracking map, and grounded Gemini AI support.
- **Restaurant Dashboard** — Live order queue, prep-time selection, `Mark READY` dispatch trigger, full menu CRUD, and business settings.
- **Rider Console** — Mobile-first online/offline toggle, 5-second device GPS updates, 30-second delivery offer countdown, atomic accept/decline, navigation map, and earnings ledger.
- **Admin Control Panel** — Revenue & order volume charts, city-wide live dispatch map, dispatch queue monitor, refund actions, coupon CRUD, and delay classification insights.
- **OpenAPI Reference** — Interactive documentation served at `/docs` (`GET /docs/openapi.json`).

## Required API Contracts

| Endpoint | Description |
| --- | --- |
| `POST /api/orders` | Create order (supports `Idempotency-Key` header) |
| `POST /api/orders/:id/status` | Strict state machine transition (`PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED`); triggers dispatch on `READY` |
| `POST /api/riders/:id/location` | Update rider GPS coordinate in spatial GeoIndex & stream SSE updates |
| `GET /api/riders/:id/offers` | Returns `{ offers: [{ offer_id, order_id, ... }] }` |
| `POST /api/riders/:id/offers/:offerId/accept` | Atomic mutex-locked offer acceptance (prevents double assignments & enforces capacity) |
| `GET /api/orders/:id` | Retrieve order object |
| `GET /api/orders/:id/track` | Returns tracking snapshot JSON, or live SSE stream when `Accept: text/event-stream` (or `?stream=true`) is sent |
| `GET /api/orders/:id/stream` | Server-Sent Events (SSE) live push stream |
| `POST /api/payments/webhook` | Verified HMAC-SHA256 (`X-Signature: t=<unix>,v1=<hex>`) idempotent webhook accepting `{ id, type: "payment.succeeded", data: { order_id, amount } }` or flat payloads |
| `POST /api/support/ask` | Gemini Interactions API tool-calling support (`get_order_status`, `get_rider_location`, `calculate_eta`, `get_delay_reason`) |
| `POST /api/eval/actors` | Provision evaluation riders, restaurants, and customers near `lat/lng` with JWT tokens |

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000` (and `/docs` for OpenAPI docs).

## Automated Tests & Stress Simulator

```bash
npm test          # Unit + dispatch race & batching concurrency tests (node:test via tsx)
npm run simulate  # 300 orders, 100 moving riders dispatch stress test
```

## Production Deployment

A full PostgreSQL schema (`prisma/schema.prisma`) and container stack (`docker-compose.yml` for PostgreSQL, Redis, API, and optional simulator worker) are included:

```bash
docker compose up --build -d
```

Configure environment variables from `.env.example` (set `GEMINI_API_KEY` in Settings > Secrets for AI support).
