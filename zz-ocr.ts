import fs from 'fs';
import { ocrPdf, ocrAvailable } from './src/lib/server/ocr';
console.log('available', ocrAvailable());
const f = fs.readdirSync('/tmp/w/scan').map(n => '/tmp/w/scan/' + n);
const target = f.find(x => fs.statSync(x).size === 3001428)!;
const t0 = Date.now();
const r = await ocrPdf(fs.readFileSync(target));
console.log((Date.now() - t0) / 1000 + 's', r.pagesRead, r.totalPages, r.text.length);
console.log(r.text.slice(0, 900));
