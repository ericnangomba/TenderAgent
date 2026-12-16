import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDigestEmail, sendDigests, tidyTitle, realReference, DIGEST_MAX_ITEMS } from '../src/lib/server/shortlistEmail';
import { LogEmailSender } from '../src/lib/server/email/sender';
import type { ShortlistItem } from '../src/lib/server/morningShortlist';

const item = (n: number, o: Partial<ShortlistItem> = {}): ShortlistItem => ({
  title: `Tender ${n}`, referenceNumber: `REF${n}`, issuingDepartment: 'Dept', province: 'Western Cape', category: 'Goods',
  closingDate: '2026-12-20T10:00:00Z', daysToClose: n, estimatedBudget: '', verdict: 'ready', score: 1, metCount: 3, gapCount: 0, gaps: [], met: [], review: [], manualReview: false, ...o
});
const U = 'https://app.example/unsub?t=abc';

test('email has last-updated, a check-the-source line and an unsubscribe link', () => {
  const m = buildDigestEmail({ to: 'a@b.co', items: [item(2, { verdict: 'gaps', gaps: ['CIDB 6CE needed'] })], feedUpdatedAt: '2026-12-05T04:00:00Z', unsubscribeUrl: U, appUrl: 'https://app.example' })!;
  assert.match(m.text, /last updated Sat 5 Dec 2026, 06:00/);
  assert.match(m.text, /CIDB 6CE needed/);
  assert.match(m.text, /Check every requirement against the tender document/);
  assert.ok(m.text.includes(U));
});

test('no tenders means no email, and the list is capped', () => {
  assert.equal(buildDigestEmail({ to: 'a@b.co', items: [], feedUpdatedAt: null, unsubscribeUrl: U, appUrl: 'x' }), null);
  assert.equal(buildDigestEmail({ to: 'a@b.co', items: [item(-1)], feedUpdatedAt: null, unsubscribeUrl: U, appUrl: 'x' }), null);
  const many = Array.from({ length: 20 }, (_, i) => item(i + 1));
  const m = buildDigestEmail({ to: 'a@b.co', items: many, feedUpdatedAt: null, unsubscribeUrl: U, appUrl: 'x' })!;
  assert.equal((m.text.match(/^\d+\. /gm) || []).length, DIGEST_MAX_ITEMS);
  assert.match(m.text, /not available/);
});

test('only opted-in recipients get mail; allowlist blocks everyone else', async () => {
  const sender = new LogEmailSender();
  const recipients = [
    { email: 'eric@test.example', optedIn: true, items: [item(1)], unsubscribeUrl: U },
    { email: 'stranger@test.example', optedIn: true, items: [item(1)], unsubscribeUrl: U },
    { email: 'nope@test.example', optedIn: false, items: [item(1)], unsubscribeUrl: U },
    { email: 'empty@test.example', optedIn: true, items: [], unsubscribeUrl: U }
  ];
  const test1 = await sendDigests({ recipients, sender, feedUpdatedAt: null, appUrl: 'x', allowlist: ['ERIC@test.example'] });
  assert.deepEqual(test1.sent, ['eric@test.example']);
  assert.deepEqual(test1.skipped.map(s => s.reason), ['not_allowed', 'not_opted_in', 'not_allowed']);
  assert.equal(sender.outbox.length, 1);
  const all = await sendDigests({ recipients, sender: new LogEmailSender(), feedUpdatedAt: null, appUrl: 'x' });
  assert.deepEqual(all.sent.sort(), ['eric@test.example', 'stranger@test.example']);
  assert.ok(all.skipped.some(s => s.reason === 'not_opted_in') && all.skipped.some(s => s.reason === 'nothing_to_send'));
});

test('a failed send is reported, not hidden', async () => {
  const r = await sendDigests({ recipients: [{ email: 'a@b.co', optedIn: true, items: [item(1)], unsubscribeUrl: U }], sender: { send: async () => ({ ok: false, error: 'x' }) }, feedUpdatedAt: null, appUrl: 'x' });
  assert.deepEqual(r.sent, []);
  assert.equal(r.skipped[0].reason, 'send_failed');
});

test('titles: ALL CAPS become Title Case, acronyms stay, long ones are cut', () => {
  assert.equal(tidyTitle('SUPPLY AND DELIVERY OF CIDB 6CE ROAD WORKS FOR THE CITY'), 'Supply and Delivery of CIDB 6CE Road Works for the City');
  assert.equal(tidyTitle('Mixed Case Title stays'), 'Mixed Case Title stays');
  const long = tidyTitle('APPOINTMENT OF A QUALIFIED ELECTRICAL CONTRACTOR FOR THE MAINTENANCE REPAIR AND REFURBISHMENT OF ELECTRICAL INFRASTRUCTURE AT ALL MUNICIPAL BUILDINGS');
  assert.ok(long.length <= 91 && long.endsWith('…'));
});

test('reference shown only when it looks like one', () => {
  assert.equal(realReference('APPOINTMENT OF A QUALIFIED ELECTRIC'), null);
  assert.equal(realReference('E3713GXMPDUV'), 'E3713GXMPDUV');
  assert.equal(realReference('RFQ 162 2026 27'), 'RFQ 162 2026 27');
  assert.equal(realReference(''), null);
  const m = buildDigestEmail({ to: 'a@b.co', items: [item(3, { referenceNumber: 'APPOINTMENT OF A QUALIFIED ELECTRIC' })], feedUpdatedAt: null, unsubscribeUrl: U, appUrl: 'https://app.example' })!;
  assert.ok(!/Ref /.test(m.text) && !/Ref /.test(m.html!));
});

test('html email: closing date, days left, one shared note, unsubscribe, escaped text', () => {
  const items = [item(1, { verdict: 'unchecked', title: 'A <b>bold</b> TENDER' }), item(5, { verdict: 'unchecked' }), item(9, { verdict: 'ready' })];
  const m = buildDigestEmail({ to: 'a@b.co', items, feedUpdatedAt: null, unsubscribeUrl: U, appUrl: 'https://app.example' })!;
  assert.match(m.html!, /Closes Sun 20 Dec 2026, 12:00 \(1 day left\)/);
  assert.match(m.html!, /9 days left/);
  assert.equal((m.html!.match(/press Analyze/g) || []).length, 1);
  assert.equal((m.text.match(/press Analyze/g) || []).length, 1);
  assert.ok(!m.html!.includes('<b>bold'));
  assert.ok(m.html!.includes(U) && m.text.includes(U));
  assert.ok(m.html!.includes('href="https://app.example"'));
});
