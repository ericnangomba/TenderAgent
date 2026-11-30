import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '../src/lib/supportContact';
import { accessGuidance } from '../src/lib/access/workspaceAccess';

test('support contact is the Jertine Tech TenderAgent inbox', () => {
  assert.equal(SUPPORT_EMAIL, 'tenderagent@jertinetech.co.za');
  assert.equal(SUPPORT_MAILTO, 'mailto:tenderagent@jertinetech.co.za');
});

test('subscribe guidance names the support inbox', () => {
  assert.ok(accessGuidance({ entitlement: { effectiveStatus: 'none' } }).body.includes(SUPPORT_EMAIL));
});

test('every user-facing support surface uses the shared address', () => {
  for (const file of ['src/App.tsx', 'src/components/Landing.tsx', 'src/components/Account.tsx']) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.ok(src.includes('supportContact'), `${file} must import the shared support contact`);
  }
  const account = readFileSync(new URL('../src/components/Account.tsx', import.meta.url), 'utf8');
  for (const key of ['billing_resolution_required', 'deletion_outcome_unconfirmed']) {
    const line = account.split('\n').find((l) => l.includes(key));
    assert.ok(line && line.includes('${SUPPORT_EMAIL}'), `${key} message must name the support inbox`);
  }
});
