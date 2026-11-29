import type { Express } from 'express';
import { Pool } from 'pg';
import type { FoundationConfig } from '../config';
import type { FoundationRepos } from '../repos/types';
import { createEmailSender } from './sender';
import {
  createPasswordResetRouter,
  InMemoryPasswordResetStore,
  passwordResetAccounts,
} from './passwordReset';
import {
  ensurePasswordResetSchema,
  PostgresPasswordResetStore,
} from './postgresPasswordResetStore';

/**
 * The ONLY mount site for the password-reset router. Disabled by default:
 * PASSWORD_RESET_ENABLED=true mounts it; anything else leaves the endpoints
 * 404 and the frontend entry points hidden (the client reads the on/off
 * signal from /api/health). The flag is the switch, not the approval:
 * enabling the journey is a gated launch step (owner go-ahead + a live
 * sender + PUBLIC_ORIGIN + the frontend page).
 *
 * Sender: createEmailSender fails closed on anything but the log sender
 * until a real provider account, vault-collected credentials and a sending
 * domain exist, so the flag and the provider go live together.
 *
 * Token TTL is one hour. Rate limits are the router defaults (60s per-email
 * cooldown, 10 requests/IP/hour).
 */
export async function mountPasswordReset(
  app: Express,
  config: FoundationConfig,
  repos: FoundationRepos,
): Promise<boolean> {
  if (!config.passwordResetEnabled) return false;
  if (!config.publicOrigin) {
    throw new Error('PASSWORD_RESET_ENABLED requires PUBLIC_ORIGIN: reset links must point at the public site.');
  }
  const sender = createEmailSender({ provider: process.env.EMAIL_PROVIDER });
  let store;
  if (config.store === 'postgres') {
    // A dedicated small pool for reset tokens: createStoreRepos does not
    // expose its pool, and this only exists while the feature is enabled.
    const pool = new Pool({ connectionString: config.postgresUri, max: 2 });
    await ensurePasswordResetSchema(pool);
    store = new PostgresPasswordResetStore(pool);
  } else if (config.store === 'memory') {
    store = new InMemoryPasswordResetStore();
  } else {
    throw new Error(
      `PASSWORD_RESET_ENABLED is not supported with STORE=${config.store}: no reset-token store for that driver yet.`,
    );
  }
  app.use('/api/auth/password-reset', createPasswordResetRouter({
    sender,
    store,
    accounts: passwordResetAccounts(repos),
    publicOrigin: config.publicOrigin,
    tokenTtlMs: 60 * 60 * 1000,
    minPasswordLength: config.minPasswordLength,
  }));
  return true;
}
