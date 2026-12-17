import type { EntityManager } from 'typeorm';
import { AppDataSource } from '@/database/db';
import { forgetUser } from '@/middleware/userExists';

/**
 * Everything the service keeps about one person, and the way to erase it.
 *
 * Export and erasure both read the same list of tables, so what a person can download is what gets deleted.
 * Both are written with plain SQL on purpose: the export copies whole rows (so a column added later is included without
 * touching this file), and the erasure does not depend on the delete rules of each foreign key.
 */

/** Columns that never leave the server in an export: credentials, and internal traces that only describe the corpus. */
const PRIVATE_USER_COLUMNS = ['passwordHash', 'twoFactorSecret'] as const;
const PRIVATE_MESSAGE_COLUMNS = ['ragChunks'] as const;

export interface AccountExport {
  exportedAt: string;
  format: 'growagentai-export-1';
  profile: Record<string, unknown> | null;
  sessions: Record<string, unknown>[];
  messages: Record<string, unknown>[];
  crisisAlerts: Record<string, unknown>[];
  goals: Record<string, unknown>[];
  milestones: Record<string, unknown>[];
  checkIns: Record<string, unknown>[];
  commitments: Record<string, unknown>[];
  commitmentEvents: Record<string, unknown>[];
  progressSnapshots: Record<string, unknown>[];
  sessionInsights: Record<string, unknown>[];
  analyticsEvents: Record<string, unknown>[];
}

const strip = (columns: readonly string[]): string => columns.map(c => ` - '${c}'`).join('');

/** One query per table; each row comes back as a JSON object, ordered by creation where the table has a date. */
async function rows(manager: EntityManager, sql: string, params: unknown[]): Promise<Record<string, unknown>[]> {
  const result: Array<{ row: Record<string, unknown> }> = await manager.query(sql, params);
  return result.map(r => r.row);
}

export async function exportAccountData(userId: string): Promise<AccountExport> {
  // A single transaction gives one consistent snapshot of the whole account.
  return AppDataSource.transaction('REPEATABLE READ', async manager => {
    const profile = await rows(manager, `SELECT to_jsonb(u)${strip(PRIVATE_USER_COLUMNS)} AS row FROM usuarios u WHERE u.id = $1`, [userId]);
    const ownSessions = 'SELECT id FROM sesiones WHERE "usuarioId" = $1';
    const ownGoals = 'SELECT id FROM goals WHERE "usuarioId" = $1';
    return {
      exportedAt: new Date().toISOString(),
      format: 'growagentai-export-1' as const,
      profile: profile[0] ?? null,
      sessions: await rows(manager, 'SELECT to_jsonb(s) AS row FROM sesiones s WHERE s."usuarioId" = $1 ORDER BY s."criadaEn"', [userId]),
      messages: await rows(
        manager,
        `SELECT to_jsonb(m)${strip(PRIVATE_MESSAGE_COLUMNS)} AS row FROM mensajes m WHERE m."sesionId" IN (${ownSessions}) ORDER BY m."criadoEn"`,
        [userId]
      ),
      crisisAlerts: await rows(manager, 'SELECT to_jsonb(a) AS row FROM alertas_crisis a WHERE a."usuarioId" = $1 ORDER BY a."detectadoEn"', [userId]),
      goals: await rows(manager, 'SELECT to_jsonb(g) AS row FROM goals g WHERE g."usuarioId" = $1', [userId]),
      milestones: await rows(manager, `SELECT to_jsonb(t) AS row FROM goal_milestones t WHERE t."goalId" IN (${ownGoals})`, [userId]),
      checkIns: await rows(manager, 'SELECT to_jsonb(c) AS row FROM check_ins c WHERE c."usuarioId" = $1', [userId]),
      commitments: await rows(manager, 'SELECT to_jsonb(c) AS row FROM commitments c WHERE c."usuarioId" = $1', [userId]),
      commitmentEvents: await rows(
        manager,
        'SELECT to_jsonb(e) AS row FROM commitment_events e WHERE e."commitmentId" IN (SELECT id FROM commitments WHERE "usuarioId" = $1)',
        [userId]
      ),
      progressSnapshots: await rows(manager, `SELECT to_jsonb(p) AS row FROM progress_snapshots p WHERE p."goalId" IN (${ownGoals})`, [userId]),
      sessionInsights: await rows(manager, `SELECT to_jsonb(i) AS row FROM session_insights i WHERE i."sesionId" IN (${ownSessions})`, [userId]),
      analyticsEvents: await rows(manager, 'SELECT to_jsonb(e) AS row FROM analytics_events e WHERE e."usuarioId" = $1', [userId])
    };
  });
}

/**
 * Erases the account and everything that hangs from it, all or nothing.
 *
 * The cost rows (`costes_por_proveedor`) are the service's own accounting: they hold tokens and dollars, no text and no
 * person, and the database already clears their link to a deleted session. They are kept so the books stay whole.
 * Returns false when the account does not exist.
 */
export async function deleteAccount(userId: string): Promise<boolean> {
  const removed = await AppDataSource.transaction(async manager => {
    const ownSessions = 'SELECT id FROM sesiones WHERE "usuarioId" = $1';
    // Embeddings point at messages with no delete rule, so they go first.
    await manager.query(`DELETE FROM incrustaciones WHERE "mensajeId" IN (SELECT id FROM mensajes WHERE "sesionId" IN (${ownSessions}))`, [userId]);
    await manager.query(`DELETE FROM mensajes WHERE "sesionId" IN (${ownSessions})`, [userId]);
    await manager.query('DELETE FROM alertas_crisis WHERE "usuarioId" = $1', [userId]);
    // Sessions take their insights with them; commitments that came from them lose only the link.
    await manager.query('DELETE FROM sesiones WHERE "usuarioId" = $1', [userId]);
    // Goals take their milestones, check-ins, snapshots and commitments.
    await manager.query('DELETE FROM goals WHERE "usuarioId" = $1', [userId]);
    // Whatever still points at the person (analytics events, leftovers) is removed with the account.
    const deleted: unknown[] = await manager.query('DELETE FROM usuarios WHERE id = $1 RETURNING id', [userId]);
    return deleted.length > 0;
  });
  forgetUser(userId);
  return removed;
}
