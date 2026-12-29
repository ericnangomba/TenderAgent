/**
 * Conservative, full provided-text extraction. It reports source-grounded
 * candidates rather than certifying legal applicability or document completeness.
 * No network, models, bidder profile or benchmark labels enter these rules.
 */
export type RequirementEffect = 'mandatory' | 'preference_points' | 'technical_threshold' | 'conditional' | 'optional' | 'unclear';
export interface RequirementEvidence {
  key: string;
  effect: RequirementEffect;
  quote: string;
  documentId?: string;
  page?: number;
  /** Direct disqualification wording; absence does not prove no consequence. */
  explicitDisqualification: boolean;
  detail?: string;
  condition?: string;
  contextQuote?: string;
  citation: 'page-marked' | 'page-unavailable';
}
export interface ComplianceReliability {
  version: 1;
  requirements: RequirementEvidence[];
  coverage: {
    providedCharacters: number;
    markedPages: number;
    readableMarkedPages: number;
    blankOrMissingPages: number;
    documents: number;
    status: 'represented-pages-readable' | 'partial-or-page-unknown';
    packCompleteness: 'unverified';
    documentCoverage?: Array<{documentId:string;markedPages:number;readablePages:number;candidateCount:number;omittedCount:number}>;
  };
  unknowns: string[];
  technicalThresholdPercentage: number | null;
  technicalThresholdStatus?: "confirmed" | "not_applicable" | "multiple_or_ambiguous" | "not_confirmed";
  possibleAddendum: boolean;
  possibleCancellation: boolean;
  /** The extraction is never evidence that bidder documents were verified. */
  requiresManualReview: true;
}
interface PageText { text: string; page?: number; total?: number; documentId?: string }
const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();
export function splitTenderPages(text: string): PageText[] {
  const pages: PageText[] = [];
  let lines: string[] = [], documentId: string | undefined;
  const flushUnmarked = () => {
    if (lines.some(x => x.trim())) pages.push({text: lines.join('\n').trim(), documentId});
    lines = [];
  };
  for (const line of (text || '').split(/\r?\n/)) {
    const doc = /^\s*---\s+(.{1,160}?)\s+---\s*$/.exec(line);
    if (doc) { flushUnmarked(); documentId=doc[1]; continue; }
    const marker = /^\s*--\s*(\d+)\s+of\s+(\d+)\s*--\s*$/.exec(line);
    if (marker) {
      const page=Number(marker[1]),total=Number(marker[2]);
      pages.push({text:lines.join('\n').trim(),...(page>0&&total>=page&&total<=10000?{page,total}:{}),documentId});
      lines=[];continue;
    }
    lines.push(line);
  }
  flushUnmarked();return pages;
}
const KNOWN: Array<[string,RegExp]> = [
 ['csd',/\bCSD\b|central supplier database|\bMAAA\d+/i],
 ['sars',/\bSARS\b|\bTCS\s*PIN\b|tax compliance status|tax clearance/i],
 ['bbbee',/\bB-?B{2}EE\b|broad[- ]based black economic|sworn affidavit/i],
 ['coida',/\bCOIDA\b|compensation (?:commissioner|fund)|letter of good standing|\bFEM\b/i],
 ['cidb',/\bCIDB\b|contractor grading|construction industry development board/i],
 ['briefing',/\b(?:site\s+)?briefing\b|site meeting|clarification meeting/i],
 ['subcontracting',/sub[- ]?contract(?:ing|ors?)/i],
 ['municipal',/municipal (?:utility|rates|services) accounts?|rates and taxes/i],
 ['bank',/bank (?:letter|details|confirmation|statement)|credit rating/i],
 ['insurance',/\binsurance\b|public liability|indemnity/i],
 ['jv',/joint venture|\bJV agreement\b|consortium agreement/i],
 ['experience',/reference letters?|completion certificates?|proof of (?:similar )?experience|track record/i],
 ['personnel',/\bCVs?\b|curricul[au]m vitae|qualifications?|key personnel/i],
 ['methodology',/methodology|technical proposal|work programme/i],
 ['safety',/safety (?:plan|file|certificate)|\bOHS\b|health and safety/i],
 ['cipc',/\bCIPC\b|company registration (?:certificate|documents)/i],
 ['identity',/identity documents|certified (?:copies? of )?(?:ID|identity)/i],
 ['validity',/\b(?:bid|tender|offer) validity\b|\b(?:bid|tender|offer)\b.{0,80}\bremain valid\b/i]
];
const DIRECTIVE=/\b(?:must|shall|required|mandatory|compulsory|non[- ]submission|failure to|disqualif\w*|not be considered|not be accepted)\b/i;
const ACTION=/\b(?:submit|attach|provide|supply|include|complete|sign|return|hold|accompany|attend|deliver|present|demonstrate)\b/i;
const BID=/\b(?:bidders?|tenderers?|bids?|tenders?|submission|returnables?|at closing|with the offer)\b/i;
const NEGATED=/\b(?:not\s+(?:be\s+)?(?:required|compulsory|mandatory|necessary|applicable)|no\s+(?:requirement|need)\s+(?:to|for)|(?:requirement|condition)\s+(?:is|has been)\s+(?:withdrawn|removed)|(?:optional|voluntary))\b/i;
const DEFINITION=/\b(?:means|is defined as|stands for|definition of)\b/i;
const CONDITIONAL=/\b(?:if|where|when|in the case of|as applicable|if applicable|provided that|subject to|only if|where applicable)\b/i;
const ALTERNATIVE=/\b(?:either|or alternatively|or other acceptable|and\/or)\b/i;
const PREFERENCE=/\b(?:preference points?|specific goals?|points? (?:claim|awarded|allocated|for)|claim (?:the )?points?)\b/i;
const THRESHOLD_CONTEXT=/\b(?:functionality|technical (?:evaluation|score|threshold|points|assessment)|quality (?:threshold|score))\b/i;
const MINIMUM=/\b(?:minimum|threshold|at least|to proceed|qualif\w*|pass mark)\b/i;
const DISQUALIFY=/\b(?:will (?:be |result in )?disqualif\w*|shall (?:be |result in )?disqualif\w*|non[- ]submission.{0,35}(?:disqualif|non[- ]responsive)|failure.{0,65}(?:disqualif|non[- ]responsive)|will not be (?:accepted|considered))\b/i;
const ADDENDUM=/(?:^|\n)\s*(?:addendum|corrigendum)\s+(?:no\.?\s*)?\d+\b|\b(?:addendum|corrigendum)\s+(?:hereby|has been|is hereby)\s+(?:issued|amended|withdrawn|revised|superseded)\b/i;
const AMENDED=/\b(?:withdrawn|supersed\w*|replac\w*|revis\w*)\b/i;
const CANCEL=/(?:^|\n)\s*(?:notice of cancellation|cancellation notice|tender cancellation)\b|\b(?:this |the )?(?:tender|bid) (?:has been|is|was) cancelled\b/i;
const POINTSYS=/\b(80\s*\/\s*20|90\s*\/\s*10)\b/;
const MAX_CANDIDATES=3000;
const NO_FUNCTIONALITY=/\b(?:functionality|technical evaluation)\b.{0,70}\b(?:not applicable|will not be (?:evaluated|assessed|scored)|not required|not evaluated|does not apply)\b|\bno (?:functionality|technical) evaluation\b/i;
const NO_DISQUALIFICATION=/\b(?:not (?:be |lead to |result in |for )?disqualif\w*|not (?:be |rendered )?non[- ]responsive|not a disqualification)\b/i;
const BLOCK_HEADING=/\b(?:mandatory|compulsory|required|non[- ]responsive|disqualif\w*)\b.{0,100}\b(?:returnables?|documents?|forms?|submission requirements?|criteria)\b|\b(?:returnable documents?|submission requirements?|documents?|forms?)\b.{0,100}\b(?:mandatory|compulsory|required|non[- ]responsive|disqualif\w*)\b/i;
const ROW_START=/^(?:[•●▪–-]\s+|(?:\d+(?:\.\d+)*[.)]?|[a-z][.)]|[ivx]+[.)])\s+|(?:SBD|MBD)\s*\d)/i;
const ROW_STOP=/^(?:page\s+\d|section\s+\d|part\s+[A-Z]|schedule\s+[A-Z]|evaluation criteria|preference points|specific goals|scope of work|terms and conditions|contract data|pricing schedule)\b/i;
function structuredSegments(text:string):Array<{quote:string;context?:string}>{
 const lines=text.split(/\r?\n/).map(x=>x.trim());
 const out:Array<{quote:string;context?:string}>=[];
 let context:string|undefined;let row:string[]=[];let rows=0;
 const flush=()=>{const quote=normalize(row.join(' '));if(quote.length>=12&&context&&quote.length<=1200)out.push({quote,context});row=[];};
 for(let i=0;i<lines.length;i++){
  const line=lines[i]; if(!line){flush();continue;}
  const pair=normalize(line+' '+(lines[i+1]||''));
  if(BLOCK_HEADING.test(line)&&line.length<450&&!NO_DISQUALIFICATION.test(line)&&(/[:;]$/.test(line)||(!ACTION.test(line)&&line.length<115))){
   flush();context=normalize(line);rows=0;continue;
  }
  if(line.length<160&&lines[i+1]&&BLOCK_HEADING.test(pair)&&!NO_DISQUALIFICATION.test(pair)&&/[:.]$/.test(lines[i+1])){
   flush();context=pair;rows=0;i++;continue;
  }
  if(!context)continue;
  if(ROW_STOP.test(line)||rows>=50||line.length>1200||/^(?:note|instructions?)\s*[:.]/i.test(line)){flush();context=undefined;continue;}
  if(/^(?:item|no\.?|description|document|requirement|yes|no|attached|compliance)\s*(?:\||\s{2,}|$)/i.test(line))continue;
  if(ROW_START.test(line)||KNOWN.some(([,re])=>re.test(line))||/^(?:signed|completed|certified|copy|proof|valid|original|completed and signed)\b/i.test(line)){
   flush();row=[line];rows++;continue;
  }
  if(row.length&&row.join(' ').length+line.length<=1200&&!DIRECTIVE.test(line)){row.push(line);continue;}
  if(!row.length&&line.length>=15&&!/[.!?]$/.test(line)&&!DIRECTIVE.test(line)){row=[line];rows++;continue;}
  flush();context=undefined;
 }
 flush();return out;
}
function thresholdValue(s:string):number|null {
 if(!THRESHOLD_CONTEXT.test(s)||!MINIMUM.test(s)||NEGATED.test(s)||AMENDED.test(s))return null;
 const matches=[...s.matchAll(/\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent(?:age)?\b)/gi)].map(m=>Number(m[1]));
 const fractions=[...s.matchAll(/\b(\d{1,3}(?:\.\d+)?)\s*(?:points?\s*)?(?:out of|of|\/)\s*(\d{1,3}(?:\.\d+)?)\s*(?:points?|marks?)?\b/gi)].filter(m=>Number(m[2])>0).map(m=>100*Number(m[1])/Number(m[2]));
 const numbers=[...new Set([...matches,...fractions])].filter(v=>v>=0&&v<=100);
 return numbers.length===1?numbers[0]:null;
}
function segments(text:string):string[]{
 // Keep page boundaries and preserve exact quote text except surrounding
 // whitespace. Rejoin obvious wrapped continuation lines only.
 const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const joined:string[]=[];
 for(const line of lines){
  const prev=joined.at(-1);
  if(prev && !/[.!?;:]$/.test(prev) && /^(?:and |or |with |for |of |the |a |an |as |within |which |to |by |must |shall |is |are |be |will |may |not |at |on )/i.test(line)
    && prev.length+line.length<=1000 && !/^\d+[.)]\s/.test(line))joined[joined.length-1]=prev+'\n'+line;
  else joined.push(line);
 }
 return joined.flatMap(s=>s.split(/(?<=[.!?;])\s+(?=[A-Z(\d])/)).map(normalize).filter(s=>s.length>=10);
}
function keysFor(s:string):string[]{
 const out=KNOWN.filter(([,re])=>re.test(s)).map(([key])=>key);
 for(const m of s.matchAll(/\b(SBD|MBD)\s*(\d(?:\.\d+)?)\b/gi))out.push((m[1]+m[2]).toLowerCase().replace('.',''));
 if(THRESHOLD_CONTEXT.test(s)&&(MINIMUM.test(s)||NO_FUNCTIONALITY.test(s)))out.push('functionality');
 if(PREFERENCE.test(s)&&POINTSYS.test(s))out.push('preference-system');
 if(!out.length&&DIRECTIVE.test(s)&&ACTION.test(s)&&(BID.test(s)||DISQUALIFY.test(s)))out.push('submission-clause');
 return [...new Set(out)];
}
function classify(s:string,key:string,context?:string):RequirementEffect{
 if(key==='functionality'&&NO_FUNCTIONALITY.test(s))return 'optional';
 if(NO_DISQUALIFICATION.test(s))return PREFERENCE.test(s)||/\bpoints?\b/i.test(s)?'preference_points':'optional';
 if(NEGATED.test(s)&&/\b(?:whereas|however|but)\b/i.test(s)&&keysFor(s).length>1)return 'unclear';
 if(DEFINITION.test(s)&&!DIRECTIVE.test(s))return 'unclear';
 if(NEGATED.test(s))return PREFERENCE.test(s)?'preference_points':'optional';
 if(key==='functionality')return thresholdValue(s)!==null?'technical_threshold':'unclear';
 if(key==='preference-system')return /\b(?:either|or)\b/i.test(s)?'unclear':PREFERENCE.test(s)?'preference_points':'unclear';
 // A score-only penalty is not a submission disqualifier. If a clause also
 // states disqualification, retain the uncertainty rather than choose.
 if(PREFERENCE.test(s)&&/\b(?:to claim|for (?:claiming )?(?:preference points?|specific goals?)|not (?:claim|award)|no (?:preference )?points?|points? (?:are |will be )?(?:awarded|allocated)|proof of specific goals?)\b/i.test(s)&&!['functionality','preference-system'].includes(key)){
  if(DISQUALIFY.test(s))return 'unclear';
  if(key==='bbbee'||/^sbd6|^mbd6/.test(key)||key==='preference-system')return 'preference_points';
 }
 if(CONDITIONAL.test(s)&&(DIRECTIVE.test(s)||ACTION.test(s)))return 'conditional';
 if(ALTERNATIVE.test(s)||(/\bor\b/i.test(s)&&/acceptable proof|equivalent|alternative/i.test(s)))return 'unclear';
 if(context&&BLOCK_HEADING.test(context))return 'mandatory';
 if((DIRECTIVE.test(s)&&(ACTION.test(s)||BID.test(s)||/\b(?:required|compulsory|mandatory)\b/i.test(s)))||(/^(?:[\d.)]+\s*)?(?:submit|attach|complete|provide|return|sign)\b/i.test(s)&&BID.test(s)))return 'mandatory';
 if(/\bmay\b/i.test(s)&&ACTION.test(s))return 'optional';
 return 'unclear';
}
export function analyseComplianceReliability(text:string):ComplianceReliability {
 const pages=splitTenderPages(text);
 const groups=new Map<string,PageText[]>();
 for(const p of pages){const k=p.documentId||'(unlabelled document)';groups.set(k,[...(groups.get(k)||[]),p])}
 let expected=0,absent=0,readable=0,unknownPage=false;
 for(const list of groups.values()){
  const marked=list.filter(p=>p.page!==undefined);
  if(!marked.length||list.some(p=>p.page===undefined))unknownPage=true;
  const declared=marked.map(p=>p.total||0);
  const total=Math.max(0,...declared);expected+=total;
  if(new Set(declared).size>1||new Set(marked.map(p=>p.page)).size!==marked.length)unknownPage=true;
  for(let i=1;i<=total;i++){const p=marked.find(p=>p.page===i);if(!p||normalize(p.text).length<20)absent++;else readable++}
 }
 const possibleAddendum=ADDENDUM.test(text)||pages.some(p=>/addend|corrigendum/i.test(p.documentId||''));
 const possibleCancellation=CANCEL.test(text);
 const unknowns=['Official pack completeness and addenda history are not independently verified'];
 if(unknownPage||!expected)unknowns.push('Some source text has no reliable page markers');
 if(absent)unknowns.push('Blank, missing or unreadable pages require inspection: '+absent);
 if(possibleAddendum)unknowns.push('Addendum or amended instructions require precedence review before filing');
 if(possibleCancellation)unknowns.push('Possible cancellation: verify current issuer notice before bidding');
 const requirements:RequirementEvidence[]=[];const unclearRows:RequirementEvidence[]=[];const seen=new Set<string>();const counts=new Map<string,{candidateCount:number;omittedCount:number}>();let truncated=false;
 for(const p of pages)for(const segment of [...structuredSegments(p.text),...segments(p.text).map(quote=>({quote,context:undefined}))]){
  const s=segment.quote,context=segment.context;
  const docKey=p.documentId||'(unlabelled document)';
  const count=counts.get(docKey)||{candidateCount:0,omittedCount:0};counts.set(docKey,count);
  // Very long mixed clauses cannot safely be assigned an effect without
  // exact boundaries. A short visible excerpt is labelled unclear.
  const keys=keysFor(s);
  if(context&&!keys.length)keys.push('submission-clause');
  for(const key of keys){
   let effect=s.length>1200?'unclear':classify(s,key,context);
   if(possibleAddendum&&AMENDED.test(s)&&effect!=='optional')effect='unclear';
   const quote=s.length>1200?s.slice(0,1200):s;
   const signature=[key,effect,p.documentId,effect==='unclear'?'':p.page,quote.toLowerCase()].join('|');
   if(seen.has(signature))continue;seen.add(signature);
   const v=key==='functionality'?thresholdValue(s):null;
   const target=effect==='unclear'?unclearRows:requirements;
   const limit=effect==='unclear'?800:MAX_CANDIDATES;
   count.candidateCount++;
   if(target.length>=limit){truncated=true;count.omittedCount++;continue;}
   target.push({key,effect,quote,documentId:p.documentId,page:p.page,explicitDisqualification:effect==='mandatory'&&(DISQUALIFY.test(s)||Boolean(context&&DISQUALIFY.test(context))),...(context?{contextQuote:context}:{}),...(v!==null?{detail:v+'%'}:{}),...(effect==='conditional'?{condition:quote}:{}),citation:p.page!==undefined?'page-marked':'page-unavailable'});
  }
 }
 requirements.push(...unclearRows);
 const thresholdRows=requirements.filter(r=>r.key==='functionality'&&r.effect==='technical_threshold');
 const thresholdSet=new Set(thresholdRows.map(r=>r.detail));
 let technicalThresholdPercentage:number|null=null;
 if(thresholdSet.size===1&&!possibleAddendum&&thresholdRows.every(r=>r.page!==undefined))technicalThresholdPercentage=Number([...thresholdSet][0]!.replace('%',''));
 if(thresholdSet.size>1){unknowns.push('Multiple functionality thresholds; verify the controlling stage and score');}
 if(possibleAddendum||possibleCancellation){for(const r of thresholdRows)r.effect='unclear'}
 const noFunctionality=requirements.some(r=>r.key==='functionality'&&r.effect==='optional'&&r.page!==undefined&&NO_FUNCTIONALITY.test(r.quote));
 if(noFunctionality&&thresholdRows.length){technicalThresholdPercentage=null;unknowns.push('Functionality applicability and score conflict; verify the controlling stage');}
 const technicalThresholdStatus=technicalThresholdPercentage!==null?'confirmed':noFunctionality&&!thresholdRows.length&&!possibleAddendum&&!possibleCancellation?'not_applicable':thresholdRows.length?'multiple_or_ambiguous':'not_confirmed';
 if(technicalThresholdPercentage===null&&technicalThresholdStatus!=='not_applicable')unknowns.push('No single page-supported technical threshold confirmed');
 if(requirements.some(r=>r.effect==='unclear'))unknowns.push('Unclear mentions, conditions or alternatives require review');
 if(truncated)unknowns.push('Candidate output limit reached; some source clauses omitted');
 if(!requirements.some(r=>r.effect!=='unclear'))unknowns.push('No explicit supported requirement established; absence is not proof');
 return {version:1,requirements,coverage:{providedCharacters:text.length,markedPages:expected,readableMarkedPages:readable,blankOrMissingPages:absent,documents:groups.size,status:unknownPage||absent||!expected?'partial-or-page-unknown':'represented-pages-readable',packCompleteness:'unverified',documentCoverage:[...groups.entries()].map(([documentId,list])=>({documentId,markedPages:list.filter(p=>p.page!==undefined).length,readablePages:list.filter(p=>p.page!==undefined&&normalize(p.text).length>=20).length,...(counts.get(documentId)||{candidateCount:0,omittedCount:0})}))},unknowns,technicalThresholdPercentage,technicalThresholdStatus,possibleAddendum,possibleCancellation,requiresManualReview:true};
}

export function explicitClosingDate(text:string):{date:string|null;conflict:boolean}{
 const found=new Set<string>();const months=['january','february','march','april','may','june','july','august','september','october','november','december'];
 for(const m of text.matchAll(/\bclosing\s+(?:date(?:\s+and\s+time)?|deadline)\s*[:.\-]?\s*([^\n]{0,90})/gi)){
  const s=m[1],iso=s.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/),named=s.match(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/i),numeric=s.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})\b/);
  let parts:number[]|undefined;
  if(iso)parts=[+iso[1],+iso[2]-1,+iso[3]];
  else if(named)parts=[+named[3],months.indexOf(named[2].toLowerCase()),+named[1]];
  else if(numeric)parts=[+numeric[3],+numeric[2]-1,+numeric[1]];
  if(!parts)continue;
  const [y,mon,d]=parts;const date=new Date(Date.UTC(y,mon,d));
  if(date.getUTCFullYear()===y&&date.getUTCMonth()===mon&&date.getUTCDate()===d)found.add(date.toISOString().slice(0,10));
 }
 return {date:found.size===1?[...found][0]:null,conflict:found.size>1};
}
