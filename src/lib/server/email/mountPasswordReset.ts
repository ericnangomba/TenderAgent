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
 * domain exist, and mounting on the non-delivering log sender is refused
 * (sender.delivers === false) unless PASSWORD_RESET_ALLOW_LOG_SENDER=true
 * is explicitly set for local fixture runs - production boot rejects that
 * combination outright (see config.ts), so a mounted production journey
 * always has a real delivery path.
 *
 * Token/log guard: reset links and tokens never reach logs on any
 * configuration. LogEmailSender logs recipient and subject only, never the
 * body (covered by tests in password-reset.test.ts), and with the mount
 * guard above no production process can hold reset links in a log-only
 * outbox in the first place.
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
  const sender = createEmailSender({
    provider: process.env.EMAIL_PROVIDER,
    resendApiKey: process.env.RESEND_API_KEY,
    emailFrom: process.env.EMAIL_FROM,
  });
  // A mounted journey on a non-delivering sender would advertise recovery
  // that only logs its links. Refuse to mount. The escape hatch is explicit
  // and fixture/testing-only; it must never be set in production.
  if (!sender.delivers && process.env.PASSWORD_RESET_ALLOW_LOG_SENDER !== 'true') {
    throw new Error(
      'PASSWORD_RESET_ENABLED has no delivering email sender: no live provider is configured, so reset links would never reach anyone. ' +
      'Set up a provider (EMAIL_PROVIDER + credentials) first, or set PASSWORD_RESET_ALLOW_LOG_SENDER=true for local fixture runs only.',
    );
  }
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
