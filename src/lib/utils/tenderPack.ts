/**
 * Rule-based reading of the "submission pack" in a South African tender document:
 * the forms to complete (SBD / MBD / PART / FORM), the documents to attach, how and
 * when to hand in, and the tender's own contents list. Pure text rules, no model, no
 * network. Everything returned carries the line it came from so the bidder can check it.
 */

export interface PackForm { code: string; title: string; action: string; source: string }
export interface PackDocument { name: string; what: string; action: string; source: string; group: 'statutory' | 'technical' | 'other' }
export interface TocEntry { no: string; title: string; folder: string; section: string }
export interface TechnicalProposal { threshold?: string; criteria: Array<{ name: string; points: number }>; requirements: Array<{ text: string; source: string }>; contents: string[] }
export interface PackIndexEntry { number: string; description: string; page?: string }
export interface TenderPack {
  title?: string;
  reference?: string;
  issuer?: string;
  closing?: string;
  forms: PackForm[];
  documents: PackDocument[];
  technical: TechnicalProposal;
  tenderIndex: PackIndexEntry[];
  howToSubmit: string[];
  filingOrder: string[];
  /** One numbered contents list. Use the same numbers and names for printed tabs and digital folders or PDF bookmarks. */
  filingToc: TocEntry[];
  summary: string[];
  /** True when the text holds no forms and no returnable wording (e.g. only an advert or a blank template). */
  thin: boolean;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/[\u2013\u2014]/g, '-').trim();
const lines = (t: string) => t.split(/\r?\n/).map(l => l.replace(/\s+$/g, ''));
const trunc = (s: string, n = 160) => (s.length > n ? s.slice(0, n - 1) + '...' : s);

/** Standard Treasury forms, used only to give a form its usual name when the text gives a bare code. */
const KNOWN: Record<string, string> = {
  'SBD 1': 'Invitation to Bid', 'SBD 2': 'Tax Clearance / Tax Compliance Status', 'SBD 3.1': 'Pricing Schedule (firm prices)',
  'SBD 3.2': 'Pricing Schedule (non-firm prices)', 'SBD 3.3': 'Pricing Schedule (professional services)', 'SBD 4': 'Declaration of Interest',
  'SBD 6.1': 'Preference Points Claim Form', 'SBD 6.2': 'Local Production and Content', 'SBD 7.1': 'Contract Form (purchase of goods)',
  'SBD 7.2': 'Contract Form (rendering of services)', 'SBD 8': "Declaration of Bidder's Past Supply Chain Management Practices",
  'SBD 9': 'Certificate of Independent Bid Determination',
  'MBD 1': 'Invitation to Bid', 'MBD 2': 'Tax Clearance Requirements', 'MBD 3.1': 'Pricing Schedule (firm prices)', 'MBD 3.2': 'Pricing Schedule (non-firm prices)',
  'MBD 3.3': 'Pricing Schedule (professional services)', 'MBD 4': 'Declaration of Interest', 'MBD 5': 'Declaration for Procurement above R10 million',
  'MBD 6.1': 'Preference Points Claim Form', 'MBD 6.2': 'Local Production and Content', 'MBD 7.1': 'Contract Form (purchase of goods)',
  'MBD 7.2': 'Contract Form (rendering of services)', 'MBD 8': "Declaration of Bidder's Past Supply Chain Management Practices",
  'MBD 9': 'Certificate of Independent Bid Determination'
};

const FORM_LINE = /^\s*((?:PART|FORM)[\s-]+[A-Z]\d?\b|(?:SCHEDULE|ANNEXURE|APPENDIX)[\s-]+[A-Z0-9]{1,2}\b|(?:SBD|MBD)\s*\d(?:\.\d)?)\s*[:.\-]?\s+(.{4,140})$/;

function normCode(c: string): string {
  const m = c.match(/^(SBD|MBD)\s*(\d(?:\.\d)?)$/i);
  if (m) return `${m[1].toUpperCase()} ${m[2]}`;
  return clean(c).toUpperCase().replace(/^(PART|FORM|ANNEXURE|SCHEDULE|APPENDIX)[\s-]+/, '$1 ').replace(/^(PART|FORM|ANNEXURE|SCHEDULE|APPENDIX)(?=[A-Z0-9])/, '$1 ');
}

