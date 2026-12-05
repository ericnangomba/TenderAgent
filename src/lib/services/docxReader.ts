/**
 * Plain-text reader for .docx (Word) files with no extra dependency.
 * A .docx is a zip: word/document.xml holds the text. The zip reader is bounded
 * (entry size cap, no nested archives) so a hostile file cannot blow memory.
 */
import zlib from 'node:zlib';

const MAX_XML_BYTES = 30 * 1024 * 1024;

export function isZip(buf: Uint8Array): boolean {
  return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

/** Old binary Word/Excel files (OLE2), not readable here. */
export function isOle(buf: Uint8Array): boolean {
  return buf.length > 8 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
}

function readZipEntry(buf: Buffer, wanted: string): Buffer | null {
  const min = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    if (name === wanted) {
      if (usize > MAX_XML_BYTES) return null;
      if (off + 30 > buf.length) return null;
      const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
      const raw = buf.subarray(start, start + csize);
      if (method === 0) return raw;
      if (method === 8) {
        try { return zlib.inflateRawSync(raw, { maxOutputLength: MAX_XML_BYTES }); } catch { return null; }
      }
      return null;
    }
    p += 46 + nlen + elen + clen;
  }
  return null;
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') {
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
  }
  return ENT[e.toLowerCase()] ?? m;
});

export interface DocxResult { ok: boolean; text: string; error?: string }

export function readDocx(data: Uint8Array): DocxResult {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const xmlBuf = isZip(buf) ? readZipEntry(buf, 'word/document.xml') : null;
  if (!xmlBuf) return { ok: false, text: '', error: 'not a readable Word (.docx) file' };
  const xml = xmlBuf.toString('utf8');
  const lines: string[] = [];
  for (const para of xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    let line = '';
    for (const tok of para[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<\/w:tc>/g)) {
      if (tok[0] === '</w:tc>') line += '\t';
      else if (tok[0].startsWith('<w:tab')) line += '\t';
      else if (tok[0].startsWith('<w:br')) line += '\n';
      else line += decode(tok[1]);
    }
    lines.push(line.replace(/[ \t]+$/g, ''));
  }
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { ok: true, text };
}
