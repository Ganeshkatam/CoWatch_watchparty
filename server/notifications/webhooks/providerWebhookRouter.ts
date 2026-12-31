/**
 * Provider Webhook Router
 *
 * Ingress for ZeptoMail delivery status webhooks:
 *   POST /internal/webhooks/email/:provider
 *
 * ZeptoMail is the sole supported email provider.
 * Enforces adapter authentication, delegates payload normalization, and routes
 * canonical EmailDeliveryEvents to DeliveryStateService.
 */

import type { Request, Response } from 'express';
import type { ProviderWebhookAdapter } from './providerWebhookAdapter.ts';
import { ZeptoMailWebhookAdapter } from './brevoWebhookAdapter.ts';
import { deliveryStateService } from '../deliveryStateService.ts';

export class ProviderWebhookRouter {
  private adapters: Map<string, ProviderWebhookAdapter> = new Map();

  constructor() {
    this.registerDefaultAdapters();
  }

  private registerDefaultAdapters(): void {
    this.registerAdapter(new ZeptoMailWebhookAdapter());
  }

  registerAdapter(adapter: ProviderWebhookAdapter): void {
    this.adapters.set(adapter.provider.toLowerCase(), adapter);
  }

  async handleWebhook(req: Request, res: Response): Promise<void> {
    const rawProvider = req.params?.provider || 'zeptomail';
    const providerKey = rawProvider.toLowerCase();
    const adapter = this.adapters.get(providerKey);

    if (!adapter) {
      res.status(404).json({
        error: 'UNKNOWN_WEBHOOK_PROVIDER',
        message: `No webhook adapter registered for provider: ${providerKey}`,
      });
      return;
    }

    // 1. Authenticate incoming request via provider-specific mechanism
    try {
      const isAuthenticated = await adapter.authenticate(req);
      if (!isAuthenticated) {
        res.status(401).json({ error: 'UNAUTHORIZED_WEBHOOK_SIGNATURE' });
        return;
      }
    } catch {
      res.status(401).json({ error: 'AUTHENTICATION_EXCEPTION' });
      return;
    }

    // 2. Normalize raw payload to canonical EmailDeliveryEvents
    let events;
    try {
      events = await adapter.normalizePayload(req);
    } catch (err: any) {
      res.status(400).json({ error: 'INVALID_WEBHOOK_PAYLOAD', message: err?.message });
      return;
    }

    // 3. Process events through DeliveryStateService
    const results = [];
    for (const event of events) {
      const result = await deliveryStateService.processDeliveryEvent(event);
      results.push(result);
    }

    res.status(200).json({
      status: 'processed',
      eventsReceived: events.length,
      results,
    });
  }
}

export const providerWebhookRouter = new ProviderWebhookRouter();
