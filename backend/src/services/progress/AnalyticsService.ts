import { v4 as uuidv4 } from 'uuid';
import { AppDataSource } from '@/database/db';
import { AnalyticsEvent } from '@/database/entities';

/**
 * Records a product event for the KPIs. The user comes from the token and the time from the server.
 * `props` must not carry conversation content; the route limits its size.
 */
export async function recordAnalyticsEvent(
  userId: string,
  input: { name: string; props?: Record<string, unknown> }
): Promise<AnalyticsEvent> {
  const event = new AnalyticsEvent();
  event.id = uuidv4();
  event.usuarioId = userId;
  event.name = input.name;
  event.props = input.props ?? {};
  event.at = new Date();
  return AppDataSource.getRepository(AnalyticsEvent).save(event);
}
