import React from 'react';
import { buildZip } from '../lib/utils/zipStore';
import { filingIndexText, usbZipItems, crossCheckItems, usbFolderName, type TenderPack } from '../lib/utils/tenderPack';

/** What to hand in: statutory documents, technical proposal, forms, how to file. Built from the tender text, with the source line for each. */
export default function SubmissionPack({ pack, dark }: { pack: TenderPack; dark: boolean }) {
  const card = `rounded-lg border p-4 ${dark ? 'bg-slate-950/70 border-slate-800' : 'bg-white border-slate-200'}`;
  const h = `font-semibold text-sm ${dark ? 'text-white' : 'text-slate-900'}`;
  const sub = `text-[11px] ${dark ? 'text-slate-400' : 'text-slate-500'}`;
  const txt = `text-xs ${dark ? 'text-slate-300' : 'text-slate-700'}`;
  const statutory = pack.documents.filter(d => d.group === 'statutory');
  const technicalDocs = pack.documents.filter(d => d.group === 'technical');
  const other = pack.documents.filter(d => d.group === 'other');
  const t = pack.technical;
  const hasTech = t.criteria.length > 0 || t.requirements.length > 0 || t.contents.length > 0 || technicalDocs.length > 0;

  return (
    <div className="space-y-4 mb-6" data-testid="submission-pack"><p className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900 p-3 text-xs">Draft filing candidates: keyword matches and example actions do not prove that an item is mandatory. Use the source evidence and requirement effects below, the full official pack and controlling addenda to confirm every item. Do not submit this draft unchanged.</p>
      {pack.thin && (
        <div role="status" className="rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
          This looks like a cover page, advert or blank form, not the full tender. Upload the complete tender document to get the full list of what to return.
        </div>
      )}
      {pack.summary.length > 0 && !pack.thin && (
        <div className={card}>
          <h4 className={h}>Draft filing candidates</h4>
          <ul className={`mt-1.5 list-disc pl-5 ${txt}`}>{pack.summary.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </div>
      )}

      {statutory.length > 0 && (
        <div className={card} data-testid="pack-statutory">
          <h4 className={h}>Statutory document candidates</h4>
          <p className={sub}>The official papers that prove who you are and that you are in good standing.</p>
          <div className="mt-2 space-y-2">
            {statutory.map(d => (
              <div key={d.name} className={`rounded border p-2.5 ${dark ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                <div className={`text-xs font-medium ${dark ? 'text-slate-100' : 'text-slate-900'}`}>{d.name}</div>
                <div className={`${txt} mt-0.5`}>{d.what}</div>
                <div className="text-[11px] mt-0.5 text-emerald-700 dark:text-emerald-400">If required: {d.action}</div>
                <div className="text-[10px] mt-0.5 text-slate-500 italic break-words">From the tender: "{d.source}"</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {hasTech && (
        <div className={card} data-testid="pack-technical">
          <h4 className={h}>Technical proposal</h4>
          {t.threshold && <p className={`${txt} mt-1`}>Minimum score to stay in the evaluation: <strong>{t.threshold}</strong>.</p>}
          {t.criteria.length > 0 && (
            <div className="mt-2">
              <div className={sub}>How it is scored</div>
              <ul className={`list-disc pl-5 ${txt}`}>{t.criteria.map(c => <li key={c.name}>{c.name}: {c.points} points</li>)}</ul>
            </div>
          )}
          {technicalDocs.length > 0 && (
            <div className="mt-2">
              <div className={sub}>What to put in it</div>
              <ul className={`list-disc pl-5 ${txt}`}>{technicalDocs.map(d => <li key={d.name}><strong>{d.name}.</strong> {d.what}</li>)}</ul>
            </div>
          )}
          {t.requirements.length > 0 && (
            <div className="mt-2">
              <div className={sub}>Wording from the tender</div>
              <ul className={`list-disc pl-5 ${txt}`}>{t.requirements.map((r, i) => <li key={i} className="italic break-words">"{r.text}"</li>)}</ul>
            </div>
          )}
          {t.contents.length > 0 && (
            <div className="mt-2">
              <div className={sub}>Suggested table of contents for your technical proposal</div>
              <ol className={`${txt} mt-0.5 space-y-0.5`}>{t.contents.map((c, i) => <li key={i}>{c}</li>)}</ol>
            </div>
          )}
        </div>
      )}

      {pack.forms.length > 0 && (
        <div className={card} data-testid="pack-forms">
          <h4 className={h}>Forms mentioned — confirm applicability ({pack.forms.length})</h4>
          <div className="mt-2 overflow-x-auto">
            <table className={`w-full ${txt}`}>
              <thead><tr className="text-left text-[10px] uppercase text-slate-500"><th className="pr-3 py-1">Form</th><th className="pr-3">What it is</th><th>What to do</th></tr></thead>
              <tbody>
                {pack.forms.map(f => (
                  <tr key={f.code} className="border-t border-slate-200/60 dark:border-slate-800 align-top">
                    <td className="pr-3 py-1 font-semibold whitespace-nowrap">{f.code}</td>
                    <td className="pr-3 py-1">{f.title}</td>
                    <td className="py-1">If required: {f.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {other.length > 0 && (
        <div className={card}>
          <h4 className={h}>Other documents</h4>
          <ul className={`mt-1 list-disc pl-5 ${txt}`}>{other.map(d => <li key={d.name}><strong>{d.name}.</strong> {d.what} <em className="text-slate-500">{d.action}.</em></li>)}</ul>
        </div>
      )}

      {pack.howToSubmit.length > 0 && (
        <div className={card}>
          <h4 className={h}>Candidate submission instructions — verify controlling version</h4>
          <ul className={`mt-1 list-disc pl-5 ${txt}`}>{pack.howToSubmit.map((s, i) => <li key={i} className="break-words">{s}</li>)}</ul>
        </div>
      )}

      {pack.filingToc.length > 0 && (
        <div className={card} data-testid="pack-filing-order">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className={h}>Table of contents for filing</h4>
              <p className={sub}>{pack.tenderIndex.length ? "Follows the tender's own index, plus the statutory documents." : 'Suggested order, built from what this document asks for.'} One list for the physical file and the USB.</p>
            </div>
            <button type="button" data-testid="download-filing-index" className="shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => {
                const blob = new Blob([filingIndexText(pack)], { type: 'text/plain;charset=utf-8' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = `Filing_Index_${(pack.reference || 'tender').replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 1000);
              }}>Download filing index</button>
            <button type="button" data-testid="download-usb-zip" className="shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-emerald-600 text-emerald-700 hover:bg-emerald-50"
              onClick={() => {
                const blob = new Blob([buildZip(usbZipItems(pack)) as BlobPart], { type: 'application/zip' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = `${usbFolderName(pack)}.zip`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 1000);
              }}>Download USB folders (.zip)</button>
          </div>
          <ol className={`mt-2 ${txt} space-y-1`}>{pack.filingToc.map(e => (
            <li key={e.no} className="flex gap-2"><span className="font-semibold w-6 shrink-0">{e.no}</span><span><span>{e.title}</span> <span className="block text-[10px] text-slate-500">Physical: Tab {e.no} &middot; USB folder: {e.folder}</span></span></li>
          ))}</ol>
          <div className={`mt-3 rounded border p-2.5 ${dark ? 'bg-slate-900 border-slate-800' : 'bg-slate-50 border-slate-200'}`} data-testid="pack-usb">
            <div className={`text-xs font-semibold ${dark ? 'text-slate-100' : 'text-slate-900'}`}>Physical file and USB copy: same list, same order</div>
            <ul className={`mt-1 list-disc pl-5 ${txt}`}>
              <li>Physical file: a numbered divider per line above, same number and title.</li>
              <li>USB: one folder named <strong>{usbFolderName(pack)}</strong> with one subfolder per line, named exactly as shown (number first), each holding that tab's PDF. The zip above has them ready and empty.</li>
              <li>The USB is used after shortlisting, so it must match the physical file exactly.</li>
            </ul>
            <details className="mt-2">
              <summary className={`cursor-pointer text-xs font-medium ${dark ? 'text-emerald-400' : 'text-emerald-700'}`}>Physical file vs USB cross-check ({crossCheckItems(pack).length} checks)</summary>
              <ul className={`mt-1 ${txt} space-y-1`}>{crossCheckItems(pack).map((c, i) => <li key={i} className="flex gap-1.5"><span aria-hidden>&#9744;</span><span>{c}</span></li>)}</ul>
            </details>
          </div>
        </div>
      )}
      <p className={sub}>Read from the document text. The tender's own returnables list and instructions govern. Check each item against the original.</p>
    </div>
  );
}