function actionFor(title: string): string {
  const t = title.toLowerCase();
  if (/previous experience|current projects/.test(t)) return 'List your projects with client, value and contact person; attach reference letters';
  if (/key personnel|project structure/.test(t)) return 'Name the people and roles; attach CVs and qualifications';
  if (/sub ?contractors/.test(t)) return 'List any subcontractors, or write "none"';
  if (/addenda/.test(t)) return 'List every addendum you received and sign';
  if (/resolution|authority/.test(t)) return 'Attach the signed resolution or authority';
  if (/litigation/.test(t)) return 'Declare any past or pending cases, sign and date';
  if (/infrastructure|resources/.test(t)) return 'List your equipment and resources';
  if (/pric|rates\b|bill of quant|tender offer/.test(t)) return 'Fill in your prices and sign';
  if (/preference|specific goals|points claim/.test(t)) return 'Tick the claims you qualify for and attach proof for each';
  if (/tax/.test(t)) return 'Complete; attach your SARS tax compliance status (TCS PIN or letter)';
  if (/b-?bbee|affidavit/.test(t)) return 'Attach your B-BBEE certificate or sworn affidavit';
  if (/declaration|conflict|interest|past supply|independent bid|authority of signatory|popi|consent|questionnaire/.test(t)) return 'Complete every field, sign and date';
  if (/invitation|offer|contract form|terms and conditions/.test(t)) return 'Complete your details, sign and date';
  if (/reference|bank|credit|utility|account/.test(t)) return 'Complete and attach the proof asked for';
  return 'Complete and sign';
}

/** Standard attachments, found by phrase. Each is reported only when the tender text mentions it. */
const DOCS: Array<{ name: string; re: RegExp; what: string; group: PackDocument['group']; action: string }> = [
  { name: 'SARS Tax Compliance Status (TCS) PIN or tax clearance', re: /tax compliance (?:status|pin)|tcs pin|tax clearance|good standing regarding tax/i, what: 'The SARS letter or PIN that shows your tax affairs are in order. Get it on SARS eFiling; the municipality checks it online.', group: 'statutory', action: 'Attach the TCS PIN or letter; make sure it is valid on the closing date' },
  { name: 'Central Supplier Database (CSD) registration report', re: /\bCSD\b|central supplier database|MAAA\d/i, what: "Your registration on National Treasury's supplier database. Print the summary report from the CSD website; some tenders want it under a month old.", group: 'statutory', action: 'Attach a current CSD summary report showing your MAAA number' },
  { name: 'B-BBEE certificate or sworn affidavit', re: /b-?bbee|broad[- ]based black economic|sworn affidavit/i, what: 'Proof of your B-BBEE level. EMEs and QSEs usually use a sworn affidavit signed in front of a commissioner of oaths; larger firms use a verified certificate.', group: 'statutory', action: 'Attach a valid certificate or a signed, commissioned affidavit' },
  { name: 'Company registration documents (CIPC)', re: /\bCIPC\b|company registration (?:certificate|documents)|registration certificate/i, what: 'Your CIPC registration certificate (CoR14.3) or CK documents, proving the company exists.', group: 'statutory', action: 'Attach certified copies' },
  { name: 'Certified ID copies of directors / members', re: /certified (?:copies? of )?(?:id|identity)|identity documents? of (?:directors|members)/i, what: "Copies of the directors' or members' ID documents, stamped as true copies by a commissioner of oaths or police station.", group: 'statutory', action: 'Attach certified copies (check the date limit in the tender)' },
  { name: 'CIDB registration / contractor grading', re: /\bCIDB\b/i, what: 'Your Construction Industry Development Board grading. Needed for construction and engineering work; shows the grade and class of work you may bid for.', group: 'statutory', action: 'Attach your CIDB registration showing the grade and class asked for' },
  { name: 'COIDA letter of good standing', re: /COIDA|compensation (?:commissioner|fund)|letter of good standing/i, what: 'A letter from the Compensation Fund showing you are registered and paid up, so injured workers are covered.', group: 'statutory', action: 'Attach a valid letter of good standing' },
  { name: 'Proof of municipal rates and services account', re: /municipal (?:utility|rates|services) account|rates and taxes|proof of residence/i, what: 'A recent municipal account for your business premises, or a lease or landlord letter, showing you are not in arrears.', group: 'statutory', action: 'Attach a recent statement (not in arrears) or the lease / letter from the landlord' },
  { name: 'Bank letter / bank details and credit rating', re: /bank (?:letter|details|rating|confirmation)|credit rating|financial references/i, what: 'A letter from your bank confirming your account and standing, sometimes with a credit rating.', group: 'statutory', action: 'Attach a recent letter from your bank' },
  { name: 'Proof of similar experience / reference letters', re: /reference letters?|proof of (?:similar )?experience|track record|completion certificates?/i, what: 'Signed letters from past clients that confirm what you delivered, when and for how much.', group: 'technical', action: 'Attach signed letters from previous clients with contact details' },
  { name: 'Curricula vitae and qualifications of key staff', re: /curricul[au]m vitae|\bCVs?\b|key (?:personnel|staff|positions)/i, what: 'Detailed CVs for the people you will use, with their qualifications and years of experience.', group: 'technical', action: 'Attach CVs with certified qualifications for the people named' },
  { name: 'Valid professional registration (e.g. PSIRA, ECSA, SACPCMP)', re: /PSIRA|\bECSA\b|SACPCMP|SACAP|professional registration/i, what: 'Proof that the people named are registered with their professional body.', group: 'statutory', action: 'Attach current registration proof for the body named in the tender' },
  { name: 'Joint venture / consortium agreement', re: /joint venture agreement|consortium agreement/i, what: 'The signed agreement between the partners, if you bid together.', group: 'statutory', action: 'Attach the signed agreement if you bid as a joint venture' },
  { name: 'Site meeting / briefing session attendance certificate', re: /compulsory (?:site )?(?:briefing|meeting)|compulsory clarification|site (?:inspection|meeting) certificate/i, what: 'Proof you attended the compulsory briefing. Usually the signed attendance register or a certificate from the municipality.', group: 'other', action: 'Attend and get the attendance certificate signed; without it the bid can be disqualified' },
  { name: 'Insurance, safety or health-and-safety documents', re: /health and safety plan|OHS|safety file|insurance cover|public liability/i, what: 'Safety plans or insurance cover the tender asks for.', group: 'other', action: 'Attach what the tender names' },
  { name: 'Methodology / technical proposal', re: /methodology|technical proposal|technical (?:response|submission)|work programme|programme of work/i, what: 'Your written plan for doing the work.', group: 'technical', action: 'Write this response, following the tender\'s evaluation criteria' }
];

