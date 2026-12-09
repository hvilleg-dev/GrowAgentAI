import { AppDataSource } from '@/database/db';
import logger from '@/utils/logger';

/** Rows are kept this long past the token's own expiry before they are removed. */
const CLEANUP_GRACE = '1 minute';

/**
 * Marks a temporary two-factor login token as used. Returns true only for the FIRST call with
 * a given token id; every later call (a replay) returns false. The insert is atomic, so two
 * simultaneous requests carrying the same token cannot both succeed.
 *
 * Expired rows are removed on the way (best effort), so the table stays tiny without a
 * separate job: a token that has expired is rejected by its signature check anyway.
 */
export async function consumeTwoFactorToken(jti: string, expiresAtSeconds: number): Promise<boolean> {
  const inserted: Array<{ jti: string }> = await AppDataSource.query(
    `INSERT INTO consumed_two_factor_tokens (jti, "expiresAt")
     VALUES ($1, to_timestamp($2))
     ON CONFLICT (jti) DO NOTHING
     RETURNING jti`,
    [jti, expiresAtSeconds]
  );

  try {
    await AppDataSource.query(
      `DELETE FROM consumed_two_factor_tokens WHERE "expiresAt" < NOW() - INTERVAL '${CLEANUP_GRACE}'`
    );
  } catch (error) {
    logger.warn('Could not clean up expired two-factor token records:', error);
  }

  return inserted.length > 0;
}
