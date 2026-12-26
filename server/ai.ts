import { GoogleGenAI } from '@google/genai';
import {
  classifyOrderDelay,
  estimateEtaMinutes,
  haversineDistanceKm,
} from '../shared/rules';
import type { PublicUser } from '../shared/types';
import { db } from './db';

const MODEL_NAME = 'gemini-helium';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function assertOwnership(orderId: string, user: PublicUser) {
  const order = db.state.orders.find((o) => o.id === orderId);
  if (!order) {
    return { error: `Order ${orderId} was not found.` };
  }
  if (user.role === 'CUSTOMER' && order.customerId !== user.id) {
    return { error: `Access denied. You do not own order ${orderId}.` };
  }
  if (user.role === 'RESTAURANT' && order.restaurantId !== user.restaurantId) {
    return { error: `Access denied. Order ${orderId} belongs to another restaurant.` };
  }
  return { order };
}

function executeTool(name: string, args: Record<string, unknown>, user: PublicUser) {
  const orderId = String(args.order_id ?? '').trim();
  if (!orderId) {
    return { error: 'order_id is required.' };
  }
  const check = assertOwnership(orderId, user);
  if ('error' in check) {
    return { error: check.error };
  }
  const { order } = check;
  const restaurant = db.state.restaurants.find((r) => r.id === order.restaurantId);
  const rider = order.assignedRiderId
    ? db.state.riders.find((r) => r.id === order.assignedRiderId)
    : null;

  if (name === 'get_order_status') {
    return {
      order_id: order.id,
      status: order.status,
      payment_status: order.paymentStatus,
      restaurant_name: order.restaurantName,
      total: order.total,
      placed_at: order.placedAt,
      accepted_at: order.acceptedAt ?? null,
      ready_at: order.readyAt ?? null,
      picked_up_at: order.pickedUpAt ?? null,
      delivered_at: order.deliveredAt ?? null,
      assigned_rider: rider ? rider.name : null,
      items: order.items.map((i) => ({ name: i.name, quantity: i.quantity })),
    };
  }

  if (name === 'get_rider_location') {
    if (!rider) {
      return {
        order_id: order.id,
        assigned: false,
        message: 'No rider has been assigned to this order yet.',
      };
    }
    return {
      order_id: order.id,
      assigned: true,
      rider_name: rider.name,
      vehicle: `${rider.vehicleType} (${rider.vehicleNumber})`,
      location: rider.location,
      last_updated_at: rider.lastLocationAt,
      distance_to_customer_km: haversineDistanceKm(rider.location, order.deliveryLocation),
    };
  }

  if (name === 'calculate_eta') {
    if (order.status === 'DELIVERED') {
      return { order_id: order.id, eta_minutes: 0, status: 'DELIVERED' };
    }
    if (order.status === 'CANCELLED') {
      return { order_id: order.id, eta_minutes: null, status: 'CANCELLED' };
    }
    if (rider && order.status === 'PICKED_UP') {
      const dist = haversineDistanceKm(rider.location, order.deliveryLocation);
      return {
        order_id: order.id,
        distance_remaining_km: dist,
        eta_minutes: estimateEtaMinutes(dist),
        basis: 'live_rider_gps',
      };
    }
    const baseDist = restaurant
      ? haversineDistanceKm(restaurant.location, order.deliveryLocation)
      : 3.2;
    const prepRemaining =
      order.status === 'READY'
        ? 4
        : Math.max(4, order.prepTimeMinutes - Math.round((Date.now() - new Date(order.placedAt).getTime()) / 60000));
    return {
      order_id: order.id,
      distance_remaining_km: baseDist,
      eta_minutes: estimateEtaMinutes(baseDist, { prepMinutes: prepRemaining }),
      basis: 'restaurant_prep_and_distance',
    };
  }

  if (name === 'get_delay_reason') {
    const availableRidersCount = db.state.riders.filter(
      (r) => r.availability === 'ONLINE' && r.activeOrderIds.length < r.capacity,
    ).length;
    const dist =
      rider && order.status === 'PICKED_UP'
        ? haversineDistanceKm(rider.location, order.deliveryLocation)
        : restaurant
          ? haversineDistanceKm(restaurant.location, order.deliveryLocation)
          : 3;
    const diagnosis = classifyOrderDelay(order, Date.now(), {
      availableRidersCount,
      distanceKm: dist,
    });
    return {
      order_id: order.id,
      category: diagnosis.category,
      severity: diagnosis.severity,
      reason: diagnosis.reason,
      available_riders_nearby: availableRidersCount,
    };
  }

  return { error: `Unknown tool: ${name}` };
}

