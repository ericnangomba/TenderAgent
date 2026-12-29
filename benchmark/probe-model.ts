// Probe the real local-runner branch with a network-free fixture response.
import { resolve } from 'node:path';import { pathToFileURL } from 'node:url';
delete process.env.SENTRY_DSN;delete process.env.GEMINI_API_KEY;
const root=resolve(process.argv[2]||process.cwd());
const engine=await import(pathToFileURL(resolve(root,'src/lib/agents/mastraEngine.ts')).href);
const late='Bidders must submit the signed late-stage safety certificate with the bid.';
const raw='Tender reference SYN-PROBE\nProvision of synthetic services.\n-- 1 of 2 --\n'+('Generic specification and narrative background.\n'.repeat(300))+late+'\n-- 2 of 2 --';
let prompt='',calls=0;
globalThis.fetch=async (url,init)=>{calls++;if(!String(url).startsWith('http://localhost:11434/'))throw Error('unexpected network request');prompt=JSON.parse(String(init?.body)).messages[1].content;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({title:'Synthetic fixture model',referenceNumber:'SYN-PROBE',checklist:{csd:false,sars:false,bbbee:false,coida:false,additionalDocuments:[]},technicalThreshold:null})}}]}),{headers:{'Content-Type':'application/json'}})};
const r=await engine.executeRfpPipeline({rawText:raw,referenceId:'SYN-PROBE',llmConfig:engine.resolveServerLlmConfig('llama-3.1-8b-instruct'),allowCloudLlm:false});
const result={rawCharacters:raw.length,lateClauseOffset:raw.indexOf(late),modelCallsIntercepted:calls,modelPromptContainsLateClause:prompt.includes(late),actualModelContextChars:prompt.split('Document Text:\n').at(-1)?.length,outputThreshold:r.record.evaluationCriteria.technicalThresholdPercentage,legacyReturnables:r.record.extractedComplianceChecklist.additionalDocuments,lateRuleFound:!!r.record.complianceReliability?.requirements?.some((x:any)=>x.quote.includes(late)&&x.effect==='mandatory')};
console.log(JSON.stringify(result,null,2));
