// Synthetic, non-bidder fixtures; all labels were authored before candidate changes.
// Tiny text PDFs exercise the same parser as a real portal file, without network or OCR.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
function pdf(pages: string[][]): Buffer {
  const q = (s: string) => s.replace(/[\\()]/g, '\\$&');
  const n = pages.length;
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids ['+pages.map((_,i)=>String(4+2*i)+' 0 R').join(' ')+'] /Count '+n+' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let i=0;i<n;i++) {
    const stream = 'BT /F1 9 Tf 36 790 Td 12 TL\n'+pages[i].map((line,j)=>(j?'T* ':'')+'('+q(line)+') Tj').join('\n')+'\nET';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(5+2*i)+' 0 R >>');
    objects.push('<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'\nendstream');
  }
  let s='%PDF-1.4\n', offsets=[0];
  for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(s));s+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n'}
  const xref=Buffer.byteLength(s);s+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(s);
}
const base=(id:string)=>['SYNTHETIC BENCHMARK - NOT AN ACTUAL TENDER','Tender reference: '+id,'Provision of synthetic maintenance services.','Closing date: 27 January 2030.'];
const label=(id:string,page:number,shortEvidence:string,requirement:string,effect:string,documentId='main',condition?:string)=>({id,documentId,page,section:'Synthetic tender instruction',shortEvidence,requirement,effect,condition:condition||null,reviewStatus:'synthetic_authored'});
export function createSyntheticCorpus(dir:string) {
  mkdirSync(dir,{recursive:true});
  const cases=[
   {id:'SYN-LATE-01',documents:[{id:'main',pages:[base('SYN-LATE-01'),...Array.from({length:5},(_,i)=>Array.from({length:44},(_,j)=>'Background service description '+i+' '+j+'; generic public procurement definitions and notes.')),['Bidders must submit a signed site-specific methodology with the bid. Failure will result in disqualification.','A minimum functionality score of 82% is required to proceed to price evaluation.']]}],requirements:[label('late-method',7,'Bidders must submit a signed site-specific methodology with the bid.','Signed site-specific methodology','mandatory'),label('late-threshold',7,'A minimum functionality score of 82% is required to proceed to price evaluation.','Minimum functionality score 82%','technical_threshold')],risk:'late critical page'},
   {id:'SYN-MENTION-02',documents:[{id:'main',pages:[base('SYN-MENTION-02').concat(['CSD means Central Supplier Database.','A site briefing is not compulsory.','B-BBEE proof may be submitted to claim preference points.','A SARS TCS PIN is not required at submission.','Bidders must provide a signed declaration of interest (SBD 4); non-submission will disqualify the bid.'])]}],requirements:[label('optional-briefing',1,'A site briefing is not compulsory.','Briefing not compulsory','optional'),label('pref',1,'B-BBEE proof may be submitted to claim preference points.','B-BBEE proof for preference','preference_points'),label('not-tax',1,'A SARS TCS PIN is not required at submission.','SARS TCS PIN not required at submission','optional'),label('sbd',1,'Bidders must provide a signed declaration of interest (SBD 4);','Signed SBD 4 declaration','mandatory')],risk:'keyword mention, negation and points'},
   {id:'SYN-ALT-03',documents:[{id:'main',pages:[base('SYN-ALT-03').concat(['If bidding as a joint venture, submit a signed JV agreement.','Tenderers must hold CIDB 7CE or 6CE PE if eligible under the stated conditions.','Either a bank letter or other acceptable proof may be provided.','A preference points system of 80/20 or 90/10 may apply.'])]}],requirements:[label('jv',1,'If bidding as a joint venture, submit a signed JV agreement.','JV agreement if JV','conditional','main','joint venture'),label('cidb',1,'Tenderers must hold CIDB 7CE or 6CE PE if eligible under the stated conditions.','CIDB conditional alternatives','conditional','main','PE eligibility'),label('bank',1,'Either a bank letter or other acceptable proof may be provided.','Ambiguous acceptable alternatives','unclear')],risk:'conditional and alternative wording'},
   {id:'SYN-ADD-04',documents:[{id:'main',pages:[base('SYN-ADD-04').concat(['Bidders must attend a compulsory briefing.','A minimum functionality score of 70% is required.'])]},{id:'addendum-1',pages:[['ADDENDUM 1 - SYN-ADD-04','The compulsory briefing requirement is withdrawn.','The previous functionality threshold of 70% is replaced by a minimum functionality score of 85%.','Closing date: 05 February 2030.']]}],requirements:[label('removed-brief',1,'The compulsory briefing requirement is withdrawn.','Briefing withdrawal','optional','addendum-1'),label('replacement',1,'The previous functionality threshold of 70% is replaced by a minimum functionality score of 85%.','Revised threshold, verify supersession','unclear','addendum-1')],expectedClosingDate:'2030-02-05',risk:'unresolved addendum precedence'},
   {id:'SYN-BLANK-05',documents:[{id:'main',pages:[base('SYN-BLANK-05').concat(['Bidders must submit a signed SBD 4.']),[],['All bidders must submit a completed safety plan. Failure to submit will disqualify the bid.']]}],requirements:[label('visible-sbd',1,'Bidders must submit a signed SBD 4.','Signed SBD 4','mandatory'),label('visible-safety',3,'All bidders must submit a completed safety plan.','Completed safety plan','mandatory')],risk:'unreadable page in partially readable PDF'},
   {id:'SYN-CLEAN-06',documents:[{id:'main',pages:[base('SYN-CLEAN-06').concat(['The CSD registration number must be provided with the bid.','A valid SARS Tax Compliance Status PIN must be supplied with the bid.','A signed SBD 4 must accompany the bid.'])]}],requirements:[label('clean-csd',1,'The CSD registration number must be provided with the bid.','CSD number','mandatory'),label('clean-sars',1,'A valid SARS Tax Compliance Status PIN must be supplied with the bid.','Tax PIN','mandatory'),label('clean-sbd',1,'A signed SBD 4 must accompany the bid.','Signed SBD 4','mandatory')],risk:'positive extraction control, no bidder evidence supplied'}
  ];
  const packs=cases.map(c=>({...c,ref:c.id,issuer:'Synthetic issuer',sector:'synthetic',closedAt:'2030-01-27',packStatus:'synthetic_complete',documents:c.documents.map(d=>{
   const path=c.id+'-'+d.id+'.pdf',bytes=pdf(d.pages);writeFileSync(join(dir,path),bytes);return {id:d.id,path,pageCount:d.pages.length,sha256:createHash('sha256').update(bytes).digest('hex')}
  })}));
  const out=join(dir,'manifest.json');writeFileSync(out,JSON.stringify({packs},null,2));return out;
}
