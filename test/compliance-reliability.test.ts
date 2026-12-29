import test from 'node:test';
import assert from 'node:assert/strict';
import {analyseComplianceReliability,explicitClosingDate} from '../src/lib/utils/complianceReliability';
import {executeRfpPipeline,resolveServerLlmConfig} from '../src/lib/agents/mastraEngine';
import {readDocumentText} from '../src/lib/server/documentText';
import {rankTenderAgainstProfile} from '../src/lib/server/morningShortlist';
import {evaluateReadiness,seedRequirementsForTender,applicationWithPackReview} from '../src/lib/server/readiness';
import {createSyntheticCorpus} from '../benchmark/synthetic';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
const STATUTORY=resolveServerLlmConfig('gemma2-local');
const analyze=(rawText:string)=>executeRfpPipeline({rawText,referenceId:'SYNTHETIC',llmConfig:STATUTORY,allowCloudLlm:false});
const profile={csdNumber:'SYNTHETIC',taxComplianceStatusPin:'SYNTHETIC',bbbeeLevel:2,coidaGoodStandingValid:true,cidbGrading:'9CE',province:'Western Cape'};
test('full supplied text is scanned independent of model context; unknown threshold never becomes 70',async()=>{
 const text='Synthetic tender\n-- 1 of 2 --\n'+('Background scope narrative.\n'.repeat(900))+'Bidders must submit a signed safety certificate with the bid.\nA minimum functionality score of 83% is required.\n-- 2 of 2 --';
 const r=(await analyze(text)).record;
 assert.equal(r.evaluationCriteria.technicalThresholdPercentage,83);
 assert.ok(r.complianceReliability.requirements.some((x:any)=>x.key==='safety'&&x.effect==='mandatory'&&x.page===2));
 assert.ok(r.complianceReliability.coverage.providedCharacters>10000);
 assert.equal((await analyze('No functionality details stated.')).record.evaluationCriteria.technicalThresholdPercentage,null);
});
test('negations, conditional alternatives, preference evidence and ordinary mentions remain distinct',async()=>{
 const text='--- official ---\nCSD means Central Supplier Database.\nSite briefing is not compulsory.\nSARS TCS PIN is not required at submission.\nB-BBEE proof may be submitted to claim preference points.\nIf bidding as a joint venture, submit a signed JV agreement.\nBidders must submit a signed SBD 4 with the bid.\nEither a bank letter or other acceptable proof may be provided.\n-- 1 of 1 --';
 const r=(await analyze(text)).record,rows=r.complianceReliability.requirements;
 for(const [key,effect] of [['csd','unclear'],['briefing','optional'],['sars','optional'],['bbbee','preference_points'],['jv','conditional'],['sbd4','mandatory'],['bank','unclear']])assert.ok(rows.some((x:any)=>x.key===key&&x.effect===effect&&x.documentId==='official'&&x.page===1),key);
 assert.equal(r.extractedComplianceChecklist.csdRequired,false);assert.equal(r.extractedComplianceChecklist.sarsPinRequired,false);assert.equal(r.extractedComplianceChecklist.bbbeeRequired,false);assert.equal(r.extractedComplianceChecklist.compulsoryBriefing,false);
 assert.equal(r.sourceClauses.csd,undefined);assert.equal(r.sourceClauses.briefing,undefined);
});
test('amended/conflicting instructions and cancellation cannot produce an inferred controlling date/threshold',async()=>{
 const raw='--- main ---\nClosing date: 27 January 2030.\nMinimum functionality threshold 70%.\n-- 1 of 1 --\n--- addendum-1 ---\nADDENDUM 1\nClosing date: 05 February 2030.\nMinimum functionality threshold 85%.\n-- 1 of 1 --';
 const r=(await analyze(raw)).record;assert.equal(r.closingDate,undefined);assert.equal(r.evaluationCriteria.technicalThresholdPercentage,null);assert.equal(r.complianceReliability.possibleAddendum,true);
 assert.equal(explicitClosingDate(raw).conflict,true);
 const c=(await analyze('NOTICE OF CANCELLATION\nThis tender has been cancelled.\nClosing date: 28 January 2030.\n-- 1 of 1 --')).record;
 assert.equal(c.closingDate,undefined);assert.equal(c.complianceReliability.possibleCancellation,true);
});
test('actual PDF parser detects a blank page; coverage cannot claim the full pack is verified',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'tender-regression-'));
 try{const manifest=JSON.parse(readFileSync(createSyntheticCorpus(dir),'utf8'));const pack=manifest.packs.find((x:any)=>x.id==='SYN-BLANK-05');const bytes=readFileSync(join(dir,pack.documents[0].path));
 const parsed=await readDocumentText(bytes,{allowOcr:false});assert.equal(parsed.ok,true);assert.equal(parsed.pageCount,3);assert.ok(parsed.parsed?.pageCoverage?.missingOrBlankPages.includes(2));
 const r=(await analyze(parsed.text!)).record;assert.equal(r.complianceReliability.coverage.blankOrMissingPages,1);assert.equal(r.complianceReliability.coverage.packCompleteness,'unverified');assert.equal(r.complianceReliability.requiresManualReview,true);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('unmarked pasted text cannot invent page numbers or confirm scalar functionality threshold',()=>{
 const r=analyseComplianceReliability('A minimum functionality threshold of 75% is required.');assert.equal(r.technicalThresholdPercentage,null);assert.equal(r.requirements[0]?.citation,'page-unavailable');assert.equal(r.coverage.status,'partial-or-page-unknown');
});
test('fully on-file synthetic profile with unverified specific documents is never green and inaccessible PIN is not met',()=>{
 const tender={title:'Synthetic',referenceNumber:'SYN',closingDate:'2030-01-27',province:'Western Cape',extractedComplianceChecklist:{csdRequired:true,sarsPinRequired:true,bbbeeRequired:true,coidaRequired:true,additionalDocuments:['Signed sample certificate']}};
 const good=rankTenderAgainstProfile(tender,profile,new Date('2030-01-01'))!;assert.equal(good.verdict,'close');assert.equal(good.manualReview,true);assert.equal(good.gaps.length,0);assert.ok(good.review.some(x=>x.includes('Tender-specific returnables')));assert.ok(good.met.some(x=>x.includes('CSD')));
 const blocked=rankTenderAgainstProfile(tender,{...profile,taxComplianceStatusPin:'',taxComplianceStatusPinUnavailable:true},new Date('2030-01-01'))!;assert.ok(!blocked.met.some(x=>x.includes('SARS')));assert.ok(blocked.review.some(x=>x.includes('cannot currently be read')));
});
test('explicit synthetic manual verification is a positive control; empty evidence, legacy or missing specific returnables remain blocked',()=>{
 const req=seedRequirementsForTender({tenderRef:'SYN',rawText:'Bidders must provide a CSD report and SARS TCS PIN. Bidders must submit a signed safety certificate with the bid.'});
 assert.ok(req.some(r=>r.label.includes('safety certificate')));assert.ok(req.some(r=>r.id==='req-pack-review'));
 const app={id:'a',tenantId:'synthetic',tenderRef:'SYN',title:'Synthetic',state:'draft' as const,requirements:req,createdAt:new Date(),updatedAt:new Date()};
 assert.equal(evaluateReadiness(app).ready,false);
 assert.equal(evaluateReadiness({...app,requirements:req.map(r=>({...r,status:'satisfied' as const}))}).ready,false);
 const reviewed={...app,requirements:req.map(r=>({...r,status:'satisfied' as const,evidenceNote:'Synthetic document manually reviewed'}))};
 assert.equal(evaluateReadiness(reviewed).ready,true);
 const missingSpecific={...reviewed,requirements:reviewed.requirements.map(r=>r.label.includes('safety certificate')?{...r,status:'needs_review' as const}:r)};
 assert.equal(evaluateReadiness(missingSpecific).ready,false);
 const legacy={...reviewed,state:'ready' as const,requirements:reviewed.requirements.filter(r=>r.id!=='req-pack-review')};
 assert.equal(applicationWithPackReview(legacy).state,'draft');assert.equal(evaluateReadiness(legacy).ready,false);
});
test('mandatory section children retain their source context; unrelated sections and specific-goal percentages do not inherit obligations',()=>{
 const raw='--- sample ---\nMandatory returnable documents:\n1. Signed SBD 4\n2. Certified company registration certificate\n3. Valid public liability insurance\nScope of work\nDesignated groups 30%\n-- 1 of 1 --';
 const r=analyseComplianceReliability(raw);
 for(const key of ['sbd4','cipc','insurance'])assert.ok(r.requirements.some(x=>x.key===key&&x.effect==='mandatory'&&x.contextQuote==='Mandatory returnable documents:'),key);
 assert.ok(!r.requirements.some(x=>x.key==='subcontracting'));
});
test('multiple technical stages are retained without inferring one scalar; explicit absence and non-disqualifying proof distinguished',()=>{
 const r=analyseComplianceReliability('Stage 1 minimum functionality score 65%.\nStage 2 minimum technical score 85%.\nB-BBEE proof for specific goals will not lead to disqualification; no preference points awarded.\n-- 1 of 1 --');
 assert.equal(r.technicalThresholdPercentage,null);
 assert.equal(r.technicalThresholdStatus,'multiple_or_ambiguous');
 assert.equal(r.requirements.filter(x=>x.effect==='technical_threshold').length,2);
 assert.ok(r.requirements.some(x=>x.key==='bbbee'&&x.effect==='preference_points'));
 assert.equal(analyseComplianceReliability('Functionality evaluation is not applicable.\n-- 1 of 1 --').technicalThresholdStatus,'not_applicable');
});
test('late mandatory clauses retained despite hundreds of repeated unclear mentions and coverage counts reported',()=>{
 const r=analyseComplianceReliability('--- sample ---\n'+Array.from({length:600},(_,i)=>'CSD background mention '+i+'.').join('\n')+'\n-- 1 of 2 --\nBidders must submit a signed safety certificate with the bid.\n-- 2 of 2 --');
 assert.ok(r.requirements.some(x=>x.key==='safety'&&x.effect==='mandatory'&&x.page===2));
 assert.equal(r.coverage.documentCoverage?.[0].omittedCount,0);
});
