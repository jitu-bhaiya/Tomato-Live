import type { Response } from 'express';

export type RealtimeEventName =
  | 'order.status.updated'
  | 'rider.location.updated'
  | 'rider.offline'
  | 'delivery.offer.created'
  | 'delivery.offer.accepted'
  | 'delivery.offer.expired'
  | 'delivery.completed'
  | 'dispatch.updated';

interface ClientChannel {
  id: string;
  res: Response;
  channel: string;
}

const clients = new Map<string, ClientChannel>();
let clientCounter = 0;

function writeSse(res: Response, event: string, data: unknown): void {
  try {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch {
    // Broken pipe handled by close listener
  }
}

export function attachSseClient(res: Response, channel: string, initialPayload?: unknown): void {
  clientCounter += 1;
  const id = `sse_${clientCounter}_${Date.now()}`;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  clients.set(id, { id, res, channel });

  if (initialPayload !== undefined) {
    writeSse(res, 'snapshot', initialPayload);
  } else {
    writeSse(res, 'connected', { channel, connectedAt: new Date().toISOString() });
  }

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat\n\n`);
    } catch {
      clearInterval(heartbeat);
      clients.delete(id);
    }
  }, 20000);

  res.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(id);
  });
}

export function publishEvent(
  event: RealtimeEventName,
  payload: Record<string, unknown>,
  channels: string[],
): void {
  const enriched = {
    event,
    timestamp: new Date().toISOString(),
    ...payload,
  };
  const targets = new Set(channels);
  for (const client of clients.values()) {
    if (targets.has(client.channel) || client.channel === 'admin:live') {
      writeSse(client.res, event, enriched);
    }
  }
}

export function getActiveSseCount(): number {
  return clients.size;
}
