import { v4 as uuidv4 } from 'uuid';
import { AppDataSource } from '@/database/db';
import { CostePorProveedor } from '@/database/entities/CostePorProveedor';
import type { UsageEvent } from '@/services/ProviderRouter';
import logger from '@/utils/logger';

/**
 * Stores the cost of a safety-classifier call as a `costes_por_proveedor` row with no session.
 *
 * The classifier runs on every message, before the reply, and used to be added up only in memory: a restart (every
 * deploy) forgot it and the monthly budget under-counted. Chat answers are stored by ChatController; this does the same
 * for the classifier. The row holds tokens and dollars only: no text and no person, like every cost row. A failure is
 * logged and never affects the user's message.
 */
export async function persistClassifierUsage(event: UsageEvent): Promise<void> {
  if (event.purpose !== 'classifier') return;
  try {
    const row = new CostePorProveedor();
    row.id = uuidv4();
    row.sesionId = null;
    row.proveedor = event.provider.startsWith('claude') ? 'claude' : 'openai';
    row.modelo = event.model;
    row.costeTotalUSD = event.cost;
    row.tokensEntrada = event.usage.input;
    row.tokensSalida = event.usage.output;
    row.tokensCacheados = event.usage.cached ?? 0;
    await AppDataSource.getRepository(CostePorProveedor).save(row);
  } catch (error) {
    logger.error('cost_record_failed', { purpose: 'classifier', error: (error as Error)?.name });
  }
}