function sentenceAround(all: string[], re: RegExp): string {
  const hits = all.filter(l => re.test(l) && l.trim().length > 12 && l.trim().length < 220);
  hits.sort((a, b) => a.trim().length - b.trim().length);
  const hit = hits.find(l => !/means|means the|definition|“|"/.test(l)) || hits[0];
  return hit ? trunc(clean(hit)) : '';
}

function parseIndex(all: string[]): PackIndexEntry[] {
  const start = all.findIndex(l => /^\s*(?:INDEX|TABLE OF CONTENTS|CONTENTS|LIST OF RETURNABLE (?:DOCUMENTS|SCHEDULES))\s*$/i.test(l));
  if (start < 0) return [];
  const out: PackIndexEntry[] = [];
  let misses = 0;
  for (let i = start + 1; i < Math.min(all.length, start + 80); i++) {
    const l = all[i];
    if (!l.trim()) continue;
    const m = l.match(/^\s*(\d{1,2}(?:\.\d{1,2})?(?:\s*&\s*\d{1,2}(?:\.\d{1,2})?)?)\s+(.{5,120}?)\s+(\d{1,3})\s*$/);
    if (m) { out.push({ number: clean(m[1]), description: clean(m[2]), page: m[3] }); misses = 0; }
    else if (/^\s*Description\s+Page\s*$/i.test(l)) continue;
    else if (++misses > 2) break;
  }
  return out.length >= 3 ? out : [];
}

function pickTitle(all: string[], text: string): string | undefined {
  const labelled = all.findIndex(l => /^\s*(?:PROJECT NAME|TENDER DESCRIPTION|DESCRIPTION OF (?:THE )?(?:BID|TENDER|SERVICES?)|BID DESCRIPTION|TITLE)\s*[:\-]/i.test(l));
  if (labelled >= 0) {
    const parts = [all[labelled].replace(/^[^:\-]*[:\-]\s*/, '')];
    for (let i = labelled + 1; i < Math.min(all.length, labelled + 5); i++) {
      const l = all[i].trim();
      if (!l || /^[A-Z ]{3,30}\s*[:]/.test(l)) break;
      parts.push(l);
    }
    const t = clean(parts.join(' '));
    if (t.length >= 8) return trunc(t, 260);
  }
  const head = all.slice(0, 25).map(l => l.trim()).filter(Boolean);
  const proj = head.findIndex(l => /^PROJECT NO[:.]/i.test(l));
  if (proj >= 0) {
    const t = clean(head.slice(proj + 1, proj + 3).filter(l => /^[A-Z0-9 ,&()\-/']{8,}$/.test(l)).join(' '));
    if (t.length >= 8) return trunc(t, 260);
  }
  void text;
  return undefined;
}

function pickReference(all: string[]): string | undefined {
  for (const l of all.slice(0, 80)) {
    const m = l.match(/(?:BID|TENDER|RFQ|RFP|PROJECT|CONTRACT|QUOTATION)\s*(?:NO|NUMBER|REF(?:ERENCE)?)\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9/ .\-_]{3,40}?)(?:\s{2,}|$)/i);
    if (m && /\d/.test(m[1])) return clean(m[1]).replace(/[.,;:]+$/, '');
  }
  return undefined;
}

function pickIssuer(all: string[]): string | undefined {
  const head = all.slice(0, 120).join('\n');
  const re = /\b((?:[A-Z][A-Za-z'.-]+\s+){1,4}(?:Local Municipality|District Municipality|Metropolitan Municipality|Municipality|Metro|Department of [A-Z][A-Za-z ]{2,40}|Provincial Government|Water Board|Development Agency|SOC Ltd))\b/g;
  const counts = new Map<string, number>();
  for (const m of head.matchAll(re)) {
    const n = clean(m[1]).replace(/^(?:The|Of|For|To)\s+/i, '');
    if (/^(?:Any|Other|The)\b/i.test(n)) continue;
    counts.set(n, (counts.get(n) || 0) + 1);
  }
  const upper = head.match(/\b((?:[A-Z]{2,}\s+){1,4}(?:LOCAL MUNICIPALITY|DISTRICT MUNICIPALITY|METROPOLITAN MUNICIPALITY|MUNICIPALITY))\b/);
  if (upper && !counts.size) return clean(upper[1]).toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  if (upper) { const k = clean(upper[1]).toLowerCase().replace(/\b\w/g, c => c.toUpperCase()); counts.set(k, (counts.get(k) || 0) + 2); }
  let best: string | undefined; let n = 0;
  for (const [k, v] of counts) if (v > n) { best = k; n = v; }
  return best;
}

function analyseTechnical(all: string[], flat: string, documents: PackDocument[]): TechnicalProposal {
  const criteria: Array<{ name: string; points: number }> = [];
  const seenC = new Set<string>();
  const add = (name: string, pts: number) => {
    const n = clean(name).replace(/^[\W\d]+/, '').replace(/[:.]+$/, '');
    if (n.length < 4 || n.length > 70 || !pts || pts > 100 || /^total|^sub-?total|points|^price|^specific goals/i.test(n) || seenC.has(n.toLowerCase())) return;
    seenC.add(n.toLowerCase()); criteria.push({ name: n, points: pts });
  };
  for (const l of all) {
    const m = l.match(/^\s*(.{4,80}?)\s*\(\s*max(?:imum)?\.?\s*(?:points?|marks?)?\s*(?:obtainable|available|allocated)?\s*[:=]?\s*(\d{1,3})\s*\)/i);
    if (m) add(m[1], Number(m[2]));
  }
  if (!criteria.length) {
    const i = all.findIndex(l => /responsiveness in relation to points|functionality (?:criteria|evaluation|score)|evaluation of functionality|technical (?:evaluation|criteria|scoring)/i.test(l));
    if (i >= 0) for (const l of all.slice(i + 1, i + 14)) {
      const m = l.match(/^\s*([A-Za-z][A-Za-z &/,'-]{3,60}?)\s{2,}(\d{1,3})\s*$/);
      if (m) add(m[1], Number(m[2]));
    }
  }
  const th = flat.match(/(?:minimum|at least|obtain|score)[^.\n]{0,40}?(\d{2,3})\s*(?:points|%|percent)?\s*(?:out of|of|\/)\s*(?:the\s*)?(?:a\s*)?(?:maximum\s*(?:of\s*)?)?(\d{2,3})\s*(?:points|marks)?/i);
  const th2 = flat.match(/minimum (?:functionality )?(?:threshold|score|of)[^.\n]{0,30}?(\d{2,3})\s*(%|points)/i);
  const threshold = th ? `at least ${th[1]} of ${th[2]} points` : th2 ? `at least ${th2[1]} ${th2[2]}` : undefined;

  const requirements: Array<{ text: string; source: string }> = [];
  const seenR = new Set<string>();
  for (const l of all) {
    const t = clean(l);
    if (t.length < 25 || t.length > 200 || seenR.size >= 10) continue;
    if (!/bid box|by hand|preference point|tender box|sealed|envelope/i.test(t) && /(?:must|shall|are required to|should)\s+(?:be\s+)?(?:submit|attach|provide|include|supply|demonstrate|show|detail|describe|indicate)/i.test(t) && /method|experience|staff|personnel|equipment|plant|programme|proposal|cv|qualification|reference|plan|team|capacity|resources|competen/i.test(t)) {
      const k = t.toLowerCase().slice(0, 50);
      if (!seenR.has(k)) { seenR.add(k); requirements.push({ text: trunc(t, 170), source: trunc(t, 170) }); }
    }
  }

  const has = (re: RegExp) => documents.some(d => re.test(d.name)) || re.test(flat);
  const contents: string[] = [];
  const hasAny = criteria.length > 0 || requirements.length > 0 || has(/Methodology|methodology|work programme/);
  if (hasAny) {
    contents.push('1. Cover page, tender number and index');
    contents.push('2. Company profile and understanding of the scope');
    let n = 3;
    if (criteria.length) for (const c of criteria) contents.push(`${n++}. ${c.name} (${c.points} points)`);
    else {
      if (has(/methodology|Methodology/)) contents.push(`${n++}. Methodology and approach`);
      if (has(/work programme|programme of work/i)) contents.push(`${n++}. Work programme and timeline`);
      if (documents.some(d => /Curricula/.test(d.name))) contents.push(`${n++}. Team, CVs and qualifications`);
      if (documents.some(d => /Proof of similar/.test(d.name))) contents.push(`${n++}. Experience and reference letters`);
    }
    contents.push(`${n++}. Health, safety and quality arrangements (if the tender asks)`);
    contents.push(`${n}. Annexures: certificates, CVs, reference letters`);
  }
  return { threshold, criteria, requirements, contents };
}

const slug = (t: string) => t.normalize('NFKD').replace(/[^\x00-\x7F]/g, '').replace(/&/g, 'and').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48).replace(/_+$/, '');

function buildToc(forms: PackForm[], documents: PackDocument[], technical: TechnicalProposal, index: PackIndexEntry[]): TocEntry[] {
  const items: Array<{ title: string; section: string }> = [];
  if (index.length) {
    for (const e of index) items.push({ title: e.description, section: `Tender section ${e.number}` });
    for (const d of documents.filter(d => d.group === 'statutory')) items.push({ title: d.name, section: 'Statutory documents' });
  } else {
    items.push({ title: 'Cover page and contents', section: 'Front' });
    for (const f of forms.filter(f => !/pric|bill of quant/i.test(f.title))) items.push({ title: `${f.code} ${f.title}`, section: 'Forms' });
    for (const d of documents.filter(d => d.group === 'statutory')) items.push({ title: d.name, section: 'Statutory documents' });
    if (technical.contents.length || documents.some(d => d.group === 'technical')) items.push({ title: 'Technical proposal', section: 'Technical proposal' });
    for (const f of forms.filter(f => /pric|bill of quant/i.test(f.title))) items.push({ title: `${f.code} ${f.title}`, section: 'Price' });
    for (const d of documents.filter(d => d.group === 'other')) items.push({ title: d.name, section: 'Other' });
  }
  const seen = new Set<string>();
  return items.filter(i => { const k = i.title.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).map((it, i) => {
    const no = String(i + 1).padStart(2, '0');
    const title = it.title.replace(/\s+/g, ' ').trim();
    const nice = title.length > 70 ? title.slice(0, 69) + '...' : title;
    return { no, title: nice, section: it.section, folder: `${no}_${slug(title)}` };
  });
}

export function filingIndexText(pack: TenderPack): string {
  const head = [`FILING INDEX${pack.reference ? ' - ' + pack.reference : ''}`, pack.title ? pack.title.slice(0, 120) : '', pack.issuer ? 'Issued by: ' + pack.issuer : '', pack.closing ? 'Closes: ' + pack.closing : ''].filter(Boolean);
  const body = pack.filingToc.map(e => `Tab ${e.no}  ${e.title}\n        USB file: ${e.folder}.pdf`);
  const usb = usbFolderName(pack);
  return [
    ...head, '',
    'ONE TABLE OF CONTENTS, USED FOR BOTH FILES', ...body, '',
    'PHYSICAL FILE', '- Put a numbered divider at each tab, with the same number and title as above, in this order.', '- Initial every page if the tender says so.', '',
    'USB COPY', `- One folder named ${usb}. Inside it, one subfolder per tab named exactly as shown above (number first), holding that tab's PDF.`, '- Or one merged PDF in this order, with a bookmark per tab named the same way. The zip from the app has these folders ready, empty.', '- The USB is the copy used after shortlisting, so it must match the physical file exactly.', '',
    'PHYSICAL FILE vs USB: CROSS-CHECK (tick each)', ...crossCheckItems(pack).map(c => `[ ] ${c}`), '',
    "The tender's own instructions govern. Check this list against the original before filing."
  ].join('\n');
}

/** Name of the top-level USB folder. */
export function usbFolderName(pack: Pick<TenderPack, 'reference'>): string {
  return `${slug(pack.reference || 'TENDER') || 'TENDER'}_USB`;
}

/** Items for the ready-made USB folder set: one empty folder per tab, plus the filing index to read first. */
export function usbZipItems(pack: TenderPack): Array<{ name: string; text?: string }> {
  const root = usbFolderName(pack);
  return [
    { name: `${root}/` },
    { name: `${root}/00_READ_ME_Filing_Index.txt`, text: filingIndexText(pack) },
    ...pack.filingToc.map(e => ({ name: `${root}/${e.folder}/` })),
  ];
}

/** Final check that the physical file and the USB copy are the same bid. */
export function crossCheckItems(pack: TenderPack): string[] {
  const out = pack.filingToc.map(e => `Tab ${e.no} "${e.title}": physical tab present, and USB file ${e.folder}.pdf has the same pages in the same order, signed and initialled as in the physical copy`);
  out.push(
    'Number of tabs in the physical file equals the number of files on the USB',
    'Every USB file name starts with the same number as its physical tab, and nothing else is on the USB',
    'USB files were scanned or exported AFTER signing, initialling and stamping, so they show the signatures',
    'Page count of each USB file equals the page count of its physical tab',
    'Every USB file opens, is readable and is not password protected',
    `USB label and physical file cover both show the tender number${pack.reference ? ' ' + pack.reference : ''} and the company name`,
    'One person checks the USB against the physical file, tab by tab, before sealing'
  );
  return out;
}

export function analyseTenderPack(text: string): TenderPack {
  const all = lines(text);
  const flat = all.join('\n');

  // Forms
  const forms: PackForm[] = [];
  const seen = new Set<string>();
  for (const l of all) {
    const m = l.match(FORM_LINE);
    if (!m) continue;
    const code = normCode(m[1]);
    let title = clean(m[2]).replace(/\s+\d{1,3}$/, '');
    if (/^(?:IS|ARE|MUST|SHALL|MAY|WILL|OF|TO|THE|AND)\b/i.test(title) && !/^[A-Z ]+$/.test(title)) continue;
    if (title.length < 4 || seen.has(code) || /^[(\d]/.test(title)) continue;
    const letters = title.replace(/[^A-Za-z]/g, '');
    if (letters.length < 4 || letters.replace(/[^A-Z]/g, '').length / letters.length < 0.7) continue;
    if (/^(?:SBD|MBD)/.test(code) && !(KNOWN[code])) continue;
    if (/^(?:SBD|MBD)/.test(code) && /^(?:IS|ARE|MUST|SHALL)\b/i.test(title)) continue;
    seen.add(code);
    forms.push({ code, title: trunc(title, 110), action: actionFor(title), source: trunc(clean(l)) });
  }
  // Bare SBD/MBD codes mentioned in prose or the index but not already listed.
  for (const m of flat.matchAll(/\b(SBD|MBD)\s*(\d(?:\.\d)?)\b/gi)) {
    const code = `${m[1].toUpperCase()} ${m[2]}`;
    if (seen.has(code) || !KNOWN[code]) continue;
    seen.add(code);
    const ctx = all.find(l => new RegExp(`\\b${m[1]}\\s*${m[2].replace('.', '\\.')}\\b`, 'i').test(l)) || '';
    forms.push({ code, title: KNOWN[code], action: actionFor(KNOWN[code]), source: trunc(clean(ctx)) });
  }

  // Documents
  const documents: PackDocument[] = [];
  for (const d of DOCS) {
    const src = sentenceAround(all, d.re);
    if (src) documents.push({ name: d.name, what: d.what, group: d.group, action: d.action, source: src });
  }

  const tenderIndex = parseIndex(all);

  // How to submit
  const howToSubmit: string[] = [];
  const addIf = (re: RegExp, label?: string) => { const s = sentenceAround(all, re); if (s && !howToSubmit.includes(s)) howToSubmit.push(label ? `${label}: ${s}` : s); };
  const closing = (flat.match(/CLOSING\s*(?:DATE|DATE AND TIME)?\s*[:\-]\s*([^\n]{4,50})/i)?.[1] || '').replace(/\s*CLOSING TIME.*$/i, '').trim();
  const time = (flat.match(/CLOSING TIME\s*[:\-]\s*(?:at\s*)?([0-9]{1,2}[H:.]?[0-9]{0,2})/i)?.[1] || '').trim();
  const closingFull = closing ? clean(`${closing}${time && !closing.includes(time) ? ' at ' + time : ''}`) : undefined;
  addIf(/tender box|bid box|deposited in|deposit(?:ed)? (?:your|the) (?:bid|tender)/i, 'Where');
  addIf(/sealed envelope/i, 'How');
  addIf(/late[,\s].{0,40}(?:not|will not) be (?:accepted|considered)|no late/i, 'Late bids');
  addIf(/initial each|initial every|initialled/i, 'Pages');
  addIf(/original and \w+ cop|(?:one|two|three|\d) (?:\(\d\) )?(?:hard )?cop(?:y|ies)/i, 'Copies');
  addIf(/compulsory (?:site )?(?:briefing|meeting)|compulsory clarification/i, 'Briefing');
  addIf(/document fee|tender fee|non-refundable/i, 'Fee');

  const technical = analyseTechnical(all, flat, documents);
  const thin = forms.length === 0 && documents.length < 2 && tenderIndex.length === 0;

  // Filing order: the tender's own list wins; otherwise a standard order built only from what was found.
  const filingOrder: string[] = [];
  if (tenderIndex.length) {
    for (const e of tenderIndex) filingOrder.push(`${e.number}  ${e.description}${e.page ? ` (page ${e.page})` : ''}`);
  } else {
    const partA = forms.filter(f => /^(?:SBD|MBD)\s*(?:1|2|3|4|5|6|7|8|9)/.test(f.code) || /^(?:PART|FORM)/.test(f.code));
    if (partA.length) { filingOrder.push('Part 1: Forms to complete and sign, in the tender\'s order'); for (const f of partA) filingOrder.push(`   ${f.code}  ${f.title}`); }
    const attach = documents.filter(d => !/Methodology/.test(d.name));
    if (attach.length) { filingOrder.push('Part 2: Compliance documents to attach'); for (const d of attach) filingOrder.push(`   ${d.name}`); }
    if (documents.some(d => /Methodology/.test(d.name))) filingOrder.push('Part 3: Technical response (methodology, work programme, team, experience)');
    if (forms.some(f => /pric|schedule|bill/i.test(f.title))) filingOrder.push('Part 4: Price schedule');
    if (filingOrder.length) filingOrder.unshift('Suggested order, built from what this document asks for. The tender\'s own instructions govern.');
  }

  const summary: string[] = [];
  if (forms.length) summary.push(`${forms.length} form${forms.length === 1 ? '' : 's'} to complete and sign.`);
  if (documents.length) summary.push(`${documents.length} document${documents.length === 1 ? '' : 's'} to attach.`);
  if (technical.threshold) summary.push(`Technical score needed to stay in: ${technical.threshold}.`);
  if (closingFull) summary.push(`Closes ${closingFull}.`);
  if (thin) summary.push('Very little here. This looks like a cover page, advert or blank form, not the full tender. Upload the complete tender document.');

  return {
    technical, filingToc: buildToc(forms, documents, technical, tenderIndex), title: pickTitle(all, flat), reference: pickReference(all), issuer: pickIssuer(all), closing: closingFull,
    forms, documents, tenderIndex, howToSubmit, filingOrder, summary, thin
  };
}