const SUPPORT_TOOLS = [
  {
    type: 'function' as const,
    name: 'get_order_status',
    description: 'Fetch the real-time status, payment status, timestamps, and items for an order belonging to the authenticated customer.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'The unique order ID, e.g. ord_live_101.' },
      },
      required: ['order_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_rider_location',
    description: 'Retrieve the assigned rider name, vehicle details, and real GPS coordinates for an order.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'The unique order ID.' },
      },
      required: ['order_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'calculate_eta',
    description: 'Calculate the current delivery ETA in minutes using live rider GPS or restaurant prep progress.',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'The unique order ID.' },
      },
      required: ['order_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_delay_reason',
    description: 'Diagnose any delay reason affecting an order (restaurant prep, rider availability, traffic, weather, operational).',
    parameters: {
      type: 'object',
      properties: {
        order_id: { type: 'string', description: 'The unique order ID.' },
      },
      required: ['order_id'],
    },
  },
];

export async function askSupportAssistant(params: {
  question: string;
  orderId?: string;
  user: PublicUser;
}): Promise<{
  reply: string;
  toolsUsed: Array<{ name: string; result: unknown }>;
  orderId?: string;
}> {
  const ai = getAiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable AI support.',
    );
  }

  // Enforce ownership upfront if caller specifies an orderId
  let resolvedOrderId = params.orderId?.trim() || undefined;
  if (resolvedOrderId) {
    const check = assertOwnership(resolvedOrderId, params.user);
    if ('error' in check) {
      const statusErr = new Error(check.error) as Error & { statusCode?: number };
      statusErr.statusCode = check.error?.startsWith('Access denied') ? 403 : 404;
      throw statusErr;
    }
  } else {
    const latestOwn = db.state.orders
      .filter((o) => (params.user.role === 'CUSTOMER' ? o.customerId === params.user.id : true))
      .sort((a, b) => new Date(b.placedAt).getTime() - new Date(a.placedAt).getTime())[0];
    resolvedOrderId = latestOwn?.id;
  }

  const systemInstruction = [
    'You are Tomato Live Support, a concise, helpful, and factual customer delivery assistant.',
    'Always ground every claim in tool results returned by get_order_status, get_rider_location, calculate_eta, or get_delay_reason.',
    'Never invent order statuses, rider names, coordinates, or delivery ETAs.',
    'If a tool reports access denied or order not found, politely state that you can only inspect orders owned by the signed-in account.',
    'Keep responses clear, polite, and under 4 short sentences.',
    resolvedOrderId ? `The active order context ID is "${resolvedOrderId}".` : 'No active order ID was supplied.',
  ].join(' ');

  const toolsUsed: Array<{ name: string; result: unknown }> = [];

  // Stateless multi-step tool loop (store: false)
  const history: Array<Record<string, unknown>> = [
    {
      type: 'user_input',
      content: [
        {
          type: 'text',
          text: resolvedOrderId
            ? `Order ID: ${resolvedOrderId}\nCustomer question: ${params.question}`
            : params.question,
        },
      ],
    },
  ];

  let finalText = '';

  for (let round = 0; round < 3; round += 1) {
    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      input: history as never,
      system_instruction: systemInstruction,
      tools: SUPPORT_TOOLS,
      store: false,
    });

    const steps = interaction.steps ?? [];
    const functionCalls = steps.filter(
      (s): s is Extract<typeof s, { type: 'function_call' }> => s.type === 'function_call',
    );

    if (functionCalls.length === 0) {
      finalText = interaction.output_text?.trim() || 'I checked your order details but have no further status update yet.';
      break;
    }

    const resultSteps = functionCalls.map((call) => {
      const output = executeTool(
        call.name,
        (call.arguments ?? {}) as Record<string, unknown>,
        params.user,
      );
      toolsUsed.push({ name: call.name, result: output });
      return {
        type: 'function_result' as const,
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(output),
      };
    });

    history.push(...(steps as Array<Record<string, unknown>>), ...resultSteps);
  }

  return {
    reply: finalText || 'I have checked your order information. Please try asking a more specific question.',
    toolsUsed,
    orderId: resolvedOrderId,
  };
}
