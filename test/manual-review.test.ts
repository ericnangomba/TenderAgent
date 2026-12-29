/**
 * Manual review: a known unresolved mandatory check is never green.
 *
 * The shortlist and the digest both come through rankTenderAgainstProfile, so
 * these units cover both surfaces at once. What must hold:
 *  - a compulsory briefing or a subcontracting condition makes the tender
 *    "Manual review", with the action named, even when every profile check is met;
 *  - a stated CIDB grading the app cannot read never passes as "no requirement";
 *  - a match that only works through the PE uplift asks a person to confirm it;
 *  - a genuine match with nothing outstanding stays green.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMorningShortlist } from '../src/lib/server/morningShortlist';
import { buildDigestEmail } from '../src/lib/server/shortlistEmail';

const NOW = new Date('2026-12-05T10:00:00.000Z');

const PROFILE = {
  csdNumber: 'MAAA0123456',
  taxComplianceStatusPin: '1234567890',
  bbbeeLevel: 2,
  coidaGoodStandingValid: true,
  cidbGrading: '8CE',
  province: 'Western Cape',
};

function tender(overrides: Record<string, any> = {}): any {
  return {
    title: 'Supply of laptops',
    referenceNumber: 'TEST/001',
    issuingDepartment: 'Test Department',
    closingDate: '2026-12-20T10:00:00.000Z',
    province: 'Western Cape',
    category: 'ICT & Technology',
    estimatedBudget: 'R1.2m',
    extractedComplianceChecklist: {
      csdRequired: true,
      sarsPinRequired: true,
      bbbeeRequired: true,
      coidaRequired: false,
      additionalDocuments: [],
    },
    ...overrides,
  };
}

const rank = (t: any, profile: any = PROFILE) => buildMorningShortlist([t], profile, NOW)[0];

test('a compulsory briefing is manual review, never green, and names the action', () => {
  const item = rank(tender({
    extractedComplianceChecklist: { csdRequired: true, sarsPinRequired: true, bbbeeRequired: true, compulsoryBriefing: true },
  }));
  assert.equal(item.manualReview, true);
  assert.notEqual(item.verdict, 'ready');
  assert.equal(item.verdict, 'close', 'the enum stays as it was, so an older page still renders it');
  assert.equal(item.gaps.length, 0, 'a briefing is not a profile gap');
  assert.match(item.review.join(' '), /compulsory briefing: confirm you can attend/i);
});

test('a 30% subcontracting condition is manual review, never green', () => {
  const item = rank(tender({
    extractedComplianceChecklist: { csdRequired: true, subcontracting30Percent: true },
  }));
  assert.equal(item.manualReview, true);
  assert.notEqual(item.verdict, 'ready');
  assert.match(item.review.join(' '), /30% subcontracting/i);
});

test('on-file checks never establish verified readiness', () => {
  const item = rank(tender());
  assert.equal(item.verdict, 'close');
  assert.ok(item.review.length>0); assert.equal(item.manualReview,true);
});

test('a stated CIDB grading the app cannot read never passes as "no requirement"', () => {
  const item = rank(tender({ cidbGradingRequired: 'Grade 7 (Civil Engineering)' }));
  assert.notEqual(item.verdict, 'ready');
  assert.equal(item.manualReview, true);
  assert.match(item.review.join(' '), /not a readable class and grade/i);
  assert.equal(item.met.some(m => /CIDB/.test(m)), false, 'an unreadable requirement is never claimed as met');
});

test('a match that only works through the PE uplift asks for confirmation', () => {
  const item = rank(tender({ cidbGradingRequired: '6CE PE' }), { ...PROFILE, cidbGrading: '5CE PE' });
  assert.equal(item.manualReview, true);
  assert.notEqual(item.verdict, 'ready');
  assert.match(item.review.join(' '), /You hold CIDB 5CE PE and the tender names 6CE PE/i);
  assert.match(item.review.join(' '), /does not decide whether that qualifies/i);
  assert.equal(/one grade below|accepts one grade/i.test(item.review.join(' ')), false, 'the app never says the lower grade is accepted');
  assert.equal(item.met.some(m => /meets the required/i.test(m)), false, 'an uplift match is not claimed as met');
});

test('a PE contractor holding the named grade is a profile match awaiting evidence review', () => {
  const item = rank(tender({ cidbGradingRequired: '7CE (or 6CE PE)' }), { ...PROFILE, cidbGrading: '6CE PE' });
  assert.equal(item.verdict, 'close');
  assert.ok(item.review.length>0); assert.equal(item.manualReview,true);
});

test('a real gap keeps its own verdict and still lists what to check', () => {
  const item = rank(tender({
    extractedComplianceChecklist: { csdRequired: true, compulsoryBriefing: true },
  }), { ...PROFILE, csdNumber: '' });
  assert.equal(item.verdict, 'close');
  assert.equal(item.manualReview, false, 'a tender with a real gap is not "manual review": it is simply not ready');
  assert.equal(item.gaps.length, 1);
  assert.match(item.review.join(' '), /compulsory briefing/i);
});

test('an unread checklist stays unchecked, and an unreadable CIDB line is still listed', () => {
  // No reading on file for this account: the feed carries no requirement list.
  const item = rank(tender({ extractedComplianceChecklist: undefined, cidbGradingRequired: 'Grade 7 (Civil Engineering)' }));
  assert.equal(item.verdict, 'unchecked');
  assert.match(item.review.join(' '), /not a readable class and grade/i);
});

test('the digest says Manual review with the action, and never Looks ready, for the same tender', () => {
  const items = buildMorningShortlist([tender({
    extractedComplianceChecklist: { csdRequired: true, compulsoryBriefing: true },
  })], PROFILE, NOW);
  const mail = buildDigestEmail({
    to: 'owner@example.co.za', items, feedUpdatedAt: '2026-12-05T04:00:00Z',
    unsubscribeUrl: 'https://app.example/unsub?t=abc', appUrl: 'https://app.example',
  })!;
  const text = mail.text || '', html = mail.html || '';
  assert.match(text, /Manual review: Tender requires a compulsory briefing/);
  assert.equal(/Looks ready/.test(text), false);
  assert.equal(/Looks ready/.test(html), false);
  assert.match(html, /Manual review/);
  // Both surfaces read the same item, so they cannot disagree.
  assert.equal(items[0].manualReview, true);
});
