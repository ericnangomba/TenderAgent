/** Offline evaluation of the real engine and real parser. No labels enter the pipeline. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, realpathSync, statSync } from 'node:fs';
import { resolve, dirname, isAbsolute, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSyntheticCorpus } from './synthetic';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
const EFFECTS=['mandatory','preference_points','technical_threshold','conditional','optional','unclear'] as const;
type Effect=typeof EFFECTS[number];
type Label={id:string;documentId:string;page:number|null;section?:string;shortEvidence:string;requirement:string;effect:Effect;condition?:string|null;reviewStatus:string};
type Doc={id:string;path?:string;textPath?:string;url?:string;pageCount?:number;sha256?:string};
type Pack={id:string;ref:string;issuer?:string;sector?:string;closedAt?:string;packStatus?:string;documents:Doc[];requirements:Label[];expectedClosingDate?:string;risk?:string};
type Candidate={key:string;effect:Effect;quote:string;page?:number;documentId?:string;detail?:string;contextQuote?:string;source:string};
type Page={documentId:string;page:number;text:string;readable:boolean};
const norm=(x:string)=>String(x||'').normalize('NFKC').replace(/[\u2013\u2014]/g,'-').replace(/\s+/g,' ').trim().toLowerCase();
const stripped=(x:string)=>norm(x).replace(/^\.\.\.\s*|\s*\.\.\.$/g,'');
function pageSections(t:string,doc:string):Page[]{
  const pages:Page[]=[];let text:string[]=[];
  for(const line of t.split(/\r?\n/)){
    const m=line.match(/^\s*--\s*(\d+)\s+of\s+\d+\s*--\s*$/);
    if(m){const part=text.join('\n').trim();pages.push({documentId:doc,page:Number(m[1]),text:part,readable:part.length>=20});text=[];}
    else text.push(line);
  }
  // Never invent a PDF page number from unmarked text.
  return pages;
}
function locate(c:Candidate,pages:Page[]){
  const quote=stripped(c.quote);if(quote.length<12)return{...c,citationValid:false};
  const matched=pages.filter(p=>p.readable&&norm(p.text).includes(quote)&&(!c.contextQuote||norm(p.text).includes(stripped(c.contextQuote)))&&(!c.page||p.page===c.page)&&(!c.documentId||p.documentId===c.documentId));
  return matched.length===1?{...c,page:matched[0].page,documentId:matched[0].documentId,citationValid:true}:{...c,citationValid:false};
}
function legacyCandidates(r:any):Candidate[]{
  const out:Candidate[]=[];
  const checklist=r.extractedComplianceChecklist||{},clauses=r.sourceClauses||{};
  const keys={csd:'csdRequired',sars:'sarsPinRequired',bbbee:'bbbeeRequired',coida:'coidaRequired',briefing:'compulsoryBriefing',subcontracting:'subcontracting30Percent'};
  for(const [key,flag] of Object.entries(keys))if(checklist[flag])out.push({key,effect:'mandatory',quote:clauses[key]?.clause||'',page:clauses[key]?.page,source:'legacy required flag'});
  if(r.cidbGradingRequired)out.push({key:'cidb',effect:'mandatory',quote:clauses.cidb?.clause||'',page:clauses.cidb?.page,detail:r.cidbGradingRequired,source:'legacy required grade'});
  for(const d of checklist.additionalDocuments||[]){
    const key=/SBD\s*1\b/i.test(d)?'sbd1':/SBD\s*4\b/i.test(d)?'sbd4':/SBD\s*6\.1/i.test(d)?'sbd61':/CIPC/i.test(d)?'cipc':/identity/i.test(d)?'identity':/CIDB/i.test(d)?'cidb':/COIDA/i.test(d)?'coida':d;
    if(!out.some(x=>x.key===key))out.push({key,effect:'mandatory',quote:clauses[key]?.clause||'',page:clauses[key]?.page,detail:d,source:'legacy additional returnable'});
  }
  for(const f of r.submissionPack?.forms||[])if(!out.some(x=>x.quote&&norm(x.quote)===norm(f.source)))out.push({key:f.code,effect:'mandatory',quote:f.source||'',source:'legacy form to complete'});
  for(const d of r.submissionPack?.documents||[])if(!out.some(x=>x.quote&&norm(x.quote)===norm(d.source)))out.push({key:d.name,effect:'mandatory',quote:d.source||'',source:'legacy document to attach'});
  const min=r.evaluationCriteria?.technicalThresholdPercentage;
  if(typeof min==='number'){
    const evidence=(r.extraRequirements||[]).find((x:any)=>x.key==='functionality'&&String(x.detail||'').includes(String(min)));
    out.push({key:'functionality',effect:'technical_threshold',quote:evidence?.quote||'',page:evidence?.page,detail:String(min),source:'legacy scalar threshold'});
  }
  return out;
}
function candidateRows(r:any):Candidate[]{
 const rows=r.complianceReliability?.requirements;
 return Array.isArray(rows)?rows.map((x:any)=>({key:x.key,effect:x.effect,quote:x.quote,page:x.page,documentId:x.documentId,detail:x.detail,contextQuote:x.contextQuote,source:'page-aware compliance evidence'})):legacyCandidates(r);
}
function evidenceMatches(c:ReturnType<typeof locate>,l:Label){
  if(!c.citationValid||c.documentId!==l.documentId||c.page!==l.page)return false;
  const a=stripped(c.quote),b=stripped(l.shortEvidence);return a.length>=12&&b.length>=12&&(a.includes(b)||b.includes(a));
}
function score(rows:ReturnType<typeof locate>[],labels:Label[]){
  const usable=labels.filter(l=>l.effect!=='unclear');
  const matched=new Set<number>(),matches=[] as any[];
  for(const l of usable){const i=rows.findIndex((c,i)=>!matched.has(i)&&c.effect===l.effect&&evidenceMatches(c,l));if(i>=0){matched.add(i);matches.push({labelId:l.id,key:rows[i].key})}}
  const missed=usable.filter(l=>!matches.some(m=>m.labelId===l.id));
  const assertions=rows.map((c,i)=>({c,i})).filter(({c})=>c.effect!=='unclear');
  // Draft labels are not exhaustive: unmatched assertions are review candidates, not verified errors.
  const unmatched=assertions.filter(({i})=>!matched.has(i)).map(({c})=>c);
  const critical=usable.filter(x=>['mandatory','technical_threshold'].includes(x.effect));
  const criticalMisses=critical.filter(l=>missed.some(x=>x.id===l.id)).map(x=>x.id);
  const unclear=rows.filter(c=>c.effect==='unclear');
  return{labels:usable.length,criticalLabels:critical.length,matches:matches.length,criticalMatches:critical.length-criticalMisses.length,precisionDraft:assertions.length?matches.length/assertions.length:null,recallDraft:usable.length?matches.length/usable.length:null,criticalRecallDraft:critical.length?(critical.length-criticalMisses.length)/critical.length:null,unmatchedAssertions:unmatched,missedLabels:missed.map(l=>({id:l.id,effect:l.effect,documentId:l.documentId,page:l.page})),criticalMisses,sourceCitationValid:rows.filter(c=>c.citationValid).length,totalCandidates:rows.length,abstentions:unclear.length,expectedUnclear:labels.filter(x=>x.effect==='unclear').length,matchedUnclear:labels.filter(l=>l.effect==='unclear'&&unclear.some(c=>evidenceMatches(c,l))).length,unreadableCritical:0};
}
function arg(name:string){const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1]}
const root=resolve(arg('--engine-root')||process.cwd());
const output=arg('--out');
const manifestPath=arg('--manifest')||createSyntheticCorpus(mkdtempSync(resolve(tmpdir(),'tender-compliance-')));
const raw=JSON.parse(readFileSync(manifestPath,'utf8'));
const packs:Pack[]=Array.isArray(raw)?raw:raw.packs??[raw];
const base=dirname(resolve(manifestPath));
const allowRoot=realpathSync(base);
const safeFile=(p:string)=>{const f=realpathSync(isAbsolute(p)?p:resolve(base,p));if(relative(allowRoot,f).startsWith('..'))throw Error('Document path must be inside the manifest directory');return f};
delete process.env.SENTRY_DSN;delete process.env.GEMINI_API_KEY;delete process.env.GOOGLE_API_KEY;
const imported=async(path:string)=>import(pathToFileURL(resolve(root,path)).href);
const {executeRfpPipeline,resolveServerLlmConfig}=await imported('src/lib/agents/mastraEngine.ts');
const {readDocumentText}=await imported('src/lib/server/documentText.ts');
const {rankTenderAgainstProfile}=await imported('src/lib/server/morningShortlist.ts');
const {evaluateReadiness,seedRequirementsForTender}=await imported('src/lib/server/readiness.ts');
let networkAttempts=0;
globalThis.fetch=async()=>{networkAttempts++;throw Error('Benchmark blocks all HTTP/model calls')};
const reports=[] as any[];
for(const pack of packs){
 if(!Array.isArray(pack.documents)||!Array.isArray(pack.requirements)||pack.requirements.some(l=>!EFFECTS.includes(l.effect)))throw Error('Invalid pack manifest: '+pack.id);
 let textParts:string[]=[];const pages:Page[]=[];const documents=[] as any[];
 for(const doc of pack.documents){
  try{
   if(!doc.path){documents.push({id:doc.id,status:'missing-original',pageCount:doc.pageCount||null,readablePages:0});continue}
   const bytes=readFileSync(safeFile(doc.path));
   if(bytes.length>40*1024*1024)throw Error('Document exceeds local benchmark 40 MiB limit');
   const digest=createHash('sha256').update(bytes).digest('hex');
   if(doc.sha256&&doc.sha256.toLowerCase()!==digest)throw Error('SHA-256 mismatch');
   const parsed=await readDocumentText(bytes,{allowOcr:false});
   if(!parsed.ok||!parsed.text){documents.push({id:doc.id,status:parsed.failure||'unreadable',pageCount:doc.pageCount||null,readablePages:0,sha256:digest});continue}
   const pp=pageSections(parsed.text,doc.id);
   const total=parsed.pageCount||doc.pageCount||null;
   pages.push(...pp);textParts.push('--- '+doc.id+' ---\n'+parsed.text);
   documents.push({id:doc.id,status:total&&pp.filter(p=>p.readable).length===total&&(!doc.pageCount||doc.pageCount===total)?'readable-pages':'partial-or-page-unknown',pageCount:total,manifestPageCount:doc.pageCount||null,readablePages:pp.filter(p=>p.readable).length,missingPages:total?Array.from({length:total},(_,i)=>i+1).filter(i=>!pp.find(p=>p.page===i&&p.readable)):[],sha256:digest});
  }catch(e:any){documents.push({id:doc.id,status:'error',reason:e.message,pageCount:doc.pageCount||null,readablePages:0})}
 }
 const text=textParts.join('\n\n'),declared=documents.reduce((n,d)=>n+(d.pageCount||0),0),readable=documents.reduce((n,d)=>n+d.readablePages,0);
 const coverage={status:documents.every(d=>d.status==='readable-pages')?'represented-pages-readable':'incomplete-or-unverified',declaredPages:declared,readablePages:readable,documents,packStatus:pack.packStatus||'unknown',packCompleteness:'not independently verified'};
 let result:any=null;let error:string|undefined;
 try{if(text)result=await executeRfpPipeline({rawText:text,referenceId:pack.ref||pack.id,llmConfig:resolveServerLlmConfig('gemma2-local'),allowCloudLlm:false});else error='No readable original document, pipeline not invoked.'}catch(e:any){error=e.message}
 const r=result?.record||{};
 const rows=candidateRows(r).map(c=>locate(c,pages));
 const metrics=score(rows,pack.requirements);
 const labelDiagnostics=pack.requirements.map(l=>{
   const source=pages.find(p=>p.documentId===l.documentId&&p.page===l.page&&p.readable);
   const visible=Boolean(source&&norm(source.text).includes(stripped(l.shortEvidence)));
   const candidatesOnPage=rows.filter(c=>c.citationValid&&c.documentId===l.documentId&&c.page===l.page);
   const evidenceMatchAnyEffect=candidatesOnPage.some(c=>evidenceMatches(c,l));
   return {effect:l.effect,exactEvidencePresentInParser:visible,sourcePageHasAnyCandidate:candidatesOnPage.length>0,evidenceMatchAnyEffect};
 });
 const diagnosticCounts={labels:labelDiagnostics.length,exactEvidencePresentInParser:labelDiagnostics.filter(d=>d.exactEvidencePresentInParser).length,sourcePageHasAnyCandidate:labelDiagnostics.filter(d=>d.sourcePageHasAnyCandidate).length,evidenceMatchAnyEffect:labelDiagnostics.filter(d=>d.evidenceMatchAnyEffect).length};
 metrics.unreadableCritical=pack.requirements.filter(l=>['mandatory','technical_threshold'].includes(l.effect)&&!pages.some(p=>p.documentId===l.documentId&&p.page===l.page&&p.readable)).length;
 const profile={csdNumber:'SYNTHETIC-CSD',taxComplianceStatusPin:'SYNTHETIC-PIN',bbbeeLevel:2,coidaGoodStandingValid:true,cidbGrading:'9CE',province:r.province};
 const closed=r.closingDate||pack.closedAt||'2030-01-27',instant=new Date(closed).getTime(),now=new Date(Number.isFinite(instant)?instant-86400000:Date.parse('2029-12-01'));
 const shortlist=result?rankTenderAgainstProfile({...r,closingDate:closed},profile,now):null;
 const falseReady=shortlist?.verdict==='ready'&&Boolean(metrics.criticalLabels||coverage.status!=='represented-pages-readable'||pack.requirements.some(l=>l.effect==='conditional'||l.effect==='unclear'));
 const claims={threshold:r.evaluationCriteria?.technicalThresholdPercentage??null,thresholdStatus:r.complianceReliability?.technicalThresholdStatus??'legacy-unknown',closingDate:r.closingDate?new Date(r.closingDate).toISOString().slice(0,10):null,expectedClosingDate:pack.expectedClosingDate??null,additionalDocuments:r.extractedComplianceChecklist?.additionalDocuments||[],reliabilityUnknowns:r.complianceReliability?.unknowns||[]};
 reports.push({id:pack.id,reference:pack.ref,reviewStatus:[...new Set(pack.requirements.map(l=>l.reviewStatus))],risk:pack.risk,coverage,workingTextChars:text.length,usedModel:result?.usedModel||null,pipelineError:error||null,claims,metrics,diagnosticCounts,shortlist:{verdict:shortlist?.verdict||'abstain',review:shortlist?.review||[],falseReady:!!falseReady,scenario:'synthetic on-file profile, no tender-specific document evidence verified'},candidates:rows});
}
const controlRequirements=seedRequirementsForTender({tenderRef:'SYN-POSITIVE-CONTROL',rawText:'Bidders must provide a valid CSD registration and a Tax Compliance Status PIN.'});
const control={id:'synthetic',tenantId:'synthetic',tenderRef:'SYN-POSITIVE-CONTROL',title:'Synthetic only',state:'draft',requirements:controlRequirements,createdAt:new Date(0),updatedAt:new Date(0)};
const beforeControl=evaluateReadiness(control);
const afterControl=evaluateReadiness({...control,requirements:controlRequirements.map((req:any)=>({...req,status:'satisfied',evidenceNote:'Synthetic manual evidence review control; not a real bidder'}))});
const missingEvidenceControl=evaluateReadiness({...control,requirements:controlRequirements.map((req:any)=>({...req,status:'satisfied'}))});
const positiveControl={description:'Explicit synthetic manual application review only, not automated profile eligibility',initialReady:beforeControl.ready,allEvidenceNotesReviewedReady:afterControl.ready,satisfiedWithoutNotesReady:missingEvidenceControl.ready,hasPackReview:controlRequirements.some((r:any)=>r.id==='req-pack-review')};
const sums=reports.reduce((a,r)=>{for(const k of ['labels','criticalLabels','matches','criticalMatches','sourceCitationValid','totalCandidates','abstentions','expectedUnclear','matchedUnclear','unreadableCritical'])a[k]=(a[k]||0)+r.metrics[k];a.unmatchedAssertions=(a.unmatchedAssertions||0)+r.metrics.unmatchedAssertions.length;a.falseReady=(a.falseReady||0)+Number(r.shortlist.falseReady);a.incompletePacks=(a.incompletePacks||0)+Number(r.coverage.status!=='represented-pages-readable');return a},{} as Record<string,number>);
let commit='unknown';try{commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim()}catch{}
const final={schemaVersion:1,engineCommit:commit,deterministicMode:'actual statutory engine + original document parser, no OCR/network or paid AI',networkAttempts,positiveControl,scope:'provisional comparison only; synthetic authored and agent-draft labels are not independent human verification. Unmatched assertions require manual adjudication; an abstention is never a successful detection.',summary:{...sums,precisionDraft:sums.matches+sums.unmatchedAssertions?sums.matches/(sums.matches+sums.unmatchedAssertions):null,recallDraft:sums.labels?sums.matches/sums.labels:null,criticalRecallDraft:sums.criticalLabels?sums.criticalMatches/sums.criticalLabels:null,zeroCriticalMissGate:sums.criticalLabels>0&&sums.criticalLabels===sums.criticalMatches&&sums.falseReady===0&&sums.unreadableCritical===0,promotionGate:false,promotionBlockers:['Independent human adjudication not complete','Official pack completeness and unreadable pages require inspection']},reports};
const redactQuotes=process.argv.includes('--redact-quotes')||Boolean(arg('--manifest'));
if(redactQuotes){for(const r of final.reports){for(const c of [...r.candidates,...r.metrics.unmatchedAssertions]){c.quoteDigest=createHash('sha256').update(c.quote||'').digest('hex');delete c.quote;delete c.detail;delete c.contextQuote;}r.claims.additionalDocumentsCount=r.claims.additionalDocuments.length;delete r.claims.additionalDocuments;}}
if(output)writeFileSync(output,JSON.stringify(final,null,2)+'\n');console.log(JSON.stringify({engineCommit:commit,...final.summary},null,2));
