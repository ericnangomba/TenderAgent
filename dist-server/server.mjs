var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/lib/server/fieldCrypto.ts
import { createHash, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
function deriveKey(raw2) {
  return createHash("sha256").update(raw2, "utf8").digest();
}
function fieldEncryptionEnabled(key) {
  return Boolean(key && key.trim().length > 0);
}
function encryptField(key, value) {
  if (typeof value !== "string" || value === "" || value.startsWith(PREFIX) || !fieldEncryptionEnabled(key)) {
    return value;
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(key), iv);
  const ct = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + [iv.toString("base64"), tag.toString("base64"), ct.toString("base64")].join(":");
}
function isEncryptedValue(value) {
  return typeof value === "string" && value.startsWith(PREFIX);
}
function decryptField(key, value) {
  if (!isEncryptedValue(value)) {
    return value;
  }
  if (!fieldEncryptionEnabled(key)) {
    return "";
  }
  try {
    const [ivB64, tagB64, ctB64] = value.slice(PREFIX.length).split(":");
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(key), Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}
function encryptProfileFields(key, profile) {
  if (!fieldEncryptionEnabled(key) || !profile) return profile;
  const out = { ...profile };
  for (const f of SENSITIVE_FIELDS) out[f] = encryptField(key, out[f]);
  return out;
}
function decryptProfileFields(key, profile) {
  if (!profile) return profile;
  const out = { ...profile };
  for (const f of SENSITIVE_FIELDS) out[f] = decryptField(key, out[f]);
  return out;
}
function profileForClient(key, stored) {
  const view = decryptProfileFields(key, stored);
  view.taxComplianceStatusPinUnavailable = isEncryptedValue(stored.taxComplianceStatusPin) && view.taxComplianceStatusPin === "";
  return view;
}
function prepareProfileSave(key, stored, input) {
  const decoded = decryptProfileFields(key, stored);
  const unreadable = isEncryptedValue(stored.taxComplianceStatusPin) && decoded.taxComplianceStatusPin === "";
  const merged = { ...decoded, ...input };
  delete merged.taxComplianceStatusPinUnavailable;
  const incoming = input.taxComplianceStatusPin;
  if (isEncryptedValue(incoming)) throw new Error("Enter a new PIN, not an encrypted value.");
  if (unreadable) {
    if (typeof incoming !== "string" || incoming.trim() === "") {
      merged.taxComplianceStatusPin = stored.taxComplianceStatusPin;
    } else if (!fieldEncryptionEnabled(key)) {
      throw new Error("PIN protection key is unavailable. Your saved PIN was not changed. Contact the operator before replacing it.");
    }
  }
  return encryptProfileFields(key, merged);
}
var PREFIX, SENSITIVE_FIELDS;
var init_fieldCrypto = __esm({
  "src/lib/server/fieldCrypto.ts"() {
    PREFIX = "enc:v1:";
    SENSITIVE_FIELDS = ["taxComplianceStatusPin"];
  }
});

// src/lib/server/totp.ts
import { createHmac, randomBytes as randomBytes3, timingSafeEqual as timingSafeEqual2 } from "node:crypto";
function generateTotpSecret() {
  return base32Encode(randomBytes3(20));
}
function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = value << 8 | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHABET[value >>> bits - 5 & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32_ALPHABET[value << 5 - bits & 31];
  return out;
}
function base32Decode(s) {
  const clean3 = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean3) {
    value = value << 5 | B32_ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push(value >>> bits - 8 & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totpCode(secretB32, atMs, stepSeconds = 30, digits = 6) {
  const key = base32Decode(secretB32);
  const counter = Math.floor(atMs / 1e3 / stepSeconds);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(msg).digest();
  const offset = h[h.length - 1] & 15;
  const code = (h[offset] & 127) << 24 | h[offset + 1] << 16 | h[offset + 2] << 8 | h[offset + 3];
  return (code % 10 ** digits).toString().padStart(digits, "0");
}
function verifyTotp(secretB32, code, atMs, window2 = 1) {
  if (!/^\d{6}$/.test(code)) return false;
  for (let w = -window2; w <= window2; w++) {
    const expected = totpCode(secretB32, atMs + w * 3e4);
    if (timingSafeEqual2(Buffer.from(expected), Buffer.from(code))) return true;
  }
  return false;
}
function otpauthUri(secretB32, email, issuer = "TenderAgent") {
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
var B32_ALPHABET;
var init_totp = __esm({
  "src/lib/server/totp.ts"() {
    B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  }
});

// src/lib/server/mfa.ts
var mfa_exports = {};
__export(mfa_exports, {
  confirmEnrollment: () => confirmEnrollment,
  generateRecoveryCodes: () => generateRecoveryCodes,
  hashRecoveryCode: () => hashRecoveryCode,
  mfaStatus: () => mfaStatus,
  startEnrollment: () => startEnrollment,
  verifySecondFactor: () => verifySecondFactor
});
import { createHash as createHash3, randomBytes as randomBytes4 } from "node:crypto";
function hashRecoveryCode(code) {
  return createHash3("sha256").update(code.trim().toLowerCase()).digest("hex");
}
function generateRecoveryCodes(count = 8) {
  return Array.from({ length: count }, () => {
    const raw2 = randomBytes4(7).toString("base64url").replace(/[-_]/g, "x").slice(0, 10).toLowerCase();
    return `${raw2.slice(0, 5)}-${raw2.slice(5)}`;
  });
}
function decryptSecret(configKey, secretEnc) {
  const v = decryptField(configKey, secretEnc);
  return typeof v === "string" ? v : "";
}
async function startEnrollment(repos, configKey, userId, tenantId, email) {
  if (!fieldEncryptionEnabled(configKey)) {
    throw new Error("mfa_unavailable: field encryption key not configured");
  }
  const secret = generateTotpSecret();
  const secretEnc = String(encryptField(configKey, secret));
  const now = /* @__PURE__ */ new Date();
  const rec = {
    userId,
    tenantId,
    secretEnc,
    enabled: false,
    recoveryHashes: [],
    lastTotpCounter: -1,
    enrolledAt: null,
    updatedAt: now
  };
  await repos.mfa.put(rec);
  return {
    otpauthUri: otpauthUri(secret, email),
    manualKey: secret,
    encryption: fieldEncryptionEnabled(configKey) ? "on" : "off"
  };
}
async function confirmEnrollment(repos, configKey, userId, code, atMs = Date.now()) {
  const rec = await repos.mfa.get(userId);
  if (!rec) return null;
  const secret = decryptSecret(configKey, rec.secretEnc);
  if (!secret || !verifyTotp(secret, code, atMs)) return null;
  const recoveryCodes = generateRecoveryCodes();
  const now = /* @__PURE__ */ new Date();
  await repos.mfa.put({
    ...rec,
    enabled: true,
    recoveryHashes: recoveryCodes.map(hashRecoveryCode),
    enrolledAt: now,
    updatedAt: now
  });
  return { recoveryCodes };
}
async function verifySecondFactor(repos, configKey, userId, code, atMs = Date.now()) {
  const rec = await repos.mfa.get(userId);
  if (!rec || !rec.enabled) return { ok: false, via: null };
  const secret = decryptSecret(configKey, rec.secretEnc);
  if (secret) {
    for (let w = -1; w <= 1; w++) {
      const counter = Math.floor(atMs / 1e3 / 30) + w;
      if (counter <= rec.lastTotpCounter) continue;
      const expected = totpCode(secret, counter * 3e4);
      if (expected === code && await repos.mfa.stampTotpCounter(userId, counter)) {
        return { ok: true, via: "totp" };
      }
    }
  }
  const h = hashRecoveryCode(code);
  if (rec.recoveryHashes.includes(h) && await repos.mfa.consumeRecoveryCode(userId, h)) {
    const after = await repos.mfa.get(userId);
    return { ok: true, via: "recovery", recoveryCodesLeft: after?.recoveryHashes.length ?? 0 };
  }
  return { ok: false, via: null };
}
async function mfaStatus(repos, userId) {
  const rec = await repos.mfa.get(userId);
  return { enrolled: Boolean(rec?.enabled), recoveryCodesLeft: rec?.recoveryHashes.length ?? 0 };
}
var init_mfa = __esm({
  "src/lib/server/mfa.ts"() {
    init_fieldCrypto();
    init_totp();
  }
});

// src/lib/utils/privacyCopy.ts
var DOCUMENT_REDACTION_NOTICE = "Tender-text redaction matches 13-16 digit ID/card-like runs, email addresses, SA phone numbers in contiguous, spaced or +27 forms, and VAT-like numbers. Dash-separated local phones, names, physical addresses and other personal details can still pass through. This is not a guarantee that a document is safe to share with cloud AI.";

// server.ts
import express2 from "express";
import { createServer as createViteServer } from "vite";
import fs2 from "fs";
import path2 from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

// src/lib/utils/complianceReliability.ts
var normalize = (s) => s.replace(/\s+/g, " ").trim();
function splitTenderPages(text) {
  const pages = [];
  let lines2 = [], documentId;
  const flushUnmarked = () => {
    if (lines2.some((x) => x.trim())) pages.push({ text: lines2.join("\n").trim(), documentId });
    lines2 = [];
  };
  for (const line of (text || "").split(/\r?\n/)) {
    const doc = /^\s*---\s+(.{1,160}?)\s+---\s*$/.exec(line);
    if (doc) {
      flushUnmarked();
      documentId = doc[1];
      continue;
    }
    const marker = /^\s*--\s*(\d+)\s+of\s+(\d+)\s*--\s*$/.exec(line);
    if (marker) {
      const page2 = Number(marker[1]), total = Number(marker[2]);
      pages.push({ text: lines2.join("\n").trim(), ...page2 > 0 && total >= page2 && total <= 1e4 ? { page: page2, total } : {}, documentId });
      lines2 = [];
      continue;
    }
    lines2.push(line);
  }
  flushUnmarked();
  return pages;
}
var KNOWN = [
  ["csd", /\bCSD\b|central supplier database|\bMAAA\d+/i],
  ["sars", /\bSARS\b|\bTCS\s*PIN\b|tax compliance status|tax clearance/i],
  ["bbbee", /\bB-?B{2}EE\b|broad[- ]based black economic|sworn affidavit/i],
  ["coida", /\bCOIDA\b|compensation (?:commissioner|fund)|letter of good standing|\bFEM\b/i],
  ["cidb", /\bCIDB\b|contractor grading|construction industry development board/i],
  ["briefing", /\b(?:site\s+)?briefing\b|site meeting|clarification meeting/i],
  ["subcontracting", /sub[- ]?contract(?:ing|ors?)/i],
  ["municipal", /municipal (?:utility|rates|services) accounts?|rates and taxes/i],
  ["bank", /bank (?:letter|details|confirmation|statement)|credit rating/i],
  ["insurance", /\binsurance\b|public liability|indemnity/i],
  ["jv", /joint venture|\bJV agreement\b|consortium agreement/i],
  ["experience", /reference letters?|completion certificates?|proof of (?:similar )?experience|track record/i],
  ["personnel", /\bCVs?\b|curricul[au]m vitae|qualifications?|key personnel/i],
  ["methodology", /methodology|technical proposal|work programme/i],
  ["safety", /safety (?:plan|file|certificate)|\bOHS\b|health and safety/i],
  ["cipc", /\bCIPC\b|company registration (?:certificate|documents)/i],
  ["identity", /identity documents|certified (?:copies? of )?(?:ID|identity)/i],
  ["validity", /\b(?:bid|tender|offer) validity\b|\b(?:bid|tender|offer)\b.{0,80}\bremain valid\b/i]
];
var DIRECTIVE = /\b(?:must|shall|required|mandatory|compulsory|non[- ]submission|failure to|disqualif\w*|not be considered|not be accepted)\b/i;
var ACTION = /\b(?:submit|attach|provide|supply|include|complete|sign|return|hold|accompany|attend|deliver|present|demonstrate)\b/i;
var BID = /\b(?:bidders?|tenderers?|bids?|tenders?|submission|returnables?|at closing|with the offer)\b/i;
var NEGATED = /\b(?:not\s+(?:be\s+)?(?:required|compulsory|mandatory|necessary|applicable)|no\s+(?:requirement|need)\s+(?:to|for)|(?:requirement|condition)\s+(?:is|has been)\s+(?:withdrawn|removed)|(?:optional|voluntary))\b/i;
var DEFINITION = /\b(?:means|is defined as|stands for|definition of)\b/i;
var CONDITIONAL = /\b(?:if|where|when|in the case of|as applicable|if applicable|provided that|subject to|only if|where applicable)\b/i;
var ALTERNATIVE = /\b(?:either|or alternatively|or other acceptable|and\/or)\b/i;
var PREFERENCE = /\b(?:preference points?|specific goals?|points? (?:claim|awarded|allocated|for)|claim (?:the )?points?)\b/i;
var THRESHOLD_CONTEXT = /\b(?:functionality|technical (?:evaluation|score|threshold|points|assessment)|quality (?:threshold|score))\b/i;
var MINIMUM = /\b(?:minimum|threshold|at least|to proceed|qualif\w*|pass mark)\b/i;
var DISQUALIFY = /\b(?:will (?:be |result in )?disqualif\w*|shall (?:be |result in )?disqualif\w*|non[- ]submission.{0,35}(?:disqualif|non[- ]responsive)|failure.{0,65}(?:disqualif|non[- ]responsive)|will not be (?:accepted|considered))\b/i;
var ADDENDUM = /(?:^|\n)\s*(?:addendum|corrigendum)\s+(?:no\.?\s*)?\d+\b|\b(?:addendum|corrigendum)\s+(?:hereby|has been|is hereby)\s+(?:issued|amended|withdrawn|revised|superseded)\b/i;
var AMENDED = /\b(?:withdrawn|supersed\w*|replac\w*|revis\w*)\b/i;
var CANCEL = /(?:^|\n)\s*(?:notice of cancellation|cancellation notice|tender cancellation)\b|\b(?:this |the )?(?:tender|bid) (?:has been|is|was) cancelled\b/i;
var POINTSYS = /\b(80\s*\/\s*20|90\s*\/\s*10)\b/;
var MAX_CANDIDATES = 3e3;
var NO_FUNCTIONALITY = /\b(?:functionality|technical evaluation)\b.{0,70}\b(?:not applicable|will not be (?:evaluated|assessed|scored)|not required|not evaluated|does not apply)\b|\bno (?:functionality|technical) evaluation\b/i;
var NO_DISQUALIFICATION = /\b(?:not (?:be |lead to |result in |for )?disqualif\w*|not (?:be |rendered )?non[- ]responsive|not a disqualification)\b/i;
var BLOCK_HEADING = /\b(?:mandatory|compulsory|required|non[- ]responsive|disqualif\w*)\b.{0,100}\b(?:returnables?|documents?|forms?|submission requirements?|criteria)\b|\b(?:returnable documents?|submission requirements?|documents?|forms?)\b.{0,100}\b(?:mandatory|compulsory|required|non[- ]responsive|disqualif\w*)\b/i;
var ROW_START = /^(?:[•●▪–-]\s+|(?:\d+(?:\.\d+)*[.)]?|[a-z][.)]|[ivx]+[.)])\s+|(?:SBD|MBD)\s*\d)/i;
var ROW_STOP = /^(?:page\s+\d|section\s+\d|part\s+[A-Z]|schedule\s+[A-Z]|evaluation criteria|preference points|specific goals|scope of work|terms and conditions|contract data|pricing schedule)\b/i;
function structuredSegments(text) {
  const lines2 = text.split(/\r?\n/).map((x) => x.trim());
  const out = [];
  let context;
  let row = [];
  let rows = 0;
  const flush = () => {
    const quote = normalize(row.join(" "));
    if (quote.length >= 12 && context && quote.length <= 1200) out.push({ quote, context });
    row = [];
  };
  for (let i = 0; i < lines2.length; i++) {
    const line = lines2[i];
    if (!line) {
      flush();
      continue;
    }
    const pair = normalize(line + " " + (lines2[i + 1] || ""));
    if (BLOCK_HEADING.test(line) && line.length < 450 && !NO_DISQUALIFICATION.test(line) && (/[:;]$/.test(line) || !ACTION.test(line) && line.length < 115)) {
      flush();
      context = normalize(line);
      rows = 0;
      continue;
    }
    if (line.length < 160 && lines2[i + 1] && BLOCK_HEADING.test(pair) && !NO_DISQUALIFICATION.test(pair) && /[:.]$/.test(lines2[i + 1])) {
      flush();
      context = pair;
      rows = 0;
      i++;
      continue;
    }
    if (!context) continue;
    if (ROW_STOP.test(line) || rows >= 50 || line.length > 1200 || /^(?:note|instructions?)\s*[:.]/i.test(line)) {
      flush();
      context = void 0;
      continue;
    }
    if (/^(?:item|no\.?|description|document|requirement|yes|no|attached|compliance)\s*(?:\||\s{2,}|$)/i.test(line)) continue;
    if (ROW_START.test(line) || KNOWN.some(([, re]) => re.test(line)) || /^(?:signed|completed|certified|copy|proof|valid|original|completed and signed)\b/i.test(line)) {
      flush();
      row = [line];
      rows++;
      continue;
    }
    if (row.length && row.join(" ").length + line.length <= 1200 && !DIRECTIVE.test(line)) {
      row.push(line);
      continue;
    }
    if (!row.length && line.length >= 15 && !/[.!?]$/.test(line) && !DIRECTIVE.test(line)) {
      row = [line];
      rows++;
      continue;
    }
    flush();
    context = void 0;
  }
  flush();
  return out;
}
function thresholdValue(s) {
  if (!THRESHOLD_CONTEXT.test(s) || !MINIMUM.test(s) || NEGATED.test(s) || AMENDED.test(s)) return null;
  const matches = [...s.matchAll(/\b(\d{1,3}(?:\.\d+)?)\s*(?:%|percent(?:age)?\b)/gi)].map((m) => Number(m[1]));
  const fractions = [...s.matchAll(/\b(\d{1,3}(?:\.\d+)?)\s*(?:points?\s*)?(?:out of|of|\/)\s*(\d{1,3}(?:\.\d+)?)\s*(?:points?|marks?)?\b/gi)].filter((m) => Number(m[2]) > 0).map((m) => 100 * Number(m[1]) / Number(m[2]));
  const numbers = [.../* @__PURE__ */ new Set([...matches, ...fractions])].filter((v) => v >= 0 && v <= 100);
  return numbers.length === 1 ? numbers[0] : null;
}
function segments(text) {
  const lines2 = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const joined = [];
  for (const line of lines2) {
    const prev = joined.at(-1);
    if (prev && !/[.!?;:]$/.test(prev) && /^(?:and |or |with |for |of |the |a |an |as |within |which |to |by |must |shall |is |are |be |will |may |not |at |on )/i.test(line) && prev.length + line.length <= 1e3 && !/^\d+[.)]\s/.test(line)) joined[joined.length - 1] = prev + "\n" + line;
    else joined.push(line);
  }
  return joined.flatMap((s) => s.split(/(?<=[.!?;])\s+(?=[A-Z(\d])/)).map(normalize).filter((s) => s.length >= 10);
}
function keysFor(s) {
  const out = KNOWN.filter(([, re]) => re.test(s)).map(([key]) => key);
  for (const m of s.matchAll(/\b(SBD|MBD)\s*(\d(?:\.\d+)?)\b/gi)) out.push((m[1] + m[2]).toLowerCase().replace(".", ""));
  if (THRESHOLD_CONTEXT.test(s) && (MINIMUM.test(s) || NO_FUNCTIONALITY.test(s))) out.push("functionality");
  if (PREFERENCE.test(s) && POINTSYS.test(s)) out.push("preference-system");
  if (!out.length && DIRECTIVE.test(s) && ACTION.test(s) && (BID.test(s) || DISQUALIFY.test(s))) out.push("submission-clause");
  return [...new Set(out)];
}
function classify(s, key, context) {
  if (key === "functionality" && NO_FUNCTIONALITY.test(s)) return "optional";
  if (NO_DISQUALIFICATION.test(s)) return PREFERENCE.test(s) || /\bpoints?\b/i.test(s) ? "preference_points" : "optional";
  if (NEGATED.test(s) && /\b(?:whereas|however|but)\b/i.test(s) && keysFor(s).length > 1) return "unclear";
  if (DEFINITION.test(s) && !DIRECTIVE.test(s)) return "unclear";
  if (NEGATED.test(s)) return PREFERENCE.test(s) ? "preference_points" : "optional";
  if (key === "functionality") return thresholdValue(s) !== null ? "technical_threshold" : "unclear";
  if (key === "preference-system") return /\b(?:either|or)\b/i.test(s) ? "unclear" : PREFERENCE.test(s) ? "preference_points" : "unclear";
  if (PREFERENCE.test(s) && /\b(?:to claim|for (?:claiming )?(?:preference points?|specific goals?)|not (?:claim|award)|no (?:preference )?points?|points? (?:are |will be )?(?:awarded|allocated)|proof of specific goals?)\b/i.test(s) && !["functionality", "preference-system"].includes(key)) {
    if (DISQUALIFY.test(s)) return "unclear";
    if (key === "bbbee" || /^sbd6|^mbd6/.test(key) || key === "preference-system") return "preference_points";
  }
  if (CONDITIONAL.test(s) && (DIRECTIVE.test(s) || ACTION.test(s))) return "conditional";
  if (ALTERNATIVE.test(s) || /\bor\b/i.test(s) && /acceptable proof|equivalent|alternative/i.test(s)) return "unclear";
  if (context && BLOCK_HEADING.test(context)) return "mandatory";
  if (DIRECTIVE.test(s) && (ACTION.test(s) || BID.test(s) || /\b(?:required|compulsory|mandatory)\b/i.test(s)) || /^(?:[\d.)]+\s*)?(?:submit|attach|complete|provide|return|sign)\b/i.test(s) && BID.test(s)) return "mandatory";
  if (/\bmay\b/i.test(s) && ACTION.test(s)) return "optional";
  return "unclear";
}
function analyseComplianceReliability(text) {
  const pages = splitTenderPages(text);
  const groups = /* @__PURE__ */ new Map();
  for (const p of pages) {
    const k = p.documentId || "(unlabelled document)";
    groups.set(k, [...groups.get(k) || [], p]);
  }
  let expected = 0, absent = 0, readable = 0, unknownPage = false;
  for (const list of groups.values()) {
    const marked = list.filter((p) => p.page !== void 0);
    if (!marked.length || list.some((p) => p.page === void 0)) unknownPage = true;
    const declared = marked.map((p) => p.total || 0);
    const total = Math.max(0, ...declared);
    expected += total;
    if (new Set(declared).size > 1 || new Set(marked.map((p) => p.page)).size !== marked.length) unknownPage = true;
    for (let i = 1; i <= total; i++) {
      const p = marked.find((p2) => p2.page === i);
      if (!p || normalize(p.text).length < 20) absent++;
      else readable++;
    }
  }
  const possibleAddendum = ADDENDUM.test(text) || pages.some((p) => /addend|corrigendum/i.test(p.documentId || ""));
  const possibleCancellation = CANCEL.test(text);
  const unknowns = ["Official pack completeness and addenda history are not independently verified"];
  if (unknownPage || !expected) unknowns.push("Some source text has no reliable page markers");
  if (absent) unknowns.push("Blank, missing or unreadable pages require inspection: " + absent);
  if (possibleAddendum) unknowns.push("Addendum or amended instructions require precedence review before filing");
  if (possibleCancellation) unknowns.push("Possible cancellation: verify current issuer notice before bidding");
  const requirements = [];
  const unclearRows = [];
  const seen = /* @__PURE__ */ new Set();
  const counts = /* @__PURE__ */ new Map();
  let truncated = false;
  for (const p of pages) for (const segment of [...structuredSegments(p.text), ...segments(p.text).map((quote) => ({ quote, context: void 0 }))]) {
    const s = segment.quote, context = segment.context;
    const docKey = p.documentId || "(unlabelled document)";
    const count = counts.get(docKey) || { candidateCount: 0, omittedCount: 0 };
    counts.set(docKey, count);
    const keys = keysFor(s);
    if (context && !keys.length) keys.push("submission-clause");
    for (const key of keys) {
      let effect = s.length > 1200 ? "unclear" : classify(s, key, context);
      if (possibleAddendum && AMENDED.test(s) && effect !== "optional") effect = "unclear";
      const quote = s.length > 1200 ? s.slice(0, 1200) : s;
      const signature = [key, effect, p.documentId, effect === "unclear" ? "" : p.page, quote.toLowerCase()].join("|");
      if (seen.has(signature)) continue;
      seen.add(signature);
      const v = key === "functionality" ? thresholdValue(s) : null;
      const target = effect === "unclear" ? unclearRows : requirements;
      const limit = effect === "unclear" ? 800 : MAX_CANDIDATES;
      count.candidateCount++;
      if (target.length >= limit) {
        truncated = true;
        count.omittedCount++;
        continue;
      }
      target.push({ key, effect, quote, documentId: p.documentId, page: p.page, explicitDisqualification: effect === "mandatory" && (DISQUALIFY.test(s) || Boolean(context && DISQUALIFY.test(context))), ...context ? { contextQuote: context } : {}, ...v !== null ? { detail: v + "%" } : {}, ...effect === "conditional" ? { condition: quote } : {}, citation: p.page !== void 0 ? "page-marked" : "page-unavailable" });
    }
  }
  requirements.push(...unclearRows);
  const thresholdRows = requirements.filter((r) => r.key === "functionality" && r.effect === "technical_threshold");
  const thresholdSet = new Set(thresholdRows.map((r) => r.detail));
  let technicalThresholdPercentage = null;
  if (thresholdSet.size === 1 && !possibleAddendum && thresholdRows.every((r) => r.page !== void 0)) technicalThresholdPercentage = Number([...thresholdSet][0].replace("%", ""));
  if (thresholdSet.size > 1) {
    unknowns.push("Multiple functionality thresholds; verify the controlling stage and score");
  }
  if (possibleAddendum || possibleCancellation) {
    for (const r of thresholdRows) r.effect = "unclear";
  }
  const noFunctionality = requirements.some((r) => r.key === "functionality" && r.effect === "optional" && r.page !== void 0 && NO_FUNCTIONALITY.test(r.quote));
  if (noFunctionality && thresholdRows.length) {
    technicalThresholdPercentage = null;
    unknowns.push("Functionality applicability and score conflict; verify the controlling stage");
  }
  const technicalThresholdStatus = technicalThresholdPercentage !== null ? "confirmed" : noFunctionality && !thresholdRows.length && !possibleAddendum && !possibleCancellation ? "not_applicable" : thresholdRows.length ? "multiple_or_ambiguous" : "not_confirmed";
  if (technicalThresholdPercentage === null && technicalThresholdStatus !== "not_applicable") unknowns.push("No single page-supported technical threshold confirmed");
  if (requirements.some((r) => r.effect === "unclear")) unknowns.push("Unclear mentions, conditions or alternatives require review");
  if (truncated) unknowns.push("Candidate output limit reached; some source clauses omitted");
  if (!requirements.some((r) => r.effect !== "unclear")) unknowns.push("No explicit supported requirement established; absence is not proof");
  return { version: 1, requirements, coverage: { providedCharacters: text.length, markedPages: expected, readableMarkedPages: readable, blankOrMissingPages: absent, documents: groups.size, status: unknownPage || absent || !expected ? "partial-or-page-unknown" : "represented-pages-readable", packCompleteness: "unverified", documentCoverage: [...groups.entries()].map(([documentId, list]) => ({ documentId, markedPages: list.filter((p) => p.page !== void 0).length, readablePages: list.filter((p) => p.page !== void 0 && normalize(p.text).length >= 20).length, ...counts.get(documentId) || { candidateCount: 0, omittedCount: 0 } })) }, unknowns, technicalThresholdPercentage, technicalThresholdStatus, possibleAddendum, possibleCancellation, requiresManualReview: true };
}
function explicitClosingDate(text) {
  const found = /* @__PURE__ */ new Set();
  const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  for (const m of text.matchAll(/\bclosing\s+(?:date(?:\s+and\s+time)?|deadline)\s*[:.\-]?\s*([^\n]{0,90})/gi)) {
    const s = m[1], iso = s.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/), named = s.match(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/i), numeric = s.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})\b/);
    let parts;
    if (iso) parts = [+iso[1], +iso[2] - 1, +iso[3]];
    else if (named) parts = [+named[3], months.indexOf(named[2].toLowerCase()), +named[1]];
    else if (numeric) parts = [+numeric[3], +numeric[2] - 1, +numeric[1]];
    if (!parts) continue;
    const [y, mon, d] = parts;
    const date = new Date(Date.UTC(y, mon, d));
    if (date.getUTCFullYear() === y && date.getUTCMonth() === mon && date.getUTCDate() === d) found.add(date.toISOString().slice(0, 10));
  }
  return { date: found.size === 1 ? [...found][0] : null, conflict: found.size > 1 };
}

// src/lib/utils/cidbGradeText.ts
var TOKEN = String.raw`\b([1-9])\s?(CE|EE|GB|ME|EB|EP|S[A-Q])(?:(?:\s*\/\s*|\s*)PE)?\b`;
function cidbTokens(text) {
  return [...text.matchAll(new RegExp(TOKEN, "gi"))];
}
function canonical(token) {
  return `${token[1]}${token[2].toUpperCase()}${/PE$/i.test(token[0]) ? " PE" : ""}`;
}
function cidbGradingLogic(text, tokens = cidbTokens(text)) {
  if (tokens.length < 2) return "single";
  const between = tokens.slice(1).map((token, i) => {
    const before = tokens[i];
    return text.slice(before.index + before[0].length, token.index);
  });
  if (new Set(tokens.map((token) => token[2].toUpperCase())).size === 1 && between.every((part) => /^[\s()]*or[\s()]+$/i.test(part))) return "any";
  if (tokens.every((token) => !/PE$/i.test(token[0])) && between.every((part) => /^\s+and\s+$/i.test(part))) return "all";
  return "review";
}
function cidbCandidateText(text, tokens = cidbTokens(text)) {
  if (!tokens.length) return void 0;
  const grades = [...new Set(tokens.map(canonical))];
  const logic = cidbGradingLogic(text, tokens);
  return grades.join(logic === "all" ? " and " : logic === "any" ? " or " : "; ");
}
function preserveCidbEvidence(preferred, other) {
  if (!preferred?.trim()) return other?.trim() || void 0;
  if (!other?.trim()) return preferred;
  const a = [...new Set(cidbTokens(preferred).map(canonical))];
  const b = [...new Set(cidbTokens(other).map(canonical))];
  if (!b.length) return preferred;
  if (b.every((token) => a.includes(token))) {
    if (a.length > 1 && a.every((token) => b.includes(token)) && cidbGradingLogic(preferred) !== cidbGradingLogic(other)) return a.join("; ");
    return preferred;
  }
  if (a.every((token) => b.includes(token))) return other;
  return [.../* @__PURE__ */ new Set([...a, ...b])].join("; ");
}

// src/lib/utils/extraRequirements.ts
var norm = (s) => s.replace(/\s+/g, " ").trim();
function detectPointsSystem(text) {
  const flat = norm(text || "");
  const explicit = /* @__PURE__ */ new Set();
  const re = /\(?\b(80\s*\/\s*20|90\s*\/\s*10)\b\)?\s*(?:price\s*\/\s*preference\s+points?\s*|preference\s+points?\s*)?(?:point\s+)?system\s+(?:shall|will|must|is|are)\s+(?:be\s+)?(?:applicable|applied|applies|apply|used)/gi;
  for (const m of flat.matchAll(re)) {
    const before = flat.slice(Math.max(0, m.index - 14), m.index);
    if (/\b(?:or|either|and)\s+(?:the\s+)?\(?$/i.test(before)) continue;
    explicit.add(m[1].replace(/\s+/g, ""));
  }
  if (explicit.size === 1) return { system: Array.from(explicit)[0], basis: "stated" };
  if (explicit.size > 1) return { system: null, basis: null };
  const value = flat.match(/estimated[^.]{0,80}?(not\s+(?:to\s+)?exceed|exceed(?:s)?)\s+R\s?50\s*(?:million|000\s*000)/i);
  if (value) return { system: /^not/i.test(value[1]) ? "80/20" : "90/10", basis: "value" };
  const has8020 = /\b80\s*\/\s*20\b/.test(flat);
  const has9010 = /\b90\s*\/\s*10\b/.test(flat);
  if (has8020 !== has9010) return { system: has8020 ? "80/20" : "90/10", basis: "mention" };
  return { system: null, basis: null };
}
function detectCidbGrade(text) {
  const src = text || "";
  const tokens = cidbTokens(src).filter((token) => {
    const at = token.index;
    return /CIDB|contractor\s+grading|construction\s+industry\s+development/i.test(src.slice(Math.max(0, at - 300), at + 300));
  });
  return cidbCandidateText(src, tokens) ?? null;
}
var PAGE_MARKER = /^\s*--\s*(\d+)\s+of\s+\d+\s*--\s*$/;
var PAGE_ANY = /^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/m;
var MAX_QUOTE = 320;
function sentences(text) {
  let page2 = PAGE_ANY.test(text || "") ? 1 : void 0;
  let buf = "";
  const marks = [];
  for (const line of (text || "").split("\n")) {
    const pm = PAGE_MARKER.exec(line);
    if (pm) {
      page2 = Number(pm[1]) + 1;
      continue;
    }
    const t = line.trim();
    if (!t) continue;
    marks.push({ at: buf.length, page: page2 });
    buf += t + " ";
  }
  const pageAt = (i) => {
    let p;
    for (const m of marks) {
      if (m.at <= i) p = m.page;
      else break;
    }
    return p;
  };
  const out = [];
  let start = 0;
  const split = /(?<=[.;:])\s+(?=[A-Z0-9(\u201c"\u2022\u27a2])/g;
  for (const m of buf.matchAll(split)) {
    const s = buf.slice(start, m.index).trim();
    if (s) out.push({ text: s, page: pageAt(start) });
    start = m.index + m[0].length;
  }
  const last = buf.slice(start).trim();
  if (last) out.push({ text: last, page: pageAt(start) });
  return out;
}
function clip(s, re) {
  const t = norm(s);
  if (t.length <= MAX_QUOTE) return t;
  const at = Math.max(0, t.search(re));
  let a = Math.max(0, at - 100);
  const b = Math.min(t.length, a + MAX_QUOTE);
  a = Math.max(0, b - MAX_QUOTE);
  return `${a > 0 ? "... " : ""}${t.slice(a, b)}${b < t.length ? " ..." : ""}`;
}
function pick(sents, must, prefer, reject) {
  const hits = sents.filter((s) => must.test(s.text) && !(reject && reject.test(s.text)));
  return prefer && hits.find((s) => prefer.test(s.text)) || hits[0];
}
function findExtraRequirements(text) {
  const sents = sentences(text);
  const out = [];
  const mun = pick(sents, /municipal\s+(?:accounts?|rates)/i, /(not older than|non-submission|arrears?|owed|must submit|shall submit)/i, /^(?:\d+\.?\s*)?FORM\s+[\u201c"A-Z]/);
  if (mun) out.push({ key: "municipal", label: "Municipal account declaration or proof", quote: clip(mun.text, /municipal/i), page: mun.page });
  const fn = pick(sents, /functionality/i, /(threshold\s*\d|minimum score for functionality|minimum[^.]{0,40}\d)/i, /\bmeans\b/i) || void 0;
  if (fn) {
    const num = fn.text.match(/minimum[^.]{0,60}?(\d{2,3})\s*(%|points|percent)/i);
    const thr = fn.text.match(/threshold\s*(\d{2,3})\s*%/i);
    const na = /minimum score for functionality\s+not applicable/i.test(fn.text);
    out.push({
      key: "functionality",
      label: "Functionality evaluation",
      detail: thr ? `threshold ${thr[1]}%` : num ? `minimum ${num[1]}${num[2] === "%" ? "%" : " points"}` : na ? "not applicable per this passage" : "no minimum score stated in this passage",
      quote: clip(fn.text, /functionality/i),
      page: fn.page
    });
  }
  const val = pick(
    sents,
    /(\d{2,3})\s*(?:calendar\s*)?days|(\d{1,2})\s*weeks/i,
    /closing/i,
    /bond|guarantee|surety|insurance|extension|price adjust|working days|payment|invoice/i
  );
  if (val && /(valid|hold\s+good|binding|remain\s+open|validity)/i.test(val.text) && /\b(tender|bid|offer)s?\b/i.test(val.text)) {
    const d = val.text.match(/(\d{2,3})\s*(?:calendar\s*)?days/i);
    const w = val.text.match(/(\d{1,2})\s*weeks/i);
    out.push({ key: "validity", label: "Bid validity period", detail: d ? `${d[1]} days` : w ? `${w[1]} weeks` : void 0, quote: clip(val.text, /valid|hold\s+good|binding/i), page: val.page });
  }
  const ins = pick(sents, /insurance/i, /(must|shall|required|proof|prescribed|minimum|public liability|indemnity|policy)/i, /unemployment insurance|insurance act|insurance fund/i);
  if (ins && /(must|shall|required|proof|prescribed|minimum|public liability|indemnity|policy)/i.test(ins.text)) {
    out.push({ key: "insurance", label: "Insurance", quote: clip(ins.text, /insurance/i), page: ins.page });
  }
  const formLines = [];
  let page2 = PAGE_ANY.test(text || "") ? 1 : void 0;
  for (const raw2 of (text || "").split("\n")) {
    const pm = PAGE_MARKER.exec(raw2);
    if (pm) {
      page2 = Number(pm[1]) + 1;
      continue;
    }
    const m = raw2.match(/^\s*\d+\.?\s+FORM\s+[\u201c"]?([A-Z0-9])(?![A-Za-z])[\u201d"]?\s*[-\u2013]?\s*(.{3,80})$/);
    if (m) formLines.push({ line: norm(raw2), page: page2, name: `Form ${m[1]}` });
  }
  const sbd = Array.from(new Set(Array.from((text || "").matchAll(/\bSBD\s*(\d(?:\.\d)?)\b/g)).map((m) => `SBD ${m[1]}`)));
  if (formLines.length >= 3) {
    const names = Array.from(new Set(formLines.map((f) => f.name)));
    out.push({ key: "forms", label: "Forms to return", detail: names.slice(0, 20).join(", "), quote: formLines.slice(0, 3).map((f) => f.line).join(" | "), page: formLines[0].page });
  } else if (sbd.length) {
    const first = sents.find((s) => /\bSBD\s*\d/.test(s.text));
    out.push({ key: "forms", label: "Forms to return", detail: sbd.slice(0, 14).join(", "), quote: first ? clip(first.text, /SBD/) : "", page: first?.page });
  }
  return out;
}

// src/lib/agents/mastraEngine.ts
import * as Sentry from "@sentry/node";
import { GoogleGenAI } from "@google/genai";

// src/lib/utils/redactPii.ts
function redactPii(text) {
  return text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[CONFIDENTIAL_POPIA_REDACTED]").replace(/\+27[ -]?\d{2}[ -]?\d{3}[ -]?\d{4}|\b0\d{9}\b|\b0\d{2} \d{3} \d{4}\b/g, "[CONFIDENTIAL_POPIA_REDACTED]").replace(/\b4\d{9}\b/g, "[CONFIDENTIAL_POPIA_REDACTED]").replace(/\b(?:\d[ -]*?){13,16}\b/g, "[CONFIDENTIAL_POPIA_REDACTED]");
}

// src/lib/utils/tenderPack.ts
var clean = (s) => s.replace(/\s+/g, " ").replace(/[\u2013\u2014]/g, "-").trim();
var lines = (t) => t.split(/\r?\n/).map((l) => l.replace(/\s+$/g, ""));
var trunc = (s, n = 160) => s.length > n ? s.slice(0, n - 1) + "..." : s;
var KNOWN2 = {
  "SBD 1": "Invitation to Bid",
  "SBD 2": "Tax Clearance / Tax Compliance Status",
  "SBD 3.1": "Pricing Schedule (firm prices)",
  "SBD 3.2": "Pricing Schedule (non-firm prices)",
  "SBD 3.3": "Pricing Schedule (professional services)",
  "SBD 4": "Declaration of Interest",
  "SBD 6.1": "Preference Points Claim Form",
  "SBD 6.2": "Local Production and Content",
  "SBD 7.1": "Contract Form (purchase of goods)",
  "SBD 7.2": "Contract Form (rendering of services)",
  "SBD 8": "Declaration of Bidder's Past Supply Chain Management Practices",
  "SBD 9": "Certificate of Independent Bid Determination",
  "MBD 1": "Invitation to Bid",
  "MBD 2": "Tax Clearance Requirements",
  "MBD 3.1": "Pricing Schedule (firm prices)",
  "MBD 3.2": "Pricing Schedule (non-firm prices)",
  "MBD 3.3": "Pricing Schedule (professional services)",
  "MBD 4": "Declaration of Interest",
  "MBD 5": "Declaration for Procurement above R10 million",
  "MBD 6.1": "Preference Points Claim Form",
  "MBD 6.2": "Local Production and Content",
  "MBD 7.1": "Contract Form (purchase of goods)",
  "MBD 7.2": "Contract Form (rendering of services)",
  "MBD 8": "Declaration of Bidder's Past Supply Chain Management Practices",
  "MBD 9": "Certificate of Independent Bid Determination"
};
var FORM_LINE = /^\s*((?:PART|FORM)[\s-]+[A-Z]\d?\b|(?:SCHEDULE|ANNEXURE|APPENDIX)[\s-]+[A-Z0-9]{1,2}\b|(?:SBD|MBD)\s*\d(?:\.\d)?)\s*[:.\-]?\s+(.{4,140})$/;
function normCode(c) {
  const m = c.match(/^(SBD|MBD)\s*(\d(?:\.\d)?)$/i);
  if (m) return `${m[1].toUpperCase()} ${m[2]}`;
  return clean(c).toUpperCase().replace(/^(PART|FORM|ANNEXURE|SCHEDULE|APPENDIX)[\s-]+/, "$1 ").replace(/^(PART|FORM|ANNEXURE|SCHEDULE|APPENDIX)(?=[A-Z0-9])/, "$1 ");
}
function actionFor(title) {
  const t = title.toLowerCase();
  if (/previous experience|current projects/.test(t)) return "List your projects with client, value and contact person; attach reference letters";
  if (/key personnel|project structure/.test(t)) return "Name the people and roles; attach CVs and qualifications";
  if (/sub ?contractors/.test(t)) return 'List any subcontractors, or write "none"';
  if (/addenda/.test(t)) return "List every addendum you received and sign";
  if (/resolution|authority/.test(t)) return "Attach the signed resolution or authority";
  if (/litigation/.test(t)) return "Declare any past or pending cases, sign and date";
  if (/infrastructure|resources/.test(t)) return "List your equipment and resources";
  if (/pric|rates\b|bill of quant|tender offer/.test(t)) return "Fill in your prices and sign";
  if (/preference|specific goals|points claim/.test(t)) return "Tick the claims you qualify for and attach proof for each";
  if (/tax/.test(t)) return "Complete; attach your SARS tax compliance status (TCS PIN or letter)";
  if (/b-?bbee|affidavit/.test(t)) return "Attach your B-BBEE certificate or sworn affidavit";
  if (/declaration|conflict|interest|past supply|independent bid|authority of signatory|popi|consent|questionnaire/.test(t)) return "Complete every field, sign and date";
  if (/invitation|offer|contract form|terms and conditions/.test(t)) return "Complete your details, sign and date";
  if (/reference|bank|credit|utility|account/.test(t)) return "Complete and attach the proof asked for";
  return "Complete and sign";
}
var DOCS = [
  { name: "SARS Tax Compliance Status (TCS) PIN or tax clearance", re: /tax compliance (?:status|pin)|tcs pin|tax clearance|good standing regarding tax/i, what: "The SARS letter or PIN that shows your tax affairs are in order. Get it on SARS eFiling; the municipality checks it online.", group: "statutory", action: "Attach the TCS PIN or letter; make sure it is valid on the closing date" },
  { name: "Central Supplier Database (CSD) registration report", re: /\bCSD\b|central supplier database|MAAA\d/i, what: "Your registration on National Treasury's supplier database. Print the summary report from the CSD website; some tenders want it under a month old.", group: "statutory", action: "Attach a current CSD summary report showing your MAAA number" },
  { name: "B-BBEE certificate or sworn affidavit", re: /b-?bbee|broad[- ]based black economic|sworn affidavit/i, what: "Proof of your B-BBEE level. EMEs and QSEs usually use a sworn affidavit signed in front of a commissioner of oaths; larger firms use a verified certificate.", group: "statutory", action: "Attach a valid certificate or a signed, commissioned affidavit" },
  { name: "Company registration documents (CIPC)", re: /\bCIPC\b|company registration (?:certificate|documents)|registration certificate/i, what: "Your CIPC registration certificate (CoR14.3) or CK documents, proving the company exists.", group: "statutory", action: "Attach certified copies" },
  { name: "Certified ID copies of directors / members", re: /certified (?:copies? of )?(?:id|identity)|identity documents? of (?:directors|members)/i, what: "Copies of the directors' or members' ID documents, stamped as true copies by a commissioner of oaths or police station.", group: "statutory", action: "Attach certified copies (check the date limit in the tender)" },
  { name: "CIDB registration / contractor grading", re: /\bCIDB\b/i, what: "Your Construction Industry Development Board grading. Needed for construction and engineering work; shows the grade and class of work you may bid for.", group: "statutory", action: "Attach your CIDB registration showing the grade and class asked for" },
  { name: "COIDA letter of good standing", re: /COIDA|compensation (?:commissioner|fund)|letter of good standing/i, what: "A letter from the Compensation Fund showing you are registered and paid up, so injured workers are covered.", group: "statutory", action: "Attach a valid letter of good standing" },
  { name: "Proof of municipal rates and services account", re: /municipal (?:utility|rates|services) account|rates and taxes|proof of residence/i, what: "A recent municipal account for your business premises, or a lease or landlord letter, showing you are not in arrears.", group: "statutory", action: "Attach a recent statement (not in arrears) or the lease / letter from the landlord" },
  { name: "Bank letter / bank details and credit rating", re: /bank (?:letter|details|rating|confirmation)|credit rating|financial references/i, what: "A letter from your bank confirming your account and standing, sometimes with a credit rating.", group: "statutory", action: "Attach a recent letter from your bank" },
  { name: "Proof of similar experience / reference letters", re: /reference letters?|proof of (?:similar )?experience|track record|completion certificates?/i, what: "Signed letters from past clients that confirm what you delivered, when and for how much.", group: "technical", action: "Attach signed letters from previous clients with contact details" },
  { name: "Curricula vitae and qualifications of key staff", re: /curricul[au]m vitae|\bCVs?\b|key (?:personnel|staff|positions)/i, what: "Detailed CVs for the people you will use, with their qualifications and years of experience.", group: "technical", action: "Attach CVs with certified qualifications for the people named" },
  { name: "Valid professional registration (e.g. PSIRA, ECSA, SACPCMP)", re: /PSIRA|\bECSA\b|SACPCMP|SACAP|professional registration/i, what: "Proof that the people named are registered with their professional body.", group: "statutory", action: "Attach current registration proof for the body named in the tender" },
  { name: "Joint venture / consortium agreement", re: /joint venture agreement|consortium agreement/i, what: "The signed agreement between the partners, if you bid together.", group: "statutory", action: "Attach the signed agreement if you bid as a joint venture" },
  { name: "Site meeting / briefing session attendance certificate", re: /compulsory (?:site )?(?:briefing|meeting)|compulsory clarification|site (?:inspection|meeting) certificate/i, what: "Proof you attended the compulsory briefing. Usually the signed attendance register or a certificate from the municipality.", group: "other", action: "Attend and get the attendance certificate signed; without it the bid can be disqualified" },
  { name: "Insurance, safety or health-and-safety documents", re: /health and safety plan|OHS|safety file|insurance cover|public liability/i, what: "Safety plans or insurance cover the tender asks for.", group: "other", action: "Attach what the tender names" },
  { name: "Methodology / technical proposal", re: /methodology|technical proposal|technical (?:response|submission)|work programme|programme of work/i, what: "Your written plan for doing the work.", group: "technical", action: "Write this response, following the tender's evaluation criteria" }
];
function sentenceAround(all, re) {
  const hits = all.filter((l) => re.test(l) && l.trim().length > 12 && l.trim().length < 220);
  hits.sort((a, b) => a.trim().length - b.trim().length);
  const hit = hits.find((l) => !/means|means the|definition|“|"/.test(l)) || hits[0];
  return hit ? trunc(clean(hit)) : "";
}
function parseIndex(all) {
  const start = all.findIndex((l) => /^\s*(?:INDEX|TABLE OF CONTENTS|CONTENTS|LIST OF RETURNABLE (?:DOCUMENTS|SCHEDULES))\s*$/i.test(l));
  if (start < 0) return [];
  const out = [];
  let misses = 0;
  for (let i = start + 1; i < Math.min(all.length, start + 80); i++) {
    const l = all[i];
    if (!l.trim()) continue;
    const m = l.match(/^\s*(\d{1,2}(?:\.\d{1,2})?(?:\s*&\s*\d{1,2}(?:\.\d{1,2})?)?)\s+(.{5,120}?)\s+(\d{1,3})\s*$/);
    if (m) {
      out.push({ number: clean(m[1]), description: clean(m[2]), page: m[3] });
      misses = 0;
    } else if (/^\s*Description\s+Page\s*$/i.test(l)) continue;
    else if (++misses > 2) break;
  }
  return out.length >= 3 ? out : [];
}
function pickTitle(all, text) {
  const labelled = all.findIndex((l) => /^\s*(?:PROJECT NAME|TENDER DESCRIPTION|DESCRIPTION OF (?:THE )?(?:BID|TENDER|SERVICES?)|BID DESCRIPTION|TITLE)\s*[:\-]/i.test(l));
  if (labelled >= 0) {
    const parts = [all[labelled].replace(/^[^:\-]*[:\-]\s*/, "")];
    for (let i = labelled + 1; i < Math.min(all.length, labelled + 5); i++) {
      const l = all[i].trim();
      if (!l || /^[A-Z ]{3,30}\s*[:]/.test(l)) break;
      parts.push(l);
    }
    const t = clean(parts.join(" "));
    if (t.length >= 8) return trunc(t, 260);
  }
  const head2 = all.slice(0, 25).map((l) => l.trim()).filter(Boolean);
  const proj = head2.findIndex((l) => /^PROJECT NO[:.]/i.test(l));
  if (proj >= 0) {
    const t = clean(head2.slice(proj + 1, proj + 3).filter((l) => /^[A-Z0-9 ,&()\-/']{8,}$/.test(l)).join(" "));
    if (t.length >= 8) return trunc(t, 260);
  }
  void text;
  return void 0;
}
function pickReference(all) {
  for (const l of all.slice(0, 80)) {
    const m = l.match(/(?:BID|TENDER|RFQ|RFP|PROJECT|CONTRACT|QUOTATION)\s*(?:NO|NUMBER|REF(?:ERENCE)?)\.?\s*[:#]?\s*([A-Z0-9][A-Z0-9/ .\-_]{3,40}?)(?:\s{2,}|$)/i);
    if (m && /\d/.test(m[1])) return clean(m[1]).replace(/[.,;:]+$/, "");
  }
  return void 0;
}
function pickIssuer(all) {
  const head2 = all.slice(0, 120).join("\n");
  const re = /\b((?:[A-Z][A-Za-z'.-]+\s+){1,4}(?:Local Municipality|District Municipality|Metropolitan Municipality|Municipality|Metro|Department of [A-Z][A-Za-z ]{2,40}|Provincial Government|Water Board|Development Agency|SOC Ltd))\b/g;
  const counts = /* @__PURE__ */ new Map();
  for (const m of head2.matchAll(re)) {
    const n2 = clean(m[1]).replace(/^(?:The|Of|For|To)\s+/i, "");
    if (/^(?:Any|Other|The)\b/i.test(n2)) continue;
    counts.set(n2, (counts.get(n2) || 0) + 1);
  }
  const upper = head2.match(/\b((?:[A-Z]{2,}\s+){1,4}(?:LOCAL MUNICIPALITY|DISTRICT MUNICIPALITY|METROPOLITAN MUNICIPALITY|MUNICIPALITY))\b/);
  if (upper && !counts.size) return clean(upper[1]).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  if (upper) {
    const k = clean(upper[1]).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    counts.set(k, (counts.get(k) || 0) + 2);
  }
  let best;
  let n = 0;
  for (const [k, v] of counts) if (v > n) {
    best = k;
    n = v;
  }
  return best;
}
function analyseTechnical(all, flat, documents) {
  const criteria = [];
  const seenC = /* @__PURE__ */ new Set();
  const add = (name, pts) => {
    const n = clean(name).replace(/^[\W\d]+/, "").replace(/[:.]+$/, "");
    if (n.length < 4 || n.length > 70 || !pts || pts > 100 || /^total|^sub-?total|points|^price|^specific goals/i.test(n) || seenC.has(n.toLowerCase())) return;
    seenC.add(n.toLowerCase());
    criteria.push({ name: n, points: pts });
  };
  for (const l of all) {
    const m = l.match(/^\s*(.{4,80}?)\s*\(\s*max(?:imum)?\.?\s*(?:points?|marks?)?\s*(?:obtainable|available|allocated)?\s*[:=]?\s*(\d{1,3})\s*\)/i);
    if (m) add(m[1], Number(m[2]));
  }
  if (!criteria.length) {
    const i = all.findIndex((l) => /responsiveness in relation to points|functionality (?:criteria|evaluation|score)|evaluation of functionality|technical (?:evaluation|criteria|scoring)/i.test(l));
    if (i >= 0) for (const l of all.slice(i + 1, i + 14)) {
      const m = l.match(/^\s*([A-Za-z][A-Za-z &/,'-]{3,60}?)\s{2,}(\d{1,3})\s*$/);
      if (m) add(m[1], Number(m[2]));
    }
  }
  const th = flat.match(/(?:minimum|at least|obtain|score)[^.\n]{0,40}?(\d{2,3})\s*(?:points|%|percent)?\s*(?:out of|of|\/)\s*(?:the\s*)?(?:a\s*)?(?:maximum\s*(?:of\s*)?)?(\d{2,3})\s*(?:points|marks)?/i);
  const th2 = flat.match(/minimum (?:functionality )?(?:threshold|score|of)[^.\n]{0,30}?(\d{2,3})\s*(%|points)/i);
  const threshold = th ? `at least ${th[1]} of ${th[2]} points` : th2 ? `at least ${th2[1]} ${th2[2]}` : void 0;
  const requirements = [];
  const seenR = /* @__PURE__ */ new Set();
  for (const l of all) {
    const t = clean(l);
    if (t.length < 25 || t.length > 200 || seenR.size >= 10) continue;
    if (!/bid box|by hand|preference point|tender box|sealed|envelope/i.test(t) && /(?:must|shall|are required to|should)\s+(?:be\s+)?(?:submit|attach|provide|include|supply|demonstrate|show|detail|describe|indicate)/i.test(t) && /method|experience|staff|personnel|equipment|plant|programme|proposal|cv|qualification|reference|plan|team|capacity|resources|competen/i.test(t)) {
      const k = t.toLowerCase().slice(0, 50);
      if (!seenR.has(k)) {
        seenR.add(k);
        requirements.push({ text: trunc(t, 170), source: trunc(t, 170) });
      }
    }
  }
  const has = (re) => documents.some((d) => re.test(d.name)) || re.test(flat);
  const contents = [];
  const hasAny = criteria.length > 0 || requirements.length > 0 || has(/Methodology|methodology|work programme/);
  if (hasAny) {
    contents.push("1. Cover page, tender number and index");
    contents.push("2. Company profile and understanding of the scope");
    let n = 3;
    if (criteria.length) for (const c of criteria) contents.push(`${n++}. ${c.name} (${c.points} points)`);
    else {
      if (has(/methodology|Methodology/)) contents.push(`${n++}. Methodology and approach`);
      if (has(/work programme|programme of work/i)) contents.push(`${n++}. Work programme and timeline`);
      if (documents.some((d) => /Curricula/.test(d.name))) contents.push(`${n++}. Team, CVs and qualifications`);
      if (documents.some((d) => /Proof of similar/.test(d.name))) contents.push(`${n++}. Experience and reference letters`);
    }
    contents.push(`${n++}. Health, safety and quality arrangements (if the tender asks)`);
    contents.push(`${n}. Annexures: certificates, CVs, reference letters`);
  }
  return { threshold, criteria, requirements, contents };
}
var slug = (t) => t.normalize("NFKD").replace(/[^\x00-\x7F]/g, "").replace(/&/g, "and").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48).replace(/_+$/, "");
function buildToc(forms, documents, technical, index) {
  const items = [];
  if (index.length) {
    for (const e of index) items.push({ title: e.description, section: `Tender section ${e.number}` });
    for (const d of documents.filter((d2) => d2.group === "statutory")) items.push({ title: d.name, section: "Statutory documents" });
  } else {
    items.push({ title: "Cover page and contents", section: "Front" });
    for (const f of forms.filter((f2) => !/pric|bill of quant/i.test(f2.title))) items.push({ title: `${f.code} ${f.title}`, section: "Forms" });
    for (const d of documents.filter((d2) => d2.group === "statutory")) items.push({ title: d.name, section: "Statutory documents" });
    if (technical.contents.length || documents.some((d) => d.group === "technical")) items.push({ title: "Technical proposal", section: "Technical proposal" });
    for (const f of forms.filter((f2) => /pric|bill of quant/i.test(f2.title))) items.push({ title: `${f.code} ${f.title}`, section: "Price" });
    for (const d of documents.filter((d2) => d2.group === "other")) items.push({ title: d.name, section: "Other" });
  }
  const seen = /* @__PURE__ */ new Set();
  return items.filter((i) => {
    const k = i.title.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).map((it, i) => {
    const no = String(i + 1).padStart(2, "0");
    const title = it.title.replace(/\s+/g, " ").trim();
    const nice = title.length > 70 ? title.slice(0, 69) + "..." : title;
    return { no, title: nice, section: it.section, folder: `${no}_${slug(title)}` };
  });
}
function analyseTenderPack(text) {
  const all = lines(text);
  const flat = all.join("\n");
  const forms = [];
  const seen = /* @__PURE__ */ new Set();
  for (const l of all) {
    const m = l.match(FORM_LINE);
    if (!m) continue;
    const code = normCode(m[1]);
    let title = clean(m[2]).replace(/\s+\d{1,3}$/, "");
    if (/^(?:IS|ARE|MUST|SHALL|MAY|WILL|OF|TO|THE|AND)\b/i.test(title) && !/^[A-Z ]+$/.test(title)) continue;
    if (title.length < 4 || seen.has(code) || /^[(\d]/.test(title)) continue;
    const letters = title.replace(/[^A-Za-z]/g, "");
    if (letters.length < 4 || letters.replace(/[^A-Z]/g, "").length / letters.length < 0.7) continue;
    if (/^(?:SBD|MBD)/.test(code) && !KNOWN2[code]) continue;
    if (/^(?:SBD|MBD)/.test(code) && /^(?:IS|ARE|MUST|SHALL)\b/i.test(title)) continue;
    seen.add(code);
    forms.push({ code, title: trunc(title, 110), action: actionFor(title), source: trunc(clean(l)) });
  }
  for (const m of flat.matchAll(/\b(SBD|MBD)\s*(\d(?:\.\d)?)\b/gi)) {
    const code = `${m[1].toUpperCase()} ${m[2]}`;
    if (seen.has(code) || !KNOWN2[code]) continue;
    seen.add(code);
    const ctx = all.find((l) => new RegExp(`\\b${m[1]}\\s*${m[2].replace(".", "\\.")}\\b`, "i").test(l)) || "";
    forms.push({ code, title: KNOWN2[code], action: actionFor(KNOWN2[code]), source: trunc(clean(ctx)) });
  }
  const documents = [];
  for (const d of DOCS) {
    const src = sentenceAround(all, d.re);
    if (src) documents.push({ name: d.name, what: d.what, group: d.group, action: d.action, source: src });
  }
  const tenderIndex = parseIndex(all);
  const howToSubmit = [];
  const addIf = (re, label) => {
    const s = sentenceAround(all, re);
    if (s && !howToSubmit.includes(s)) howToSubmit.push(label ? `${label}: ${s}` : s);
  };
  const closing = (flat.match(/CLOSING\s*(?:DATE|DATE AND TIME)?\s*[:\-]\s*([^\n]{4,50})/i)?.[1] || "").replace(/\s*CLOSING TIME.*$/i, "").trim();
  const time = (flat.match(/CLOSING TIME\s*[:\-]\s*(?:at\s*)?([0-9]{1,2}[H:.]?[0-9]{0,2})/i)?.[1] || "").trim();
  const closingFull = closing ? clean(`${closing}${time && !closing.includes(time) ? " at " + time : ""}`) : void 0;
  addIf(/tender box|bid box|deposited in|deposit(?:ed)? (?:your|the) (?:bid|tender)/i, "Where");
  addIf(/sealed envelope/i, "How");
  addIf(/late[,\s].{0,40}(?:not|will not) be (?:accepted|considered)|no late/i, "Late bids");
  addIf(/initial each|initial every|initialled/i, "Pages");
  addIf(/original and \w+ cop|(?:one|two|three|\d) (?:\(\d\) )?(?:hard )?cop(?:y|ies)/i, "Copies");
  addIf(/compulsory (?:site )?(?:briefing|meeting)|compulsory clarification/i, "Briefing");
  addIf(/document fee|tender fee|non-refundable/i, "Fee");
  const technical = analyseTechnical(all, flat, documents);
  const thin = forms.length === 0 && documents.length < 2 && tenderIndex.length === 0;
  const filingOrder = [];
  if (tenderIndex.length) {
    for (const e of tenderIndex) filingOrder.push(`${e.number}  ${e.description}${e.page ? ` (page ${e.page})` : ""}`);
  } else {
    const partA = forms.filter((f) => /^(?:SBD|MBD)\s*(?:1|2|3|4|5|6|7|8|9)/.test(f.code) || /^(?:PART|FORM)/.test(f.code));
    if (partA.length) {
      filingOrder.push("Part 1: Forms to complete and sign, in the tender's order");
      for (const f of partA) filingOrder.push(`   ${f.code}  ${f.title}`);
    }
    const attach = documents.filter((d) => !/Methodology/.test(d.name));
    if (attach.length) {
      filingOrder.push("Part 2: Compliance documents to attach");
      for (const d of attach) filingOrder.push(`   ${d.name}`);
    }
    if (documents.some((d) => /Methodology/.test(d.name))) filingOrder.push("Part 3: Technical response (methodology, work programme, team, experience)");
    if (forms.some((f) => /pric|schedule|bill/i.test(f.title))) filingOrder.push("Part 4: Price schedule");
    if (filingOrder.length) filingOrder.unshift("Suggested order, built from what this document asks for. The tender's own instructions govern.");
  }
  const summary = [];
  if (forms.length) summary.push(`${forms.length} form${forms.length === 1 ? "" : "s"} to complete and sign.`);
  if (documents.length) summary.push(`${documents.length} document${documents.length === 1 ? "" : "s"} to attach.`);
  if (technical.threshold) summary.push(`Technical score needed to stay in: ${technical.threshold}.`);
  if (closingFull) summary.push(`Closes ${closingFull}.`);
  if (thin) summary.push("Very little here. This looks like a cover page, advert or blank form, not the full tender. Upload the complete tender document.");
  return {
    technical,
    filingToc: buildToc(forms, documents, technical, tenderIndex),
    title: pickTitle(all, flat),
    reference: pickReference(all),
    issuer: pickIssuer(all),
    closing: closingFull,
    forms,
    documents,
    tenderIndex,
    howToSubmit,
    filingOrder,
    summary,
    thin
  };
}

// src/lib/utils/skeletonGenerator.ts
function generateBidResponseSkeleton(tenderData, companyProfile) {
  const PLACEHOLDERS = {
    companyName: "[Your registered company name]",
    registrationNumber: "",
    csdNumber: "",
    taxComplianceStatusPin: "",
    bbbeeLevel: 0,
    bbbeeType: "EME",
    cidbGrading: "",
    coidaGoodStandingValid: false,
    coidaExpiryDate: "",
    contactEmail: "[Contact email]",
    contactPhone: "[Contact phone]",
    province: "[Province]"
  };
  const company = { ...PLACEHOLDERS, ...Object.fromEntries(
    Object.entries(companyProfile || {}).filter(([, v]) => v !== void 0 && v !== null && v !== "")
  ) };
  if (!company.companyName) company.companyName = PLACEHOLDERS.companyName;
  const tenderRef = tenderData.referenceNumber || "[Tender reference - confirm from the tender document]";
  const tenderTitle = tenderData.title || "Procurement of Goods & Services";
  const dept = tenderData.issuingDepartment || tenderData.dept || "Organ of State";
  const rawPoints = tenderData.evaluationCriteria?.preferencePointsSystem;
  const points = rawPoints === "80/20" || rawPoints === "90/10" ? rawPoints : null;
  return {
    tenderReference: tenderRef,
    tenderTitle,
    issuingDepartment: dept,
    closingDate: tenderData.closingDate ? String(tenderData.closingDate) : "Confirm in the tender document",
    bidderProfile: company,
    sections: [
      {
        title: "Section 1: Executive Summary & Bidder Eligibility Declaration",
        description: "Draft prompts only. Confirm eligibility and use the official forms supplied with this tender.",
        content: `DRAFT FRAMEWORK - NOT READY FOR SUBMISSION
Confirm every extracted field against the original tender. This is not an official bidding form, legal advice or proof of compliance.

1.1 Introduction
${company.companyName}${company.registrationNumber ? ` (Registration No: ${company.registrationNumber})` : ""}
[Write an introduction for tender ${tenderRef}: "${tenderTitle}", issued by ${dept}. Do not claim qualifications or commitments you cannot support.]

1.2 Declared profile details - not verified
- CSD: ${company.csdNumber ? `MAAA supplier number on file: ${company.csdNumber}` : "[MAAA supplier number, if required]"}.
- SARS TCS PIN: ${company.taxComplianceStatusPin || "[TCS PIN, if required]"}.
${company.bbbeeLevel ? `- B-BBEE: Declared Level ${company.bbbeeLevel} (${company.bbbeeType}); verify the supporting document.` : "- B-BBEE: [level per your certificate or affidavit, if required]"}
${tenderData.cidbGradingRequired ? company.cidbGrading ? `- CIDB Registration: grading ${company.cidbGrading} on file - verify it meets this tender's stated ${tenderData.cidbGradingRequired} requirement.` : `- CIDB Registration: [this tender states ${tenderData.cidbGradingRequired} - add your cidb registration and grading, or confirm it does not apply]` : "- CIDB: Not listed in the extracted requirements. Confirm applicability in the original tender."}

1.3 Information protection
[Add the information-protection terms required by this tender. Do not include personal information unless needed and lawfully shared. This template does not create a confidentiality guarantee or privilege.]`
      },
      {
        title: "Section 2: Technical Methodology & Implementation Plan",
        description: "Complete from the tender specifications and your actual delivery plan.",
        content: `2.1 Scope and method
[Quote the tender clause and describe how you will meet each specification.]

2.2 Resources and delivery dates
[Add personnel, equipment, milestones and dates supported by your proposed delivery plan. No schedule is assumed.]

2.3 Evaluation and evidence
[Copy any functionality threshold and evaluation criteria from the source tender. Add evidence for each criterion. Do not assume a threshold.]`
      },
      {
        title: points ? `Section 3: Commercial Proposal & ${points} Preference Points Matrix` : "Section 3: Commercial Proposal & Preference Points",
        description: points ? `Pricing structure under the ${points} formula stated in this tender (Preferential Procurement Regulations 2022).` : "Pricing structure - confirm the preference-point system (80/20 or 90/10) stated in the tender document.",
        content: `3.1 Price Responsiveness
All pricing is stated in South African Rand (ZAR). State here whether your prices include or exclude VAT, as this tender's pricing schedule requires. [Confirm applicable VAT treatment from the source and your tax status.]

3.2 Preference Points Claim (PPPFA 2022)
${points ? `Under the ${points} evaluation framework stated in this tender:
- Price Allocation: ${points === "90/10" ? "90 Points" : "80 Points"}
- Specific Goals: ${points === "90/10" ? "10 Points" : "20 Points"}
Your final score is computed by the organ of state from all received bids under the ${points} formula; this template does not estimate it.` : "The tender text did not state the preference-point system. [Confirm the preference-point system and specific goals in the source tender before completing this claim. No system is assumed.]"}`
      },
      {
        title: "Section 4: Returnable Schedules & Annexures",
        description: "Index of returnable schedules - include only those this tender lists.",
        content: `The tender's own returnables list governs. Use its official SBD or MBD forms, versions, instructions and signature requirements.
[Create an annexure index from the source tender: document name, clause/page, required evidence and completion status.]
Do not assume that SBD 4 requires commissioner stamping or that SBD 8 or SBD 9 applies. The revised Treasury SBD 4 is titled Bidder's Disclosure. Use the forms in the actual tender pack and clarify any conflicting instructions with the issuer.`
      }
    ],
    complianceChecklist: [
      {
        item: "Central Supplier Database (CSD)",
        requirement: "Active MAAA Number & Tax Compliance Status (TCS) PIN",
        smeStatus: company.csdNumber ? `Registered (${company.csdNumber})` : "Missing CSD Number",
        referenceDocument: "CSD Master Supplier Report"
      },
      {
        item: "SARS Tax Compliance Status",
        requirement: "Valid TCS PIN for third-party verification",
        smeStatus: company.taxComplianceStatusPin ? `PIN on file (${company.taxComplianceStatusPin})` : "Missing Tax PIN",
        referenceDocument: "SARS TCS Verification Printout"
      },
      {
        item: "B-BBEE Status & Specific Goals",
        requirement: "SANAS Verification Certificate or EME Affidavit",
        smeStatus: company.bbbeeLevel ? `Declared Level ${company.bbbeeLevel} (${company.bbbeeType}) - certificate/affidavit to attach` : "Level not set - add your certificate or affidavit level",
        referenceDocument: "Sworn Affidavit / SANAS Certificate"
      },
      {
        item: "COIDA Letter of Good Standing",
        requirement: "Compensation Commissioner current certification",
        smeStatus: company.coidaGoodStandingValid ? "Declared current on file - verify date and evidence" : "Not provided or not confirmed current",
        referenceDocument: "COIDA Letter of Good Standing"
      },
      {
        item: "SBD 4 Bidder's Disclosure",
        requirement: "Declaration of any state employment ties, where this tender calls for SBD 4",
        smeStatus: "To complete and sign",
        referenceDocument: "SBD 4 Original Signed"
      },
      {
        item: "CIDB Contractor Grading",
        requirement: tenderData.cidbGradingRequired ? `Stated Grade ${tenderData.cidbGradingRequired} - confirm from source` : "Not listed - confirm applicability",
        smeStatus: tenderData.cidbGradingRequired ? company.cidbGrading ? `Declared grading ${company.cidbGrading} - verify against the tender` : "Not provided" : "Not listed in this tender - confirm applicability",
        referenceDocument: "Source tender and registration evidence, if applicable"
      }
    ],
    priceScheduleFramework: [
      { item: "[Deliverable from tender pricing schedule]", unit: "[Unit from source]", quantity: "[Quantity from source]", estimatedRate: "[Your rate]", notes: "[Quote source clause; confirm VAT treatment and total]" }
    ],
    recommendedSbdForms: [
      "Use only the official SBD or MBD forms and versions included in this tender pack. Confirm its returnables list; no standard set is assumed."
    ]
  };
}

// src/lib/services/documentParser.ts
import { PDFParse } from "pdf-parse";
async function extractTextFromPdf(data) {
  let parser;
  try {
    const uint8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    parser = new PDFParse({ data: uint8 });
    const result = await parser.getText();
    let rawText = "";
    let pageCount = 1;
    if (typeof result === "string") {
      rawText = result;
    } else if (result && typeof result.text === "string") {
      rawText = result.text;
      pageCount = result.total || result.pages?.length || 1;
    } else if (result && Array.isArray(result.pages)) {
      rawText = result.pages.map((p) => p.text || "").join("\n\n");
      pageCount = result.pages.length;
    }
    const cleanText = rawText.replace(/\r\n/g, "\n").replace(/\u0000/g, "").replace(/\n{3,}/g, "\n\n").trim();
    const markers = [...cleanText.matchAll(/^\s*--\s*(\d+)\s+of\s+(\d+)\s*--\s*$/gm)];
    const pageNumbersKnown = markers.length === pageCount && markers.every((m, i) => Number(m[1]) === i + 1 && Number(m[2]) === pageCount);
    let cursor = 0;
    const readable = [];
    for (const m of markers) {
      const at = m.index || 0;
      if (cleanText.slice(cursor, at).trim().length >= 20) readable.push(Number(m[1]));
      cursor = at + m[0].length;
    }
    const pageCoverage = { totalPages: pageCount, readablePages: readable.length, missingOrBlankPages: Array.from({ length: pageCount }, (_, i) => i + 1).filter((n) => !readable.includes(n)), pageNumbersKnown };
    const refMatch = cleanText.match(/(?:TENDER|BID|REF|RFP|RFQ|CONTRACT)[\s.:#№\/-]*([A-Z0-9\/\-_.]{3,35})/i) || cleanText.match(/\b([A-Z]{2,6}[\s\/-]?\d{1,5}[\/-]\d{2,4}(?:-[A-Z0-9]+)?)\b/);
    const deptMatch = cleanText.match(/(?:ISSUING AUTHORITY|ORGAN OF STATE|DEPARTMENT|MUNICIPALITY|ENTITY|AGENCY)[:\s]+([^\n\r]{4,80})/i) || cleanText.match(/\b(Small Enterprise Development Agency|SEDA|National Treasury|SANRAL|City of Cape Town|Drakenstein Municipality|Western Cape Government|PRASA|Eskom)\b/i);
    const dateMatch = cleanText.match(/(?:CLOSING DATE|DEADLINE|CLOSES)[:\s]+([0-9]{1,2}[\s\/\-][A-Za-z0-9]+[\s\/\-][0-9]{2,4})/i) || cleanText.match(/([0-9]{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+202[4-9])/i);
    const titleCandidate = cleanText.split("\n").map((line) => line.trim()).filter((line) => line.length > 15 && !line.startsWith("%") && !line.includes("Page ") && !line.includes("www."))[0] || "South African Public Sector RFP Document";
    const pack = analyseTenderPack(cleanText);
    const looseRef = refMatch ? refMatch[1].trim() : void 0;
    return {
      success: true,
      text: cleanText,
      pageCount,
      pageCoverage,
      referenceGuess: pack.reference || (looseRef && /\d/.test(looseRef) ? looseRef : void 0),
      issuingDeptGuess: pack.issuer || (deptMatch ? (deptMatch[1] || deptMatch[0]).trim() : void 0),
      closingDateGuess: dateMatch ? dateMatch[1].trim() : void 0,
      titleGuess: (pack.title || titleCandidate).slice(0, 120)
    };
  } catch (err) {
    console.error("[DocumentParser] PDF parsing error:", err);
    return {
      success: false,
      text: "",
      pageCount: 0,
      error: err.message || "Failed to extract text from PDF file"
    };
  } finally {
    try {
      await parser?.destroy();
    } catch {
    }
  }
}
function isRawPdfString(input) {
  if (!input || typeof input !== "string") return false;
  const trimmed = input.trim();
  return trimmed.startsWith("%PDF-") || trimmed.includes("%PDF-") && trimmed.includes("endobj");
}
async function parseRawPdfString(pdfString) {
  try {
    const buffer = Buffer.from(pdfString, "binary");
    return await extractTextFromPdf(buffer);
  } catch (err) {
    console.error("[DocumentParser] Raw PDF string conversion error:", err);
    return {
      success: false,
      text: "",
      pageCount: 0,
      error: "Could not decode raw PDF stream"
    };
  }
}

// src/lib/agents/mastraEngine.ts
var SENTRY_DSN = process.env.SENTRY_DSN || "";
if (SENTRY_DSN) {
  try {
    Sentry.init({
      dsn: SENTRY_DSN,
      tracesSampleRate: 1,
      environment: process.env.NODE_ENV || "development"
    });
  } catch (err) {
    console.warn("[Sentry] Warning initializing Sentry client:", err);
  }
}
var inMemoryTenderStore = /* @__PURE__ */ new Map();
var activeLlmConfig = {
  provider: "llama-3.1-8b",
  modelId: "meta-llama/Llama-3.1-8B-Instruct",
  baseUrl: "http://localhost:11434/v1",
  temperature: 0.1,
  topP: 0.9,
  maxTokens: 2048,
  systemPrompt: "You are an expert South African tender compliance auditor analyzing public procurement RFP documents under South African procurement legislation (PPPFA, Preferential Procurement Regulations 2022, CIDB Act, COIDA, POPIA, and National Treasury SCM instructions)."
};
var SELECTABLE_ENGINES = {
  "llama-3.1-8b-instruct": { provider: "ollama", modelId: "meta-llama/Llama-3.1-8B-Instruct", baseUrl: "http://localhost:11434/v1" },
  "gemma-2-9b-it": { provider: "ollama", modelId: "google/gemma-2-9b-it", baseUrl: "http://localhost:11434/v1" },
  "gemini-2.5-flash": { provider: "gemini", modelId: "gemini-2.5-flash" },
  "gemma2-local": { provider: "statutory", modelId: "gemma2-local" }
};
function resolveServerLlmConfig(selectedModelId) {
  if (selectedModelId && SELECTABLE_ENGINES[selectedModelId]) {
    return { ...SELECTABLE_ENGINES[selectedModelId] };
  }
  return {};
}
function publicLlmConfigView() {
  return {
    modelId: activeLlmConfig.modelId,
    provider: activeLlmConfig.provider,
    baseUrl: activeLlmConfig.baseUrl,
    temperature: activeLlmConfig.temperature
  };
}
async function extractComplianceWithGemma(rawText, referenceId, customConfig, allowCloudLlm = false) {
  const safeCustom = {};
  if (customConfig?.provider) safeCustom.provider = customConfig.provider;
  if (customConfig?.modelId) safeCustom.modelId = customConfig.modelId;
  const config = { ...activeLlmConfig, ...safeCustom, baseUrl: activeLlmConfig.baseUrl };
  const failoverLogs = [];
  let failoverOccurred = false;
  const prompt = `Analyze the following South African RFP text under South African procurement legislation (PPPFA, Preferential Procurement Regulations 2022, CIDB Act, COIDA, and National Treasury SCM instructions).
Output strictly a valid JSON object with NO markdown code fences and NO explanatory prose:
{
  "title": "Concise clean tender title",
  "referenceNumber": "Unique tender reference ID or use '${referenceId}'",
  "issuingDepartment": "Name of organ of state or state-owned enterprise",
  "closingDate": "YYYY-MM-DD exactly as stated, or null if the text states no closing date",
  "cidbGrading": "Extracted CIDB grading such as 7CE, 3GB, or null",
  "estimatedBudget": "Estimated amount in ZAR or Not Specified",
  "category": "Services: General | Financial and insurance activities | Supplies: General | Civil engineering | Information and communication | ICT & Technology | Security & Facilities",
  "province": "Western Cape | Gauteng | KwaZulu-Natal | Eastern Cape | National / South Africa",
  "checklist": {
    "csd": true,
    "sars": true,
    "bbbee": true,
    "coida": true,
    "compulsoryBriefing": true,
    "subcontracting30Percent": false,
    "additionalDocuments": ["SBD 4", "SBD 6.1", "COIDA Good Standing", "CIDB Certificate"]
  },
Set each checklist boolean true ONLY when the tender text itself lists that item as a requirement; otherwise false. Never infer a statutory obligation that the text does not state.
  "points": "80/20" or "90/10" exactly as stated in the text, or null if the text does not state the preference-point system,
  "technicalThreshold": null
}

Document Text:
${rawText.slice(0, 1e4)}`;
  const attemptLocalOpenLlm = async (endpoint, modelName) => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6500);
      const response = await fetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
          // No Authorization header here on purpose: local runners do not need
          // one, and attaching the server's paid API key to an HTTP call would
          // leak it wherever the endpoint points.
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: "system", content: config.systemPrompt },
            { role: "user", content: prompt }
          ],
          temperature: config.temperature,
          max_tokens: config.maxTokens
        })
      });
      clearTimeout(timeoutId);
      if (response.ok) {
        const json = await response.json();
        const text = json.choices?.[0]?.message?.content || "{}";
        const cleaned = text.replace(/```json/g, "").replace(/```/g, "").trim();
        return JSON.parse(cleaned);
      }
      return null;
    } catch (err) {
      return null;
    }
  };
  const attemptGemini = async () => {
    if (!allowCloudLlm) {
      failoverLogs.push("[Policy] Cloud AI skipped: paid AI credits are used only for subscribed accounts.");
      return null;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;
    try {
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          temperature: 0.1
        }
      });
      return JSON.parse(response.text || "{}");
    } catch (err) {
      console.warn("[Agent LLM] Gemini call failed:", err.message);
      return null;
    }
  };
  if (config.provider !== "gemini" && config.provider !== "statutory" && config.baseUrl) {
    failoverLogs.push(`[Mastra Engine] Calling assigned local model: ${config.modelId} at ${config.baseUrl}...`);
    const localResult = await attemptLocalOpenLlm(config.baseUrl, config.modelId);
    if (localResult && localResult.title) {
      return {
        parsed: localResult,
        modelUsed: `${config.modelId} (Local Runner)`,
        failoverOccurred: false,
        failoverLogs
      };
    }
    failoverOccurred = true;
    failoverLogs.push(`\u26A0\uFE0F [Auto-Failover] Local model (${config.modelId}) offline or unreachable at ${config.baseUrl}.`);
    failoverLogs.push(`\u{1F504} [Auto-Failover] Automatically failing over task to Cloud LLM (Gemini 2.5 Flash)...`);
    const cloudResult = await attemptGemini();
    if (cloudResult && cloudResult.title) {
      failoverLogs.push(`\u2705 [Auto-Failover] Cloud LLM completed compliance extraction successfully.`);
      return {
        parsed: cloudResult,
        modelUsed: `Gemini 2.5 Flash (Auto-failover from Local ${config.modelId})`,
        failoverOccurred: true,
        failoverLogs
      };
    }
    failoverLogs.push(`\u26A0\uFE0F [Auto-Failover] Cloud LLM also unavailable or overloaded. Activating Statutory Procurement Heuristics Engine...`);
  } else if (config.provider === "gemini") {
    failoverLogs.push(`[Mastra Engine] Calling Cloud LLM: Gemini 2.5 Flash...`);
    const cloudResult = await attemptGemini();
    if (cloudResult && cloudResult.title) {
      return {
        parsed: cloudResult,
        modelUsed: "Gemini 2.5 Flash (Cloud)",
        failoverOccurred: false,
        failoverLogs
      };
    }
    failoverOccurred = true;
    failoverLogs.push(`\u26A0\uFE0F [Auto-Failover] Cloud LLM API overloaded or unavailable. Attempting automatic failover to local runner...`);
    const localEndpoints = ["http://localhost:11434/v1", "http://127.0.0.1:11434/v1", "http://localhost:1234/v1"];
    const candidates = ["llama3.1:8b", "llama3.1", "gemma2:9b", "gemma2", "meta-llama/Llama-3.1-8B-Instruct"];
    let localResult = null;
    let successfulCandidate = "";
    for (const ep of localEndpoints) {
      for (const cand of candidates) {
        localResult = await attemptLocalOpenLlm(ep, cand);
        if (localResult && localResult.title) {
          successfulCandidate = cand;
          break;
        }
      }
      if (localResult) break;
    }
    if (localResult && localResult.title) {
      failoverLogs.push(`\u2705 [Auto-Failover] Successfully failed over to local model: ${successfulCandidate}!`);
      return {
        parsed: localResult,
        modelUsed: `${successfulCandidate} (Auto-failover from Cloud)`,
        failoverOccurred: true,
        failoverLogs
      };
    }
    failoverLogs.push(`\u26A0\uFE0F [Auto-Failover] Local models offline. Engaging rule-based statutory compliance engine (offline)...`);
  }
  const upper = rawText.toUpperCase();
  const csdMatch = /CSD|CENTRAL SUPPLIER DATABASE|MAAA/i.test(rawText);
  const sarsMatch = /SARS|TAX COMPLIANCE|TCS PIN|TAX PIN/i.test(rawText);
  const bbbeeMatch = /B-BBEE|BBBEE|BROAD-BASED BLACK ECONOMIC|SWORN AFFIDAVIT/i.test(rawText);
  const coidaMatch = /COIDA|COMPENSATION COMMISSIONER|LETTER OF GOOD STANDING|\bFEM\b/i.test(rawText);
  const briefingMatch = /COMPULSORY|BRIEFING SESSION|SITE MEETING|CLARIFICATION MEETING/i.test(rawText);
  const subcontractMatch = /30%|SUBCONTRACTING|DESIGNATED GROUP|TARGETED ENTERPRISES/i.test(rawText);
  const cidbGrading = detectCidbGrade(rawText) || void 0;
  const points = detectPointsSystem(rawText).system || void 0;
  let extractedRef = referenceId;
  const refHead = rawText.match(/(?:BID|TENDER|REF(?:ERENCE)?)\s*(?:NUMBER|NOTICE|NO)?\s*[:#-]\s*/i);
  if (refHead) {
    const rest = rawText.slice(refHead.index + refHead[0].length);
    const cap = rest.match(/^(.{4,45}?)(?=\.\s+[A-Z]|\s+[a-z]|\s+[A-Z][a-zA-Z ]{0,25}:\s|\s{2,}|\n|$)/);
    if (cap && cap[1]) {
      const candidate = cap[1].trim().replace(/[.,;:]+$/, "");
      if (/\d/.test(candidate) && candidate.length >= 4) extractedRef = candidate;
    }
  }
  const lines2 = rawText.split("\n").map((l) => l.trim()).filter(Boolean);
  let title = lines2.find((l) => /SUPPLY|PROVISION|MAINTENANCE|REHABILITATION|APPOINTMENT|SERVICES/i.test(l)) || lines2[0] || "South African Public Sector RFP";
  title = title.replace(/^(?:BID|TENDER|NOTICE|DESCRIPTION)\s*[:.-]?\s*/i, "").replace(/\s*(?:BID|TENDER|REF(?:ERENCE)?)\s*(?:NUMBER|NOTICE|NO)?\s*[:#-].*$/i, "").trim().slice(0, 140);
  let department = "Organ of State / Public Entity (South Africa)";
  const issuerCtx = rawText.match(/([A-Z][A-Za-z0-9 .&'()-]{2,90}?(?:Municipality|Municipal District|Metro|Metropolitan Municipality|Department|Authority|Agency|Board|University|College|Treasury|Government|SANRAL|Eskom|PRASA|Transnet|SITA|SOC Ltd))\)?\s+invites\s+(?:bids|tenders)/i) || rawText.match(/(?:issued\s+by|organ\s+of\s+state|issuing\s+(?:department|organ|entity))\s*[:\u2013-]?\s*([A-Z][A-Za-z0-9 .&'()-]{2,90})/i);
  if (issuerCtx) {
    const named2 = issuerCtx[1].replace(/\s+/g, " ").trim().replace(/^The\s+/i, "");
    if (/NATIONAL TREASURY/i.test(named2)) department = "National Treasury of South Africa";
    else if (/SANRAL/i.test(named2)) department = "South African National Roads Agency SOC Ltd (SANRAL)";
    else if (/CITY OF CAPE TOWN/i.test(named2)) department = "City of Cape Town Metropolitan Municipality";
    else if (/ESKOM/i.test(named2)) department = "Eskom Holdings SOC Ltd";
    else if (/PRASA/i.test(named2)) department = "Passenger Rail Agency of South Africa (PRASA)";
    else if (/TRANSNET/i.test(named2)) department = "Transnet SOC Ltd";
    else if (/SITA/i.test(named2)) department = "State Information Technology Agency (SITA)";
    else if (/GAUTENG\s+(?:PROVINCIAL|PROVINCE\s+GOVERNMENT|DEPARTMENT)/i.test(named2)) department = "Gauteng Provincial Government";
    else department = named2;
  }
  let province = "National / South Africa";
  if (/CAPE TOWN|WESTERN CAPE/i.test(rawText)) province = "Western Cape";
  else if (/GAUTENG|JOHANNESBURG|PRETORIA/i.test(rawText)) province = "Gauteng";
  else if (/KWAZULU|DURBAN|ETHEKWINI/i.test(rawText)) province = "KwaZulu-Natal";
  else if (/EASTERN CAPE|GQEBERHA/i.test(rawText)) province = "Eastern Cape";
  let closingDate = null;
  const MONTHS = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
  const closeCtx = rawText.match(/closing\s*(?:date)?\s*[:.-]?\s*(.{0,40})/i)?.[1] || "";
  const iso = closeCtx.match(/(20\d{2})-(\d{2})-(\d{2})/);
  const named = closeCtx.match(/(\d{1,2})\s*(January|February|March|April|May|June|July|August|September|October|November|December)\s*(20\d{2})/i);
  const numeric = closeCtx.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})/);
  const mk = (y, m, d) => {
    const dt = new Date(Date.UTC(y, m, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m && dt.getUTCDate() === d ? dt : null;
  };
  let parsed = null;
  if (iso) parsed = mk(+iso[1], +iso[2] - 1, +iso[3]);
  else if (named) parsed = mk(+named[3], MONTHS[named[2].toLowerCase()], +named[1]);
  else if (numeric) parsed = mk(+numeric[3], +numeric[2] - 1, +numeric[1]);
  if (parsed) closingDate = parsed.toISOString().split("T")[0];
  let category = "General Services";
  if (cidbGrading || /CONSTRUCTION|ROAD|ASPHALT|CIVIL|BUILDING/i.test(rawText)) category = "Civil & Construction";
  else if (/CLEANING|HYGIENE|PEST CONTROL|GARDENING|LANDSCAPING|FACILITIES MANAGEMENT|CATERING/i.test(rawText)) category = "Security & Facilities";
  else if (/SECURITY|GUARDING|ARMED|ACCESS CONTROL|PSIRA/i.test(rawText)) category = "Security & Facilities";
  else if (/FLEET|VEHICLE|TELEMATICS|LOGISTICS/i.test(rawText)) category = "Logistics & Fleet";
  else if (/HEALTHCARE|MEDICAL|CLINIC|HOSPITAL/i.test(rawText)) category = "Medical & Healthcare";
  else if (/AUDIT|CONSULTING|LEGAL|FINANCIAL/i.test(rawText)) category = "Professional Services";
  return {
    parsed: {
      title,
      referenceNumber: extractedRef,
      issuingDepartment: department,
      closingDate,
      cidbGrading: cidbGrading || null,
      estimatedBudget: "Not Specified",
      province,
      category,
      checklist: {
        csd: csdMatch,
        sars: sarsMatch,
        bbbee: bbbeeMatch,
        coida: coidaMatch,
        compulsoryBriefing: briefingMatch,
        subcontracting30Percent: subcontractMatch,
        additionalDocuments: [
          // Only documents the tender text itself calls for - the tender's own
          // returnables list governs; nothing is asserted from general rules.
          .../\bSBD\s*1\b/i.test(rawText) ? ["SBD 1: Invitation to Bid Document"] : [],
          .../\bSBD\s*4\b/i.test(rawText) ? ["SBD 4: Standard Bidding Declaration of Interest"] : [],
          .../\bSBD\s*6\.1\b/i.test(rawText) ? ["SBD 6.1: Preference Points Claim Form under Preferential Procurement Regs 2022"] : [],
          ...cidbGrading ? [`CIDB Proof of Registration with Active Grading ${cidbGrading}`] : [],
          ...coidaMatch ? ["COIDA Valid Letter of Good Standing (Compensation Commissioner / FEM)"] : [],
          .../\bCIPC\b/i.test(rawText) ? ["Certified Copy of CIPC Company Registration Documents"] : [],
          .../identity documents|certified id/i.test(rawText) ? ["Certified Identity Documents of Directors/Members as stated"] : []
        ]
      },
      points: points || null,
      technicalThreshold: null
    },
    modelUsed: "Rule-based procurement preview (no language model)",
    failoverOccurred: config.provider !== "statutory",
    failoverLogs
  };
}
async function executeRfpPipeline({
  rawText,
  referenceId,
  companyProfile,
  llmConfig,
  allowCloudLlm = false
}) {
  const startTime = Date.now();
  const traceLogs = [];
  const spans = [];
  const addTrace = (log) => {
    traceLogs.push(log);
  };
  const createSpan = (name, op, description) => {
    const span = {
      id: "span-" + Math.random().toString(36).substring(2, 9),
      name,
      op,
      status: "running",
      startTime: Date.now(),
      description
    };
    spans.push(span);
    return span;
  };
  const finalizeSpan = (span, status = "success", metadata) => {
    span.status = status;
    span.durationMs = Date.now() - span.startTime;
    if (metadata) span.metadata = metadata;
  };
  addTrace(`[Sentry Trace] Initializing transaction span: "RFP Upload Ingestion Channel" (op: agent.pipeline)`);
  const rootSpan = createSpan("RFP Ingestion Pipeline Execution", "agent.pipeline", "End-to-end ingestion and compliance parsing");
  let workingText = rawText;
  let activeRefId = referenceId;
  if (isRawPdfString(rawText)) {
    addTrace(`[PDF Engine] Detected raw binary PDF document stream (%PDF-1.x). Running PDFParse stream extraction...`);
    const pdfSpan = createSpan("PDF Stream Text Extraction", "agent.pipeline", "Extract readable text from PDF binary");
    try {
      const parsed = await parseRawPdfString(rawText);
      if (parsed.success && parsed.text && parsed.text.replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, "").trim().length >= 40) {
        workingText = parsed.text;
        finalizeSpan(pdfSpan, "success", { pageCount: parsed.pageCount, extractedChars: workingText.length });
        addTrace(`[PDF Engine] Decoded ${parsed.pageCount} PDF pages (${workingText.length} characters) successfully.`);
        if (parsed.referenceGuess && (!activeRefId || activeRefId.startsWith("RFP-ZA-"))) {
          activeRefId = parsed.referenceGuess;
        }
      } else {
        finalizeSpan(pdfSpan, "failed", { error: parsed.error });
        throw new Error("No reliable extracted text from this PDF; use the document reader or inspect the original scan.");
      }
    } catch (e) {
      finalizeSpan(pdfSpan, "failed", { error: e.message });
      throw new Error("No reliable extracted text from this PDF; use the document reader or inspect the original scan.");
    }
  }
  addTrace(`[Privacy] ${DOCUMENT_REDACTION_NOTICE}`);
  const popiaSpan = createSpan("Tender-text pattern redaction", "popia.sanitize", "Mask supported personal-data patterns in tender text");
  const sanitizedText = redactPii(workingText);
  await new Promise((r) => setTimeout(r, 60));
  finalizeSpan(popiaSpan, "success", { bytesSanitized: workingText.length, scope: "supported tender-text patterns only" });
  addTrace(`[Privacy] A short excerpt of this document is included in this response. Pattern matching is limited; unrecognized personal details can remain.`);
  addTrace(`[Mastra Engine] Booting localized agent context using active LLM (${activeLlmConfig.modelId})...`);
  addTrace(`[Sentry Trace] Triggering sub-span execution loop: "${activeLlmConfig.provider} Information Extraction Tactic" (op: agent.llm.call)`);
  const extractionSpan = createSpan(`${activeLlmConfig.provider} Information Extraction Tactic`, "agent.llm.call", "LLM structural inference for South African RFP criteria");
  let extractedData;
  let modelUsedName = activeLlmConfig.modelId;
  try {
    const extractionResult = await extractComplianceWithGemma(sanitizedText, activeRefId, llmConfig, allowCloudLlm);
    extractedData = extractionResult.parsed;
    modelUsedName = extractionResult.modelUsed;
    if (extractionResult.failoverLogs?.length) {
      extractionResult.failoverLogs.forEach((l) => addTrace(l));
    }
    finalizeSpan(extractionSpan, "success", {
      model: modelUsedName,
      tokensAnalyzed: Math.min(sanitizedText.length, 12e3),
      detectedCategory: extractedData.category,
      failoverOccurred: extractionResult.failoverOccurred
    });
    addTrace(`[${modelUsedName}] Extracted procurement criteria: "${extractedData.title}" (${extractedData.referenceNumber})`);
    addTrace(`[Mastra Engine] Matched criteria against National Treasury PPPFA standard constraints (Allocation: ${extractedData.points}).`);
  } catch (error) {
    finalizeSpan(extractionSpan, "failed", { error: error.message });
    Sentry.captureException(error);
    addTrace(`[Sentry Trace] Error in LLM Extraction: ${error.message}`);
    throw error;
  }
  const reliability = analyseComplianceReliability(sanitizedText);
  const mandatory = (key) => reliability.requirements.some((r) => r.key === key && r.effect === "mandatory");
  addTrace(`[Compliance Evidence] Scanned all ${sanitizedText.length} provided characters; model context (when used) is metadata-only and capped at 10,000 characters. Official pack completeness remains unverified.`);
  const sourceCidb = detectCidbGrade(sanitizedText);
  extractedData.cidbGrading = sourceCidb;
  const complianceSpan = createSpan("South African Regulatory Checklist Evaluation", "compliance.evaluate", "Validating CSD, SARS, B-BBEE, CIDB, COIDA");
  addTrace(`[Compliance Engine] Returnables found in the tender text: CSD (${extractedData.checklist?.csd ? "listed" : "not found in text"}), SARS PIN (${extractedData.checklist?.sars ? "listed" : "not found in text"}), B-BBEE (${extractedData.checklist?.bbbee ? "listed" : "not found in text"}), CIDB (${extractedData.cidbGrading || "not found in text"}). Confirm against the tender's own returnables list.`);
  await new Promise((r) => setTimeout(r, 40));
  finalizeSpan(complianceSpan, "success", {
    csdRequired: mandatory("csd"),
    sarsRequired: mandatory("sars"),
    bbbeeRequired: mandatory("bbbee"),
    cidbGrading: extractedData.cidbGrading || null
  });
  const pack = analyseTenderPack(sanitizedText);
  const dateEvidence = explicitClosingDate(sanitizedText);
  const groundedClosingDate = !dateEvidence.conflict && !reliability.possibleAddendum && !reliability.possibleCancellation ? dateEvidence.date : null;
  if (!groundedClosingDate) {
    pack.closing = void 0;
    reliability.unknowns.push(dateEvidence.conflict ? "Conflicting explicit closing dates; verify the controlling date" : "No single controlling closing date confirmed");
  }
  pack.technical.threshold = reliability.technicalThresholdPercentage === null ? void 0 : "at least " + reliability.technicalThresholdPercentage + "%";
  const ruleBased = extractedData.title === void 0 || /rule-based/i.test(modelUsedName || "");
  const pointsSource = detectPointsSystem(sanitizedText);
  const systemMatch = sanitizedText.match(/\b(80\s*\/\s*20|90\s*\/\s*10)\b\)?\s+(?:preference\s+)?(?:point[s]?\s+)?system\s+appl(?:ies|icable)/i);
  const groundedPoints = reliability.possibleAddendum || reliability.possibleCancellation ? null : pointsSource.basis === "stated" ? pointsSource.system : systemMatch && pointsSource.system ? pointsSource.system : null;
  const tenderDoc = {
    title: ruleBased && pack.title || extractedData.title || "South African Public Sector RFP",
    referenceNumber: (ruleBased && pack.reference && (!extractedData.referenceNumber || extractedData.referenceNumber === referenceId) ? pack.reference : "") || extractedData.referenceNumber || referenceId,
    issuingDepartment: (ruleBased && pack.issuer && (!extractedData.issuingDepartment || /^Organ of State/i.test(extractedData.issuingDepartment) || !sanitizedText.slice(0, 4e3).includes(extractedData.issuingDepartment)) ? pack.issuer : "") || extractedData.issuingDepartment || "Organ of State",
    submissionPack: pack,
    complianceReliability: reliability,
    ...groundedClosingDate ? { closingDate: new Date(groundedClosingDate) } : {},
    cidbGradingRequired: extractedData.cidbGrading,
    estimatedBudget: extractedData.estimatedBudget || "Not Specified",
    province: extractedData.province || "National / South Africa",
    category: extractedData.category || "ICT & Technology",
    extractedComplianceChecklist: {
      csdRequired: mandatory("csd"),
      sarsPinRequired: mandatory("sars"),
      bbbeeRequired: mandatory("bbbee"),
      coidaRequired: mandatory("coida"),
      compulsoryBriefing: mandatory("briefing"),
      subcontracting30Percent: reliability.requirements.some((r) => r.key === "subcontracting" && r.effect === "mandatory" && /30\s*%/.test(r.quote)),
      additionalDocuments: reliability.requirements.filter((r) => r.effect === "mandatory" && !["csd", "sars", "bbbee", "briefing", "subcontracting"].includes(r.key)).map((r) => r.quote.slice(0, 240)).filter((x, i, a) => a.indexOf(x) === i)
    },
    evaluationCriteria: {
      preferencePointsSystem: groundedPoints || "unknown",
      technicalThresholdPercentage: reliability.technicalThresholdPercentage,
      ...groundedPoints === "90/10" ? { priceWeight: 90, specificGoalsWeight: 10 } : groundedPoints === "80/20" ? { priceWeight: 80, specificGoalsWeight: 20 } : {}
    },
    rawTextExcerpt: sanitizedText.slice(0, 2e3),
    // Verbatim passages (from the redacted text) behind each reported requirement.
    sourceClauses: Object.fromEntries(reliability.requirements.filter((r) => r.effect === "mandatory" || r.effect === "conditional").filter((r) => ["csd", "sars", "bbbee", "coida", "cidb", "briefing", "subcontracting", "sbd1", "sbd4", "sbd61", "cipc", "identity"].includes(r.key)).reverse().map((r) => [r.key, { clause: r.quote, ...r.page ? { page: r.page } : {} }])),
    extraRequirements: findExtraRequirements(sanitizedText),
    createdAt: /* @__PURE__ */ new Date()
  };
  const savedRecord = { ...tenderDoc, _id: `analysis-${Date.now()}`, id: `analysis-${Date.now()}` };
  const skeleton = generateBidResponseSkeleton(savedRecord, companyProfile);
  finalizeSpan(rootSpan, "success", {
    totalDurationMs: Date.now() - startTime,
    referenceNumber: savedRecord.referenceNumber,
    complianceScore: "Extraction complete - confirm requirements against the tender\u2019s own returnables list"
  });
  addTrace(`[Sentry Trace] Finalizing transaction loop. Generated structured bid skeleton (Word-compatible .doc export). Total execution latency: ${Date.now() - startTime}ms.`);
  return {
    record: savedRecord,
    traceLogs,
    spans,
    skeleton,
    usedModel: modelUsedName
  };
}

// server.ts
init_fieldCrypto();

// src/lib/server/tenderRequirements.ts
var MAX_TENANT_READINGS = 50;
var REQUIRED_FLAGS = [
  "csdRequired",
  "sarsPinRequired",
  "bbbeeRequired",
  "coidaRequired",
  "compulsoryBriefing",
  "subcontracting30Percent"
];
function requirementsFromRecord(record, readAt) {
  const checklist = record?.extractedComplianceChecklist;
  if (!checklist || typeof checklist !== "object" || Array.isArray(checklist)) return null;
  const asked = REQUIRED_FLAGS.some((flag) => checklist[flag] === true) || Array.isArray(checklist.additionalDocuments) && checklist.additionalDocuments.length > 0;
  if (!asked && !record.complianceReliability) return null;
  const cidb = typeof record?.cidbGradingRequired === "string" ? record.cidbGradingRequired.trim() : "";
  return {
    extractedComplianceChecklist: record.complianceReliability ? { ...checklist, additionalDocuments: record.complianceReliability.requirements.filter((r) => r.effect === "mandatory" && !["csd", "sars", "bbbee", "coida", "cidb", "briefing", "subcontracting"].includes(r.key)).map((r) => String(r.key)).filter((x, i, a) => a.indexOf(x) === i) } : checklist,
    ...cidb ? { cidbGradingRequired: cidb } : {},
    requirementsReadAt: readAt.toISOString(),
    ...record.complianceReliability ? { requirementsReviewRequired: true } : {}
  };
}
function usableReading(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const checklist = entry.extractedComplianceChecklist;
  if (!checklist || typeof checklist !== "object" || Array.isArray(checklist)) return null;
  const readAt = typeof entry.requirementsReadAt === "string" ? entry.requirementsReadAt : "";
  if (!readAt || Number.isNaN(Date.parse(readAt))) return null;
  const cidb = typeof entry.cidbGradingRequired === "string" ? entry.cidbGradingRequired.trim() : "";
  return {
    extractedComplianceChecklist: checklist,
    ...cidb ? { cidbGradingRequired: cidb } : {},
    requirementsReadAt: readAt,
    ...entry.requirementsReviewRequired === true ? { requirementsReviewRequired: true } : {}
  };
}
function sanitizeReadings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const out = {};
  for (const [tenantId, entry] of Object.entries(input)) {
    if (!tenantId || !tenantId.trim()) continue;
    const reading = usableReading(entry);
    if (reading) out[tenantId] = reading;
  }
  return Object.keys(out).length ? out : null;
}
function pruneReadings(map) {
  const entries = Object.entries(map);
  if (entries.length <= MAX_TENANT_READINGS) return map;
  entries.sort((a, b) => Date.parse(b[1].requirementsReadAt) - Date.parse(a[1].requirementsReadAt));
  return Object.fromEntries(entries.slice(0, MAX_TENANT_READINGS));
}
function requirementsForTenant(tender, tenantId) {
  if (!tenantId || !tender || typeof tender !== "object") return null;
  const map = sanitizeReadings(tender.requirementsByTenant);
  return map ? map[tenantId] || null : null;
}
function tenderForTenant(tender, tenantId) {
  if (!tender || typeof tender !== "object") return tender;
  const { requirementsByTenant: _readings, ...rest } = tender;
  const publicPart = typeof rest.requirementsReadAt === "string" ? (() => {
    const { extractedComplianceChecklist: _c, requirementsReadAt: _r, requirementsKnown: _k, requirementsReviewRequired: _review, complianceReliability: _reliability, ...clean3 } = rest;
    return clean3;
  })() : rest;
  const excerpt = typeof rest.rawTextExcerpt === "string" ? rest.rawTextExcerpt : "";
  const publicGrade = preserveCidbEvidence(detectCidbGrade(excerpt), publicPart.cidbGradingRequired);
  const publicView = publicGrade ? { ...publicPart, cidbGradingRequired: publicGrade } : publicPart;
  const mine = requirementsForTenant(tender, tenantId);
  if (!mine) {
    return rest.requirementsReadAt ? { ...publicView, requirementsKnown: false } : publicView;
  }
  const grade = preserveCidbEvidence(publicGrade, mine.cidbGradingRequired);
  return {
    ...publicView,
    extractedComplianceChecklist: mine.extractedComplianceChecklist,
    ...grade ? { cidbGradingRequired: grade } : {},
    requirementsReadAt: mine.requirementsReadAt,
    requirementsKnown: true,
    ...mine.requirementsReviewRequired ? { requirementsReviewRequired: true } : {}
  };
}
async function recordTenderRequirements(store, archive, referenceNumber, tenantId, record, now = /* @__PURE__ */ new Date()) {
  const ref = typeof referenceNumber === "string" ? referenceNumber.trim() : "";
  const tenant = typeof tenantId === "string" ? tenantId.trim() : "";
  if (!ref || !tenant) return false;
  const requirements = requirementsFromRecord(record, now);
  if (!requirements) return false;
  const hit = Array.from(store.entries()).find(
    ([, tender]) => tender && !tender.tenantId && tender.referenceNumber === ref
  );
  if (!hit) return false;
  const [key, existing] = hit;
  const readings = {
    ...sanitizeReadings(existing.requirementsByTenant) || {},
    [tenant]: requirements
  };
  const updated = { ...existing, requirementsByTenant: pruneReadings(readings), requirementsKnown: false };
  store.set(key, updated);
  if (archive) {
    try {
      await archive.upsert([updated]);
    } catch (err) {
      console.error(`[tender-feed] could not keep the requirements for ${ref}: ${String(err?.message || err)}`);
    }
  }
  return true;
}
async function forgetTenantReadings(store, archive, tenantId) {
  const tenant = typeof tenantId === "string" ? tenantId.trim() : "";
  if (!tenant) return 0;
  let changed = 0;
  for (const [key, tender] of Array.from(store.entries())) {
    const readings = tender?.requirementsByTenant;
    if (!readings || typeof readings !== "object" || !(tenant in readings)) continue;
    const next = { ...readings };
    delete next[tenant];
    const updated = { ...tender };
    if (Object.keys(next).length) updated.requirementsByTenant = next;
    else delete updated.requirementsByTenant;
    store.set(key, updated);
    changed += 1;
  }
  if (archive) {
    try {
      changed += await archive.removeTenantReadings(tenant);
    } catch (err) {
      console.error(`[tender-feed] could not remove a deleted account's stored readings: ${String(err?.message || err)}`);
    }
  }
  return changed;
}

// src/lib/server/ocdsSync.ts
var OCDS_BASE = "https://ocds-api.etenders.gov.za/api/OCDSReleases";
var OCDS_SOURCE_LABEL = "National Treasury eTenders open data (ocds-api.etenders.gov.za)";
var PORTAL_SOURCE_LABEL = "National Treasury eTenders portal (etenders.gov.za)";
var PORTAL_BASE = "https://www.etenders.gov.za";
var OCDS_KEY_PREFIX = "ocds:";
function createFeedStatus() {
  return { source: OCDS_SOURCE_LABEL, lastAttemptAt: null, lastSyncedAt: null, lastError: null, warning: null, openCount: 0 };
}
function clean2(text) {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}
function findCidbGrade(text) {
  return cidbCandidateText(text);
}
var NOTICE_RULES = [
  { type: "cancellation", pattern: /^\s*(?:tender\s+)?cancel(?:l)?ation\b/i },
  { type: "cancellation", pattern: /^\s*cancelled\b/i },
  { type: "cancellation", pattern: /expired\s+tender\s+validity/i },
  // Said mid-sentence, but explicitly about the tender itself.
  { type: "cancellation", pattern: /\b(?:would\s+like\s+to|wishes\s+to|hereby)\s+cancel\s+the\s+tender\b/i },
  { type: "cancellation", pattern: /\btender\s+(?:has\s+been|is|was)\s+cancel(?:l)?ed\b/i },
  // The portal sometimes appends the type to the work description instead of
  // leading with it: "... for a period of 7 years. - Cancellation".
  { type: "cancellation", pattern: /(?:^|[-\u2013:(\s])cancel(?:l)?ation\s*\)?\s*$/i },
  { type: "regret", pattern: /^\s*regret\s+letter\b/i },
  { type: "bidder_list", pattern: /^\s*list\s+of\s+(?:bidders|participants)\b/i },
  { type: "bidder_list", pattern: /^\s*publication\s+of\s+names\b/i },
  { type: "award", pattern: /^\s*award(?:ed)?(?:\s+notice)?\s*(?:of|[-:–]|\b)/i }
];
function recordNoticeType(title, description, status) {
  return noticeTypeOf(description, status) || noticeTypeOf(title, status);
}
function noticeTypeOf(text, status) {
  const t = typeof text === "string" ? text.trim() : "";
  if (t) {
    for (const rule of NOTICE_RULES) if (rule.pattern.test(t)) return rule.type;
  }
  if (typeof status === "string" && /cancel|unsuccessful/i.test(status)) return "cancellation";
  return null;
}
function mapOcdsRelease(release, now) {
  const tender = release?.tender;
  if (!tender?.id) return null;
  const end = tender.tenderPeriod?.endDate;
  const endMs = end ? Date.parse(end) : NaN;
  if (Number.isNaN(endMs) || endMs <= now.getTime()) return null;
  const description = clean2(tender.description);
  const title = clean2(tender.title) || description.slice(0, 120) || `Tender ${tender.id}`;
  const amount = Number(tender.value?.amount);
  const docs = Array.isArray(tender.documents) ? tender.documents : [];
  return {
    title,
    referenceNumber: String(tender.id),
    issuingDepartment: clean2(tender.procuringEntity?.name) || clean2(release.buyer?.name),
    closingDate: new Date(endMs).toISOString(),
    province: "",
    category: clean2(tender.mainProcurementCategory),
    estimatedBudget: amount > 0 ? `R ${amount.toLocaleString("en-ZA")}` : "",
    cidbGradingRequired: findCidbGrade(`${title} ${description}`),
    rawTextExcerpt: description,
    sourceUrl: `https://www.etenders.gov.za/Home/opportunities?id=${encodeURIComponent(String(tender.id))}`,
    documents: docs.filter((d) => typeof d?.url === "string" && d.url.startsWith("https://www.etenders.gov.za/")).map((d) => ({ title: clean2(d.title), url: d.url })),
    publishedAt: tender.tenderPeriod?.startDate || release.date || null,
    requirementsKnown: false,
    noticeType: recordNoticeType(title, description, tender.status),
    source: OCDS_SOURCE_LABEL
  };
}
var fmt = (d) => d.toISOString().slice(0, 10);
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var DEFAULT_ATTEMPT_TIMEOUT_MS = 12e3;
async function readJsonPage(doFetch, url, attemptTimeoutMs, retryDelayMs) {
  let status = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    let res;
    try {
      res = await doFetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(attemptTimeoutMs) });
    } catch {
      return { body: null, status };
    }
    status = res.status;
    if (res.ok) {
      try {
        return { body: await res.json(), status };
      } catch {
      }
    }
    if (attempt < 3) await sleep(retryDelayMs);
  }
  return { body: null, status };
}
function describeFeedFailure(portalErr, ocdsErr, source) {
  const ocds = String(ocdsErr?.message || ocdsErr);
  if (source === "ocds") return ocds;
  const portal = String(portalErr?.message || portalErr);
  const silent = (m) => /no response/i.test(m);
  if (silent(portal) && silent(ocds)) return "the portal and the open-data API both gave no response";
  return `portal: ${portal}; open-data API: ${ocds}`;
}
async function fetchOpenTenders(opts = {}) {
  const doFetch = opts.fetchImpl || fetch;
  const now = opts.now || /* @__PURE__ */ new Date();
  const days = opts.days ?? 30;
  const pageSize = opts.pageSize ?? 100;
  const maxPages = opts.maxPages ?? 30;
  const retryDelay = opts.retryDelayMs ?? 1500;
  const from = fmt(new Date(now.getTime() - days * 864e5));
  const to = fmt(new Date(now.getTime() + 864e5));
  const attemptTimeout = opts.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const byId = /* @__PURE__ */ new Map();
  let failedPages = 0;
  let okPages = 0;
  let lastStatus = 0;
  for (let page2 = 1; page2 <= maxPages; page2++) {
    const url = `${OCDS_BASE}?PageNumber=${page2}&PageSize=${pageSize}&dateFrom=${from}&dateTo=${to}`;
    const read = await readJsonPage(doFetch, url, attemptTimeout, retryDelay);
    if (read.status) lastStatus = read.status;
    const body = read.body;
    if (!body) {
      failedPages += 1;
      if (failedPages >= 3 && okPages === 0) break;
      continue;
    }
    okPages += 1;
    const releases = Array.isArray(body?.releases) ? body.releases : [];
    for (const r of releases) {
      const rec = mapOcdsRelease(r, now);
      if (rec) byId.set(rec.referenceNumber, rec);
    }
    if (releases.length < pageSize || !body?.links?.next) break;
  }
  if (okPages === 0) throw new Error(`OCDS API answered ${lastStatus || "no response"}`);
  return { records: Array.from(byId.values()), failedPages };
}
function portalDateToIso(value) {
  if (typeof value !== "string" || !value) return null;
  const hasZone = /([zZ]|[+-]\d\d:?\d\d)$/.test(value);
  const ms = Date.parse(hasZone ? value : `${value}+02:00`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
var GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function portalDocuments(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const d of list) {
    if (!d || d.active === false || typeof d.supportDocumentID !== "string" || !GUID_RE.test(d.supportDocumentID)) continue;
    const ext = /^\.[a-z0-9]{2,5}$/i.test(String(d.extension || "")) ? String(d.extension).toLowerCase() : "";
    const name = clean2(d.fileName) || `${d.supportDocumentID}${ext}`;
    out.push({
      title: name,
      url: `${PORTAL_BASE}/Home/Download?blobName=${d.supportDocumentID}${ext}&downloadedFileName=${encodeURIComponent(name)}`
    });
  }
  return out;
}
function shortTitle(text, max = 200) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > 80 ? cut.slice(0, sp) : cut).replace(/[\s,;:-]+$/, "")}...`;
}
function mapPortalRow(row, now) {
  if (!row || row.id == null) return null;
  const closing = portalDateToIso(row.closing_Date);
  if (!closing || Date.parse(closing) <= now.getTime()) return null;
  const description = clean2(row.description);
  const ref = clean2(row.tender_No) || String(row.id);
  return {
    title: shortTitle(description) || `Tender ${ref}`,
    referenceNumber: ref,
    issuingDepartment: clean2(row.department) || clean2(row.organ_of_State),
    closingDate: closing,
    province: clean2(row.province),
    category: clean2(row.category),
    estimatedBudget: "",
    cidbGradingRequired: findCidbGrade(description),
    rawTextExcerpt: description,
    sourceUrl: `${PORTAL_BASE}/Home/opportunities?id=${encodeURIComponent(String(row.id))}`,
    documents: portalDocuments(row.supportDocument),
    publishedAt: portalDateToIso(row.date_Published),
    requirementsKnown: false,
    noticeType: recordNoticeType(shortTitle(description), description, clean2(row.status)),
    source: PORTAL_SOURCE_LABEL
  };
}
async function fetchPortalOpenTenders(opts = {}) {
  const doFetch = opts.fetchImpl || fetch;
  const now = opts.now || /* @__PURE__ */ new Date();
  const length = opts.pageSize ?? 100;
  const maxPages = opts.maxPages ?? 40;
  const retryDelay = opts.retryDelayMs ?? 1500;
  const politeDelay = opts.retryDelayMs === 0 ? 0 : 400;
  const attemptTimeout = opts.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const byRef = /* @__PURE__ */ new Map();
  let failedPages = 0;
  let okPages = 0;
  let lastStatus = 0;
  let total = Infinity;
  for (let page2 = 0; page2 < maxPages && page2 * length < total; page2++) {
    const url = `${PORTAL_BASE}/Home/PaginatedTenderOpportunities?draw=${page2 + 1}&start=${page2 * length}&length=${length}&status=1&order%5B0%5D%5Bcolumn%5D=2&order%5B0%5D%5Bdir%5D=desc`;
    const read = await readJsonPage(doFetch, url, attemptTimeout, retryDelay);
    if (read.status) lastStatus = read.status;
    const body = read.body;
    if (!body || !Array.isArray(body.data)) {
      failedPages += 1;
      if (okPages === 0 && failedPages >= 2) break;
      continue;
    }
    okPages += 1;
    if (typeof body.recordsTotal === "number") total = body.recordsTotal;
    for (const row of body.data) {
      const rec = mapPortalRow(row, now);
      if (rec) byRef.set(rec.referenceNumber, rec);
    }
    if (body.data.length < length) break;
    if (politeDelay) await sleep(politeDelay);
  }
  if (okPages === 0) throw new Error(`eTenders portal answered ${lastStatus || "no response"}`);
  return { records: Array.from(byRef.values()), failedPages };
}
async function refreshOcdsFeed(store, status, opts = {}) {
  const now = opts.now || /* @__PURE__ */ new Date();
  status.lastAttemptAt = now.toISOString();
  try {
    let result;
    let sourceLabel = PORTAL_SOURCE_LABEL;
    try {
      if (opts.source === "ocds") throw new Error("portal skipped");
      result = await fetchPortalOpenTenders({ ...opts, now });
    } catch (portalErr) {
      if (opts.source === "portal") throw portalErr;
      try {
        result = await fetchOpenTenders({ ...opts, now });
        sourceLabel = OCDS_SOURCE_LABEL;
      } catch (ocdsErr) {
        throw new Error(describeFeedFailure(portalErr, ocdsErr, opts.source));
      }
    }
    const { records, failedPages } = result;
    status.source = sourceLabel;
    const carried = /* @__PURE__ */ new Map();
    for (const [key, record] of store.entries()) {
      if (!key.startsWith(OCDS_KEY_PREFIX)) continue;
      if (typeof record?.referenceNumber !== "string") continue;
      const readings = sanitizeReadings(record.requirementsByTenant);
      if (!readings) continue;
      carried.set(record.referenceNumber, { requirementsByTenant: readings });
    }
    for (const key of Array.from(store.keys())) if (key.startsWith(OCDS_KEY_PREFIX)) store.delete(key);
    for (const r of records) {
      const keep = carried.get(r.referenceNumber);
      store.set(OCDS_KEY_PREFIX + r.referenceNumber, keep ? { ...r, ...keep } : r);
    }
    status.openCount = records.length;
    status.lastSyncedAt = now.toISOString();
    status.lastError = null;
    status.warning = failedPages > 0 ? `${failedPages} page${failedPages === 1 ? "" : "s"} could not be read; the list may be incomplete.` : null;
  } catch (err) {
    status.lastError = String(err?.message || err).slice(0, 200);
  }
  return status;
}

// src/lib/server/feedSnapshot.ts
var SNAPSHOT_ID = "current";
var MAX_RECORDS = 5e3;
function createMemoryFeedSnapshotStore() {
  let stored = null;
  return {
    async read() {
      return stored;
    },
    async write(json) {
      stored = json;
    }
  };
}
function createPostgresFeedSnapshotStore(pool) {
  let tableReady = null;
  const ensureTable = () => {
    if (!tableReady) {
      tableReady = pool.query(`CREATE TABLE IF NOT EXISTS foundation_feed_snapshot (
  id text PRIMARY KEY,
  saved_at timestamptz NOT NULL,
  payload jsonb NOT NULL
)`).then(() => void 0).catch(() => void 0);
    }
    return tableReady;
  };
  return {
    async read() {
      await ensureTable();
      const { rows } = await pool.query("SELECT payload FROM foundation_feed_snapshot WHERE id = $1", [SNAPSHOT_ID]);
      const payload = rows[0]?.payload;
      if (payload == null) return null;
      return typeof payload === "string" ? payload : JSON.stringify(payload);
    },
    async write(json) {
      await ensureTable();
      await pool.query(
        `INSERT INTO foundation_feed_snapshot (id, saved_at, payload) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET saved_at = EXCLUDED.saved_at, payload = EXCLUDED.payload`,
        [SNAPSHOT_ID, /* @__PURE__ */ new Date(), json]
      );
    }
  };
}
function parseFeedSnapshot(raw2) {
  if (!raw2) return null;
  let value;
  try {
    value = JSON.parse(raw2);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const status = value.status;
  const records = value.records;
  if (!status || typeof status !== "object" || !Array.isArray(records)) return null;
  if (records.length > MAX_RECORDS) return null;
  const syncedAt = typeof status.lastSyncedAt === "string" && !Number.isNaN(Date.parse(status.lastSyncedAt)) ? status.lastSyncedAt : null;
  if (!syncedAt) return null;
  const kept = records.filter((r) => r && typeof r === "object" && !Array.isArray(r) && typeof r.referenceNumber === "string" && r.referenceNumber.trim().length > 0 && typeof r.closingDate === "string" && !Number.isNaN(Date.parse(r.closingDate)));
  if (records.length > 0 && kept.length === 0) return null;
  return {
    savedAt: syncedAt,
    status: {
      source: typeof status.source === "string" && status.source ? status.source : OCDS_SOURCE_LABEL,
      // The sync that produced this list is over: there is no attempt in flight
      // and no error to report, so neither is carried across a restart.
      lastAttemptAt: null,
      lastSyncedAt: syncedAt,
      lastError: null,
      warning: typeof status.warning === "string" ? status.warning : null,
      openCount: kept.length
    },
    records: kept
  };
}
function snapshotJson(status, tenderStore) {
  if (!status.lastSyncedAt || status.lastError) return null;
  const records = [...tenderStore.entries()].filter(([key]) => key.startsWith(OCDS_KEY_PREFIX)).map(([, record]) => record);
  if (!records.length) return null;
  return JSON.stringify({ savedAt: status.lastSyncedAt, status, records });
}
async function saveFeedSnapshot(store, status, tenderStore) {
  if (!store) return false;
  const json = snapshotJson(status, tenderStore);
  if (!json) return false;
  try {
    await store.write(json);
    return true;
  } catch (err) {
    console.error(`[tender-feed] could not keep the last good list: ${String(err?.message || err)}`);
    return false;
  }
}
async function restoreFeedSnapshot(store, tenderStore, status) {
  if (!store) return false;
  let raw2 = null;
  try {
    raw2 = await store.read();
  } catch (err) {
    console.error(`[tender-feed] could not read the last good list: ${String(err?.message || err)}`);
    return false;
  }
  const snapshot = parseFeedSnapshot(raw2);
  if (!snapshot) return false;
  for (const key of Array.from(tenderStore.keys())) if (key.startsWith(OCDS_KEY_PREFIX)) tenderStore.delete(key);
  for (const record of snapshot.records) tenderStore.set(OCDS_KEY_PREFIX + record.referenceNumber, record);
  status.source = snapshot.status.source;
  status.lastAttemptAt = null;
  status.lastSyncedAt = snapshot.status.lastSyncedAt;
  status.lastError = null;
  status.warning = snapshot.status.warning;
  status.openCount = snapshot.records.length;
  return true;
}

// src/lib/server/tenderArchive.ts
var ARCHIVE_RETENTION_DAYS = 90;
var CHUNK = 100;
var MAX_ROWS = 5e3;
function usableArchivedTender(record) {
  return Boolean(record) && typeof record === "object" && !Array.isArray(record) && typeof record.referenceNumber === "string" && record.referenceNumber.trim().length > 0 && typeof record.closingDate === "string" && !Number.isNaN(Date.parse(record.closingDate));
}
function createMemoryTenderArchive() {
  const rows = /* @__PURE__ */ new Map();
  let storedAt = null;
  return {
    async readAll() {
      return Array.from(rows.values());
    },
    async upsert(records) {
      let written = 0;
      for (const record of records) {
        if (!usableArchivedTender(record)) continue;
        rows.set(record.referenceNumber, record);
        written += 1;
      }
      if (written) storedAt = (/* @__PURE__ */ new Date()).toISOString();
      return written;
    },
    async lastStoredAt() {
      return storedAt;
    },
    async removeTenantReadings(tenantId) {
      let changed = 0;
      for (const [ref, row] of rows) {
        const readings = row?.requirementsByTenant;
        if (!readings || typeof readings !== "object" || !(tenantId in readings)) continue;
        const next = { ...readings };
        delete next[tenantId];
        const updated = { ...row };
        if (Object.keys(next).length) updated.requirementsByTenant = next;
        else delete updated.requirementsByTenant;
        rows.set(ref, updated);
        changed += 1;
      }
      return changed;
    }
  };
}
function createPostgresTenderArchive(pool) {
  let tableReady = null;
  const ensureTable = () => {
    if (!tableReady) {
      tableReady = pool.query(`CREATE TABLE IF NOT EXISTS foundation_tenders (
  reference_number text PRIMARY KEY,
  closing_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  payload jsonb NOT NULL
)`).then(() => void 0).catch(() => void 0);
    }
    return tableReady;
  };
  return {
    async readAll() {
      await ensureTable();
      const { rows } = await pool.query(
        "SELECT payload FROM foundation_tenders ORDER BY closing_at DESC LIMIT $1",
        [MAX_ROWS]
      );
      return rows.map((row) => typeof row.payload === "string" ? safeParse(row.payload) : row.payload).filter(usableArchivedTender);
    },
    async upsert(records) {
      await ensureTable();
      const list = records.filter(usableArchivedTender);
      let written = 0;
      for (let i = 0; i < list.length; i += CHUNK) {
        const chunk = list.slice(i, i + CHUNK);
        const values = [];
        const tuples = [];
        chunk.forEach((record, n) => {
          const base = n * 3;
          tuples.push(`($${base + 1}, $${base + 2}, now(), $${base + 3}::jsonb)`);
          values.push(record.referenceNumber, record.closingDate, JSON.stringify(record));
        });
        await pool.query(
          `INSERT INTO foundation_tenders (reference_number, closing_at, last_seen_at, payload)
           VALUES ${tuples.join(", ")}
           ON CONFLICT (reference_number) DO UPDATE
             SET closing_at = EXCLUDED.closing_at, last_seen_at = now(), payload = EXCLUDED.payload`,
          values
        );
        written += chunk.length;
      }
      const cutoff = new Date(Date.now() - ARCHIVE_RETENTION_DAYS * 24 * 60 * 60 * 1e3);
      await pool.query("DELETE FROM foundation_tenders WHERE closing_at < $1", [cutoff]);
      return written;
    },
    async removeTenantReadings(tenantId) {
      await ensureTable();
      const { rows } = await pool.query("SELECT reference_number, payload FROM foundation_tenders", []);
      let changed = 0;
      for (const row of rows) {
        const payload = typeof row.payload === "string" ? safeParse(row.payload) : row.payload;
        const readings = payload?.requirementsByTenant;
        if (!readings || typeof readings !== "object" || !(tenantId in readings)) continue;
        const next = { ...readings };
        delete next[tenantId];
        const updated = { ...payload };
        if (Object.keys(next).length) updated.requirementsByTenant = next;
        else delete updated.requirementsByTenant;
        await pool.query("UPDATE foundation_tenders SET payload = $2::jsonb WHERE reference_number = $1", [row.reference_number, JSON.stringify(updated)]);
        changed += 1;
      }
      return changed;
    },
    async lastStoredAt() {
      await ensureTable();
      const { rows } = await pool.query("SELECT max(last_seen_at) AS seen FROM foundation_tenders");
      const seen = rows[0]?.seen;
      if (!seen) return null;
      const at = seen instanceof Date ? seen : new Date(seen);
      return Number.isNaN(at.getTime()) ? null : at.toISOString();
    }
  };
}
function safeParse(json) {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
async function archiveTenders(store, records) {
  if (!store || !records.length) return 0;
  try {
    return await store.upsert(records);
  } catch (err) {
    console.error(`[tender-feed] could not keep the tender list in the database: ${String(err?.message || err)}`);
    return 0;
  }
}

// src/lib/services/localModelDetector.ts
var COMMON_LOCAL_ENDPOINTS = [
  { url: "http://localhost:11434", runner: "ollama", type: "ollama" },
  { url: "http://127.0.0.1:11434", runner: "ollama", type: "ollama" },
  { url: "http://localhost:1234", runner: "lmstudio", type: "openai" },
  { url: "http://localhost:8000", runner: "vllm", type: "openai" }
];
async function probeEndpoint(url, timeoutMs = 400) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, {
      method: "GET",
      headers: { "Accept": "application/json" },
      signal: controller.signal
    });
    clearTimeout(timer);
    if (res.ok) {
      const json = await res.json().catch(() => ({}));
      return { reachable: true, data: json };
    }
    return { reachable: false, error: `HTTP ${res.status}` };
  } catch (err) {
    return { reachable: false, error: err.name === "AbortError" ? "Connection timed out" : err.message };
  }
}
async function detectLocalModels(customEndpoint) {
  const testedEndpoints = [];
  const detectedModels = [];
  let isLocalServerRunning = false;
  let activeRunner;
  let activeEndpoint;
  const isHttpsBrowser = typeof window !== "undefined" && window.location.protocol === "https:";
  if (isHttpsBrowser && !customEndpoint) {
    return {
      isLocalServerRunning: false,
      detectedModels: [],
      hasGemma: false,
      hasLlama31: false,
      cloudFailoverActive: true,
      message: "Cloud LLM Failover active (Google Gemini 2.5 Flash / Statutory Engine). Air-gapped local model execution is supported on local development instances (http://localhost:3000).",
      testedEndpoints: [{ url: "http://localhost:11434", reachable: false, error: "HTTPS browser mixed-content boundary (Cloud failover active)" }]
    };
  }
  const endpointsToTest = customEndpoint ? [{ url: customEndpoint, runner: "custom", type: "openai" }, ...COMMON_LOCAL_ENDPOINTS] : COMMON_LOCAL_ENDPOINTS;
  const probeResults = await Promise.allSettled(
    endpointsToTest.map(async (ep) => {
      const probeUrl = ep.runner === "ollama" ? `${ep.url}/api/tags` : `${ep.url}/v1/models`;
      const probe = await probeEndpoint(probeUrl, 400);
      return { ep, probeUrl, probe };
    })
  );
  for (const result of probeResults) {
    if (result.status !== "fulfilled") continue;
    const { ep, probeUrl, probe } = result.value;
    testedEndpoints.push({ url: probeUrl, reachable: probe.reachable, error: probe.error });
    if (probe.reachable && !isLocalServerRunning) {
      if (ep.runner === "ollama" && probe.data?.models && Array.isArray(probe.data.models)) {
        isLocalServerRunning = true;
        activeRunner = "ollama";
        activeEndpoint = ep.url;
        for (const m of probe.data.models) {
          const modelName = m.name || m.model || "";
          const lower = modelName.toLowerCase();
          const isGemma = lower.includes("gemma");
          const isLlama31 = lower.includes("llama3.1") || lower.includes("llama-3.1") || lower.includes("llama3") && lower.includes("8b");
          detectedModels.push({
            id: modelName,
            name: modelName,
            runner: "ollama",
            endpoint: `${ep.url}/v1`,
            isGemma,
            isLlama31,
            sizeBytes: m.size,
            family: m.details?.family || "llama/gemma",
            format: m.details?.format || "gguf"
          });
        }
      } else if (probe.data?.data && Array.isArray(probe.data.data)) {
        isLocalServerRunning = true;
        activeRunner = ep.runner;
        activeEndpoint = `${ep.url}/v1`;
        for (const m of probe.data.data) {
          const modelId = m.id || "";
          const lower = modelId.toLowerCase();
          const isGemma = lower.includes("gemma");
          const isLlama31 = lower.includes("llama3.1") || lower.includes("llama-3.1") || lower.includes("llama3") && lower.includes("8b");
          detectedModels.push({
            id: modelId,
            name: modelId,
            runner: ep.runner,
            endpoint: `${ep.url}/v1`,
            isGemma,
            isLlama31
          });
        }
      }
    }
  }
  const hasGemma = detectedModels.some((m) => m.isGemma);
  const hasLlama31 = detectedModels.some((m) => m.isLlama31);
  let recommendedLocalModel;
  if (hasLlama31) {
    recommendedLocalModel = detectedModels.find((m) => m.isLlama31)?.id;
  } else if (hasGemma) {
    recommendedLocalModel = detectedModels.find((m) => m.isGemma)?.id;
  } else if (detectedModels.length > 0) {
    recommendedLocalModel = detectedModels[0].id;
  }
  let message = "";
  if (isLocalServerRunning && (hasLlama31 || hasGemma)) {
    message = `Local ${activeRunner?.toUpperCase()} runner active! Detected ${detectedModels.length} models including ${hasLlama31 ? "Llama 3.1 8B" : ""} ${hasGemma ? "Gemma 2" : ""}. Tasks run locally with automatic cloud failover.`;
  } else if (isLocalServerRunning) {
    message = `Local ${activeRunner?.toUpperCase()} server active at ${activeEndpoint}, but Gemma or Llama 3.1 8B not yet pulled. Cloud failover ready.`;
  } else {
    message = `No local LLM server active on localhost. Automatic Cloud LLM failover active (Gemini 2.5 Flash / Statutory Engine) for all tasks.`;
  }
  return {
    isLocalServerRunning,
    activeRunner,
    activeEndpoint,
    detectedModels,
    hasGemma,
    hasLlama31,
    recommendedLocalModel,
    cloudFailoverActive: true,
    message,
    testedEndpoints
  };
}

// src/lib/server/tenderFeed.ts
init_fieldCrypto();

// src/lib/server/morningShortlist.ts
var DAY_MS = 24 * 60 * 60 * 1e3;
var SAST_OFFSET_MS = 2 * 60 * 60 * 1e3;
var DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
function parseClosingDate(value) {
  if (!value) return null;
  if (typeof value === "string" && DATE_ONLY.test(value.trim())) {
    const d2 = /* @__PURE__ */ new Date(`${value.trim()}T23:59:59.999+02:00`);
    return Number.isNaN(d2.getTime()) ? null : d2;
  }
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
function sastDayNumber(d) {
  return Math.floor((d.getTime() + SAST_OFFSET_MS) / DAY_MS);
}
function parseCidbGradings(value) {
  if (!value) return [];
  const out = [];
  for (const m of cidbTokens(value)) {
    out.push({ grade: Number(m[1]), className: m[2].toUpperCase(), pe: /PE$/i.test(m[0]) });
  }
  return out;
}
function meetsGrade(held, required) {
  if (required.pe) {
    return held.pe && held.grade + 1 >= required.grade;
  }
  return held.grade >= required.grade;
}
function clearsOnlyOnPeUplift(need, have) {
  const holdsNamedGrade = need.some((req) => have.some((h) => h.className === req.className && h.grade >= req.grade && (!req.pe || h.pe)));
  if (holdsNamedGrade) return false;
  return need.some((req) => req.pe && have.some((h) => h.className === req.className && h.pe && h.grade < req.grade && h.grade + 1 >= req.grade));
}
function cidbQualifies(required, held) {
  const need = parseCidbGradings(required);
  if (need.length === 0) return !required?.trim();
  const have = parseCidbGradings(held);
  if (have.length === 0) return false;
  const logic = cidbGradingLogic(required);
  if (logic === "review") return false;
  const matches = (req) => have.some((h) => h.className === req.className && meetsGrade(h, req));
  return logic === "all" ? need.every(matches) : need.some(matches);
}
function cidbGap(required, held) {
  const need = parseCidbGradings(required);
  const have = parseCidbGradings(held);
  if (have.length === 0) {
    return `Tender requires CIDB ${required}; "${held}" is not a readable CIDB grading (one digit and two letters, e.g. 6CE).`;
  }
  if (cidbGradingLogic(required) === "all") {
    const missing = need.filter((req) => !have.some((h) => h.className === req.className && meetsGrade(h, req)));
    return `Tender requires every listed CIDB grading; profile still needs ${missing.map((req) => req.grade + req.className).join(", ")}.`;
  }
  const sameClass = need.some((r) => have.some((h) => h.className === r.className));
  if (!sameClass) {
    return `Tender requires CIDB ${required}; profile holds ${held} - a different class of works, and each CIDB class is its own register.`;
  }
  return `Tender requires CIDB ${required}; profile holds ${held} - below the grade the tender asks for.`;
}
function rankTenderAgainstProfile(tender, profile, now) {
  if (tender.noticeType) return null;
  const closing = parseClosingDate(tender.closingDate);
  if (!closing) return null;
  if (closing.getTime() <= now.getTime()) return null;
  const daysToClose = Math.max(0, sastDayNumber(closing) - sastDayNumber(now));
  const checklist = tender.extractedComplianceChecklist || {};
  const requirementsKnown = Boolean(tender.complianceReliability || Object.entries(checklist).some(([k, v]) => k === "additionalDocuments" ? Array.isArray(v) && v.length > 0 : v === true));
  const met = [];
  const gaps = [];
  const review = [];
  let applicable = 0;
  const check = (required, ok, metText, gapText) => {
    if (!required) return;
    applicable += 1;
    if (ok) met.push(metText);
    else gaps.push(gapText);
  };
  const hasCsd = Boolean((profile.csdNumber || "").trim());
  check(
    checklist.csdRequired,
    hasCsd,
    "CSD registration on file.",
    "Tender requires CSD registration; profile has no CSD number on file."
  );
  const hasSarsPin = Boolean((profile.taxComplianceStatusPin || "").trim());
  if (checklist.sarsPinRequired && profile.taxComplianceStatusPinUnavailable && !hasSarsPin) {
    applicable += 1;
    review.push("A SARS PIN was saved but cannot currently be read or verified. Confirm the PIN and tax status before bidding.");
  } else check(
    checklist.sarsPinRequired,
    hasSarsPin,
    "SARS Tax Compliance Status PIN on file.",
    "Tender requires a SARS Tax Compliance Status PIN; profile has none on file."
  );
  const hasBbbee = typeof profile.bbbeeLevel === "number" && profile.bbbeeLevel >= 1 && profile.bbbeeLevel <= 8;
  check(
    checklist.bbbeeRequired,
    hasBbbee,
    `B-BBEE level ${profile.bbbeeLevel} on file.`,
    "Tender requires a B-BBEE level; profile has none on file."
  );
  check(
    checklist.coidaRequired,
    Boolean(profile.coidaGoodStandingValid),
    "COIDA letter of good standing marked valid.",
    "Tender requires COIDA good standing; profile does not have it marked valid."
  );
  if (checklist.compulsoryBriefing === true) {
    review.push("Tender requires a compulsory briefing: confirm you can attend before you bid.");
  }
  if (checklist.subcontracting30Percent === true) {
    review.push("Tender requires 30% subcontracting to designated groups: confirm you can meet it.");
  }
  if (tender.cidbGradingRequired) {
    applicable += 1;
    const held = (profile.cidbGrading || "").trim();
    const need = parseCidbGradings(tender.cidbGradingRequired);
    const have = parseCidbGradings(held);
    if (need.length === 0) {
      review.push(`The tender states a CIDB grading ("${tender.cidbGradingRequired}") that is not a readable class and grade: check the tender document.`);
    } else if (cidbGradingLogic(tender.cidbGradingRequired) === "review") {
      review.push("CIDB: Check the official tender pack to confirm which grades are mandatory together and which are alternatives.");
    } else if (cidbQualifies(tender.cidbGradingRequired, held)) {
      if (clearsOnlyOnPeUplift(need, have)) {
        review.push(`You hold CIDB ${held} and the tender names ${tender.cidbGradingRequired}. This app does not decide whether that qualifies: verify the tender's own wording and current CIDB guidance.`);
      } else {
        met.push(`Declared CIDB grading ${held} matches the grade/class evidence ${tender.cidbGradingRequired}; verify the current registration.`);
      }
    } else if (held) {
      gaps.push(cidbGap(tender.cidbGradingRequired, held));
    } else {
      gaps.push(`Tender requires CIDB ${tender.cidbGradingRequired}; profile has no CIDB grading on file.`);
    }
  }
  if (checklist.csdRequired && hasCsd) review.push("CSD number on file is not independent proof of current registration.");
  if (checklist.sarsPinRequired && hasSarsPin) review.push("A saved SARS PIN is not verification of current tax compliance.");
  if (checklist.bbbeeRequired && hasBbbee) review.push("Saved B-BBEE level is not verified proof of the tender condition or points claim.");
  if (checklist.coidaRequired && profile.coidaGoodStandingValid) review.push("Confirm the actual COIDA letter and its validity; a profile declaration is not evidence.");
  if (Array.isArray(checklist.additionalDocuments) && checklist.additionalDocuments.length) review.push("Tender-specific returnables still need evidence: " + checklist.additionalDocuments.length + " listed item(s).");
  if (requirementsKnown) review.push("Profile matching does not verify the full official tender pack, all mandatory returnables, addenda or bidder evidence. Complete the documented application checks before treating the bid as ready.");
  let score = applicable === 0 ? 0.5 : met.length / applicable;
  const tenderProvince = (tender.province || "").toLowerCase();
  const profileProvince = (profile.province || "").toLowerCase();
  if (tenderProvince && profileProvince) {
    if (tenderProvince === profileProvince || tenderProvince === "national") {
      score += 0.1;
      met.push(tenderProvince === "national" ? "National tender; open to every province." : `Same province as the profile (${tender.province}).`);
    } else {
      score -= 0.1;
      gaps.push(`Tender is in ${tender.province}; profile is registered in ${profile.province}.`);
    }
  }
  score = Math.max(0, Math.min(1, score));
  let verdict = gaps.length === 0 ? "ready" : gaps.length === 1 ? "close" : "gaps";
  const manualReview = review.length > 0 && gaps.length === 0 && requirementsKnown;
  if (verdict === "ready" && review.length > 0) verdict = "close";
  if (!requirementsKnown) {
    verdict = "unchecked";
    gaps.push("Requirements not read yet. Use Analyze on the tender document to check CSD, SARS, B-BBEE and COIDA.");
    score = Math.min(score, 0.5);
  }
  return {
    title: tender.title || "Untitled tender",
    referenceNumber: tender.referenceNumber || "",
    issuingDepartment: tender.issuingDepartment || "",
    province: tender.province || "",
    category: tender.category || "",
    closingDate: closing.toISOString(),
    daysToClose,
    estimatedBudget: tender.estimatedBudget || "",
    verdict,
    score,
    metCount: met.length,
    gapCount: gaps.length,
    gaps,
    met,
    review,
    manualReview
  };
}
var VERDICT_ORDER = { ready: 0, close: 1, unchecked: 2, gaps: 3 };
function buildMorningShortlist(tenders, profile, now) {
  return tenders.map((t) => rankTenderAgainstProfile(t, profile, now)).filter((x) => x !== null).sort(
    (a, b) => VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] || b.score - a.score || a.daysToClose - b.daysToClose
  );
}

// src/lib/services/docxReader.ts
import zlib from "node:zlib";
var MAX_XML_BYTES = 30 * 1024 * 1024;
function isZip(buf) {
  return buf.length > 4 && buf[0] === 80 && buf[1] === 75 && buf[2] === 3 && buf[3] === 4;
}
function isOle(buf) {
  return buf.length > 8 && buf[0] === 208 && buf[1] === 207 && buf[2] === 17 && buf[3] === 224;
}
function readZipEntry(buf, wanted) {
  const min = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 101010256) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 33639248) return null;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    if (name === wanted) {
      if (usize > MAX_XML_BYTES) return null;
      if (off + 30 > buf.length) return null;
      const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
      const raw2 = buf.subarray(start, start + csize);
      if (method === 0) return raw2;
      if (method === 8) {
        try {
          return zlib.inflateRawSync(raw2, { maxOutputLength: MAX_XML_BYTES });
        } catch {
          return null;
        }
      }
      return null;
    }
    p += 46 + nlen + elen + clen;
  }
  return null;
}
var ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
var decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === "#") {
    const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 1114112 ? String.fromCodePoint(code) : "";
  }
  return ENT[e.toLowerCase()] ?? m;
});
function readDocx(data) {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const xmlBuf = isZip(buf) ? readZipEntry(buf, "word/document.xml") : null;
  if (!xmlBuf) return { ok: false, text: "", error: "not a readable Word (.docx) file" };
  const xml = xmlBuf.toString("utf8");
  const lines2 = [];
  for (const para of xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    let line = "";
    for (const tok of para[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<\/w:tc>/g)) {
      if (tok[0] === "</w:tc>") line += "	";
      else if (tok[0].startsWith("<w:tab")) line += "	";
      else if (tok[0].startsWith("<w:br")) line += "\n";
      else line += decode(tok[1]);
    }
    lines2.push(line.replace(/[ \t]+$/g, ""));
  }
  const text = lines2.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { ok: true, text };
}

// src/lib/server/ocr.ts
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { PDFParse as PDFParse2 } from "pdf-parse";
var OCR_MAX_PAGES = 30;
var OCR_TIME_BUDGET_MS = Number(process.env.OCR_TIME_BUDGET_MS) > 0 ? Number(process.env.OCR_TIME_BUDGET_MS) : 15e3;
var OcrBusyError = class extends Error {
  constructor() {
    super("Another scanned document is being read. Try again in a minute.");
  }
};
var busy = false;
function modelDir() {
  const req = createRequire(path.join(process.cwd(), "package.json"));
  return path.dirname(req.resolve("@tesseract.js-data/eng/package.json")) + "/4.0.0_best_int";
}
function ocrAvailable() {
  try {
    return fs.existsSync(path.join(modelDir(), "eng.traineddata.gz"));
  } catch {
    return false;
  }
}
async function ocrPdf(data, opts = {}) {
  if (busy) throw new OcrBusyError();
  busy = true;
  const started = Date.now();
  const maxPages = opts.maxPages ?? OCR_MAX_PAGES;
  const budget = opts.budgetMs ?? OCR_TIME_BUDGET_MS;
  const parser = new PDFParse2({ data });
  let worker = null;
  try {
    const { createWorker } = await import("tesseract.js");
    const info = await parser.getInfo();
    const totalPages = info.total || info.pages?.length || 1;
    opts.onProgress?.(0, Math.min(totalPages, maxPages));
    worker = await createWorker("eng", 1, { langPath: modelDir(), gzip: true, cacheMethod: "none" });
    const parts = [];
    let pagesRead = 0;
    for (let p = 1; p <= Math.min(totalPages, maxPages); p++) {
      if (Date.now() - started > budget) break;
      const shot = await parser.getScreenshot({ partial: [p], scale: 2, imageBuffer: true, imageDataUrl: false });
      const img = shot.pages?.[0]?.data;
      if (!img) break;
      const { data: out } = await worker.recognize(Buffer.from(img));
      parts.push(String(out.text || "").trim());
      parts.push(`-- ${p} of ${totalPages} --`);
      pagesRead++;
      opts.onProgress?.(pagesRead, Math.min(totalPages, maxPages));
    }
    const text = parts.filter(Boolean).join("\n").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    return { text, pagesRead, totalPages, stoppedEarly: pagesRead < totalPages };
  } finally {
    busy = false;
    try {
      await worker?.terminate();
    } catch {
    }
    try {
      await parser.destroy();
    } catch {
    }
  }
}

// src/lib/server/documentText.ts
var MIN_TEXT = 40;
var head = (b) => Buffer.from(b.subarray(0, 2048)).toString("latin1");
var isHtml = (b) => /^\s*(<!doctype html|<html|<\?xml)/i.test(head(b)) || /urn:schemas-microsoft-com:office:word/i.test(head(b));
var isRtf = (b) => head(b).trimStart().startsWith("{\\rtf");
var ENT2 = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function htmlToText(html) {
  return html.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<(br|\/p|\/h[1-6]|\/tr|\/li|\/div|\/table)[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, " | ").replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, e) => ENT2[e]).replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
function rtfToText(rtf) {
  return rtf.replace(/\{\\\*[^{}]*\}/g, "").replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(par|line|row)\b ?/g, "\n").replace(/\\tab\b ?/g, " ").replace(/\\[a-z]+-?\d* ?/gi, "").replace(/[{}]/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
var isOwnSkeleton = (t) => /Draft Bid Response Framework/i.test(t) && /Not ready for submission/i.test(t);
var isPdf = (b) => b.length > 5 && Buffer.from(b.subarray(0, 5)).toString("latin1") === "%PDF-";
async function readDocumentText(buf, opts = {}) {
  if (isPdf(buf)) {
    const parsed = await extractTextFromPdf(buf);
    const text = (parsed.text || "").trim();
    const real = text.replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, "").trim();
    if (parsed.success && real.length >= MIN_TEXT) return { ok: true, kind: "pdf", text, pageCount: parsed.pageCount, parsed };
    if (opts.allowOcr === false) return { ok: false, failure: "no_text", detail: "scanned PDF" };
    if (!ocrAvailable()) return { ok: false, failure: "ocr_unavailable" };
    try {
      const o = await ocrPdf(new Uint8Array(buf), opts.ocr || {});
      const ocrReal = o.text.replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gm, "").trim();
      if (ocrReal.length < MIN_TEXT) return { ok: false, failure: "no_text", detail: "OCR found no readable text" };
      return { ok: true, kind: "pdf-ocr", text: o.text, pageCount: o.totalPages, ocr: { pagesRead: o.pagesRead, totalPages: o.totalPages, stoppedEarly: o.stoppedEarly } };
    } catch (err) {
      if (err instanceof OcrBusyError) return { ok: false, failure: "ocr_busy" };
      return { ok: false, failure: "bad_file", detail: "OCR failed" };
    }
  }
  if (isZip(buf)) {
    const d = readDocx(buf);
    if (!d.ok) return { ok: false, failure: "unsupported", detail: "zip, Excel or PowerPoint file" };
    if (d.text.length < MIN_TEXT) return { ok: false, failure: "no_text", detail: "Word file has no text" };
    return { ok: true, kind: "docx", text: d.text };
  }
  if (isHtml(buf) || isRtf(buf)) {
    const rtf = isRtf(buf);
    const text = rtf ? rtfToText(buf.toString("latin1")) : htmlToText(buf.toString("utf8"));
    if (isOwnSkeleton(text)) return { ok: false, failure: "own_skeleton" };
    if (text.length < MIN_TEXT) return { ok: false, failure: "no_text", detail: "Word file has no text" };
    return { ok: true, kind: rtf ? "rtf" : "html", text };
  }
  if (isOle(buf)) return { ok: false, failure: "old_doc", detail: "old Word .doc or Excel .xls (save as .docx)" };
  return { ok: false, failure: "unsupported", detail: "unknown file type" };
}

// src/lib/server/portalDocument.ts
var PORTAL_HOST = "www.etenders.gov.za";
var MAX_DOC_BYTES = 25 * 1024 * 1024;
var MAX_DOCS_PER_TENDER = 3;
var MAX_TEXT_CHARS = 15e5;
var FETCH_TIMEOUT_MS = 45e3;
function isPortalDownloadUrl(raw2) {
  try {
    const u = new URL(raw2);
    return u.protocol === "https:" && u.hostname.toLowerCase() === PORTAL_HOST && u.pathname.toLowerCase() === "/home/download";
  } catch {
    return false;
  }
}
async function readCapped(res, cap) {
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > cap) return null;
  if (!res.body) {
    const b = Buffer.from(await res.arrayBuffer());
    return b.length > cap ? null : b;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel().catch(() => void 0);
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}
async function readPortalDocument(doc, opts = {}) {
  const title = doc.title || "document";
  if (!isPortalDownloadUrl(doc.url)) return { ok: false, failure: "not_allowed", title };
  const doFetch = opts.fetchImpl || fetch;
  const cap = opts.maxBytes ?? MAX_DOC_BYTES;
  let buf;
  try {
    const res = await doFetch(doc.url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { "user-agent": "TenderAgent/1.0 (public tender documents)" } });
    if (!res.ok) return { ok: false, failure: "upstream", detail: `portal answered ${res.status}`, title };
    buf = await readCapped(res, cap);
  } catch (err) {
    return { ok: false, failure: "upstream", detail: err?.name === "TimeoutError" ? "portal timed out" : "portal not reachable", title };
  }
  if (!buf) return { ok: false, failure: "too_large", detail: `over ${Math.round(cap / 1024 / 1024)} MB`, title };
  const got = await readDocumentText(buf);
  if (!got.ok) {
    const failure = got.failure === "unsupported" || got.failure === "bad_file" ? "not_pdf" : got.failure === "ocr_busy" ? "ocr_busy" : got.failure === "ocr_unavailable" ? "ocr_unavailable" : "no_text";
    return { ok: false, failure, detail: got.detail, title, bytes: buf.length };
  }
  return { ok: true, title, text: got.text, pageCount: got.pageCount, bytes: buf.length, kind: got.kind, ocr: got.ocr };
}
var REASON = {
  not_allowed: "link is not an eTenders download",
  too_large: "file is too large to read here",
  not_pdf: "not a PDF or Word (.docx) file, so it is not read here",
  upstream: "the portal did not return it",
  no_text: "no readable text found, even after trying OCR",
  ocr_busy: "another scanned document is being read, try again in a minute",
  ocr_unavailable: "it is a scan and OCR is not available on this server"
};
async function readTenderDocuments(docs, opts = {}) {
  const empty = { text: "", truncated: false, read: [], skipped: [] };
  if (!docs.length) {
    return { success: false, ...empty, error: "no_document", message: "The eTenders portal lists no document for this tender." };
  }
  const read = [];
  const skipped = [];
  const parts = [];
  let tried = 0;
  for (const d of docs) {
    if (tried >= MAX_DOCS_PER_TENDER) {
      skipped.push({ title: d.title, reason: `only the first ${MAX_DOCS_PER_TENDER} documents are read` });
      continue;
    }
    tried++;
    const r = await readPortalDocument(d, opts);
    if (r.ok && r.text) {
      parts.push(docs.length > 1 ? `--- ${r.title} ---
${r.text}` : r.text);
      read.push({ title: r.title, pages: r.pageCount || 1, kind: r.kind, ...r.ocr ? { ocr: r.ocr } : {} });
    } else {
      skipped.push({ title: r.title, reason: REASON[r.failure || "upstream"] + (r.failure === "upstream" && r.detail ? ` (${r.detail})` : "") });
    }
  }
  if (!read.length) {
    return { success: false, ...empty, skipped, error: "unreadable", message: `Could not read the tender document: ${skipped.map((s) => `${s.title} (${s.reason})`).join("; ")}.` };
  }
  let text = parts.join("\n\n");
  let truncated = false;
  if (text.length > MAX_TEXT_CHARS) {
    text = text.slice(0, MAX_TEXT_CHARS);
    truncated = true;
  }
  return { success: true, text, truncated, read, skipped, usedOcr: read.some((r) => r.kind === "pdf-ocr") };
}

// src/lib/server/tenderFeed.ts
var MIN_MANUAL_REFRESH_MS = 5 * 60 * 1e3;
var DOC_WINDOW_MS = 10 * 60 * 1e3;
var DOC_MAX_PER_WINDOW = 20;
var CLOSED_HISTORY_LIMIT = 40;
function registerTenderFeedRoutes(app2, deps) {
  const { foundation: foundation2, store, refresh } = deps;
  const status = deps.status || createFeedStatus();
  const readDocuments = deps.readDocuments || ((docs) => readTenderDocuments(docs));
  const docHits = /* @__PURE__ */ new Map();
  const archive = deps.archive;
  const knownTenders = async (tenantId) => {
    const visible = Array.from(store.values()).filter(
      (t) => !t.tenantId || (tenantId ? t.tenantId === tenantId : false)
    );
    if (visible.length || !archive) return visible;
    try {
      return await archive.readAll();
    } catch (err) {
      console.error(`[tender-feed] could not read the stored tender list: ${String(err?.message || err)}`);
      return [];
    }
  };
  app2.post("/api/etenders/document", foundation2.requireAuth, async (req, res) => {
    const ref = typeof req.body?.referenceNumber === "string" ? req.body.referenceNumber.trim() : "";
    const rec = ref ? Array.from(store.values()).find((t) => !t.tenantId && t.referenceNumber === ref) : null;
    if (!rec) {
      res.status(404).json({ success: false, error: "unknown_tender", message: "That tender is not in the current feed." });
      return;
    }
    const now = Date.now();
    const hits = (docHits.get(req.auth.tenantId) || []).filter((t) => now - t < DOC_WINDOW_MS);
    if (hits.length >= DOC_MAX_PER_WINDOW) {
      res.status(429).json({ success: false, error: "rate_limited", message: "Too many document pulls. Try again in a few minutes." });
      return;
    }
    hits.push(now);
    docHits.set(req.auth.tenantId, hits);
    const docs = Array.isArray(rec.documents) ? rec.documents : [];
    const result = await readDocuments(docs);
    res.status(result.success ? 200 : result.error === "no_document" ? 404 : 422).json(result);
  });
  app2.post("/api/etenders/sync", foundation2.requireAuth, async (_req, res) => {
    const last = status.lastAttemptAt ? Date.parse(status.lastAttemptAt) : 0;
    const tooSoon = Date.now() - last < MIN_MANUAL_REFRESH_MS;
    if (!tooSoon && refresh) await refresh();
    res.json({ success: true, refreshed: !tooSoon && Boolean(refresh), status });
  });
  app2.get("/api/scrape", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const province = typeof req.query.province === "string" ? req.query.province : "";
    const now = Date.now();
    let records = (await knownTenders()).filter((t) => t.closingDate && !Number.isNaN(Date.parse(t.closingDate)));
    if (q) records = records.filter((t) => `${t.title} ${t.issuingDepartment} ${t.referenceNumber} ${t.rawTextExcerpt}`.toLowerCase().includes(q));
    if (province && province !== "All Provinces") records = records.filter((t) => (t.province || "").toLowerCase().includes(province.toLowerCase()));
    const isOpen = (t) => Date.parse(t.closingDate) > now;
    const isNotice = (t) => Boolean(t.noticeType);
    const open = records.filter((t) => isOpen(t) && !isNotice(t)).sort((a, b) => Date.parse(a.closingDate) - Date.parse(b.closingDate));
    const notices = records.filter((t) => isOpen(t) && isNotice(t)).sort((a, b) => Date.parse(a.closingDate) - Date.parse(b.closingDate));
    const closed = records.filter((t) => !isOpen(t)).sort((a, b) => Date.parse(b.closingDate) - Date.parse(a.closingDate)).slice(0, CLOSED_HISTORY_LIMIT);
    const leads = [...open, ...notices, ...closed].map((t) => ({
      id: `ocds-${t.referenceNumber}`,
      title: t.title,
      referenceNumber: t.referenceNumber,
      department: t.issuingDepartment || "",
      closingDate: t.closingDate,
      closed: Date.parse(t.closingDate) <= now,
      province: t.province || "",
      category: t.category || "",
      budgetEst: t.estimatedBudget || "",
      link: t.sourceUrl || "",
      snippet: String(t.rawTextExcerpt || "").slice(0, 240),
      source: t.source || status.source,
      csdMandatory: false,
      cidbGrading: t.cidbGradingRequired,
      // A notice stays in Discovery so the source is never hidden, but it is
      // labelled and never counted as an opportunity.
      noticeType: t.noticeType || null,
      opportunity: !t.noticeType,
      rawSampleText: t.rawTextExcerpt,
      documents: t.documents || [],
      documentCount: Array.isArray(t.documents) ? t.documents.length : 0
    }));
    res.json({
      success: true,
      leads,
      count: leads.length,
      openCount: open.length,
      closedCount: closed.length,
      noticeCount: notices.length,
      // When the list is from, and whether the last live attempt worked, so the
      // page can say "stored list from <date>" plainly instead of implying live.
      asOf: status.lastSyncedAt,
      live: !status.lastError,
      source: leads.length ? status.source : "No tenders loaded yet",
      status
    });
  });
  app2.get("/api/tenders", (req, res) => {
    let tenders = Array.from(store.values());
    tenders = req.auth ? tenders.filter((t) => !t.tenantId || t.tenantId === req.auth.tenantId) : tenders.filter((t) => !t.tenantId);
    tenders = tenders.map((t) => tenderForTenant(t, req.auth?.tenantId));
    res.json({ success: true, count: tenders.length, tenders, status });
  });
  app2.get("/api/shortlist", foundation2.requireAuth, async (req, res) => {
    const stored = await foundation2.repos.profiles.get(req.auth.tenantId);
    const profile = stored ? profileForClient(foundation2.config.profileFieldKey, stored.profile) : {};
    const tenders = (await knownTenders(req.auth.tenantId)).map((t) => tenderForTenant(t, req.auth.tenantId));
    const docCounts = /* @__PURE__ */ new Map();
    for (const t of tenders) docCounts.set(t.referenceNumber, Array.isArray(t.documents) ? t.documents.length : 0);
    const items = buildMorningShortlist(tenders, profile, /* @__PURE__ */ new Date()).map((i) => ({ ...i, documentCount: docCounts.get(i.referenceNumber) || 0 }));
    const now = Date.now();
    const openCount = tenders.filter((t) => !t.noticeType && t.closingDate && Date.parse(t.closingDate) > now).length;
    res.json({
      success: true,
      count: items.length,
      items,
      generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      // Enough for the page to say why a list is empty and when it is from.
      asOf: status.lastSyncedAt,
      live: !status.lastError,
      storedCount: tenders.length,
      openCount,
      status
    });
  });
}

// src/lib/server/morningEmail.ts
init_fieldCrypto();
import crypto from "node:crypto";
import express from "express";

// src/lib/server/shortlistEmail.ts
var DIGEST_MAX_ITEMS = 8;
var TITLE_MAX = 90;
var ACRONYMS = /* @__PURE__ */ new Set(["CIDB", "SARS", "SANRAL", "ICT", "RFQ", "RFP", "RFB", "PSIRA", "COIDA", "SA", "CSD", "BBBEE", "B-BBEE", "SITA", "WCG", "CCTV", "IT", "HVAC", "LED", "PPE", "VAT", "WC", "KZN", "EC", "NC", "GP", "FS", "NW", "LP", "MP", "II", "III", "IV", "ERP", "GIS", "SCM", "MFMA", "ESKOM", "PTY", "LTD", "NPO", "SMME", "EPWP", "DWS", "DBE", "SAPS", "SANDF"]);
var SMALL = /* @__PURE__ */ new Set(["of", "the", "and", "for", "to", "in", "on", "at", "a", "an", "by", "or", "with", "as", "from"]);
function tidyTitle(raw2) {
  let t = (raw2 || "").replace(/\s+/g, " ").trim();
  if (!t) return "Untitled tender";
  const letters = t.replace(/[^A-Za-z]/g, "");
  const upper = letters.replace(/[^A-Z]/g, "");
  if (letters.length > 3 && upper.length / letters.length > 0.6) {
    t = t.split(" ").map((w, i) => {
      const bare = w.replace(/[^A-Za-z-]/g, "").toUpperCase();
      if (ACRONYMS.has(bare)) return w;
      if (/\d/.test(w)) return w;
      const lower = w.toLowerCase();
      if (i > 0 && SMALL.has(lower)) return lower;
      return lower.replace(/(^|[-(\/])([a-z])/g, (_m, a, b) => a + b.toUpperCase());
    }).join(" ");
  }
  if (t.length > TITLE_MAX) {
    const cut = t.slice(0, TITLE_MAX);
    t = cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).replace(/[\s,;:(-]+$/, "") + "\u2026";
  }
  return t;
}
function realReference(ref) {
  const r = (ref || "").replace(/\s+/g, " ").trim();
  if (!r || r.length > 32 || !/\d/.test(r)) return null;
  return r;
}
function sast(iso) {
  if (!iso) return "closing date not stated";
  const d = new Date(new Date(iso).getTime() + 2 * 36e5);
  if (Number.isNaN(d.getTime())) return "closing date not stated";
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hh = String(d.getUTCHours()).padStart(2, "0"), mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${days[d.getUTCDay()]} ${d.getUTCDate()} ${mon[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm}`;
}
var left = (n) => n <= 0 ? "closes today" : n === 1 ? "1 day left" : `${n} days left`;
var VERDICT = {
  ready: { label: "Looks ready", color: "#0f7a4d" },
  close: { label: "Close, a few gaps", color: "#a15c00" },
  gaps: { label: "Has gaps", color: "#b3261e" },
  unchecked: { label: "Requirements not read yet", color: "#5f6b66" }
};
var MANUAL_REVIEW = { label: "Manual review", color: "#a15c00" };
var esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function buildDigestEmail(input) {
  const items = input.items.filter((i) => i.daysToClose >= 0).slice(0, DIGEST_MAX_ITEMS);
  if (!items.length) return null;
  const updated = input.feedUpdatedAt ? new Date(input.feedUpdatedAt) : null;
  const updatedText = updated && !Number.isNaN(updated.getTime()) ? input.feedStale ? `The live tender feed is not answering. This list is the tenders stored from the last good pull on ${sast(updated.toISOString())} (SA time); only tenders still open are listed.` : `Tender feed last updated ${sast(updated.toISOString())} (SA time).` : "The date of this tender list is not available.";
  const anyUnchecked = items.some((i) => i.verdict === "unchecked");
  const anyReview = items.some((i) => i.manualReview === true || (i.review || []).length > 0);
  const note = "Requirements not read yet: open the tender in TenderAgent and press Analyze to read its document. This list is a first pass from the public feed, so check every requirement against the tender document.";
  const reviewNote = "Manual review: the app read a condition only you can confirm - a compulsory briefing, a subcontracting requirement, or a CIDB grading it could not read. Confirm it against the tender document before you rely on this list.";
  const firstPass = "This list is a first pass from the public feed. Check every requirement against the tender document.";
  const head2 = `${items.length} open tender${items.length === 1 ? "" : "s"} matched against your saved profile`;
  const rows = items.map((i) => {
    const ref = realReference(i.referenceNumber);
    const meta = [i.issuingDepartment || "Issuer not stated", ref ? `Ref ${ref}` : null].filter(Boolean);
    const notes = (i.verdict === "unchecked" ? [] : [...i.gaps, ...i.review || []].slice(0, 3)).map((n) => n.replace(/\.\s*$/, ""));
    const v = i.manualReview ? MANUAL_REVIEW : VERDICT[i.verdict] || VERDICT.unchecked;
    return { title: tidyTitle(i.title), meta, closes: `Closes ${sast(i.closingDate)} (${left(i.daysToClose)})`, v, notes };
  });
  const text = [head2, updatedText, ""];
  rows.forEach((r, n) => {
    text.push(`${n + 1}. ${r.title}`);
    text.push(`   ${r.meta.join(" | ")}`);
    text.push(`   ${r.closes}`);
    text.push(`   ${r.v.label}${r.notes.length ? ": " + r.notes.join("; ") : ""}`);
    text.push("");
  });
  if (anyUnchecked) text.push(note, "");
  if (anyReview) text.push(reviewNote, "");
  text.push(firstPass, "");
  text.push(`Open TenderAgent: ${input.appUrl}`, "", `You get this because you turned on the morning email. Stop it any time: ${input.unsubscribeUrl}`);
  const card = rows.map((r) => `
<tr><td style="padding:14px 0;border-top:1px solid #e7e5df">
  <div style="font-size:16px;font-weight:600;line-height:1.35;color:#14201c">${esc(r.title)}</div>
  <div style="font-size:13px;color:#5f6b66;margin-top:3px">${esc(r.meta.join("  \xB7  "))}</div>
  <div style="font-size:13px;color:#14201c;margin-top:3px">${esc(r.closes)}</div>
  <div style="font-size:13px;font-weight:600;color:${r.v.color};margin-top:3px">${esc(r.v.label)}${r.notes.length ? `<span style="font-weight:400;color:#5f6b66">: ${esc(r.notes.join("; "))}</span>` : ""}</div>
</td></tr>`).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#fbfaf7;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border:1px solid #e7e5df;border-radius:10px" cellpadding="0" cellspacing="0"><tr><td style="padding:22px 24px">
  <div style="font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#0f7a4d;font-weight:600">TenderAgent</div>
  <div style="font-size:20px;font-weight:700;color:#14201c;margin-top:4px">Your morning shortlist</div>
  <div style="font-size:14px;color:#5f6b66;margin-top:4px">${esc(head2)}.</div>
  <div style="font-size:12px;color:#8a938f;margin-top:2px">${esc(updatedText)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px">${card}</table>
  <div style="margin-top:6px;padding:12px;background:#f5f3ec;border-radius:8px;font-size:13px;line-height:1.5;color:#3b4742">${esc([anyUnchecked ? note : null, anyReview ? reviewNote : null, firstPass].filter(Boolean).join(" "))}</div>
  <div style="margin-top:18px"><a href="${esc(input.appUrl)}" style="display:inline-block;background:#0f7a4d;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 16px;border-radius:8px">Open TenderAgent</a></div>
  <div style="margin-top:22px;font-size:12px;color:#8a938f;line-height:1.5">You get this because you turned on the morning email. <a href="${esc(input.unsubscribeUrl)}" style="color:#8a938f">Unsubscribe</a></div>
</td></tr></table></td></tr></table></body></html>`;
  return { to: input.to, subject: `Your tender shortlist: ${items.length} to look at`, text: text.join("\n"), html, headers: { "List-Unsubscribe": `<${input.unsubscribeUrl}>` } };
}
async function sendDigests(opts) {
  const allow = opts.allowlist ? new Set(opts.allowlist.map((a) => a.trim().toLowerCase())) : null;
  const run = { sent: [], skipped: [] };
  for (const r of opts.recipients) {
    if (!r.optedIn) {
      run.skipped.push({ email: r.email, reason: "not_opted_in" });
      continue;
    }
    if (allow && !allow.has(r.email.trim().toLowerCase())) {
      run.skipped.push({ email: r.email, reason: "not_allowed" });
      continue;
    }
    const mail = buildDigestEmail({ to: r.email, items: r.items, feedUpdatedAt: opts.feedUpdatedAt, feedStale: opts.feedStale, unsubscribeUrl: r.unsubscribeUrl, appUrl: opts.appUrl });
    if (!mail) {
      run.skipped.push({ email: r.email, reason: "nothing_to_send" });
      continue;
    }
    const res = await opts.sender.send(mail);
    if (res.ok) run.sent.push(r.email);
    else run.skipped.push({ email: r.email, reason: "send_failed" });
  }
  return run;
}

// src/lib/server/config.ts
var PLANS = [
  {
    id: "standard_monthly",
    name: "Standard (R250/month)",
    priceCentsZAR: 25e3,
    interval: "monthly",
    includedAnalyses: 60,
    includedSerpapiLookups: 30
  },
  {
    // Complimentary tester cohort: granted only by an operator through
    // account-bound code redemption or explicit deployment approval, never by a billing webhook. Eric approved
    // a shared seven-day beta with 20 pilot analyses and no paid searches.
    // Campaign dates and recipients remain unset until separately approved.
    id: "test_cohort",
    name: "Beta access (free, 20 analyses per pilot)",
    priceCentsZAR: 0,
    interval: "monthly",
    includedAnalyses: 20,
    includedSerpapiLookups: 0
  }
];
function getPlan(planId, plans = PLANS) {
  return plans.find((p) => p.id === planId);
}
function assertSafeConfig(config, env = process.env) {
  if (config.betaCampaign) {
    const c = config.betaCampaign;
    const start = Date.parse(c.startsAt), end = Date.parse(c.endsAt);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(c.id) || !/(Z|[+-][0-9]{2}:[0-9]{2})$/.test(c.startsAt) || !/(Z|[+-][0-9]{2}:[0-9]{2})$/.test(c.endsAt) || !Number.isFinite(start) || end - start !== 7 * 864e5 || !Array.isArray(c.invites) || c.invites.length > 100 || c.invites.some((i) => typeof i.userId !== "string" || !i.userId || !/^[a-f0-9]{64}$/.test(i.codeHash)) || new Set(c.invites.map((i) => i.userId)).size !== c.invites.length || new Set(c.invites.map((i) => i.codeHash)).size !== c.invites.length || c.directAccounts !== void 0 && (!Array.isArray(c.directAccounts) || c.directAccounts.length + c.invites.length > 100 || c.directAccounts.some((a) => !a || typeof a.userId !== "string" || !a.userId || typeof a.tenantId !== "string" || !a.tenantId || typeof a.email !== "string" || a.email !== a.email.trim().toLowerCase() || !/^[^\s@]+@[^\s@]+$/.test(a.email)) || (/* @__PURE__ */ new Set([...c.invites.map((i) => i.userId), ...c.directAccounts.map((a) => a.userId)])).size !== c.invites.length + c.directAccounts.length || new Set(c.directAccounts.map((a) => a.tenantId)).size !== c.directAccounts.length || new Set(c.directAccounts.map((a) => a.email)).size !== c.directAccounts.length)) {
      throw new Error("Invalid beta campaign: require one fixed seven-day window and unique account-bound invites or approved accounts.");
    }
  }
  if (env.NODE_ENV === "production" && config.accountDeletionEnabled) {
    throw new Error("Production account deletion is unavailable until durable restore reconciliation is implemented and reviewed.");
  }
  if (env.NODE_ENV === "production" && config.store === "memory" && env.ALLOW_MEMORY_STORE_IN_PRODUCTION !== "true") {
    throw new Error(
      "Refusing to boot in production with the in-memory store: accounts, entitlements and usage would vanish on restart and tenants would share process state. Set STORE=postgres with DATABASE_URL or STORE=mongo with MONGODB_URI, or ALLOW_MEMORY_STORE_IN_PRODUCTION=true for a deliberate single-process demo."
    );
  }
  if (config.store === "mongo" && !config.mongoUri) {
    throw new Error("STORE=mongo requires MONGODB_URI.");
  }
  if (config.store === "postgres" && !config.postgresUri) {
    throw new Error("STORE=postgres requires DATABASE_URL.");
  }
  if (env.NODE_ENV === "production" && config.store !== "memory" && !config.authRequired) {
    throw new Error(
      "Refusing to boot in production on a real store with AUTH_REQUIRED unset: accounts and billing state would persist while every guard no-ops. Set AUTH_REQUIRED=true."
    );
  }
}
function loadConfig(env = process.env) {
  return {
    betaCampaign: env.BETA_CAMPAIGN_JSON ? JSON.parse(env.BETA_CAMPAIGN_JSON) : void 0,
    authRequired: env.AUTH_REQUIRED === "true",
    accountDeletionEnabled: env.ACCOUNT_DELETION_ENABLED === "true",
    restoreReconciliationRequired: env.RESTORE_RECONCILIATION === "required",
    plans: PLANS,
    authRateLimit: { maxAttempts: Number(env.AUTH_RATE_LIMIT_MAX || 10), windowMs: Number(env.AUTH_RATE_LIMIT_WINDOW_MS || 10 * 60 * 1e3) },
    sessionTtlHours: Number(env.SESSION_TTL_HOURS || 24 * 7),
    pastDueGraceDays: Number(env.PAST_DUE_GRACE_DAYS || 3),
    mockBillingSecret: env.MOCK_BILLING_SECRET || "",
    paystackSecretKey: env.PAYSTACK_SECRET_KEY || "",
    paystackPlanCode: env.PAYSTACK_PLAN_CODE || "",
    minPasswordLength: Number(env.MIN_PASSWORD_LENGTH || 10),
    store: env.STORE === "mongo" ? "mongo" : env.STORE === "postgres" ? "postgres" : "memory",
    mongoUri: env.MONGODB_URI || "",
    postgresUri: env.DATABASE_URL || "",
    cookieSecure: env.COOKIE_SECURE === "true",
    publicOrigin: env.PUBLIC_ORIGIN || "",
    trustProxy: env.TRUST_PROXY === void 0 ? false : env.TRUST_PROXY === "false" ? false : env.TRUST_PROXY || true,
    adminUserIds: (env.ADMIN_USER_IDS || "").split(",").map((s) => s.trim()).filter(Boolean),
    adminMfaEnforced: env.ADMIN_MFA_ENFORCED !== "false",
    profileFieldKey: env.PROFILE_FIELD_KEY || ""
  };
}

// src/lib/server/entitlement.ts
var DAY_MS2 = 24 * 60 * 60 * 1e3;
function emptyEntitlement(tenantId) {
  return {
    tenantId,
    planId: null,
    status: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    providerName: null,
    providerSubscriptionRef: null,
    refundedAt: null,
    lastEventAt: null,
    lastEventId: null,
    updatedAt: /* @__PURE__ */ new Date()
  };
}
function effectiveStatus(ent, now, graceDays) {
  if (!ent || !ent.status) return "none";
  if (ent.planId === "test_cohort" && (!ent.currentPeriodEnd || now.getTime() >= ent.currentPeriodEnd.getTime())) return "cancelled";
  if (ent.status === "cancelled") return "cancelled";
  if (ent.currentPeriodEnd && now.getTime() > ent.currentPeriodEnd.getTime()) {
    if (ent.cancelAtPeriodEnd) return "cancelled";
    const graceEnd = ent.currentPeriodEnd.getTime() + graceDays * DAY_MS2;
    return now.getTime() > graceEnd ? "cancelled" : "past_due";
  }
  return ent.status;
}
function entitlementStatus(ent, config, now = /* @__PURE__ */ new Date()) {
  if (ent?.planId === "test_cohort" && (!config.betaCampaign || ent.providerSubscriptionRef !== `beta:${config.betaCampaign.id}` || now < new Date(config.betaCampaign.startsAt) || now >= new Date(config.betaCampaign.endsAt))) return "cancelled";
  return effectiveStatus(ent, now, config.pastDueGraceDays);
}
function freemiumBaselineApplies(ent, config, now = /* @__PURE__ */ new Date()) {
  const status = entitlementStatus(ent, config, now);
  return status === "none" || status === "cancelled" || status === "past_due";
}
var FREEMIUM_INCLUDED_ANALYSES = 3;
var TEST_COHORT_INCLUDED_ANALYSES = 20;
function bonusAnalysesOf(counter) {
  const n = Number(counter?.bonusAnalyses ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}
function includedAnalysesFor(ent, config, now = /* @__PURE__ */ new Date()) {
  if (freemiumBaselineApplies(ent, config, now)) return FREEMIUM_INCLUDED_ANALYSES;
  if (ent?.planId === "test_cohort") return TEST_COHORT_INCLUDED_ANALYSES;
  const plan = getPlan(ent?.planId, config.plans);
  return plan ? plan.includedAnalyses : 0;
}
async function applyBillingEvent(repos, evt, now = /* @__PURE__ */ new Date()) {
  if (!evt.tenantId) return { applied: false, reason: "tenant_unbound", entitlement: emptyEntitlement("") };
  if (!await repos.tenants.getById(evt.tenantId)) return { applied: false, reason: "tenant_missing", entitlement: emptyEntitlement(evt.tenantId) };
  if (await repos.billingEvents.has(evt.eventId)) {
    const current2 = await repos.entitlements.get(evt.tenantId) || emptyEntitlement(evt.tenantId);
    return { applied: false, reason: "duplicate", entitlement: current2 };
  }
  const current = await repos.entitlements.get(evt.tenantId) || emptyEntitlement(evt.tenantId);
  const isStale = current.lastEventAt && (evt.occurredAt.getTime() < current.lastEventAt.getTime() || evt.occurredAt.getTime() === current.lastEventAt.getTime() && current.lastEventId !== null && evt.eventId <= current.lastEventId);
  if (isStale) {
    await repos.billingEvents.record({
      eventId: evt.eventId,
      provider: evt.provider,
      type: evt.type,
      tenantId: evt.tenantId,
      occurredAt: evt.occurredAt,
      receivedAt: now
    });
    return { applied: false, reason: "stale", entitlement: current };
  }
  const next = { ...current, lastEventAt: evt.occurredAt, lastEventId: evt.eventId, updatedAt: now };
  const defaultPeriodEnd = new Date(evt.occurredAt.getTime() + 31 * DAY_MS2);
  switch (evt.type) {
    case "subscription.activated":
      next.status = "active";
      next.planId = evt.planId || next.planId;
      next.providerName = evt.provider;
      next.providerSubscriptionRef = evt.subscriptionRef || next.providerSubscriptionRef;
      next.currentPeriodEnd = evt.periodEnd || next.currentPeriodEnd || defaultPeriodEnd;
      next.cancelAtPeriodEnd = false;
      next.refundedAt = null;
      break;
    case "subscription.renewed":
      next.status = "active";
      next.planId = evt.planId || next.planId;
      next.providerName = evt.provider;
      next.providerSubscriptionRef = evt.subscriptionRef || next.providerSubscriptionRef;
      next.currentPeriodEnd = evt.periodEnd || next.currentPeriodEnd || defaultPeriodEnd;
      next.cancelAtPeriodEnd = false;
      break;
    case "subscription.payment_failed":
      next.status = "past_due";
      break;
    case "subscription.cancellation_scheduled":
      next.cancelAtPeriodEnd = true;
      break;
    case "subscription.cancelled":
      next.status = "cancelled";
      next.cancelAtPeriodEnd = false;
      break;
    case "subscription.refunded":
      next.status = "cancelled";
      next.cancelAtPeriodEnd = false;
      next.refundedAt = evt.occurredAt;
      break;
  }
  await repos.entitlements.put(next);
  await repos.billingEvents.record({
    eventId: evt.eventId,
    provider: evt.provider,
    type: evt.type,
    tenantId: evt.tenantId,
    occurredAt: evt.occurredAt,
    receivedAt: now
  });
  return { applied: true, entitlement: next };
}
async function authorizeAndConsume(repos, config, tenantId, action, now = /* @__PURE__ */ new Date()) {
  const ent = await repos.entitlements.get(tenantId);
  const status = entitlementStatus(ent, config, now);
  if (freemiumBaselineApplies(ent, config, now)) {
    if (action !== "analysis") return { allowed: false, reason: "no_subscription", status };
    const periodKey2 = currentPeriodKey(now);
    const usage = await repos.usage.get(tenantId, periodKey2);
    const limit2 = FREEMIUM_INCLUDED_ANALYSES + bonusAnalysesOf(usage);
    if (usage.analyses >= limit2) return { allowed: false, reason: "freemium_limit_reached", status };
    const claim2 = await repos.usage.tryConsume(tenantId, periodKey2, "analyses", limit2);
    if (!claim2.allowed) return { allowed: false, reason: "no_subscription", status };
    return { allowed: true, status, periodKey: periodKey2 };
  }
  if (status === "cancelled" || status === "past_due") {
    return { allowed: false, reason: "subscription_inactive", status };
  }
  const plan = getPlan(ent?.planId, config.plans);
  if (!plan) return { allowed: false, reason: "unknown_plan", status };
  const periodKey = usagePeriodKey(ent, now);
  const base = action === "analysis" ? includedAnalysesFor(ent, config, now) : ent?.planId === "test_cohort" ? 0 : plan.includedSerpapiLookups;
  const bonus = action === "analysis" ? bonusAnalysesOf(await repos.usage.get(tenantId, periodKey)) : 0;
  const limit = base + bonus;
  const field = action === "analysis" ? "analyses" : "serpapiLookups";
  const claim = await repos.usage.tryConsume(tenantId, periodKey, field, limit);
  if (!claim.allowed) return { allowed: false, reason: "plan_limit_reached", status };
  return { allowed: true, status, periodKey };
}
function usagePeriodKey(ent, now = /* @__PURE__ */ new Date()) {
  return ent?.planId === "test_cohort" ? "beta_pilot_v1" : currentPeriodKey(now);
}
function currentPeriodKey(now = /* @__PURE__ */ new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

// src/lib/server/morningEmail.ts
var b64 = (s) => Buffer.from(s).toString("base64url");
function mac(key, tenantId) {
  return crypto.createHmac("sha256", key).update(`morning-email-unsubscribe:${tenantId}`).digest("base64url");
}
function makeUnsubscribeToken(key, tenantId) {
  return `${b64(tenantId)}.${mac(key, tenantId)}`;
}
function readUnsubscribeToken(key, token) {
  if (!key || typeof token !== "string" || token.length > 300) return null;
  const [idPart, sig] = token.split(".");
  if (!idPart || !sig) return null;
  let tenantId;
  try {
    tenantId = Buffer.from(idPart, "base64url").toString("utf8");
  } catch {
    return null;
  }
  if (!tenantId) return null;
  const want = Buffer.from(mac(key, tenantId));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  return tenantId;
}
function stripClientMorningEmail(body) {
  const { morningEmail: _ignored, ...rest } = body || {};
  return rest;
}
var dayKey = (d) => new Date(d.getTime() + 2 * 36e5).toISOString().slice(0, 10);
async function isPayingAccount(foundation2, tenantId, now = /* @__PURE__ */ new Date()) {
  const ent = await foundation2.repos.entitlements.get(tenantId);
  if (!ent || entitlementStatus(ent, foundation2.config, now) !== "active") return false;
  const plan = getPlan(ent.planId, foundation2.config.plans);
  return !!plan && plan.priceCentsZAR > 0;
}
var onAllowlist = (deps, email) => !!deps.allowlist?.some((a) => a.toLowerCase() === email.toLowerCase());
var MAX_FEED_AGE_MS = 30 * 60 * 60 * 1e3;
async function tenderSource(deps, now) {
  const inStore = Array.from(deps.store.values());
  const synced = deps.status.lastSyncedAt ? new Date(deps.status.lastSyncedAt) : null;
  const fresh = !!synced && !Number.isNaN(synced.getTime()) && now.getTime() - synced.getTime() <= MAX_FEED_AGE_MS;
  if (fresh && inStore.length) return { tenders: inStore, asOf: deps.status.lastSyncedAt, stale: false };
  let archived = [];
  let storedAt = null;
  if (deps.archive) {
    try {
      archived = await deps.archive.readAll();
      storedAt = await deps.archive.lastStoredAt();
    } catch (err) {
      console.error(`[morning-email] could not read the stored tender list: ${String(err?.message || err)}`);
      archived = [];
    }
  }
  const tenders = archived.length ? archived : inStore;
  return { tenders, asOf: deps.status.lastSyncedAt || storedAt, stale: true };
}
async function operatorEmails(foundation2) {
  const ids = foundation2.config.adminUserIds || [];
  const out = [];
  for (const id of ids) {
    const user = await foundation2.repos.users.getById(id).catch(() => null);
    if (user?.email) out.push(user.email);
  }
  return out;
}
async function alertOperator(deps, alert, now = /* @__PURE__ */ new Date()) {
  console.error(`[morning-email] not sent (${alert.reason}): ${alert.detail}`);
  const to = await operatorEmails(deps.foundation);
  if (!to.length) {
    console.error("[morning-email] no operator address to alert (ADMIN_USER_IDS has no user with an email); nobody was told.");
    return false;
  }
  if (!deps.deliveryEnabled) {
    console.error(`[morning-email] delivery is off, so the alert to ${to.join(", ")} could not be sent either.`);
    return false;
  }
  const subject = `TenderAgent: the morning email did not go out (${alert.reason})`;
  const text = [
    "TenderAgent's 06:00 morning email did not go out today.",
    "",
    `Reason: ${alert.reason}`,
    alert.detail,
    "",
    `When: ${now.toISOString()}`,
    "",
    "Clients who opted in got nothing. Check the TenderAgent container logs and the Coolify deployment."
  ].join("\n");
  let told = false;
  for (const email of to) {
    const res = await deps.sender.send({ to: email, subject, text }).catch((err) => ({ ok: false, error: String(err?.message || err) }));
    if (res.ok) told = true;
    else console.error(`[morning-email] alert to ${email} failed: ${res.error || "unknown"}`);
  }
  return told;
}
async function runMorningDigest(deps, now = /* @__PURE__ */ new Date()) {
  const { foundation: foundation2, status } = deps;
  const repo = foundation2.repos.profiles;
  const key = foundation2.config.profileFieldKey;
  if (!deps.deliveryEnabled) {
    console.log("[morning-email] not sent: delivery is switched off (MORNING_EMAIL_ENABLED or the provider).");
    return { ran: false, reason: "delivery_off" };
  }
  if (!key) {
    await alertOperator(deps, { reason: "no_unsubscribe_key", detail: "PROFILE_FIELD_KEY is not set, so the unsubscribe link cannot be signed and no digest is built." }, now);
    return { ran: false, reason: "no_unsubscribe_key" };
  }
  if (!repo.listMorningEmailOptIns) {
    await alertOperator(deps, { reason: "driver_cannot_list", detail: "This store driver cannot list the accounts that opted in, so nobody could be found." }, now);
    return { ran: false, reason: "driver_cannot_list" };
  }
  const { tenders, asOf, stale } = await tenderSource(deps, now);
  if (!tenders.length) {
    await alertOperator(deps, {
      reason: "no_tenders",
      detail: `There is no tender list to send: the live feed has not answered${asOf ? ` since ${asOf}` : " at all"}, and nothing has been stored yet.`
    }, now);
    return { ran: false, reason: "no_tenders" };
  }
  const today = dayKey(now);
  const rows = await repo.listMorningEmailOptIns();
  const recipients = [];
  let notPaid = 0;
  for (const row of rows) {
    const me = row.profile.morningEmail;
    if (!me?.optedIn || typeof me.email !== "string" || !me.email || me.lastSentDay === today) continue;
    if (!onAllowlist(deps, me.email) && !await isPayingAccount(foundation2, row.tenantId, now)) {
      notPaid++;
      continue;
    }
    const profile = profileForClient(key, row.profile);
    const visible = tenders.filter((t) => !t.tenantId || t.tenantId === row.tenantId).map((t) => tenderForTenant(t, row.tenantId));
    recipients.push({
      tenantId: row.tenantId,
      email: me.email,
      optedIn: true,
      items: buildMorningShortlist(visible, profile, now),
      unsubscribeUrl: `${deps.appUrl}/api/unsubscribe?t=${makeUnsubscribeToken(key, row.tenantId)}`
    });
  }
  const run = await sendDigests({ recipients, sender: deps.sender, feedUpdatedAt: asOf, feedStale: stale, appUrl: deps.appUrl, allowlist: deps.allowlist });
  for (const r of recipients.filter((r2) => run.sent.includes(r2.email))) {
    const cur = await repo.get(r.tenantId);
    if (!cur || !cur.profile.morningEmail?.optedIn) continue;
    await repo.put({ tenantId: r.tenantId, profile: { ...cur.profile, morningEmail: { ...cur.profile.morningEmail, lastSentDay: today } }, updatedAt: cur.updatedAt });
  }
  const nothingToSend = run.skipped.filter((s) => s.reason === "nothing_to_send").length;
  const notAllowed = run.skipped.filter((s) => s.reason === "not_allowed").length;
  const sendFailed = run.skipped.filter((s) => s.reason === "send_failed").length;
  console.log(`[morning-email] list from ${asOf || "unknown"}${stale ? " (live feed stale)" : ""}: sent ${run.sent.length} of ${recipients.length} due (nothing to send: ${nothingToSend}, not allowed: ${notAllowed}, send failed: ${sendFailed}), not paid: ${notPaid}`);
  if (!run.sent.length) {
    await alertOperator(deps, {
      reason: "nothing_sent",
      detail: `${recipients.length} opted-in account${recipients.length === 1 ? " was" : "s were"} due, and none received an email. Nothing to send: ${nothingToSend}, not allowed: ${notAllowed}, send failed: ${sendFailed}, not paid: ${notPaid}. List from ${asOf || "unknown"}${stale ? ", live feed stale" : ""}.`
    }, now);
  }
  return { ran: true, sent: run.sent.length, skipped: run.skipped.length, notPaid, stale, asOf };
}
function nextRunAt(now) {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 4, 0, 0));
  return t.getTime() > now.getTime() ? t : new Date(t.getTime() + 24 * 36e5);
}
function scheduleMorningDigest(run) {
  const arm = () => {
    const wait = nextRunAt(/* @__PURE__ */ new Date()).getTime() - Date.now();
    setTimeout(() => {
      run().catch(() => console.error("[morning-email] run failed; will try again tomorrow.")).finally(arm);
    }, wait).unref();
  };
  arm();
}
var page = (title, body) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#14201C"><h1 style="font-size:1.3rem">${title}</h1>${body}</body>`;
var esc2 = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function registerMorningEmailRoutes(app2, deps) {
  const { foundation: foundation2 } = deps;
  const repo = foundation2.repos.profiles;
  const key = () => foundation2.config.profileFieldKey;
  app2.get("/api/morning-email", foundation2.requireAuth, async (req, res) => {
    const stored = await repo.get(req.auth.tenantId);
    const me = stored?.profile?.morningEmail;
    const email = me?.optedIn ? me.email : null;
    const eligible = typeof email === "string" && onAllowlist(deps, email) || await isPayingAccount(foundation2, req.auth.tenantId);
    res.json({ success: true, optedIn: me?.optedIn === true, email, deliveryAvailable: deps.deliveryEnabled && !!key(), eligible });
  });
  app2.post("/api/morning-email", foundation2.requireAuth, async (req, res) => {
    const want = req.body?.optedIn;
    if (typeof want !== "boolean") {
      res.status(400).json({ success: false, error: "optedIn must be true or false" });
      return;
    }
    const tenantId = req.auth.tenantId;
    const stored = await repo.get(tenantId);
    const profile = { ...stored?.profile || {} };
    if (want) {
      const user = await foundation2.repos.users.getById(req.auth.userId);
      if (!user?.email) {
        res.status(400).json({ success: false, error: "no_email_on_account" });
        return;
      }
      profile.morningEmail = { optedIn: true, email: user.email, at: (/* @__PURE__ */ new Date()).toISOString() };
    } else {
      delete profile.morningEmail;
    }
    await repo.put({ tenantId, profile, updatedAt: /* @__PURE__ */ new Date() });
    res.json({ success: true, optedIn: want });
  });
  app2.get("/api/unsubscribe", (req, res) => {
    const token = String(req.query.t || "");
    if (!readUnsubscribeToken(key(), token)) {
      res.status(400).type("html").send(page("Link not valid", "<p>This unsubscribe link is not valid. You can also switch the morning email off in TenderAgent, under Settings.</p>"));
      return;
    }
    res.type("html").send(page("Stop the morning email?", `<form method="post" action="/api/unsubscribe"><input type="hidden" name="t" value="${esc2(token)}"><button style="padding:.6rem 1rem;font-size:1rem">Yes, unsubscribe me</button></form>`));
  });
  app2.post("/api/unsubscribe", express.urlencoded({ extended: false, limit: "2kb" }), async (req, res) => {
    const token = String(req.body?.t || req.query.t || "");
    const tenantId = readUnsubscribeToken(key(), token);
    if (!tenantId) {
      res.status(400).type("html").send(page("Link not valid", "<p>This unsubscribe link is not valid.</p>"));
      return;
    }
    const stored = await repo.get(tenantId);
    if (stored && stored.profile.morningEmail) {
      const profile = { ...stored.profile };
      delete profile.morningEmail;
      await repo.put({ tenantId, profile, updatedAt: stored.updatedAt });
    }
    res.type("html").send(page("You are unsubscribed", "<p>You will not get the morning email any more. You can turn it back on in TenderAgent, under Settings.</p>"));
  });
}

// src/lib/server/email/sender.ts
var LogEmailSender = class {
  constructor() {
    this.deliverable = false;
    this.outbox = [];
  }
  async send(message) {
    this.outbox.push(message);
    console.log(`[email:log] to=${message.to} subject=${message.subject}`);
    return { ok: true, id: `log-${this.outbox.length}` };
  }
};
var ResendEmailSender = class {
  constructor(apiKey, from, fetchImpl = fetch) {
    this.apiKey = apiKey;
    this.from = from;
    this.fetchImpl = fetchImpl;
    this.deliverable = true;
  }
  async send(message) {
    try {
      const res = await this.fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, text: message.text, ...message.html ? { html: message.html } : {}, ...message.replyTo ? { reply_to: message.replyTo } : {}, ...message.headers ? { headers: message.headers } : {} }),
        signal: AbortSignal.timeout(15e3)
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: `resend ${res.status}` };
      console.log(`[email:resend] to=${message.to} subject=${message.subject}`);
      return { ok: true, id: typeof body.id === "string" ? body.id : void 0 };
    } catch {
      return { ok: false, error: "resend not reachable" };
    }
  }
};
function createEmailSender(config) {
  const provider = (config.provider ?? "log").trim().toLowerCase();
  if (provider === "log" || provider === "mock" || provider === "") {
    return new LogEmailSender();
  }
  if (provider === "resend") {
    if (!config.apiKey || !config.from) {
      throw new Error("EMAIL_PROVIDER=resend is not available without RESEND_API_KEY and EMAIL_FROM. Unset EMAIL_PROVIDER to use the log sender.");
    }
    return new ResendEmailSender(config.apiKey, config.from, config.fetchImpl);
  }
  throw new Error(`EMAIL_PROVIDER=${provider} is not available. Use 'resend' or leave it unset.`);
}

// src/lib/server/generatedDatasets.ts
function registerGeneratedDatasetRoute(app2, deps) {
  const { foundation: foundation2, store, datasets } = deps;
  app2.post("/api/finetune/datasets/generate-from-tenders", foundation2.requireAdmin, (req, res) => {
    try {
      const tenders = Array.from(store.values()).filter((t) => !t.tenantId || t.tenantId === req.auth.tenantId).map((t) => tenderForTenant(t, req.auth.tenantId));
      const generatedExamples = tenders.map((t, idx) => ({
        id: `gen-ex-${idx + 1}-${Date.now().toString().slice(-4)}`,
        domain: t.province?.includes("Western Cape") ? "Western Cape SCM" : t.cidbGradingRequired ? "CIDB Act" : "PPPFA 2022",
        prompt: `Audit South African procurement document "${t.title}" (Ref: ${t.referenceNumber}) issued by ${t.issuingDepartment}. Extract mandatory statutory eligibility, CIDB grading, and preference points system.`,
        completion: JSON.stringify({
          title: t.title,
          referenceNumber: t.referenceNumber,
          issuingDepartment: t.issuingDepartment,
          province: t.province,
          closingDate: t.closingDate,
          pointsSystem: t.evaluationCriteria?.preferencePointsSystem || "80/20",
          cidbGrading: t.cidbGradingRequired || null,
          mandatoryEligibility: {
            csdMaAA: t.extractedComplianceChecklist?.csdRequired ?? true,
            sarsTcsPin: t.extractedComplianceChecklist?.sarsPinRequired ?? true,
            bbbeeStatus: t.extractedComplianceChecklist?.bbbeeRequired ?? true,
            coidaGoodStanding: t.extractedComplianceChecklist?.coidaRequired ?? false,
            compulsoryBriefing: t.extractedComplianceChecklist?.compulsoryBriefing ?? false,
            designatedSubcontracting30Percent: t.extractedComplianceChecklist?.subcontracting30Percent ?? false
          },
          returnableSchedules: t.extractedComplianceChecklist?.additionalDocuments || ["SBD 1", "SBD 4", "SBD 6.1"]
        }, null, 2),
        referenceRfp: t.referenceNumber,
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      }));
      const tenantId = req.auth.tenantId;
      let ds = datasets.find((d) => d.id === `dataset-generated-${tenantId}` && d.tenantId === tenantId);
      if (!ds) {
        ds = {
          id: `dataset-generated-${tenantId}`,
          tenantId,
          name: "Generated tender examples",
          description: "Examples from this workspace and public tenders.",
          category: "Custom",
          version: "1.0.0",
          format: "alpaca",
          examples: [],
          exampleCount: 0,
          tokenCountEst: 0,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        datasets.unshift(ds);
      }
      ds.examples = [...generatedExamples, ...ds.examples];
      ds.exampleCount = ds.examples.length;
      ds.tokenCountEst = ds.examples.length * 1400;
      res.json({
        success: true,
        generatedCount: generatedExamples.length,
        dataset: ds
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
}

// src/lib/server/simulatedTraining.ts
import { randomUUID } from "node:crypto";
function registerSimulatedTrainingRoute(app2, deps) {
  const { foundation: foundation2, datasets, jobs, schedule = setInterval } = deps;
  app2.post("/api/finetune/start", foundation2.requireAdmin, (req, res) => {
    try {
      const { baseModel = "meta-llama/Meta-Llama-3.1-8B-Instruct", datasetId, loraRank, loraAlpha, epochs, learningRate } = req.body || {};
      if (typeof datasetId !== "string" || !datasetId.trim() || typeof baseModel !== "string" || !["meta-llama/Meta-Llama-3.1-8B-Instruct", "google/gemma-2-9b-it", "google/gemma-2-27b-it"].includes(baseModel)) {
        res.status(400).json({ success: false, error: "valid_dataset_and_model_required" });
        return;
      }
      const dataset = datasets.find((d) => d.id === datasetId && (!d.tenantId || d.tenantId === req.auth.tenantId));
      if (!dataset) {
        res.status(404).json({ success: false, error: "dataset_not_found" });
        return;
      }
      const jobId = `ft-job-${randomUUID()}`;
      const outputName = `${baseModel.includes("llama") ? "Llama 3.1 8B" : "Gemma 2 9B"} - SA Procurement LoRA (Job ${jobId})`;
      const newJob = {
        tenantId: req.auth.tenantId,
        simulated: true,
        id: jobId,
        jobName: `job-${jobId}`,
        baseModel,
        datasetId: dataset.id,
        datasetName: dataset.name,
        status: "training",
        progress: 5,
        currentEpoch: 1,
        totalEpochs: Number(epochs) || 3,
        currentStep: 2,
        totalSteps: (Number(epochs) || 3) * 20,
        currentLoss: 2.38,
        learningRate: Number(learningRate) || 2e-4,
        vramUsageGb: 7.6,
        etaSeconds: 120,
        lossHistory: [
          { step: 1, loss: 2.62 },
          { step: 2, loss: 2.38 }
        ],
        loraRank: Number(loraRank) || 16,
        loraAlpha: Number(loraAlpha) || 32,
        loraDropout: 0.05,
        adapterArtifactName: "adapter_model.safetensors",
        outputModelName: outputName,
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      jobs.unshift(newJob);
      let step = 2;
      const interval = schedule(() => {
        step += 3;
        const totalSteps = newJob.totalSteps;
        const progress = Math.min(100, Math.round(step / totalSteps * 100));
        const epoch = Math.min(newJob.totalEpochs, Math.ceil(step / totalSteps * newJob.totalEpochs));
        const decayLoss = Number((0.28 + 2.1 * Math.exp(-step / 14) + Math.random() * 0.04).toFixed(3));
        newJob.progress = progress;
        newJob.currentStep = Math.min(step, totalSteps);
        newJob.currentEpoch = epoch;
        newJob.currentLoss = decayLoss;
        newJob.etaSeconds = Math.max(0, Math.round((totalSteps - step) * 2.2));
        newJob.lossHistory.push({ step: newJob.currentStep, loss: decayLoss });
        if (step >= totalSteps) {
          clearInterval(interval);
          deps.timers?.delete(jobId);
          newJob.status = "completed";
          newJob.progress = 100;
          newJob.etaSeconds = 0;
          newJob.completedAt = (/* @__PURE__ */ new Date()).toISOString();
        }
      }, 1800);
      deps.timers?.set(jobId, interval);
      res.json({ success: true, job: newJob, simulated: true, message: "Simulated training run for the studio preview - no GPU execution, no adapter artifact is produced. Use the exported Python script for real training." });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
}

// src/lib/server/ephemeralErasure.ts
function eraseTenantEphemeral(tenantId, state) {
  for (const [key, row] of state.tenders) if (row.tenantId === tenantId) state.tenders.delete(key);
  for (let i = state.datasets.length - 1; i >= 0; i--) if (state.datasets[i].tenantId === tenantId) state.datasets.splice(i, 1);
  for (let i = state.jobs.length - 1; i >= 0; i--) if (state.jobs[i].tenantId === tenantId) {
    const timer = state.timers.get(state.jobs[i].id);
    if (timer) clearInterval(timer);
    state.timers.delete(state.jobs[i].id);
    state.jobs.splice(i, 1);
  }
}

// src/lib/server/foundation.ts
import { Router as Router3 } from "express";

// src/lib/server/accountLifecycle.ts
var AccountDeletionError = class extends Error {
  constructor(code, status = 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
};
function hasExternalBilling(provider, subscriptionRef) {
  return Boolean(provider && !["mock", "operator_comp"].includes(provider) || !provider && subscriptionRef);
}
var TenantWorkCoordinator = class {
  constructor(drainWaitMs = 3e4, maxReaders = 64, requestLeaseMs = 12e4) {
    this.drainWaitMs = drainWaitMs;
    this.maxReaders = maxReaders;
    this.requestLeaseMs = requestLeaseMs;
    this.states = /* @__PURE__ */ new Map();
  }
  async run(tenantId, exclusive, work) {
    const state = this.states.get(tenantId) || { readers: 0, deleting: false };
    if (exclusive && state.unsafe) throw new AccountDeletionError("account_work_outcome_unconfirmed", 503);
    if (state.deleting) throw new AccountDeletionError("account_deletion_in_progress", 409);
    if (!exclusive && state.readers >= this.maxReaders) throw new AccountDeletionError("account_busy", 429);
    this.states.set(tenantId, state);
    if (!exclusive) {
      state.readers++;
      let deadline;
      try {
        return await Promise.race([work(), new Promise((_resolve, reject) => {
          deadline = setTimeout(() => {
            state.unsafe = true;
            reject(new AccountDeletionError("request_outcome_unconfirmed", 503));
          }, this.requestLeaseMs);
        })]);
      } finally {
        if (deadline) clearTimeout(deadline);
        state.readers--;
        if (!state.readers) {
          state.drained?.();
          if (!state.deleting && !state.unsafe) this.states.delete(tenantId);
        }
      }
    }
    state.deleting = true;
    let timer;
    try {
      if (state.readers) await new Promise((resolve, reject) => {
        state.drained = resolve;
        timer = setTimeout(() => reject(new AccountDeletionError("account_busy_retry_later", 503)), this.drainWaitMs);
      });
      if (state.unsafe) throw new AccountDeletionError("account_work_outcome_unconfirmed", 503);
      return await work();
    } finally {
      if (timer) clearTimeout(timer);
      state.drained = void 0;
      state.deleting = false;
      if (!state.readers && !state.unsafe) this.states.delete(tenantId);
    }
  }
};

// src/lib/server/betaPilot.ts
function pilotEntitlement(c, tenantId, now) {
  return {
    tenantId,
    planId: "test_cohort",
    status: "active",
    currentPeriodEnd: new Date(c.endsAt),
    cancelAtPeriodEnd: true,
    providerName: "operator_comp",
    providerSubscriptionRef: `beta:${c.id}`,
    refundedAt: null,
    lastEventAt: now,
    lastEventId: `beta:${c.id}`,
    updatedAt: now
  };
}
function pilotOpen(c, now) {
  return Boolean(c && +now >= Date.parse(c.startsAt) && +now < Date.parse(c.endsAt));
}
function matchingPilotEntitlement(e, c) {
  return Boolean(e && e.planId === "test_cohort" && e.status === "active" && e.providerName === "operator_comp" && e.providerSubscriptionRef === `beta:${c.id}` && e.currentPeriodEnd?.getTime() === Date.parse(c.endsAt) && !e.refundedAt);
}

// src/lib/server/repos/memory.ts
function createMemoryRepos() {
  const tenants = /* @__PURE__ */ new Map();
  const usersById = /* @__PURE__ */ new Map();
  const usersByEmail = /* @__PURE__ */ new Map();
  const sessionsById = /* @__PURE__ */ new Map();
  const mfaByUserId = /* @__PURE__ */ new Map();
  const mfaEmailCodes = /* @__PURE__ */ new Map();
  const sessionsByToken = /* @__PURE__ */ new Map();
  const entitlements = /* @__PURE__ */ new Map();
  const billingEventIds = /* @__PURE__ */ new Map();
  const usage = /* @__PURE__ */ new Map();
  const profiles = /* @__PURE__ */ new Map();
  let pilotCampaign = null;
  const pilotChanges = [];
  const pilotInvites = /* @__PURE__ */ new Map();
  const applications = /* @__PURE__ */ new Map();
  const deletionLedger = /* @__PURE__ */ new Map();
  const accountRemovals = [];
  const clone = (v) => structuredClone(v);
  const repos = {
    feedSnapshot: createMemoryFeedSnapshotStore(),
    tenderArchive: createMemoryTenderArchive(),
    deletionLedger: {
      async list() {
        return [...deletionLedger.values()].map((e) => ({ ...e }));
      }
    },
    accountRemoval: {
      async remove(target, actor, now) {
        if (!tenants.has(target.tenantId)) throw new Error("account_not_found");
        if (hasExternalBilling(entitlements.get(target.tenantId)?.providerName, entitlements.get(target.tenantId)?.providerSubscriptionRef) || [...billingEventIds.values()].some((e) => e.tenantId === target.tenantId && hasExternalBilling(e.provider))) {
          throw new Error("billing_resolution_required");
        }
        for (const [id, u] of usersById) if (u.tenantId === target.tenantId) {
          usersById.delete(id);
          usersByEmail.delete(u.email.toLowerCase());
        }
        for (const [uid, m] of mfaByUserId) if (m.tenantId === target.tenantId) mfaByUserId.delete(uid);
        for (const [id, v] of sessionsById) if (v.tenantId === target.tenantId) {
          sessionsById.delete(id);
          sessionsByToken.delete(v.tokenHash);
        }
        for (const [id, v] of applications) if (v.tenantId === target.tenantId) applications.delete(id);
        for (const [id, v] of usage) if (v.tenantId === target.tenantId) usage.delete(id);
        for (const [id, v] of billingEventIds) if (v.tenantId === target.tenantId) billingEventIds.delete(id);
        for (const [id, invite] of pilotInvites) if (invite.tenantId === target.tenantId) pilotInvites.delete(id);
        profiles.delete(target.tenantId);
        entitlements.delete(target.tenantId);
        tenants.delete(target.tenantId);
        const removal = {
          id: `removal-${accountRemovals.length + 1}-${now.getTime()}`,
          userId: target.userId,
          tenantId: target.tenantId,
          email: target.email,
          companyName: target.companyName,
          removedAt: now,
          removedByUserId: actor.userId,
          removedByEmail: actor.email
        };
        accountRemovals.push(removal);
        return { ...removal };
      },
      async list(limit) {
        return accountRemovals.slice(-Math.max(1, Math.min(100, limit))).reverse().map((r) => ({ ...r }));
      }
    },
    accountDeletion: {
      async erase(tenantId) {
        if (!tenants.has(tenantId)) return;
        if (hasExternalBilling(entitlements.get(tenantId)?.providerName, entitlements.get(tenantId)?.providerSubscriptionRef) || [...billingEventIds.values()].some((e) => e.tenantId === tenantId && hasExternalBilling(e.provider))) {
          throw new AccountDeletionError("billing_resolution_required");
        }
        if (!deletionLedger.has(tenantId)) deletionLedger.set(tenantId, { tenantId, erasedAt: /* @__PURE__ */ new Date() });
        for (const [id, u] of usersById) if (u.tenantId === tenantId) {
          usersById.delete(id);
          usersByEmail.delete(u.email.toLowerCase());
        }
        for (const [uid, m] of mfaByUserId) if (m.tenantId === tenantId) mfaByUserId.delete(uid);
        for (const [id, v] of sessionsById) if (v.tenantId === tenantId) {
          sessionsById.delete(id);
          sessionsByToken.delete(v.tokenHash);
        }
        for (const [id, v] of applications) if (v.tenantId === tenantId) applications.delete(id);
        for (const [id, v] of usage) if (v.tenantId === tenantId) usage.delete(id);
        for (const [id, v] of billingEventIds) if (v.tenantId === tenantId) billingEventIds.delete(id);
        for (const [id, invite] of pilotInvites) if (invite.tenantId === tenantId) pilotInvites.delete(id);
        profiles.delete(tenantId);
        entitlements.delete(tenantId);
        tenants.delete(tenantId);
      }
    },
    pilot: {
      async campaign() {
        return clone(pilotCampaign);
      },
      async start(c) {
        if (!pilotCampaign) {
          pilotCampaign = clone(c);
          pilotChanges.push({ action: "started", actorId: c.createdBy, userId: null, at: c.startsAt });
        }
        return clone(pilotCampaign);
      },
      async failure(actorId, action, now) {
        pilotChanges.push({ action, actorId, userId: null, at: now.toISOString() });
      },
      async changes() {
        return clone(pilotChanges.slice(-100).reverse());
      },
      async revoke(userId, tenantId, actorId, now) {
        const user = usersById.get(userId), ent = entitlements.get(tenantId);
        if (!user || user.tenantId !== tenantId || !ent || ent.planId !== "test_cohort" || ent.status !== "active") throw new Error("pilot_unavailable");
        entitlements.set(tenantId, { ...ent, status: "cancelled", updatedAt: now });
        pilotChanges.push({ action: "revoked", actorId, userId, at: now.toISOString() });
      },
      async accounts(query) {
        return [...usersById.values()].filter((u) => u.email.includes(query.toLowerCase()) || tenants.get(u.tenantId)?.companyName.toLowerCase().includes(query.toLowerCase())).slice(0, 50).map((u) => {
          const i = pilotInvites.get(u.id), e = entitlements.get(u.tenantId);
          return { userId: u.id, tenantId: u.tenantId, email: u.email, companyName: tenants.get(u.tenantId)?.companyName || "", status: e?.planId === "test_cohort" && (!pilotOpen(pilotCampaign, /* @__PURE__ */ new Date()) || !e.currentPeriodEnd || e.currentPeriodEnd <= /* @__PURE__ */ new Date()) ? "cancelled" : e?.status || "none", planId: e?.planId || null, analyses: usage.get(`${u.tenantId}:beta_pilot_v1`)?.analyses || 0, lookups: usage.get(`${u.tenantId}:beta_pilot_v1`)?.serpapiLookups || 0, hasSavedProfile: profiles.has(u.tenantId), issuedAt: i?.issuedAt || null, redeemedAt: i?.redeemedAt || null, signupRef: u.signupRef || null };
        });
      },
      async issue(i) {
        const u = usersById.get(i.userId);
        if (!pilotOpen(pilotCampaign, new Date(i.issuedAt)) || pilotCampaign.id !== i.campaignId || !u || u.tenantId !== i.tenantId || !tenants.has(i.tenantId) || entitlements.has(i.tenantId) || pilotInvites.get(i.userId)?.redeemedAt) throw new Error("pilot_unavailable");
        pilotInvites.set(i.userId, clone(i));
        pilotChanges.push({ action: "code_issued", actorId: i.issuedBy, userId: i.userId, at: i.issuedAt });
      },
      async redeem(userId, codeHash, now) {
        const i = pilotInvites.get(userId), u = usersById.get(userId);
        if (!pilotOpen(pilotCampaign, now) || !i || i.campaignId !== pilotCampaign.id || i.codeHash !== codeHash || !u || u.tenantId !== i.tenantId || !tenants.has(i.tenantId)) throw new Error("pilot_unavailable");
        const existing = entitlements.get(i.tenantId);
        if (existing && (!i.redeemedAt || !matchingPilotEntitlement(existing, pilotCampaign))) throw new Error("pilot_unavailable");
        const ent = existing || pilotEntitlement(pilotCampaign, i.tenantId, now);
        entitlements.set(i.tenantId, clone(ent));
        if (!i.redeemedAt) pilotChanges.push({ action: "redeemed", actorId: userId, userId, at: now.toISOString() });
        i.redeemedAt ||= now.toISOString();
        return clone(ent);
      }
    },
    beta: {
      async redeem(e) {
        if (!tenants.has(e.tenantId)) throw new Error("tenant_missing");
        if (!entitlements.has(e.tenantId)) entitlements.set(e.tenantId, clone(e));
      }
    },
    tenants: {
      async create(t) {
        tenants.set(t.id, clone(t));
      },
      async getById(id) {
        const t = tenants.get(id);
        return t ? clone(t) : null;
      }
    },
    users: {
      async create(u) {
        const key = u.email.toLowerCase();
        if (usersByEmail.has(key)) throw new Error("email_already_registered");
        usersById.set(u.id, clone(u));
        usersByEmail.set(key, clone(u));
      },
      async getByEmail(email) {
        const u = usersByEmail.get(email.toLowerCase());
        return u ? clone(u) : null;
      },
      async getById(id) {
        const u = usersById.get(id);
        return u ? clone(u) : null;
      }
    },
    mfaEmail: {
      async put(rec) {
        mfaEmailCodes.set(rec.userId, clone(rec));
      },
      async get(userId) {
        const r = mfaEmailCodes.get(userId);
        return r ? clone(r) : null;
      },
      // Single-threaded event loop: check-and-delete in one synchronous turn is atomic.
      async consumeIfMatches(userId, codeHash, now) {
        const r = mfaEmailCodes.get(userId);
        if (!r || r.codeHash !== codeHash || r.expiresAt.getTime() <= now.getTime()) return false;
        mfaEmailCodes.delete(userId);
        return true;
      },
      async recordFailure(userId) {
        const r = mfaEmailCodes.get(userId);
        if (!r) return 0;
        r.attempts += 1;
        return r.attempts;
      },
      async delete(userId) {
        mfaEmailCodes.delete(userId);
      }
    },
    mfa: {
      async get(userId) {
        const m = mfaByUserId.get(userId);
        return m ? clone(m) : null;
      },
      async put(m) {
        mfaByUserId.set(m.userId, clone(m));
      },
      async delete(userId) {
        mfaByUserId.delete(userId);
      },
      // Single-threaded event loop: check-and-mutate in one synchronous turn is atomic.
      async consumeRecoveryCode(userId, hash) {
        const m = mfaByUserId.get(userId);
        if (!m || !m.recoveryHashes.includes(hash)) return false;
        m.recoveryHashes = m.recoveryHashes.filter((x) => x !== hash);
        return true;
      },
      async stampTotpCounter(userId, counter) {
        const m = mfaByUserId.get(userId);
        if (!m || counter <= m.lastTotpCounter) return false;
        m.lastTotpCounter = counter;
        return true;
      }
    },
    sessions: {
      async create(s) {
        sessionsById.set(s.id, clone(s));
        sessionsByToken.set(s.tokenHash, clone(s));
      },
      async update(s) {
        sessionsById.set(s.id, clone(s));
        sessionsByToken.set(s.tokenHash, clone(s));
      },
      async getByTokenHash(h) {
        const s = sessionsByToken.get(h);
        return s ? clone(s) : null;
      },
      async delete(id) {
        const s = sessionsById.get(id);
        if (s) {
          sessionsById.delete(id);
          sessionsByToken.delete(s.tokenHash);
        }
      },
      async pruneExpired(now) {
        let removed = 0;
        for (const [id, v] of sessionsById) if (v.expiresAt.getTime() <= now.getTime()) {
          sessionsById.delete(id);
          sessionsByToken.delete(v.tokenHash);
          removed++;
        }
        return removed;
      }
    },
    entitlements: {
      async get(tenantId) {
        const e = entitlements.get(tenantId);
        return e ? clone(e) : null;
      },
      async getByProviderRef(provider, ref) {
        for (const e of entitlements.values()) {
          if (e.providerName === provider && e.providerSubscriptionRef === ref) return clone(e);
        }
        return null;
      },
      async put(e) {
        entitlements.set(e.tenantId, clone(e));
      }
    },
    billingEvents: {
      async has(eventId) {
        return billingEventIds.has(eventId);
      },
      async record(e) {
        billingEventIds.set(e.eventId, clone(e));
      }
    },
    usage: {
      async get(tenantId, periodKey) {
        const key = `${tenantId}:${periodKey}`;
        const existing = usage.get(key);
        if (existing) return clone(existing);
        return { tenantId, periodKey, analyses: 0, serpapiLookups: 0 };
      },
      async increment(tenantId, periodKey, field) {
        const key = `${tenantId}:${periodKey}`;
        const counter = usage.get(key) || { tenantId, periodKey, analyses: 0, serpapiLookups: 0 };
        counter[field] += 1;
        usage.set(key, counter);
        return clone(counter);
      },
      async tryConsume(tenantId, periodKey, field, limit) {
        const key = `${tenantId}:${periodKey}`;
        const counter = usage.get(key) || { tenantId, periodKey, analyses: 0, serpapiLookups: 0 };
        if (counter[field] >= limit) return { allowed: false, counter: clone(counter) };
        counter[field] += 1;
        usage.set(key, counter);
        return { allowed: true, counter: clone(counter) };
      },
      async release(tenantId, periodKey, field) {
        const key = `${tenantId}:${periodKey}`;
        const counter = usage.get(key) || { tenantId, periodKey, analyses: 0, serpapiLookups: 0 };
        counter[field] = Math.max(0, counter[field] - 1);
        usage.set(key, counter);
        return clone(counter);
      },
      async grant(tenantId, periodKey, amount) {
        const key = `${tenantId}:${periodKey}`;
        const counter = usage.get(key) || { tenantId, periodKey, analyses: 0, serpapiLookups: 0 };
        const add = Math.max(0, Math.trunc(amount) || 0);
        counter.bonusAnalyses = (counter.bonusAnalyses || 0) + add;
        usage.set(key, counter);
        return clone(counter);
      }
    },
    profiles: {
      async get(tenantId) {
        const p = profiles.get(tenantId);
        return p ? clone(p) : null;
      },
      async put(p) {
        profiles.set(p.tenantId, clone(p));
      },
      async delete(tenantId) {
        profiles.delete(tenantId);
      },
      async listMorningEmailOptIns() {
        return [...profiles.values()].filter((p) => p.profile?.morningEmail?.optedIn === true).map(clone);
      }
    },
    applications: {
      async create(a) {
        applications.set(`${a.tenantId}:${a.id}`, clone(a));
      },
      async getById(tenantId, id) {
        const a = applications.get(`${tenantId}:${id}`);
        return a ? clone(a) : null;
      },
      async listByTenant(tenantId) {
        return [...applications.values()].filter((a) => a.tenantId === tenantId).map(clone);
      },
      async put(a) {
        applications.set(`${a.tenantId}:${a.id}`, clone(a));
      },
      async delete(tenantId, id) {
        applications.delete(`${tenantId}:${id}`);
      }
    },
    stats: {
      async paidClients() {
        return [...entitlements.values()].map((e) => {
          const u = [...usersById.values()].find((x) => x.tenantId === e.tenantId);
          return {
            entitlement: clone(e),
            email: u?.email ?? null,
            companyName: tenants.get(e.tenantId)?.companyName ?? null,
            events: [...billingEventIds.values()].filter((b) => b.tenantId === e.tenantId).sort((a, b) => +new Date(b.occurredAt) - +new Date(a.occurredAt)).map((b) => ({ eventId: b.eventId, provider: b.provider, type: String(b.type), occurredAt: b.occurredAt, receivedAt: b.receivedAt }))
          };
        });
      },
      async overview(periodKey) {
        const entitlementsByStatus = {};
        for (const e of entitlements.values()) {
          const key = e.status || "none";
          entitlementsByStatus[key] = (entitlementsByStatus[key] || 0) + 1;
        }
        let analyses = 0;
        let serpapiLookups = 0;
        for (const c of usage.values()) {
          if (c.periodKey !== periodKey) continue;
          analyses += c.analyses;
          serpapiLookups += c.serpapiLookups;
        }
        return { tenants: tenants.size, users: usersById.size, entitlementsByStatus, usage: { analyses, serpapiLookups } };
      }
    }
  };
  const guard = (group, name, tenant) => {
    const original = group[name];
    group[name] = async (...args) => {
      if (!tenants.has(tenant(...args))) throw new AccountDeletionError("tenant_not_found", 404);
      return original.apply(group, args);
    };
  };
  for (const [group, name] of [["users", "create"], ["sessions", "create"], ["entitlements", "put"], ["billingEvents", "record"], ["profiles", "put"], ["applications", "create"], ["applications", "put"]]) {
    guard(repos[group], name, (a) => a.tenantId);
  }
  for (const name of ["increment", "tryConsume", "release"]) guard(repos.usage, name, (a) => a);
  return repos;
}

// src/lib/server/auth.ts
import { randomBytes as randomBytes5, createHash as createHash4 } from "node:crypto";
import { Router } from "express";

// src/lib/server/passwords.ts
import { scrypt, randomBytes as randomBytes2, timingSafeEqual } from "node:crypto";
function scryptAsync(password, salt, keylen, options) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (err, derivedKey) => err ? reject(err) : resolve(derivedKey));
  });
}
var SCRYPT_N = 16384;
var SCRYPT_R = 8;
var SCRYPT_P = 1;
var KEY_LENGTH = 32;
var SALT_LENGTH = 16;
async function hashPassword(password) {
  const salt = randomBytes2(SALT_LENGTH);
  const derived = await scryptAsync(password, salt, KEY_LENGTH, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return ["scrypt", SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString("base64"), derived.toString("base64")].join("$");
}
async function verifyPassword(password, stored) {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, nStr, rStr, pStr, saltB64, hashB64] = parts;
  const n = Number(nStr), r = Number(rStr), p = Number(pStr);
  if (!n || !r || !p) return false;
  let salt, expected;
  try {
    salt = Buffer.from(saltB64, "base64");
    expected = Buffer.from(hashB64, "base64");
  } catch {
    return false;
  }
  if (expected.length !== KEY_LENGTH) return false;
  const derived = await scryptAsync(password, salt, KEY_LENGTH, { N: n, r, p });
  return timingSafeEqual(derived, expected);
}

// src/lib/server/mfaEmail.ts
import { createHash as createHash2, randomInt } from "node:crypto";

// src/lib/supportContact.ts
var SUPPORT_EMAIL = "tenderagent@jertinetech.co.za";
var SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;

// src/lib/server/mfaEmail.ts
var EMAIL_CODE_TTL_MS = 10 * 60 * 1e3;
var EMAIL_CODE_TTL_MINUTES = 10;
var EMAIL_CODE_MAX_ATTEMPTS = 5;
function generateEmailCode() {
  return randomInt(0, 1e6).toString().padStart(6, "0");
}
function hashEmailCode(userId, code) {
  return createHash2("sha256").update(`${userId}:${code.trim()}`).digest("hex");
}
function maskEmail(email) {
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return "***";
  const local = email.slice(0, at);
  const head2 = local.slice(0, Math.min(2, local.length));
  return `${head2}***${email.slice(at)}`;
}
function emailCodeMessage(to, code, minutes = EMAIL_CODE_TTL_MINUTES) {
  return {
    to,
    // A bare no-reply address is one of the things junk filters dislike, and a
    // person who replies to a sign-in code deserves an answer: replies go to
    // the support inbox.
    replyTo: SUPPORT_EMAIL,
    subject: "Your TenderAgent sign-in code",
    text: [
      `Your TenderAgent sign-in code is ${code}`,
      "",
      `It expires in ${minutes} minutes and works once.`,
      "If you did not try to sign in, ignore this email and change your password."
    ].join("\n")
  };
}
async function issueEmailCode(repos, account, now = /* @__PURE__ */ new Date()) {
  const store = repos.mfaEmail;
  if (!store) throw new Error("mfa_email_unavailable");
  const code = generateEmailCode();
  const expiresAt = new Date(now.getTime() + EMAIL_CODE_TTL_MS);
  await store.put({
    userId: account.userId,
    tenantId: account.tenantId,
    email: account.email,
    codeHash: hashEmailCode(account.userId, code),
    attempts: 0,
    issuedAt: now,
    expiresAt
  });
  return { code, expiresAt };
}
async function verifyEmailCode(repos, userId, code, now = /* @__PURE__ */ new Date()) {
  const store = repos.mfaEmail;
  if (!store) return { ok: false, outcome: "unavailable" };
  if (!/^\d{6}$/.test(code)) return { ok: false, outcome: "missing" };
  const rec = await store.get(userId);
  if (!rec) return { ok: false, outcome: "missing" };
  if (rec.expiresAt.getTime() <= now.getTime()) {
    await store.delete(userId);
    return { ok: false, outcome: "expired" };
  }
  if (await store.consumeIfMatches(userId, hashEmailCode(userId, code), now)) {
    return { ok: true, outcome: "ok" };
  }
  const attempts = await store.recordFailure(userId);
  if (attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
    await store.delete(userId);
    return { ok: false, outcome: "exhausted" };
  }
  return { ok: false, outcome: "wrong" };
}

// src/lib/server/auth.ts
var SESSION_COOKIE = "ta_session";
var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function hashToken(token) {
  return createHash4("sha256").update(token).digest("hex");
}
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
function setSessionCookie(res, token, maxAgeMs, secure) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(maxAgeMs / 1e3)}`
  ];
  if (secure) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}
function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}
async function createSession(repos, config, user, opts = {}) {
  const token = randomBytes5(32).toString("base64url");
  const now = /* @__PURE__ */ new Date();
  const ttl = opts.ttlMs ?? config.sessionTtlHours * 60 * 60 * 1e3;
  const session = {
    id: randomBytes5(16).toString("hex"),
    userId: user.id,
    tenantId: user.tenantId,
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + ttl),
    createdAt: now,
    mfaVerified: opts.mfaVerified === true,
    pendingMfa: opts.pendingMfa === true
  };
  await repos.sessions.create(session);
  return { token, session };
}
async function resolveSession(repos, token) {
  if (!token) return null;
  const session = await repos.sessions.getByTokenHash(hashToken(token));
  if (!session) return null;
  if (session.pendingMfa) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await repos.sessions.delete(session.id);
    return null;
  }
  const user = await repos.users.getById(session.userId);
  if (!user) return null;
  return { userId: user.id, tenantId: user.tenantId, email: user.email, mfaVerified: session.mfaVerified === true };
}
function createSessionMiddleware(repos) {
  return async (req, _res, next) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const auth = await resolveSession(repos, token);
      if (auth) req.auth = auth;
    } catch (err) {
      console.error("[foundation] session resolution failed:", err);
    }
    next();
  };
}
function createRateLimiter(maxAttempts, windowMs) {
  const buckets = /* @__PURE__ */ new Map();
  const bucketFor = (key) => {
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    if (buckets.size > 1e4) {
      for (const [k, b] of buckets) if (now >= b.resetAt) buckets.delete(k);
    }
    return bucket;
  };
  return {
    /** Increment and decide - the IP-wide entry check. */
    allow(key) {
      const bucket = bucketFor(key);
      bucket.count += 1;
      return bucket.count <= maxAttempts;
    },
    /** Would one more attempt fit this window? Does NOT increment. */
    peek(key) {
      return bucketFor(key).count < maxAttempts;
    },
    /** Record one FAILED attempt against a bucket (successes don't count). */
    hit(key) {
      bucketFor(key).count += 1;
    },
    /** Clear a bucket, e.g. after a fresh second-factor code was delivered. */
    reset(key) {
      buckets.delete(key);
    }
  };
}
function isSecureRequest(req, config) {
  return config.cookieSecure || req.secure || req.headers["x-forwarded-proto"] === "https";
}
function createAuthRouter(repos, config, options = {}) {
  const router = Router();
  const emailSender2 = options.emailSender;
  const emailCodeAvailable = () => Boolean(repos.mfaEmail && emailSender2?.deliverable);
  const ipLimiter = createRateLimiter(config.authRateLimit.maxAttempts, config.authRateLimit.windowMs);
  const accountLimiter = createRateLimiter(config.authRateLimit.maxAttempts, config.authRateLimit.windowMs);
  router.use((req, res, next) => {
    if (!req.path.startsWith("/auth/")) {
      next();
      return;
    }
    if (!ipLimiter.allow(`${req.ip}:${req.path}`)) {
      res.status(429).json({ success: false, error: "too_many_attempts" });
      return;
    }
    next();
  });
  router.post("/auth/signup", async (req, res) => {
    try {
      const { email, password, companyName } = req.body || {};
      const rawRef = typeof (req.body || {}).ref === "string" ? req.body.ref.trim() : "";
      const signupRef = /^QD-\d{1,9}$/.test(rawRef) ? rawRef : null;
      if (typeof email !== "string" || !EMAIL_RE.test(email)) {
        res.status(400).json({ success: false, error: "valid email required" });
        return;
      }
      if (typeof password !== "string" || password.length < config.minPasswordLength) {
        res.status(400).json({ success: false, error: `password must be at least ${config.minPasswordLength} characters` });
        return;
      }
      if (await repos.users.getByEmail(email)) {
        res.status(409).json({ success: false, error: "email_already_registered" });
        return;
      }
      const now = /* @__PURE__ */ new Date();
      const tenant = {
        id: randomBytes5(16).toString("hex"),
        companyName: typeof companyName === "string" && companyName.trim() ? companyName.trim() : email,
        createdAt: now
      };
      const user = {
        id: randomBytes5(16).toString("hex"),
        tenantId: tenant.id,
        email: email.toLowerCase(),
        passwordHash: await hashPassword(password),
        createdAt: now,
        signupRef
      };
      await repos.tenants.create(tenant);
      await repos.users.create(user);
      const { token } = await createSession(repos, config, user);
      setSessionCookie(res, token, config.sessionTtlHours * 60 * 60 * 1e3, isSecureRequest(req, config));
      res.json({ success: true, tenantId: tenant.id, email: user.email, userId: user.id, isAdmin: config.adminUserIds.includes(user.id) });
    } catch (err) {
      res.status(err.message === "email_already_registered" ? 409 : 500).json({ success: false, error: err.message });
    }
  });
  router.post("/auth/login", async (req, res) => {
    try {
      const { email, password } = req.body || {};
      if (typeof email !== "string" || typeof password !== "string") {
        res.status(400).json({ success: false, error: "email and password required" });
        return;
      }
      const accountKey = `login-account:${email.toLowerCase()}`;
      if (!accountLimiter.peek(accountKey)) {
        res.status(429).json({ success: false, error: "too_many_attempts" });
        return;
      }
      const user = await repos.users.getByEmail(email);
      if (!user || !await verifyPassword(password, user.passwordHash)) {
        accountLimiter.hit(accountKey);
        res.status(401).json({ success: false, error: "invalid_credentials" });
        return;
      }
      const isAdmin = config.adminUserIds.includes(user.id);
      const mfa = isAdmin ? await repos.mfa.get(user.id) : null;
      if (isAdmin && mfa?.enabled && config.adminMfaEnforced) {
        const pending = await createSession(repos, config, user, { pendingMfa: true, ttlMs: 10 * 60 * 1e3 });
        setSessionCookie(res, pending.token, 10 * 60 * 1e3, isSecureRequest(req, config));
        res.json({
          success: true,
          mfaRequired: true,
          // Which mailbox a fallback code would go to, and whether that option
          // can be delivered here. Never the full address.
          emailHint: maskEmail(user.email),
          emailCodeAvailable: emailCodeAvailable()
        });
        return;
      }
      const { token } = await createSession(repos, config, user);
      setSessionCookie(res, token, config.sessionTtlHours * 60 * 60 * 1e3, isSecureRequest(req, config));
      res.json({ success: true, tenantId: user.tenantId, email: user.email, userId: user.id, isAdmin, mfaSetupRequired: isAdmin && config.adminMfaEnforced && !mfa?.enabled });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  router.post("/auth/logout", async (req, res) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      if (token) {
        const session = await repos.sessions.getByTokenHash(hashToken(token));
        if (session) await repos.sessions.delete(session.id);
      }
      clearSessionCookie(res);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  const mfaLimiter = createRateLimiter(5, 5 * 60 * 1e3);
  router.post("/auth/mfa/verify", async (req, res) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (!session || !session.pendingMfa) {
        res.status(401).json({ success: false, error: "mfa_not_pending" });
        return;
      }
      if (session.expiresAt.getTime() <= Date.now()) {
        await repos.sessions.delete(session.id);
        res.status(401).json({ success: false, error: "mfa_pending_expired" });
        return;
      }
      const key = `mfa:${session.userId}`;
      if (!mfaLimiter.peek(key)) {
        res.status(429).json({ success: false, error: "too_many_attempts" });
        return;
      }
      const { code } = req.body || {};
      if (typeof code !== "string" || !code.trim()) {
        res.status(400).json({ success: false, error: "code required" });
        return;
      }
      const { verifySecondFactor: verifySecondFactor2 } = await Promise.resolve().then(() => (init_mfa(), mfa_exports));
      const result = await verifySecondFactor2(repos, config.profileFieldKey, session.userId, code);
      const emailed = result.ok ? { ok: false } : await verifyEmailCode(repos, session.userId, code.trim());
      const via = result.ok ? result.via ?? null : emailed.ok ? "email" : null;
      if (!via) {
        mfaLimiter.hit(key);
        res.status(401).json({ success: false, error: "invalid_code" });
        return;
      }
      await repos.sessions.delete(session.id);
      const user = await repos.users.getById(session.userId);
      if (!user) {
        res.status(401).json({ success: false, error: "not_authenticated" });
        return;
      }
      const full = await createSession(repos, config, user, { mfaVerified: true });
      setSessionCookie(res, full.token, config.sessionTtlHours * 60 * 60 * 1e3, isSecureRequest(req, config));
      res.json({ success: true, via, recoveryCodesLeft: result.recoveryCodesLeft, userId: session.userId, tenantId: session.tenantId, email: user?.email, isAdmin: config.adminUserIds.includes(session.userId) });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  const emailCodePerUser = createRateLimiter(1, 6e4);
  const emailCodePerAccount = createRateLimiter(5, 60 * 6e4);
  router.post("/auth/mfa/email/send", async (req, res) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (!session || !session.pendingMfa) {
        res.status(401).json({ success: false, error: "mfa_not_pending" });
        return;
      }
      if (session.expiresAt.getTime() <= Date.now()) {
        await repos.sessions.delete(session.id);
        res.status(401).json({ success: false, error: "mfa_pending_expired" });
        return;
      }
      if (!emailCodeAvailable()) {
        res.status(409).json({ success: false, error: "mfa_email_unavailable" });
        return;
      }
      const user = await repos.users.getById(session.userId);
      if (!user) {
        res.status(401).json({ success: false, error: "not_authenticated" });
        return;
      }
      if (!emailCodePerUser.allow(`mfa-email-user:${user.id}`) || !emailCodePerAccount.allow(`mfa-email-account:${user.email.toLowerCase()}`)) {
        res.status(429).json({ success: false, error: "too_many_attempts" });
        return;
      }
      const { code, expiresAt } = await issueEmailCode(repos, { userId: user.id, tenantId: user.tenantId, email: user.email });
      const sent = await emailSender2.send(emailCodeMessage(user.email, code, EMAIL_CODE_TTL_MINUTES));
      if (!sent.ok) {
        await repos.mfaEmail.delete(user.id);
        res.status(502).json({ success: false, error: "mfa_email_failed" });
        return;
      }
      mfaLimiter.reset(`mfa:${user.id}`);
      res.json({
        success: true,
        sent: true,
        email: maskEmail(user.email),
        expiresInMinutes: EMAIL_CODE_TTL_MINUTES,
        expiresAt: expiresAt.toISOString()
      });
    } catch {
      res.status(500).json({ success: false, error: "mfa_email_failed" });
    }
  });
  router.post("/auth/mfa/enroll/start", async (req, res) => {
    try {
      if (!req.auth) {
        res.status(401).json({ success: false, error: "not_authenticated" });
        return;
      }
      const existing = await repos.mfa.get(req.auth.userId);
      if (existing?.enabled && req.auth.mfaVerified !== true) {
        res.status(403).json({ success: false, error: "mfa_verification_required" });
        return;
      }
      const { startEnrollment: startEnrollment2 } = await Promise.resolve().then(() => (init_mfa(), mfa_exports));
      const r = await startEnrollment2(repos, config.profileFieldKey, req.auth.userId, req.auth.tenantId, req.auth.email);
      res.json({ success: true, ...r });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  router.post("/auth/mfa/enroll/confirm", async (req, res) => {
    try {
      if (!req.auth) {
        res.status(401).json({ success: false, error: "not_authenticated" });
        return;
      }
      const prior = await repos.mfa.get(req.auth.userId);
      if (prior?.enabled && req.auth.mfaVerified !== true) {
        res.status(403).json({ success: false, error: "mfa_verification_required" });
        return;
      }
      const { code } = req.body || {};
      if (typeof code !== "string" || !code.trim()) {
        res.status(400).json({ success: false, error: "code required" });
        return;
      }
      const { confirmEnrollment: confirmEnrollment2 } = await Promise.resolve().then(() => (init_mfa(), mfa_exports));
      const r = await confirmEnrollment2(repos, config.profileFieldKey, req.auth.userId, code);
      if (!r) {
        res.status(400).json({ success: false, error: "invalid_code" });
        return;
      }
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (session && !session.pendingMfa) {
        session.mfaVerified = true;
        if (repos.sessions.update) await repos.sessions.update(session);
      }
      res.json({ success: true, recoveryCodes: r.recoveryCodes });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  router.get("/auth/mfa/status", async (req, res) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: "not_authenticated" });
      return;
    }
    const { mfaStatus: mfaStatus2 } = await Promise.resolve().then(() => (init_mfa(), mfa_exports));
    const st = await mfaStatus2(repos, req.auth.userId);
    res.json({ success: true, ...st, required: config.adminUserIds.includes(req.auth.userId) });
  });
  router.get("/auth/me", (req, res) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: "not_authenticated" });
      return;
    }
    res.json({ success: true, ...req.auth, isAdmin: config.adminUserIds.includes(req.auth.userId) });
  });
  return router;
}

// src/lib/server/analysisAllowance.ts
var MAX_GRANT_ANALYSES = 20;
var MAX_BONUS_PER_PERIOD = 60;
async function resolveAccount(repos, config, email, now) {
  const address = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!address.includes("@")) return null;
  const user = await repos.users.getByEmail(address).catch(() => null);
  if (!user) return null;
  const entitlement2 = await repos.entitlements.get(user.tenantId).catch(() => null);
  const onFreemium = freemiumBaselineApplies(entitlement2, config, now);
  return {
    tenantId: user.tenantId,
    email: user.email,
    periodKey: onFreemium ? currentPeriodKey(now) : usagePeriodKey(entitlement2, now),
    entitlement: entitlement2
  };
}
async function snapshotOf(repos, config, account, now) {
  const usage = await repos.usage.get(account.tenantId, account.periodKey);
  const included = includedAnalysesFor(account.entitlement, config, now);
  const bonus = bonusAnalysesOf(usage);
  return {
    email: account.email,
    periodKey: account.periodKey,
    used: usage.analyses,
    included,
    bonus,
    remaining: Math.max(0, included + bonus - usage.analyses),
    planId: account.entitlement?.planId ?? null,
    status: entitlementStatus(account.entitlement, config, now)
  };
}
async function allowanceFor(repos, config, email, now = /* @__PURE__ */ new Date()) {
  const account = await resolveAccount(repos, config, email, now);
  return account ? snapshotOf(repos, config, account, now) : null;
}
async function grantAnalyses(repos, config, input, now = /* @__PURE__ */ new Date()) {
  const amount = typeof input.amount === "number" ? input.amount : Number(input.amount);
  if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount < 1) {
    return { ok: false, error: "whole_number_of_analyses_required" };
  }
  if (amount > MAX_GRANT_ANALYSES) return { ok: false, error: "amount_out_of_range" };
  const account = await resolveAccount(repos, config, input.email, now);
  if (!account) return { ok: false, error: "account_not_found" };
  const confirmation = typeof input.confirmation === "string" ? input.confirmation.trim().toLowerCase() : "";
  if (confirmation !== account.email.toLowerCase()) {
    return { ok: false, error: "confirmation_must_name_the_account", account: { email: account.email } };
  }
  const before = await snapshotOf(repos, config, account, now);
  if (before.bonus + amount > MAX_BONUS_PER_PERIOD) return { ok: false, error: "period_bonus_cap_reached" };
  await repos.usage.grant(account.tenantId, account.periodKey, amount);
  const after = await snapshotOf(repos, config, account, now);
  return { ok: true, amount, before, after };
}

// src/lib/server/billing.ts
import { createHmac as createHmac2, timingSafeEqual as timingSafeEqual3 } from "node:crypto";
import { Router as Router2, raw } from "express";
var VALID_TYPES = /* @__PURE__ */ new Set([
  "subscription.activated",
  "subscription.renewed",
  "subscription.payment_failed",
  "subscription.cancellation_scheduled",
  "subscription.cancelled",
  "subscription.refunded"
]);
var MockBillingProvider = class _MockBillingProvider {
  constructor(secret) {
    this.secret = secret;
    this.name = "mock";
    this.signatureHeaderName = "x-billing-signature";
  }
  static sign(secret, rawBody) {
    return "sha256=" + createHmac2("sha256", secret).update(rawBody).digest("hex");
  }
  verifyAndNormalize(rawBody, signatureHeader) {
    if (!signatureHeader) return null;
    const expected = _MockBillingProvider.sign(this.secret, rawBody);
    const a = Buffer.from(expected);
    const b = Buffer.from(signatureHeader);
    if (a.length !== b.length || !timingSafeEqual3(a, b)) return null;
    try {
      const p = JSON.parse(rawBody.toString("utf8"));
      if (typeof p.eventId !== "string" || !VALID_TYPES.has(p.type) || typeof p.tenantId !== "string") return null;
      return {
        eventId: p.eventId,
        provider: this.name,
        type: p.type,
        tenantId: p.tenantId,
        planId: typeof p.planId === "string" ? p.planId : void 0,
        subscriptionRef: typeof p.subscriptionRef === "string" ? p.subscriptionRef : void 0,
        periodEnd: p.periodEnd ? new Date(p.periodEnd) : void 0,
        occurredAt: p.occurredAt ? new Date(p.occurredAt) : /* @__PURE__ */ new Date()
      };
    } catch {
      return null;
    }
  }
};
var PaystackBillingProvider = class _PaystackBillingProvider {
  constructor(secret, planCode, expectedAmountCents, fetchImpl = fetch, internalPlanId) {
    this.secret = secret;
    this.planCode = planCode;
    this.expectedAmountCents = expectedAmountCents;
    this.fetchImpl = fetchImpl;
    this.internalPlanId = internalPlanId;
    this.name = "paystack";
    this.signatureHeaderName = "x-paystack-signature";
  }
  static sign(secret, rawBody) {
    return createHmac2("sha512", secret).update(rawBody).digest("hex");
  }
  verifyAndNormalize(rawBody, signatureHeader) {
    if (!signatureHeader) return null;
    const expected = _PaystackBillingProvider.sign(this.secret, rawBody);
    const a = Buffer.from(expected);
    const b = Buffer.from(signatureHeader);
    if (a.length !== b.length || !timingSafeEqual3(a, b)) return null;
    try {
      const p = JSON.parse(rawBody.toString("utf8"));
      const event = p.event;
      const d = p.data || {};
      const tenantId = d.metadata?.tenantId;
      const ref = d.subscription_code || d.subscription?.subscription_code || d.reference;
      if ((typeof tenantId !== "string" || !tenantId) && typeof ref !== "string") return null;
      const plan = d.plan?.plan_code || d.plan_code || d.subscription?.plan?.plan_code;
      if (event === "subscription.create") {
        const createSeed = d.subscription_code ?? d.id ?? d.customer?.customer_code;
        if (createSeed === void 0 || createSeed === null) return null;
        return {
          eventId: `${event}:${createSeed}`,
          provider: this.name,
          type: "subscription.ignored",
          subscriptionRef: typeof ref === "string" ? ref : void 0,
          customerEmail: typeof d.customer?.email === "string" ? d.customer.email : void 0,
          customerCode: typeof d.customer?.customer_code === "string" ? d.customer.customer_code : void 0,
          occurredAt: /* @__PURE__ */ new Date()
        };
      }
      const typeMap = {
        // Paystack's documented event names: subscription.not_renew is the
        // cancellation notice (access runs to period end); subscription.disable
        // is final deactivation.
        "charge.success": "subscription.renewed",
        "invoice.payment_failed": "subscription.payment_failed",
        "subscription.not_renew": "subscription.cancellation_scheduled",
        "subscription.disable": "subscription.cancelled"
      };
      const type = typeMap[event];
      if (!type) return null;
      if (event === "charge.success") {
        if (plan && this.planCode && plan !== this.planCode) return null;
        if (this.expectedAmountCents === void 0 || d.amount !== this.expectedAmountCents) return null;
        if (d.currency !== "ZAR") return null;
      }
      const idSeed = d.id ?? d.subscription_code ?? d.reference ?? d.customer?.customer_code;
      if (idSeed === void 0 || idSeed === null) return null;
      return {
        eventId: `${event}:${idSeed}`,
        provider: this.name,
        type,
        tenantId: typeof tenantId === "string" && tenantId ? tenantId : void 0,
        planId: plan && plan === this.planCode && this.internalPlanId ? this.internalPlanId : typeof plan === "string" ? plan : void 0,
        subscriptionRef: typeof ref === "string" ? ref : void 0,
        customerEmail: typeof d.customer?.email === "string" ? d.customer.email : void 0,
        customerCode: typeof d.customer?.customer_code === "string" ? d.customer.customer_code : void 0,
        periodEnd: d.next_payment_date ? new Date(d.next_payment_date) : void 0,
        occurredAt: d.paid_at ? new Date(d.paid_at) : /* @__PURE__ */ new Date()
      };
    } catch {
      return null;
    }
  }
  /** Look up the customer's subscription code (GET /subscription?customer=).
   *  charge.success in test mode carries no subscription_code, so this fills
   *  the bound ref after activation; any failure returns null and the
   *  customer-email binding still covers later lifecycle events. */
  async fetchSubscriptionCode(customerCode) {
    try {
      const res = await this.fetchImpl(`https://api.paystack.co/subscription?customer=${encodeURIComponent(customerCode)}`, {
        headers: { Authorization: `Bearer ${this.secret}` }
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.status || !Array.isArray(body?.data)) return null;
      const subs = body.data.filter((s) => typeof s?.subscription_code === "string");
      const active = subs.find((s) => s.status === "active" || s.status === "non-renewing") || subs[0];
      return active ? active.subscription_code : null;
    } catch {
      return null;
    }
  }
  /** Start a hosted checkout for the configured plan. Called only from the
   *  config-gated /billing/subscribe route; the tenant binding travels in
   *  metadata so the webhook activates the right account. */
  async initializeTransaction(email, tenantId, userId, callbackUrl) {
    const res = await this.fetchImpl("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${this.secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        plan: this.planCode,
        metadata: { tenantId, userId },
        // Return the customer to the app after the hosted checkout; without
        // this Paystack falls back to the dashboard-set URL or none.
        ...callbackUrl ? { callback_url: callbackUrl } : {}
      })
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.status || !body?.data?.authorization_url || !body?.data?.reference) {
      throw new Error(`paystack initialize failed: HTTP ${res.status}`);
    }
    return { authorization_url: body.data.authorization_url, reference: body.data.reference };
  }
  /**
   * Server-owned transaction status check (Paystack GET /transaction/verify).
   * READ-ONLY: never mutates entitlement - only the signed webhook activates
   * a plan. 'paid' requires an actual successful payment bound to THIS
   * tenant/user with the expected amount, currency and plan; anything else
   * (failed, abandoned, another customer's reference, forged return URL)
   * is 'unpaid'. Field names follow Paystack's verify API docs.
   */
  async verifyTransaction(reference, tenantId, userId) {
    const res = await this.fetchImpl(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${this.secret}` }
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.status || !body?.data) return { paid: false, reason: "not_found" };
    const d = body.data;
    if (d.status !== "success") return { paid: false, reason: "unpaid" };
    if (d.metadata?.tenantId !== tenantId || d.metadata?.userId !== userId) return { paid: false, reason: "tenant_mismatch" };
    if (this.expectedAmountCents !== void 0 && d.amount !== this.expectedAmountCents) return { paid: false, reason: "amount_mismatch" };
    if (d.currency !== "ZAR") return { paid: false, reason: "currency_mismatch" };
    const plan = d.plan || d.plan_object?.plan_code;
    if (this.planCode && plan !== this.planCode) return { paid: false, reason: "plan_mismatch" };
    return { paid: true, reason: "ok" };
  }
};
function createWebhookRouter(providers, repos) {
  const router = Router2();
  router.post(
    "/:provider",
    raw({ type: "*/*" }),
    async (req, res) => {
      const provider = providers.find((p) => p.name === req.params.provider);
      if (!provider) {
        res.status(404).json({ success: false, error: "unknown_provider" });
        return;
      }
      const signature = req.headers[provider.signatureHeaderName];
      let evt = provider.verifyAndNormalize(
        req.body,
        Array.isArray(signature) ? signature[0] : signature
      );
      if (!evt) {
        res.status(401).json({ success: false, error: "invalid_signature_or_payload" });
        return;
      }
      if (evt.type === "subscription.ignored") {
        res.json({ success: true, applied: false, reason: "ignored_no_payment_proof" });
        return;
      }
      if (!evt.tenantId && evt.subscriptionRef) {
        try {
          const bound = await repos.entitlements.getByProviderRef(provider.name, evt.subscriptionRef);
          if (bound) evt = { ...evt, tenantId: bound.tenantId };
        } catch {
        }
      }
      if (!evt.tenantId && evt.customerEmail) {
        try {
          const u = await repos.users.getByEmail(evt.customerEmail.toLowerCase());
          if (u) evt = { ...evt, tenantId: u.tenantId };
        } catch {
        }
      }
      if (!evt.tenantId) {
        res.json({ success: true, applied: false, reason: "tenant_unbound" });
        return;
      }
      let result;
      try {
        result = await applyBillingEvent(repos, evt);
      } catch {
        if (!await repos.tenants.getById(evt.tenantId)) {
          res.json({ success: true, applied: false, reason: "tenant_missing" });
          return;
        }
        res.status(503).json({ success: false, error: "billing_event_failed" });
        return;
      }
      if (result.applied && evt.type === "subscription.renewed" && evt.customerCode && evt.subscriptionRef && !evt.subscriptionRef.startsWith("SUB_") && typeof provider.fetchSubscriptionCode === "function") {
        try {
          const subCode = await provider.fetchSubscriptionCode(evt.customerCode);
          if (subCode && subCode !== evt.subscriptionRef) {
            await repos.entitlements.put({ ...result.entitlement, providerSubscriptionRef: subCode });
          }
        } catch {
        }
      }
      res.json({ success: true, applied: result.applied, reason: result.reason });
    }
  );
  return router;
}
function createBillingApiRouter(config, repos, fetchImpl) {
  const router = Router2();
  router.get("/verify", async (req, res) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (!session || session.pendingMfa || session.expiresAt.getTime() <= Date.now()) {
        res.status(401).json({ success: false, error: "authentication_required" });
        return;
      }
      const user = await repos.users.getById(session.userId);
      if (!user) {
        res.status(401).json({ success: false, error: "authentication_required" });
        return;
      }
      if (!config.paystackSecretKey || !config.paystackPlanCode) {
        res.status(503).json({ success: false, error: "payments_not_configured" });
        return;
      }
      const reference = typeof req.query.reference === "string" ? req.query.reference : "";
      if (!reference) {
        res.status(400).json({ success: false, error: "reference_required" });
        return;
      }
      const plan = config.plans.find((p) => p.id === "standard_monthly");
      const provider = new PaystackBillingProvider(config.paystackSecretKey, config.paystackPlanCode, plan?.priceCentsZAR, fetchImpl);
      const result = await provider.verifyTransaction(reference, user.tenantId, user.id);
      res.json({ success: true, status: result.paid ? "paid" : "unpaid" });
    } catch {
      res.status(502).json({ success: false, error: "verification_unavailable" });
    }
  });
  router.post("/subscribe", async (req, res) => {
    try {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      const session = token ? await repos.sessions.getByTokenHash(hashToken(token)) : null;
      if (!session || session.pendingMfa || session.expiresAt.getTime() <= Date.now()) {
        res.status(401).json({ success: false, error: "authentication_required" });
        return;
      }
      const user = await repos.users.getById(session.userId);
      if (!user) {
        res.status(401).json({ success: false, error: "authentication_required" });
        return;
      }
      if (!config.paystackSecretKey || !config.paystackPlanCode) {
        res.status(503).json({ success: false, error: "payments_not_configured" });
        return;
      }
      const existing = await repos.entitlements.get(user.tenantId);
      const existingStatus = existing ? entitlementStatus(existing, config) : "none";
      if (existingStatus === "active" || existingStatus === "past_due") {
        res.status(409).json({ success: false, error: "already_subscribed" });
        return;
      }
      const provider = new PaystackBillingProvider(config.paystackSecretKey, config.paystackPlanCode, void 0, fetchImpl);
      const callbackUrl = config.publicOrigin ? `${config.publicOrigin}/?billing=return` : void 0;
      const checkout = await provider.initializeTransaction(user.email, user.tenantId, user.id, callbackUrl);
      res.json({ success: true, authorization_url: checkout.authorization_url, reference: checkout.reference });
    } catch (err) {
      res.status(502).json({ success: false, error: "payments_init_failed" });
    }
  });
  return router;
}

// src/lib/server/readiness.ts
var RESOLVED = ["satisfied", "not_applicable"];
var PACK_REVIEW_ID = "req-pack-review";
function packReview() {
  return { id: PACK_REVIEW_ID, label: "Confirm the full official tender pack, all pages, addenda, current status and tender-specific returnables", source: { type: "tender_clause", reference: "Whole official tender pack and any controlling addenda; extraction completeness is unverified" }, status: "needs_review" };
}
function isResolved(r) {
  return r.status === "satisfied" ? Boolean(r.evidenceNote?.trim()) : r.status === "not_applicable" && r.id !== PACK_REVIEW_ID && Boolean(r.notApplicableReason?.trim());
}
function applicationWithPackReview(app2) {
  const prior = app2.requirements.some((r) => r.id === PACK_REVIEW_ID) ? app2.requirements : [...app2.requirements, packReview()];
  const requirements = prior.map((r) => RESOLVED.includes(r.status) && !isResolved(r) ? { ...r, status: "needs_review" } : r);
  const next = { ...app2, requirements };
  if (next.state === "ready" && !evaluateReadiness(next).ready) next.state = "draft";
  return next;
}
function evaluateReadiness(app2) {
  if (app2.requirements.length === 0) {
    return {
      ready: false,
      blockers: [{ requirementId: "", label: "No requirements recorded for this tender yet", reason: "no_requirements" }],
      resolvedCount: 0,
      totalCount: 0
    };
  }
  const effective = app2.requirements.some((r) => r.id === PACK_REVIEW_ID) ? app2.requirements : [...app2.requirements, packReview()];
  const blockers = effective.filter((r) => !isResolved(r)).map((r) => ({ requirementId: r.id, label: r.label, reason: RESOLVED.includes(r.status) ? "needs_review" : r.status }));
  const resolvedCount = effective.length - blockers.length;
  return { ready: blockers.length === 0, blockers, resolvedCount, totalCount: effective.length };
}
function seedRequirementsForTender(input) {
  const text = redactPii(input.rawText || "");
  const evidence = analyseComplianceReliability(text);
  const mandatory = (key) => evidence.requirements.some((r) => r.key === key && r.effect === "mandatory");
  const cidbMentioned = /\bCIDB\b|\b[1-9](CE|GB|EB|EP|ME|SF|SQ|SW|SB|SC|SD|SE|SH|SI|SJ|SK|SL|SM|SN|SO)\b/i.test(text);
  const csdMentioned = mandatory("csd");
  const sarsMentioned = mandatory("sars");
  const reqs = [
    {
      id: "req-csd",
      label: csdMentioned ? "CSD registration (MAAA supplier number)" : "Confirm whether this tender requires CSD registration (MAAA supplier number)",
      source: {
        type: "official_rule",
        reference: "National Treasury Central Supplier Database - organ-of-state supplier registration",
        url: "https://www.csd.gov.za/"
      },
      // Firm only when the tender itself asks for CSD; otherwise a human
      // confirms applicability for this tender before it blocks anything.
      status: csdMentioned ? "missing" : "needs_review"
    },
    {
      id: "req-sars-tcs",
      label: sarsMentioned ? "SARS Tax Compliance Status (TCS PIN)" : "Confirm whether this tender requires a SARS Tax Compliance Status PIN",
      source: {
        type: "official_rule",
        reference: "SARS Tax Compliance Status (TCS) system - how to request your TCS PIN",
        url: "https://www.sars.gov.za/individuals/manage-your-tax-compliance-status/how-to-request-your-tax-compliance-status/"
      },
      status: sarsMentioned ? "missing" : "needs_review"
    }
  ];
  if (cidbMentioned) {
    reqs.push({
      id: "req-cidb",
      label: "cidb contractor registration at the grading stated in this tender",
      source: {
        type: "official_rule",
        reference: "CIDB Act 38 of 2000 + CID Regulations 2004 (as amended) - Register of Contractors",
        url: "https://www.cidb.org.za/clients/procurement-guides/applying-register-of-contractors/"
      },
      // The tender text mentions cidb, but the exact class/grading and whether
      // this award is construction works must be confirmed by a human.
      status: "needs_review"
    });
  }
  reqs.push(packReview());
  const already = /* @__PURE__ */ new Set(["csd", "sars", "cidb"]);
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of evidence.requirements) {
    if (already.has(candidate.key) || !["mandatory", "conditional", "technical_threshold"].includes(candidate.effect)) continue;
    const sig = candidate.key + "|" + candidate.quote;
    if (seen.has(sig)) continue;
    seen.add(sig);
    if (seen.size > 80) break;
    const reference = [candidate.documentId, candidate.page ? "p. " + candidate.page : "page not established", candidate.quote.slice(0, 220)].filter(Boolean).join(" \xB7 ");
    reqs.push({ id: "req-source-" + seen.size, label: (candidate.effect === "mandatory" ? "Verify mandatory item: " : candidate.effect === "technical_threshold" ? "Verify functionality threshold: " : "Confirm conditional applicability: ") + candidate.quote.slice(0, 170), source: { type: "tender_clause", reference }, status: "needs_review" });
  }
  return reqs;
}

// src/lib/server/foundation.ts
import { randomBytes as randomBytes6, createHash as createHash5 } from "node:crypto";

// src/lib/server/accountRemoval.ts
function removalBlockReason(input) {
  if (input.targetUserId === input.actorUserId) return "cannot_remove_own_account";
  if (input.targetIsAdmin && input.otherExistingAdminCount === 0) return "last_admin_account";
  return null;
}

// src/lib/server/foundation.ts
var CONSUMED = /* @__PURE__ */ Symbol.for("tenderagent.consumed");
function markConsumed(req, action, periodKey) {
  req[CONSUMED] = { ...req[CONSUMED], [action]: periodKey };
}
var GUARDED_ROUTES = [
  { method: "POST", path: "/api/analyze", action: "analysis" },
  { method: "POST", path: "/api/parse-document", action: null }
  // account boundary only, no external cost
];
function defaultBillingProviders(config) {
  if (config.paystackSecretKey) {
    const stdPlan = config.plans.find((p) => p.id === "standard_monthly");
    return [new PaystackBillingProvider(config.paystackSecretKey, config.paystackPlanCode, stdPlan?.priceCentsZAR, fetch, stdPlan?.id)];
  }
  if (config.mockBillingSecret) return [new MockBillingProvider(config.mockBillingSecret)];
  if (process.env.NODE_ENV === "production") {
    console.warn("[foundation] No billing webhook secret configured - mock billing provider DISABLED in production.");
    return [];
  }
  const bootSecret = randomBytes6(24).toString("base64url");
  console.warn("[foundation] MOCK_BILLING_SECRET not set - generated a random per-boot secret for local testing (see server log, not committed).");
  return [new MockBillingProvider(bootSecret)];
}
function createFoundation(options = {}) {
  const config = options.config || loadConfig();
  assertSafeConfig(config);
  if (process.env.NODE_ENV === "production" && !config.authRequired) {
    console.warn("[foundation] Production boot with AUTH_REQUIRED unset: account guards no-op (demo posture). Paid API calls remain restricted per call to active subscribers with allowance remaining.");
  }
  const repos = options.repos || createMemoryRepos();
  const providers = options.providers || defaultBillingProviders(config);
  const resolveSessionMiddleware = createSessionMiddleware(repos);
  const sessionMiddleware = async (req, res, next) => {
    try {
      if (repos.pilot && req.path.startsWith("/api/")) {
        const campaign2 = await repos.pilot.campaign();
        if (campaign2) {
          if (config.betaCampaign && !config.betaCampaign.managed) throw new Error("conflicting_beta_configuration");
          config.betaCampaign = { ...campaign2, managed: true, invites: [] };
        } else if (config.betaCampaign?.managed) throw new Error("managed_campaign_missing");
      }
      await resolveSessionMiddleware(req, res, next);
    } catch {
      res.status(503).json({ success: false, error: "account_service_unavailable" });
    }
  };
  const coordinator = new TenantWorkCoordinator(3e4, 64, options.requestLeaseMs);
  const tenantWorkMiddleware = (req, res, next) => {
    if (!req.auth || !config.accountDeletionEnabled) {
      next();
      return;
    }
    const tenantId = req.auth.tenantId;
    void coordinator.run(tenantId, req.method === "DELETE" && req.path === "/api/account", async () => {
      if (!await repos.tenants.getById(tenantId)) {
        res.status(401).json({ success: false, error: "authentication_required" });
        return;
      }
      await new Promise((resolve) => {
        if (res.destroyed) {
          resolve();
          return;
        }
        const originalEnd = res.end;
        res.end = function(...args) {
          try {
            return originalEnd.apply(this, args);
          } finally {
            resolve();
          }
        };
        res.once("finish", resolve);
        next();
      });
    }).catch((e) => {
      const err = e instanceof AccountDeletionError ? e : new AccountDeletionError("account_unavailable", 503);
      if (!res.headersSent && !res.destroyed) res.status(err.status).json({ success: false, error: err.code });
    });
  };
  const authRouter = createAuthRouter(repos, config, { emailSender: options.emailSender });
  const webhookRouter = createWebhookRouter(providers, repos);
  const originCheckMiddleware = (req, res, next) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    if (req.path.startsWith("/api/billing/webhook")) return next();
    const origin = req.headers.origin;
    if (origin) {
      try {
        const originUrl = new URL(origin);
        const publicOriginUrl = config.publicOrigin ? new URL(config.publicOrigin) : null;
        const allowed = originUrl.host === req.headers.host || publicOriginUrl !== null && (origin === config.publicOrigin || originUrl.host === publicOriginUrl.host && originUrl.protocol === publicOriginUrl.protocol);
        if (!allowed) {
          res.status(403).json({ success: false, error: "origin_forbidden" });
          return;
        }
      } catch {
        res.status(403).json({ success: false, error: "origin_forbidden" });
        return;
      }
    }
    next();
  };
  const serpApiAccess = async (req) => {
    if (!req.auth) return false;
    try {
      if ((await repos.entitlements.get(req.auth.tenantId))?.planId === "test_cohort") return false;
      if (req[CONSUMED]?.serpapi) return true;
      const decision = await authorizeAndConsume(repos, config, req.auth.tenantId, "serpapi");
      if (decision.allowed) markConsumed(req, "serpapi", decision.periodKey);
      return decision.allowed;
    } catch (err) {
      console.error("[foundation] SerpApi metering failed - paid lookup denied:", err);
      return false;
    }
  };
  const cloudLlmAccess = async (req) => {
    if (!req.auth) return false;
    try {
      if ((await repos.entitlements.get(req.auth.tenantId))?.planId === "test_cohort") return false;
      if (req[CONSUMED]?.analysis) return true;
      const decision = await authorizeAndConsume(repos, config, req.auth.tenantId, "analysis");
      if (decision.allowed) markConsumed(req, "analysis", decision.periodKey);
      return decision.allowed;
    } catch (err) {
      console.error("[foundation] cloud LLM metering failed - paid call denied:", err);
      return false;
    }
  };
  const releaseConsumption = async (req, action) => {
    const consumed = req[CONSUMED];
    if (!req.auth || !consumed?.[action]) return;
    const periodKey = consumed[action];
    consumed[action] = false;
    await repos.usage.release(req.auth.tenantId, periodKey, action === "analysis" ? "analyses" : "serpapiLookups");
  };
  const requireAuth = (req, res, next) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: "authentication_required" });
      return;
    }
    next();
  };
  const requireAdmin = (req, res, next) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: "authentication_required" });
      return;
    }
    if (!config.adminUserIds.includes(req.auth.userId)) {
      res.status(403).json({ success: false, error: "admin_required" });
      return;
    }
    if (config.adminMfaEnforced && req.auth.mfaVerified !== true) {
      res.status(403).json({ success: false, error: "mfa_verification_required" });
      return;
    }
    next();
  };
  const isAdmin = (req) => Boolean(req.auth) && config.adminUserIds.includes(req.auth.userId);
  const adminRouter = Router3();
  adminRouter.get("/overview", requireAdmin, async (req, res) => {
    try {
      const overview = await repos.stats.overview(currentPeriodKey(/* @__PURE__ */ new Date()));
      res.json({ success: true, overview });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  adminRouter.get("/paid-clients", requireAdmin, async (req, res) => {
    try {
      const raw2 = await repos.stats.paidClients();
      const now = /* @__PURE__ */ new Date();
      const clients = raw2.flatMap((r) => {
        const plan = getPlan(r.entitlement.planId, config.plans);
        if (!plan || plan.priceCentsZAR <= 0) return [];
        const times = r.events.map((e) => +new Date(e.occurredAt));
        return [{
          tenantId: r.entitlement.tenantId,
          email: r.email,
          companyName: r.companyName,
          plan: plan.name,
          planId: plan.id,
          amountZAR: plan.priceCentsZAR / 100,
          interval: plan.interval,
          status: entitlementStatus(r.entitlement, config, now),
          rawStatus: r.entitlement.status,
          startedAt: times.length ? new Date(Math.min(...times)).toISOString() : null,
          nextRenewal: r.entitlement.currentPeriodEnd ? new Date(r.entitlement.currentPeriodEnd).toISOString() : null,
          cancelAtPeriodEnd: r.entitlement.cancelAtPeriodEnd,
          refundedAt: r.entitlement.refundedAt ? new Date(r.entitlement.refundedAt).toISOString() : null,
          provider: r.entitlement.providerName,
          subscriptionRef: r.entitlement.providerSubscriptionRef,
          lastChangedAt: new Date(r.entitlement.updatedAt).toISOString(),
          audit: r.events.slice(0, 25).map((e) => ({ at: new Date(e.occurredAt).toISOString(), type: e.type, provider: e.provider, eventId: e.eventId }))
        }];
      }).sort((a, b) => (b.startedAt || "").localeCompare(a.startedAt || ""));
      console.log(`[admin] paid-clients viewed by=${req.auth.userId} rows=${clients.length}`);
      res.json({ success: true, clients });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  const pilotOperatorAttempts = /* @__PURE__ */ new Map();
  const pilotWriteLimit = (req, res, next) => {
    const now = Date.now();
    for (const [id, v] of pilotOperatorAttempts) if (v.until <= now) pilotOperatorAttempts.delete(id);
    const key = req.auth.userId, value = pilotOperatorAttempts.get(key) || { count: 0, until: now + 6e4 };
    if (value.count >= 20) {
      res.status(429).json({ success: false, error: "too_many_attempts" });
      return;
    }
    value.count++;
    pilotOperatorAttempts.set(key, value);
    next();
  };
  adminRouter.get("/beta", requireAdmin, async (req, res) => {
    if (!repos.pilot) {
      res.status(409).json({ success: false, error: "pilot_store_unavailable" });
      return;
    }
    try {
      const query = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : "";
      res.json({ success: true, campaign: await repos.pilot.campaign(), accounts: await repos.pilot.accounts(query), changes: await repos.pilot.changes(), legacyConfigured: Boolean(config.betaCampaign && !config.betaCampaign.managed) });
    } catch {
      res.status(503).json({ success: false, error: "pilot_status_unavailable" });
    }
  });
  adminRouter.get("/accounts/removed", requireAdmin, async (_req, res) => {
    if (!repos.accountRemoval) {
      res.status(409).json({ success: false, error: "account_removal_unavailable" });
      return;
    }
    try {
      res.json({ success: true, removed: await repos.accountRemoval.list(20) });
    } catch {
      res.status(503).json({ success: false, error: "removed_list_unavailable" });
    }
  });
  adminRouter.post("/accounts/remove", requireAdmin, pilotWriteLimit, async (req, res) => {
    if (!repos.accountRemoval) {
      res.status(409).json({ success: false, error: "account_removal_unavailable" });
      return;
    }
    const { userId, tenantId, confirmation } = req.body || {};
    if (typeof userId !== "string" || typeof tenantId !== "string") {
      res.status(400).json({ success: false, error: "account_required" });
      return;
    }
    const target = await repos.users.getById(userId).catch(() => null);
    const tenant = await repos.tenants.getById(tenantId).catch(() => null);
    if (!target || !tenant || target.tenantId !== tenantId) {
      res.status(404).json({ success: false, error: "account_not_found" });
      return;
    }
    if (typeof confirmation !== "string" || confirmation.trim().toLowerCase() !== target.email.toLowerCase()) {
      res.status(400).json({ success: false, error: "confirmation_must_name_the_account", account: { email: target.email, companyName: tenant.companyName } });
      return;
    }
    const targetIsAdmin = config.adminUserIds.includes(target.id);
    const otherExistingAdminCount = targetIsAdmin ? (await Promise.all(config.adminUserIds.filter((id) => id !== target.id).map((id) => repos.users.getById(id).catch(() => null)))).filter(Boolean).length : 0;
    const blocked = removalBlockReason({
      targetUserId: target.id,
      actorUserId: req.auth.userId,
      targetIsAdmin,
      otherExistingAdminCount
    });
    if (blocked) {
      res.status(400).json({ success: false, error: blocked });
      return;
    }
    const actor = await repos.users.getById(req.auth.userId).catch(() => null);
    try {
      const removed = await coordinator.run(target.tenantId, true, async () => {
        const result = await repos.accountRemoval.remove(
          { userId: target.id, tenantId: target.tenantId, email: target.email, companyName: tenant.companyName },
          { userId: req.auth.userId, email: actor?.email || "" },
          /* @__PURE__ */ new Date()
        );
        options.eraseEphemeral?.(target.tenantId);
        return result;
      });
      res.json({ success: true, removed });
    } catch (err) {
      if (err instanceof AccountDeletionError) {
        res.status(err.status).json({ success: false, error: err.code });
        return;
      }
      const code = err?.message === "account_not_found" ? "account_not_found" : err?.message === "billing_resolution_required" ? "billing_resolution_required" : "account_removal_unconfirmed";
      res.status(code === "account_not_found" ? 404 : code === "billing_resolution_required" ? 409 : 503).json({ success: false, error: code });
    }
  });
  adminRouter.post("/beta/start", requireAdmin, pilotWriteLimit, async (req, res) => {
    if (!repos.pilot || config.betaCampaign && !config.betaCampaign.managed) {
      res.status(409).json({ success: false, error: "pilot_setup_unavailable" });
      return;
    }
    if (req.body?.confirmation !== "START SHARED SEVEN DAY BETA") {
      res.status(400).json({ success: false, error: "confirmation_required" });
      return;
    }
    const now = /* @__PURE__ */ new Date();
    try {
      const campaign2 = await repos.pilot.start({ id: `pilot-${randomBytes6(12).toString("hex")}`, startsAt: now.toISOString(), endsAt: new Date(+now + 7 * 864e5).toISOString(), createdBy: req.auth.userId });
      config.betaCampaign = { ...campaign2, managed: true, invites: [] };
      res.json({ success: true, campaign: campaign2 });
    } catch {
      await repos.pilot.failure(req.auth.userId, "start_failed", /* @__PURE__ */ new Date()).catch(() => void 0);
      res.status(503).json({ success: false, error: "pilot_start_unconfirmed" });
    }
  });
  adminRouter.post("/beta/revoke", requireAdmin, pilotWriteLimit, async (req, res) => {
    const { userId, tenantId } = req.body || {};
    if (!repos.pilot || typeof userId !== "string" || typeof tenantId !== "string" || req.body?.confirmation !== "REVOKE BETA ACCESS") {
      res.status(400).json({ success: false, error: "account_confirmation_required" });
      return;
    }
    try {
      await repos.pilot.revoke(userId, tenantId, req.auth.userId, /* @__PURE__ */ new Date());
      res.json({ success: true });
    } catch {
      await repos.pilot.failure(req.auth.userId, "revoke_failed", /* @__PURE__ */ new Date()).catch(() => void 0);
      res.status(409).json({ success: false, error: "beta_revoke_not_confirmed" });
    }
  });
  adminRouter.post("/beta/issue", requireAdmin, pilotWriteLimit, async (req, res) => {
    if (!repos.pilot || config.betaCampaign && !config.betaCampaign.managed) {
      res.status(409).json({ success: false, error: "pilot_setup_unavailable" });
      return;
    }
    const { userId, tenantId } = req.body || {};
    if (typeof userId !== "string" || typeof tenantId !== "string" || req.body?.confirmation !== "ISSUE ACCOUNT BOUND CODE") {
      res.status(400).json({ success: false, error: "account_confirmation_required" });
      return;
    }
    try {
      const campaign2 = await repos.pilot.campaign();
      if (!campaign2) {
        res.status(409).json({ success: false, error: "pilot_not_started" });
        return;
      }
      const code = randomBytes6(24).toString("base64url");
      await repos.pilot.issue({ userId, tenantId, campaignId: campaign2.id, codeHash: createHash5("sha256").update(code).digest("hex"), issuedBy: req.auth.userId, issuedAt: (/* @__PURE__ */ new Date()).toISOString(), redeemedAt: null });
      res.json({ success: true, code, userId, tenantId, endsAt: campaign2.endsAt });
    } catch {
      await repos.pilot.failure(req.auth.userId, "issue_failed", /* @__PURE__ */ new Date()).catch(() => void 0);
      res.status(409).json({ success: false, error: "pilot_code_not_issued" });
    }
  });
  adminRouter.post("/test-access/grant", requireAdmin, async (req, res) => {
    res.status(409).json({ success: false, error: "beta_code_redemption_required" });
  });
  adminRouter.post("/test-access/revoke", requireAdmin, async (req, res) => {
    try {
      const { email } = req.body || {};
      if (typeof email !== "string" || !email.includes("@")) {
        res.status(400).json({ success: false, error: "valid email required" });
        return;
      }
      const user = await repos.users.getByEmail(email.toLowerCase());
      if (!user) {
        res.status(404).json({ success: false, error: "no account with that email" });
        return;
      }
      const ent = await repos.entitlements.get(user.tenantId);
      if (!ent || ent.planId !== "test_cohort" || ent.status !== "active") {
        res.status(404).json({ success: false, error: "no active tester grant for that account" });
        return;
      }
      const now = /* @__PURE__ */ new Date();
      await repos.entitlements.put({ ...ent, status: "cancelled", updatedAt: now });
      console.log(`[admin] test-access REVOKE tenant=${user.tenantId} email=${email.toLowerCase()} by=${req.auth.userId} at=${now.toISOString()}`);
      res.json({ success: true, tenantId: user.tenantId, status: "cancelled" });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  adminRouter.get("/test-access/status", requireAdmin, async (req, res) => {
    try {
      const email = typeof req.query.email === "string" ? req.query.email : "";
      if (!email.includes("@")) {
        res.status(400).json({ success: false, error: "valid email query required" });
        return;
      }
      const user = await repos.users.getByEmail(email.toLowerCase());
      if (!user) {
        res.status(404).json({ success: false, error: "no account with that email" });
        return;
      }
      const ent = await repos.entitlements.get(user.tenantId);
      res.json({
        success: true,
        tenantId: user.tenantId,
        entitlement: ent ? { planId: ent.planId, status: ent.status, currentPeriodEnd: ent.currentPeriodEnd, effectiveStatus: entitlementStatus(ent, config, /* @__PURE__ */ new Date()) } : { effectiveStatus: "none" }
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  adminRouter.get("/analyses", requireAdmin, async (req, res) => {
    const email = typeof req.query.email === "string" ? req.query.email : "";
    if (!email.includes("@")) {
      res.status(400).json({ success: false, error: "valid_email_required" });
      return;
    }
    try {
      const allowance = await allowanceFor(repos, config, email, /* @__PURE__ */ new Date());
      if (!allowance) {
        res.status(404).json({ success: false, error: "account_not_found" });
        return;
      }
      console.log(`[admin] analyses viewed by=${req.auth.userId} account=${allowance.email}`);
      res.json({ success: true, allowance, maxGrant: MAX_GRANT_ANALYSES, maxBonus: MAX_BONUS_PER_PERIOD });
    } catch {
      res.status(503).json({ success: false, error: "allowance_unavailable" });
    }
  });
  adminRouter.post("/analyses/grant", requireAdmin, pilotWriteLimit, async (req, res) => {
    const now = /* @__PURE__ */ new Date();
    try {
      const result = await grantAnalyses(repos, config, req.body || {}, now);
      if (!result.ok) {
        const status = result.error === "account_not_found" ? 404 : result.error === "period_bonus_cap_reached" ? 409 : 400;
        res.status(status).json({ success: false, error: result.error, ...result.account ? { account: result.account } : {} });
        return;
      }
      console.log(`[admin] analyses GRANT by=${req.auth.userId} account=${result.before.email} amount=${result.amount} period=${result.before.periodKey} used=${result.before.used} included=${result.before.included} bonus=${result.before.bonus}->${result.after.bonus} at=${now.toISOString()}`);
      res.json({ success: true, amount: result.amount, allowance: result.after });
    } catch {
      res.status(503).json({ success: false, error: "grant_unconfirmed" });
    }
  });
  const accountRouter = Router3();
  const deletionAttempts = /* @__PURE__ */ new Map();
  accountRouter.delete("/account", async (req, res) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: "authentication_required" });
      return;
    }
    if (!config.accountDeletionEnabled) {
      res.status(409).json({ success: false, error: "account_deletion_not_enabled" });
      return;
    }
    if (!repos.accountDeletion) {
      res.status(409).json({ success: false, error: "account_deletion_unavailable_for_store" });
      return;
    }
    const now = Date.now();
    for (const [key, value] of deletionAttempts) if (value.until <= now) deletionAttempts.delete(key);
    const attempt = deletionAttempts.get(req.auth.userId) || { count: 0, until: now + 10 * 6e4 };
    if (attempt.count >= 5) {
      res.status(429).json({ success: false, error: "too_many_attempts" });
      return;
    }
    attempt.count++;
    deletionAttempts.set(req.auth.userId, attempt);
    const { password, confirmation } = req.body || {};
    if (confirmation !== "DELETE MY ACCOUNT" || typeof password !== "string") {
      res.status(400).json({ success: false, error: "explicit_confirmation_and_password_required" });
      return;
    }
    try {
      const user = await repos.users.getById(req.auth.userId);
      if (!user || !await verifyPassword(password, user.passwordHash)) {
        res.status(403).json({ success: false, error: "reauthentication_failed" });
        return;
      }
      await repos.accountDeletion.erase(req.auth.tenantId);
      options.eraseEphemeral?.(req.auth.tenantId);
      res.setHeader("Set-Cookie", "ta_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
      res.json({ success: true, message: "Account and active workspace data deleted. Provider recovery copies follow their separate retention rules." });
    } catch (e) {
      const err = e instanceof AccountDeletionError ? e : new AccountDeletionError("account_deletion_failed", 503);
      res.status(err.status).json({ success: false, error: err.code });
    }
  });
  accountRouter.get("/account", async (req, res) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: "not_authenticated" });
      return;
    }
    const now = /* @__PURE__ */ new Date();
    const ent = await repos.entitlements.get(req.auth.tenantId);
    const onFreemium = freemiumBaselineApplies(ent, config, now);
    const usage = await repos.usage.get(req.auth.tenantId, onFreemium ? currentPeriodKey(now) : usagePeriodKey(ent, now));
    const plan = getPlan(ent?.planId, config.plans);
    const bonus = bonusAnalysesOf(usage);
    res.json({
      success: true,
      account: {
        beta: {
          redeemAvailable: Boolean(repos.beta && config.betaCampaign && (config.betaCampaign.managed || config.betaCampaign.invites.length > 0) && now >= new Date(config.betaCampaign.startsAt) && now < new Date(config.betaCampaign.endsAt)),
          endsAt: config.betaCampaign?.endsAt || null
        },
        accountDeletionAvailable: config.accountDeletionEnabled && Boolean(repos.accountDeletion),
        // Whether card checkout is connected server-side, so the UI can label
        // the Paystack option honestly before any click (no advertise-then-503).
        paymentsAvailable: Boolean(config.paystackSecretKey && config.paystackPlanCode),
        tenantId: req.auth.tenantId,
        email: req.auth.email,
        entitlement: ent ? { ...ent, effectiveStatus: entitlementStatus(ent, config, now) } : { effectiveStatus: "none" },
        freemium: onFreemium ? { includedAnalyses: FREEMIUM_INCLUDED_ANALYSES + bonus, resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString() } : null,
        usage: { ...usage, bonusAnalyses: bonus },
        // Own plan's usage allowances only. No plan catalog or pricing here.
        allowances: plan ? { includedAnalyses: (ent?.planId === "test_cohort" ? TEST_COHORT_INCLUDED_ANALYSES : plan.includedAnalyses) + (onFreemium ? 0 : bonus), includedSerpapiLookups: ent?.planId === "test_cohort" ? 0 : plan.includedSerpapiLookups } : null
      }
    });
  });
  const betaAttempts = /* @__PURE__ */ new Map();
  accountRouter.post("/beta/redeem", requireAuth, async (req, res) => {
    const now = /* @__PURE__ */ new Date(), c = config.betaCampaign;
    const key = req.auth.userId;
    for (const [id, a] of betaAttempts) if (a.until <= now.getTime()) betaAttempts.delete(id);
    const attempts = betaAttempts.get(key) || { count: 0, until: now.getTime() + 6e5 };
    if (attempts.count >= 5 || !betaAttempts.has(key) && betaAttempts.size >= 1e4) {
      res.status(429).json({ success: false, error: "too_many_attempts" });
      return;
    }
    attempts.count++;
    betaAttempts.set(key, attempts);
    const code = req.body?.code;
    if (c?.managed && repos.pilot) {
      if (typeof code !== "string" || code.length < 24 || code.length > 256) {
        res.status(400).json({ success: false, error: "invalid_or_expired_beta_code" });
        return;
      }
      try {
        const ent = await repos.pilot.redeem(key, createHash5("sha256").update(code).digest("hex"), now);
        if (entitlementStatus(ent, config, /* @__PURE__ */ new Date()) !== "active") {
          res.status(409).json({ success: false, error: "beta_access_unavailable" });
          return;
        }
        res.json({ success: true, endsAt: ent.currentPeriodEnd });
      } catch {
        res.status(400).json({ success: false, error: "invalid_or_expired_beta_code" });
      }
      return;
    }
    if (!c || !repos.beta || now < new Date(c.startsAt) || now >= new Date(c.endsAt) || typeof code !== "string" || code.length < 24 || code.length > 256 || !c.invites.some((i) => i.userId === key && i.codeHash === createHash5("sha256").update(code).digest("hex"))) {
      res.status(400).json({ success: false, error: "invalid_or_expired_beta_code" });
      return;
    }
    try {
      await repos.beta.redeem({
        tenantId: req.auth.tenantId,
        planId: "test_cohort",
        status: "active",
        currentPeriodEnd: new Date(c.endsAt),
        cancelAtPeriodEnd: true,
        providerName: "operator_comp",
        providerSubscriptionRef: `beta:${c.id}`,
        refundedAt: null,
        lastEventAt: now,
        lastEventId: `beta:${c.id}`,
        updatedAt: now
      });
      const ent = await repos.entitlements.get(req.auth.tenantId);
      if (ent?.providerSubscriptionRef !== `beta:${c.id}` || entitlementStatus(ent, config, /* @__PURE__ */ new Date()) !== "active") {
        res.status(409).json({ success: false, error: "beta_access_unavailable" });
        return;
      }
      res.json({ success: true, endsAt: ent.currentPeriodEnd });
    } catch {
      res.status(503).json({ success: false, error: "beta_redemption_unavailable" });
    }
  });
  function applyReadyInvariant(app2) {
    if (app2.state === "ready" && !evaluateReadiness(app2).ready) {
      app2.state = "draft";
    }
  }
  const applicationsRouter = Router3();
  applicationsRouter.use((req, res, next) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: "authentication_required" });
      return;
    }
    next();
  });
  applicationsRouter.post("/", async (req, res) => {
    const { tenderRef, title, rawText } = req.body || {};
    if (typeof tenderRef !== "string" || !tenderRef.trim() || typeof title !== "string" || !title.trim()) {
      res.status(400).json({ success: false, error: "tenderRef and title required" });
      return;
    }
    if (typeof rawText === "string" && rawText.length > 2e6) {
      res.status(413).json({ success: false, error: "Document text too large; review the complete pack manually." });
      return;
    }
    const now = /* @__PURE__ */ new Date();
    const app2 = {
      id: randomBytes6(12).toString("hex"),
      tenantId: req.auth.tenantId,
      tenderRef: tenderRef.trim(),
      title: title.trim(),
      state: "draft",
      // Compulsory-requirement starters: only officially verified rules, each
      // with its source; uncertain applicability stays needs_review.
      requirements: seedRequirementsForTender({ tenderRef: tenderRef.trim(), rawText: typeof rawText === "string" ? rawText : void 0 }),
      createdAt: now,
      updatedAt: now
    };
    await repos.applications.create(app2);
    res.json({ success: true, application: app2, readiness: evaluateReadiness(app2) });
  });
  applicationsRouter.get("/", async (req, res) => {
    const apps = await repos.applications.listByTenant(req.auth.tenantId);
    res.json({ success: true, applications: apps.map(applicationWithPackReview) });
  });
  applicationsRouter.get("/:id", async (req, res) => {
    let app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    app2 = applicationWithPackReview(app2);
    res.json({ success: true, application: app2, readiness: evaluateReadiness(app2) });
  });
  applicationsRouter.delete("/:id", async (req, res) => {
    let app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    await repos.applications.delete(req.auth.tenantId, req.params.id);
    res.json({ success: true, message: "Bid draft deleted." });
  });
  applicationsRouter.post("/:id/requirements", async (req, res) => {
    let app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    app2 = applicationWithPackReview(app2);
    const { label, sourceType, sourceReference } = req.body || {};
    if (typeof label !== "string" || !label.trim() || typeof sourceReference !== "string" || !sourceReference.trim()) {
      res.status(400).json({ success: false, error: "label and sourceReference required - every requirement names its tender clause or official rule" });
      return;
    }
    const requirement = {
      id: `req-${randomBytes6(6).toString("hex")}`,
      label: label.trim(),
      source: {
        type: sourceType === "tender_clause" ? "tender_clause" : "official_rule",
        reference: sourceReference.trim()
      },
      status: "missing"
    };
    app2.requirements.push(requirement);
    applyReadyInvariant(app2);
    app2.updatedAt = /* @__PURE__ */ new Date();
    await repos.applications.put(app2);
    res.json({ success: true, application: app2, readiness: evaluateReadiness(app2) });
  });
  applicationsRouter.post("/:id/requirements/:reqId/satisfy", async (req, res) => {
    let app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    app2 = applicationWithPackReview(app2);
    const requirement = app2.requirements.find((r) => r.id === req.params.reqId);
    if (!requirement) {
      res.status(404).json({ success: false, error: "requirement_not_found" });
      return;
    }
    const { evidenceNote } = req.body || {};
    if (typeof evidenceNote !== "string" || !evidenceNote.trim()) {
      res.status(400).json({ success: false, error: "evidenceNote required - record the documentary evidence or manual verification" });
      return;
    }
    requirement.status = "satisfied";
    requirement.evidenceNote = evidenceNote.trim().slice(0, 500);
    delete requirement.notApplicableReason;
    applyReadyInvariant(app2);
    app2.updatedAt = /* @__PURE__ */ new Date();
    await repos.applications.put(app2);
    res.json({ success: true, application: app2, readiness: evaluateReadiness(app2) });
  });
  applicationsRouter.post("/:id/requirements/:reqId/not-applicable", async (req, res) => {
    let app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    app2 = applicationWithPackReview(app2);
    const requirement = app2.requirements.find((r) => r.id === req.params.reqId);
    if (!requirement) {
      res.status(404).json({ success: false, error: "requirement_not_found" });
      return;
    }
    if (requirement.id === "req-pack-review") {
      res.status(400).json({ success: false, error: "The complete tender pack review cannot be marked not applicable" });
      return;
    }
    const { reason } = req.body || {};
    if (typeof reason !== "string" || !reason.trim()) {
      res.status(400).json({ success: false, error: "reason required - record why this requirement does not apply to this tender" });
      return;
    }
    requirement.status = "not_applicable";
    requirement.notApplicableReason = reason.trim().slice(0, 500);
    delete requirement.evidenceNote;
    applyReadyInvariant(app2);
    app2.updatedAt = /* @__PURE__ */ new Date();
    await repos.applications.put(app2);
    res.json({ success: true, application: app2, readiness: evaluateReadiness(app2) });
  });
  applicationsRouter.post("/:id/mark-ready", async (req, res) => {
    let app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    app2 = applicationWithPackReview(app2);
    const readiness = evaluateReadiness(app2);
    if (!readiness.ready) {
      res.status(409).json({ success: false, error: "application_incomplete", readiness });
      return;
    }
    app2.state = "ready";
    app2.updatedAt = /* @__PURE__ */ new Date();
    await repos.applications.put(app2);
    res.json({ success: true, application: app2, readiness });
  });
  const router = Router3();
  router.use(authRouter);
  router.use("/billing", createBillingApiRouter(config, repos, options.fetchImpl));
  router.use(accountRouter);
  router.use("/applications", applicationsRouter);
  const apiCacheHeaders = (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  };
  const restoreReconciliationMiddleware = (req, res, next) => {
    if (!config.restoreReconciliationRequired) {
      next();
      return;
    }
    res.status(503).json({ success: false, error: "restore_reconciliation_pending" });
  };
  const guardMiddleware = async (req, res, next) => {
    if (!config.authRequired && (!req.auth || (await repos.entitlements.get(req.auth.tenantId))?.planId !== "test_cohort")) {
      next();
      return;
    }
    const rule = GUARDED_ROUTES.find((r) => r.method === req.method && r.path === req.path);
    if (!rule) {
      next();
      return;
    }
    if (!req.auth) {
      res.status(401).json({ success: false, error: "authentication_required" });
      return;
    }
    if (!rule.action) {
      next();
      return;
    }
    try {
      const decision = await authorizeAndConsume(repos, config, req.auth.tenantId, rule.action);
      if (decision.allowed) {
        markConsumed(req, rule.action, decision.periodKey);
        const action = rule.action;
        res.once("finish", () => {
          if (res.statusCode >= 400) void releaseConsumption(req, action).catch(() => console.error("[foundation] Failed request allowance release unavailable"));
        });
      }
      if (!decision.allowed) {
        const status = decision.reason === "plan_limit_reached" ? 429 : 402;
        res.status(status).json({ success: false, error: decision.reason, entitlementStatus: decision.status });
        return;
      }
      next();
    } catch (err) {
      console.error("[foundation] entitlement check failed:", err);
      res.status(500).json({ success: false, error: "entitlement_check_failed" });
    }
  };
  return { config, repos, originCheckMiddleware, sessionMiddleware, tenantWorkMiddleware, apiCacheHeaders, restoreReconciliationMiddleware, guardMiddleware, serpApiAccess, cloudLlmAccess, releaseConsumption, requireAuth, requireAdmin, isAdmin, adminRouter, router, webhookRouter };
}

// src/lib/server/repos/profilePinMigration.ts
init_fieldCrypto();
var PinMigrationError = class extends Error {
};
async function migrateProfilePins(pool, key) {
  if (!fieldEncryptionEnabled(key)) throw new PinMigrationError("Profile PIN migration requires a protection key.");
  let client;
  try {
    client = await pool.connect();
  } catch {
    throw new PinMigrationError("Profile PIN migration could not acquire a database connection. Service startup stopped.");
  }
  let commitAttempted = false;
  let discardConnection = false;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '15s'");
    await client.query("SET LOCAL statement_timeout = '60s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '60s'");
    await client.query("LOCK TABLE foundation_profiles IN SHARE ROW EXCLUSIVE MODE");
    const { rows } = await client.query("SELECT tenant_id, profile FROM foundation_profiles");
    const counts = { encrypted: 0, alreadyEncrypted: 0, empty: 0 };
    const updates = [];
    for (const row of rows) {
      const pin = row.profile.taxComplianceStatusPin;
      if (pin == null || pin === "") {
        counts.empty++;
        continue;
      }
      if (typeof pin !== "string") throw new PinMigrationError("Profile PIN migration found an unsupported field type. No rows changed.");
      if (isEncryptedValue(pin)) {
        if (decryptField(key, pin) === "") throw new PinMigrationError("Profile PIN migration cannot read existing protected data. Restore the protection key or investigate corruption. No rows changed.");
        counts.alreadyEncrypted++;
        continue;
      }
      updates.push({ tenantId: row.tenant_id, profile: { ...row.profile, taxComplianceStatusPin: encryptField(key, pin) } });
    }
    for (const update of updates) {
      await client.query("UPDATE foundation_profiles SET profile=$2 WHERE tenant_id=$1", [update.tenantId, JSON.stringify(update.profile)]);
      counts.encrypted++;
    }
    commitAttempted = true;
    await client.query("COMMIT");
    return counts;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discardConnection = true;
    }
    if (commitAttempted) {
      discardConnection = true;
      throw new PinMigrationError("Profile PIN migration commit outcome is unconfirmed. Service startup stopped. Keep old releases stopped; verify with the same key before retrying.");
    }
    if (error instanceof PinMigrationError) throw error;
    throw new PinMigrationError("Profile PIN migration failed before commit. Service startup stopped; verify database state before recovery.");
  } finally {
    client.release(discardConnection);
  }
}

// src/lib/server/repos/index.ts
init_fieldCrypto();

// src/lib/server/repos/mongo.ts
import mongoose, { Schema } from "mongoose";
var TenantSchema = new Schema({ _id: String, companyName: String, createdAt: Date }, { versionKey: false });
var UserSchema = new Schema({
  _id: String,
  tenantId: { type: String, index: true },
  email: { type: String, unique: true, index: true },
  passwordHash: String,
  createdAt: Date,
  signupRef: { type: String, default: null }
}, { versionKey: false });
var SessionSchema = new Schema({
  _id: String,
  userId: String,
  tenantId: String,
  tokenHash: { type: String, unique: true, index: true },
  expiresAt: Date,
  createdAt: Date,
  mfaVerified: Boolean,
  pendingMfa: Boolean
}, { versionKey: false });
var MfaSchema = new Schema({
  _id: String,
  tenantId: String,
  secretEnc: String,
  enabled: Boolean,
  recoveryHashes: [String],
  lastTotpCounter: { type: Number, default: -1 },
  enrolledAt: Date,
  updatedAt: Date
}, { versionKey: false });
var EntitlementSchema = new Schema({
  _id: String,
  planId: String,
  status: String,
  currentPeriodEnd: Date,
  cancelAtPeriodEnd: Boolean,
  providerName: String,
  providerSubscriptionRef: String,
  refundedAt: Date,
  lastEventAt: Date,
  lastEventId: String,
  updatedAt: Date
}, { versionKey: false });
var BillingEventSchema = new Schema({
  _id: String,
  provider: String,
  type: String,
  tenantId: String,
  occurredAt: Date,
  receivedAt: Date
}, { versionKey: false });
var UsageSchema = new Schema({
  _id: String,
  tenantId: String,
  periodKey: String,
  analyses: Number,
  serpapiLookups: Number,
  bonusAnalyses: Number
}, { versionKey: false });
var ProfileSchema = new Schema({ _id: String, profile: Schema.Types.Mixed, updatedAt: Date }, { versionKey: false });
var ApplicationSchema = new Schema({
  _id: String,
  tenantId: { type: String, index: true },
  tenderRef: String,
  title: String,
  state: String,
  requirements: Schema.Types.Mixed,
  createdAt: Date,
  updatedAt: Date
}, { versionKey: false });
var models = () => ({
  Tenant: mongoose.models.FoundationTenant || mongoose.model("FoundationTenant", TenantSchema),
  User: mongoose.models.FoundationUser || mongoose.model("FoundationUser", UserSchema),
  Session: mongoose.models.FoundationSession || mongoose.model("FoundationSession", SessionSchema),
  Mfa: mongoose.models.FoundationMfa || mongoose.model("FoundationMfa", MfaSchema),
  Entitlement: mongoose.models.FoundationEntitlement || mongoose.model("FoundationEntitlement", EntitlementSchema),
  BillingEvent: mongoose.models.FoundationBillingEvent || mongoose.model("FoundationBillingEvent", BillingEventSchema),
  Usage: mongoose.models.FoundationUsage || mongoose.model("FoundationUsage", UsageSchema),
  Profile: mongoose.models.FoundationProfile || mongoose.model("FoundationProfile", ProfileSchema),
  Application: mongoose.models.FoundationApplication || mongoose.model("FoundationApplication", ApplicationSchema)
});
async function connectMongo(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5e3 });
  await Promise.all(Object.values(models()).map((model) => model.init()));
}
var strip = (doc) => {
  const { _id, ...rest } = doc.toObject ? doc.toObject() : doc;
  return rest;
};
var withKey = (doc, key, value) => ({ ...strip(doc), [key]: value });
function createMongoRepos() {
  const m = models();
  return {
    tenants: {
      async create(t) {
        await m.Tenant.create({ _id: t.id, companyName: t.companyName, createdAt: t.createdAt });
      },
      async getById(id) {
        const d = await m.Tenant.findById(id).lean();
        return d ? withKey(d, "id", id) : null;
      }
    },
    users: {
      async create(u) {
        try {
          await m.User.create({ _id: u.id, tenantId: u.tenantId, email: u.email.toLowerCase(), passwordHash: u.passwordHash, createdAt: u.createdAt, signupRef: u.signupRef ?? null });
        } catch (err) {
          if (err?.code === 11e3) throw new Error("email_already_registered");
          throw err;
        }
      },
      async getByEmail(email) {
        const d = await m.User.findOne({ email: email.toLowerCase() }).lean();
        return d ? withKey(d, "id", String(d._id)) : null;
      },
      async getById(id) {
        const d = await m.User.findById(id).lean();
        return d ? withKey(d, "id", id) : null;
      }
    },
    mfa: {
      async get(userId) {
        const d = await m.Mfa.findById(userId).lean();
        return d ? withKey(d, "userId", userId) : null;
      },
      async put(rec) {
        await m.Mfa.updateOne({ _id: rec.userId }, { $set: { ...rec } }, { upsert: true });
      },
      async delete(userId) {
        await m.Mfa.deleteOne({ _id: userId });
      },
      async consumeRecoveryCode(userId, hash) {
        const r = await m.Mfa.findOneAndUpdate({ _id: userId, recoveryHashes: hash }, { $pull: { recoveryHashes: hash } });
        return r !== null;
      },
      async stampTotpCounter(userId, counter) {
        const r = await m.Mfa.findOneAndUpdate({ _id: userId, $or: [{ lastTotpCounter: { $lt: counter } }, { lastTotpCounter: { $exists: false } }] }, { $set: { lastTotpCounter: counter } });
        return r !== null;
      }
    },
    sessions: {
      async create(s) {
        await m.Session.create({ _id: s.id, ...s });
      },
      async update(s) {
        await m.Session.updateOne({ _id: s.id }, { $set: { ...s } });
      },
      async getByTokenHash(h) {
        const d = await m.Session.findOne({ tokenHash: h }).lean();
        return d ? withKey(d, "id", String(d._id)) : null;
      },
      async delete(id) {
        await m.Session.deleteOne({ _id: id });
      }
    },
    entitlements: {
      async get(tenantId) {
        const d = await m.Entitlement.findById(tenantId).lean();
        return d ? withKey(d, "tenantId", tenantId) : null;
      },
      async getByProviderRef(provider, ref) {
        const d = await m.Entitlement.findOne({ providerName: provider, providerSubscriptionRef: ref }).lean();
        return d ? withKey(d, "tenantId", String(d._id)) : null;
      },
      async put(e) {
        await m.Entitlement.updateOne({ _id: e.tenantId }, { $set: { ...e } }, { upsert: true });
      }
    },
    billingEvents: {
      async has(eventId) {
        return await m.BillingEvent.findById(eventId).lean() !== null;
      },
      async record(e) {
        try {
          await m.BillingEvent.create({ _id: e.eventId, ...e });
        } catch (err) {
          if (err?.code !== 11e3) throw err;
        }
      }
    },
    usage: {
      async get(tenantId, periodKey) {
        const d = await m.Usage.findById(`${tenantId}:${periodKey}`).lean();
        return d ? { ...strip(d), tenantId, periodKey } : { tenantId, periodKey, analyses: 0, serpapiLookups: 0 };
      },
      async increment(tenantId, periodKey, field) {
        const d = await m.Usage.findByIdAndUpdate(
          `${tenantId}:${periodKey}`,
          { $inc: { [field]: 1 }, $setOnInsert: { tenantId, periodKey } },
          { upsert: true, new: true }
        ).lean();
        return { ...strip(d), tenantId, periodKey };
      },
      async tryConsume(tenantId, periodKey, field, limit) {
        const _id = `${tenantId}:${periodKey}`;
        const claim = await m.Usage.findOneAndUpdate(
          { _id, [field]: { $lt: limit } },
          { $inc: { [field]: 1 } },
          { new: true }
        ).lean();
        if (claim) return { allowed: true, counter: { ...strip(claim), tenantId, periodKey } };
        try {
          await m.Usage.create({
            _id,
            tenantId,
            periodKey,
            analyses: field === "analyses" ? 1 : 0,
            serpapiLookups: field === "serpapiLookups" ? 1 : 0
          });
          return { allowed: true, counter: { tenantId, periodKey, analyses: field === "analyses" ? 1 : 0, serpapiLookups: field === "serpapiLookups" ? 1 : 0 } };
        } catch (err) {
          if (err?.code === 11e3) {
            const retry = await m.Usage.findOneAndUpdate(
              { _id, [field]: { $lt: limit } },
              { $inc: { [field]: 1 } },
              { new: true }
            ).lean();
            if (retry) return { allowed: true, counter: { ...strip(retry), tenantId, periodKey } };
          } else {
            throw err;
          }
        }
        const current = await m.Usage.findById(_id).lean();
        return { allowed: false, counter: current ? { ...strip(current), tenantId, periodKey } : { tenantId, periodKey, analyses: 0, serpapiLookups: 0 } };
      },
      async grant(tenantId, periodKey, amount) {
        const _id = `${tenantId}:${periodKey}`;
        const add = Math.max(0, Math.trunc(amount) || 0);
        const d = await m.Usage.findByIdAndUpdate(
          _id,
          { $inc: { bonusAnalyses: add }, $setOnInsert: { tenantId, periodKey } },
          { upsert: true, new: true }
        ).lean();
        return { ...strip(d), tenantId, periodKey };
      },
      async release(tenantId, periodKey, field) {
        const _id = `${tenantId}:${periodKey}`;
        const d = await m.Usage.findOneAndUpdate(
          { _id, [field]: { $gt: 0 } },
          { $inc: { [field]: -1 } },
          { new: true }
        ).lean();
        if (d) return { ...strip(d), tenantId, periodKey };
        const current = await m.Usage.findById(_id).lean();
        return current ? { ...strip(current), tenantId, periodKey } : { tenantId, periodKey, analyses: 0, serpapiLookups: 0 };
      }
    },
    profiles: {
      async get(tenantId) {
        const d = await m.Profile.findById(tenantId).lean();
        return d ? withKey(d, "tenantId", tenantId) : null;
      },
      async put(p) {
        await m.Profile.updateOne({ _id: p.tenantId }, { $set: { profile: p.profile, updatedAt: p.updatedAt } }, { upsert: true });
      },
      async delete(tenantId) {
        await m.Profile.deleteOne({ _id: tenantId });
      }
    },
    applications: {
      async create(a) {
        await m.Application.create({ ...a, _id: `${a.tenantId}:${a.id}` });
      },
      async getById(tenantId, id) {
        const d = await m.Application.findById(`${tenantId}:${id}`).lean();
        return d ? strip(d) : null;
      },
      async listByTenant(tenantId) {
        const docs = await m.Application.find({ tenantId }).lean();
        return docs.map((d) => strip(d));
      },
      async put(a) {
        await m.Application.updateOne({ _id: `${a.tenantId}:${a.id}` }, { $set: { ...a } }, { upsert: true });
      },
      async delete(tenantId, id) {
        await m.Application.deleteOne({ _id: `${tenantId}:${id}` });
      }
    },
    stats: {
      async paidClients() {
        const [ents, users, tenants, evs] = await Promise.all([
          m.Entitlement.find().lean(),
          m.User.find().sort({ createdAt: 1 }).lean(),
          m.Tenant.find().lean(),
          m.BillingEvent.find().sort({ occurredAt: -1 }).lean()
        ]);
        return ents.map((d) => {
          const tid = String(d._id);
          return {
            entitlement: withKey(d, "tenantId", tid),
            email: users.find((u) => u.tenantId === tid)?.email ?? null,
            companyName: tenants.find((t) => String(t._id) === tid)?.companyName ?? null,
            events: evs.filter((e) => e.tenantId === tid).map((e) => ({ eventId: String(e._id), provider: e.provider, type: e.type, occurredAt: e.occurredAt, receivedAt: e.receivedAt }))
          };
        });
      },
      async overview(periodKey) {
        const [tenants, users, entAgg, usageAgg] = await Promise.all([
          m.Tenant.countDocuments(),
          m.User.countDocuments(),
          m.Entitlement.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
          m.Usage.aggregate([
            { $match: { periodKey } },
            { $group: { _id: null, analyses: { $sum: "$analyses" }, serpapiLookups: { $sum: "$serpapiLookups" } } }
          ])
        ]);
        const entitlementsByStatus = {};
        for (const row of entAgg) {
          entitlementsByStatus[row._id || "none"] = row.n;
        }
        const u = usageAgg[0] || {};
        return {
          tenants,
          users,
          entitlementsByStatus,
          usage: { analyses: u.analyses || 0, serpapiLookups: u.serpapiLookups || 0 }
        };
      }
    }
  };
}

// src/lib/server/repos/postgres.ts
import { Pool } from "pg";

// src/lib/server/repos/postgresPilot.ts
import { randomBytes as randomBytes7 } from "node:crypto";
function campaign(r) {
  return r ? { id: r.id, startsAt: new Date(r.starts_at).toISOString(), endsAt: new Date(r.ends_at).toISOString(), createdBy: r.created_by } : null;
}
function entitlement(r) {
  return r ? { tenantId: r.tenant_id, planId: r.plan_id, status: r.status, currentPeriodEnd: r.current_period_end && new Date(r.current_period_end), cancelAtPeriodEnd: r.cancel_at_period_end, providerName: r.provider_name, providerSubscriptionRef: r.provider_subscription_ref, refundedAt: r.refunded_at && new Date(r.refunded_at), lastEventAt: r.last_event_at && new Date(r.last_event_at), lastEventId: r.last_event_id, updatedAt: new Date(r.updated_at) } : null;
}
function createPostgresPilot(pool) {
  const transaction = async (fn) => {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const result = await fn(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  };
  const record = async (db, action, actorId, userId, now, eventId = randomBytes7(16).toString("hex")) => {
    await db.query("INSERT INTO foundation_beta_changes (id,action,actor_id,user_id,at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING", [eventId, action, actorId, userId, now]);
  };
  return {
    async campaign() {
      return campaign((await pool.query("SELECT * FROM foundation_beta_campaign WHERE singleton=1")).rows[0]);
    },
    async failure(actorId, action, now) {
      await record(pool, action, actorId, null, now);
    },
    async changes() {
      return (await pool.query("SELECT action,actor_id,user_id,at FROM foundation_beta_changes ORDER BY at DESC,id DESC LIMIT 100")).rows.map((r) => ({ action: r.action, actorId: r.actor_id, userId: r.user_id, at: new Date(r.at).toISOString() }));
    },
    async revoke(userId, tenantId, actorId, now) {
      await transaction(async (db) => {
        const r = await db.query("UPDATE foundation_entitlements SET status='cancelled',updated_at=$1 WHERE tenant_id=$2 AND plan_id='test_cohort' AND status='active' AND EXISTS (SELECT 1 FROM foundation_users WHERE id=$3 AND tenant_id=$2)", [now, tenantId, userId]);
        if (r.rowCount !== 1) throw new Error("pilot_unavailable");
        await record(db, "revoked", actorId, userId, now);
      });
    },
    async start(c) {
      return transaction(async (db) => {
        await db.query(`INSERT INTO foundation_beta_campaign (singleton,id,starts_at,ends_at,created_by) VALUES (1,$1,$2,$3,$4) ON CONFLICT (singleton) DO NOTHING`, [c.id, c.startsAt, c.endsAt, c.createdBy]);
        const stored = campaign((await db.query("SELECT * FROM foundation_beta_campaign WHERE singleton=1")).rows[0]);
        await record(db, "started", stored.createdBy, null, new Date(stored.startsAt), `started:${stored.id}`);
        return stored;
      });
    },
    async accounts(query) {
      const rows = (await pool.query(`SELECT u.id,u.tenant_id,u.email,u.signup_ref,t.company_name,e.status,e.plan_id,e.current_period_end,i.issued_at,i.redeemed_at,COALESCE(usage.analyses,0) AS analyses,COALESCE(usage.serpapi_lookups,0) AS lookups,CASE WHEN p.tenant_id IS NULL THEN false ELSE true END AS has_profile
        FROM foundation_users u JOIN foundation_tenants t ON t.id=u.tenant_id
        LEFT JOIN foundation_entitlements e ON e.tenant_id=u.tenant_id
        LEFT JOIN foundation_beta_invites i ON i.user_id=u.id
        LEFT JOIN foundation_profiles p ON p.tenant_id=u.tenant_id
        LEFT JOIN foundation_usage_counters usage ON usage.tenant_id=u.tenant_id AND usage.period_key='beta_pilot_v1'
        WHERE u.email ILIKE $1 OR t.company_name ILIKE $1 ORDER BY u.created_at DESC,u.id LIMIT 50`, [`%${query}%`])).rows;
      return rows.map((r) => ({ userId: r.id, tenantId: r.tenant_id, email: r.email, companyName: r.company_name, status: r.plan_id === "test_cohort" && (!r.current_period_end || new Date(r.current_period_end) <= /* @__PURE__ */ new Date()) ? "cancelled" : r.status || "none", planId: r.plan_id || null, analyses: Number(r.analyses), lookups: Number(r.lookups), hasSavedProfile: r.has_profile, issuedAt: r.issued_at ? new Date(r.issued_at).toISOString() : null, redeemedAt: r.redeemed_at ? new Date(r.redeemed_at).toISOString() : null, signupRef: r.signup_ref || null }));
    },
    async issue(i) {
      await transaction(async (db) => {
        const c = campaign((await db.query("SELECT * FROM foundation_beta_campaign WHERE singleton=1 FOR UPDATE")).rows[0]);
        const u = (await db.query("SELECT u.tenant_id FROM foundation_users u JOIN foundation_tenants t ON t.id=u.tenant_id WHERE u.id=$1", [i.userId])).rows[0];
        const e = (await db.query("SELECT tenant_id FROM foundation_entitlements WHERE tenant_id=$1", [i.tenantId])).rows[0];
        if (!pilotOpen(c, new Date(Math.max(Date.parse(i.issuedAt), Date.now()))) || c.id !== i.campaignId || !u || u.tenant_id !== i.tenantId || e) throw new Error("pilot_unavailable");
        const result = await db.query(`INSERT INTO foundation_beta_invites (user_id,tenant_id,campaign_id,code_hash,issued_by,issued_at,redeemed_at)
        VALUES ($1,$2,$3,$4,$5,$6,NULL) ON CONFLICT (user_id) DO UPDATE SET code_hash=EXCLUDED.code_hash,issued_by=EXCLUDED.issued_by,issued_at=EXCLUDED.issued_at
        WHERE foundation_beta_invites.redeemed_at IS NULL AND foundation_beta_invites.campaign_id=EXCLUDED.campaign_id AND foundation_beta_invites.tenant_id=EXCLUDED.tenant_id`, [i.userId, i.tenantId, i.campaignId, i.codeHash, i.issuedBy, i.issuedAt]);
        if (result.rowCount !== 1) throw new Error("pilot_unavailable");
        await record(db, "code_issued", i.issuedBy, i.userId, new Date(i.issuedAt));
      });
    },
    async redeem(userId, codeHash, now) {
      return transaction(async (db) => {
        const c = campaign((await db.query("SELECT * FROM foundation_beta_campaign WHERE singleton=1 FOR UPDATE")).rows[0]);
        const i = (await db.query("SELECT * FROM foundation_beta_invites WHERE user_id=$1 FOR UPDATE", [userId])).rows[0];
        const u = (await db.query("SELECT u.tenant_id FROM foundation_users u JOIN foundation_tenants t ON t.id=u.tenant_id WHERE u.id=$1", [userId])).rows[0];
        const checkedAt = new Date(Math.max(+now, Date.now()));
        if (!pilotOpen(c, checkedAt) || !i || i.code_hash !== codeHash || i.campaign_id !== c.id || !u || u.tenant_id !== i.tenant_id) throw new Error("pilot_unavailable");
        const previous = entitlement((await db.query("SELECT * FROM foundation_entitlements WHERE tenant_id=$1 FOR UPDATE", [i.tenant_id])).rows[0]);
        if (previous && (!i.redeemed_at || !matchingPilotEntitlement(previous, c))) throw new Error("pilot_unavailable");
        const e = pilotEntitlement(c, i.tenant_id, checkedAt);
        const result = await db.query(`INSERT INTO foundation_entitlements (tenant_id,plan_id,status,current_period_end,cancel_at_period_end,provider_name,provider_subscription_ref,refunded_at,last_event_at,last_event_id,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$8) ON CONFLICT (tenant_id) DO NOTHING`, [e.tenantId, e.planId, e.status, e.currentPeriodEnd, e.cancelAtPeriodEnd, e.providerName, e.providerSubscriptionRef, checkedAt, e.lastEventId]);
        const confirmed = entitlement((await db.query("SELECT * FROM foundation_entitlements WHERE tenant_id=$1 FOR UPDATE", [i.tenant_id])).rows[0]);
        if (!matchingPilotEntitlement(confirmed, c) || !previous && result.rowCount !== 1) throw new Error("pilot_unavailable");
        if (!i.redeemed_at) await record(db, "redeemed", userId, userId, checkedAt);
        await db.query("UPDATE foundation_beta_invites SET redeemed_at=COALESCE(redeemed_at,$1) WHERE user_id=$2", [checkedAt, userId]);
        return confirmed;
      });
    }
  };
}

// src/lib/server/repos/postgres.ts
var POSTGRES_SCHEMA = `
CREATE TABLE IF NOT EXISTS foundation_beta_changes (
  id text PRIMARY KEY, action text NOT NULL, actor_id text NOT NULL, user_id text, at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_beta_campaign (
  singleton integer PRIMARY KEY CHECK (singleton = 1),
  id text UNIQUE NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  created_by text NOT NULL, CHECK (ends_at = starts_at + interval '7 days')
);
CREATE TABLE IF NOT EXISTS foundation_beta_invites (
  user_id text PRIMARY KEY, tenant_id text NOT NULL, campaign_id text NOT NULL,
  code_hash text UNIQUE NOT NULL, issued_by text NOT NULL, issued_at timestamptz NOT NULL,
  redeemed_at timestamptz
);
CREATE TABLE IF NOT EXISTS foundation_tenants (
  id text PRIMARY KEY,
  company_name text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_users (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  tenant_id text NOT NULL,
  token_hash text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_entitlements (
  tenant_id text PRIMARY KEY,
  plan_id text,
  status text,
  current_period_end timestamptz,
  cancel_at_period_end boolean,
  provider_name text,
  provider_subscription_ref text,
  refunded_at timestamptz,
  last_event_at timestamptz,
  last_event_id text,
  updated_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_billing_events (
  event_id text PRIMARY KEY,
  provider text NOT NULL,
  type text NOT NULL,
  tenant_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_usage_counters (
  tenant_id text NOT NULL,
  period_key text NOT NULL,
  analyses integer NOT NULL DEFAULT 0,
  serpapi_lookups integer NOT NULL DEFAULT 0,
  bonus_analyses integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, period_key)
);
-- Additive: operator analysis grants. Consumed counts are never rewritten, so
-- an existing database keeps its history and only gains the new column.
ALTER TABLE foundation_usage_counters ADD COLUMN IF NOT EXISTS bonus_analyses integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS foundation_profiles (
  tenant_id text PRIMARY KEY,
  profile jsonb NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS foundation_applications (
  id text NOT NULL,
  tenant_id text NOT NULL,
  tender_ref text NOT NULL,
  title text NOT NULL,
  state text NOT NULL,
  requirements jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS foundation_mfa (
  user_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  secret_enc text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  recovery_hashes jsonb NOT NULL DEFAULT '[]',
  last_totp_counter bigint NOT NULL DEFAULT -1,
  enrolled_at timestamptz,
  updated_at timestamptz NOT NULL
);
`;
async function ensurePostgresSchema(pool) {
  await pool.query(POSTGRES_SCHEMA);
  await pool.query(`ALTER TABLE foundation_sessions ADD COLUMN IF NOT EXISTS mfa_verified boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE foundation_sessions ADD COLUMN IF NOT EXISTS pending_mfa boolean NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE foundation_mfa ADD COLUMN IF NOT EXISTS last_totp_counter bigint NOT NULL DEFAULT -1`);
  await pool.query(`CREATE TABLE IF NOT EXISTS foundation_mfa_email_codes (
  user_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  email text NOT NULL,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
)`);
  await pool.query(`ALTER TABLE foundation_users ADD COLUMN IF NOT EXISTS signup_ref text`);
  await pool.query(`CREATE TABLE IF NOT EXISTS foundation_account_removals (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  tenant_id text NOT NULL,
  email text NOT NULL,
  company_name text NOT NULL DEFAULT '',
  removed_at timestamptz NOT NULL,
  removed_by_user_id text NOT NULL,
  removed_by_email text NOT NULL
)`);
}
async function connectPostgres(uri, enableDeletionConstraints = false) {
  const ssl = process.env.PGSSL === "disable" ? false : { rejectUnauthorized: true };
  const pool = new Pool({ connectionString: uri, max: 5, ssl, connectionTimeoutMillis: 15e3 });
  try {
    await ensurePostgresSchema(pool);
    if (enableDeletionConstraints) {
      await ensureTenantForeignKeys(pool);
      await ensureDeletionLedgerTable(pool);
    }
    return pool;
  } catch {
    try {
      await pool.end();
    } catch {
    }
    throw new Error("Postgres initialization failed. Check database connectivity and schema permissions privately.");
  }
}
async function ensureTenantForeignKeys(pool) {
  for (const table of ["users", "sessions", "entitlements", "billing_events", "usage_counters", "profiles", "applications", "mfa", "mfa_email_codes"]) {
    const name = `foundation_${table}_tenant_live`;
    await pool.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${name}' AND conrelid = 'foundation_${table}'::regclass) THEN
        ALTER TABLE foundation_${table} ADD CONSTRAINT ${name}
        FOREIGN KEY (tenant_id) REFERENCES foundation_tenants(id) ON DELETE CASCADE;
      END IF;
    END $$`);
  }
}
async function ensureDeletionLedgerTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS foundation_deletion_ledger (
  tenant_id text PRIMARY KEY,
  erased_at timestamptz NOT NULL
)`);
}
async function erasePostgresTenant(pool, tenantId) {
  const client = await pool.connect();
  let committing = false;
  let discard = false;
  let released = false;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    const tenant = await client.query("SELECT id FROM foundation_tenants WHERE id=$1 FOR UPDATE", [tenantId]);
    if (!tenant.rows.length) {
      await client.query("ROLLBACK");
      return;
    }
    await client.query("SELECT tenant_id FROM foundation_entitlements WHERE tenant_id=$1 FOR UPDATE", [tenantId]);
    const external = await client.query(`SELECT 1 FROM foundation_entitlements WHERE tenant_id=$1
      AND ((provider_name IS NOT NULL AND provider_name NOT IN ('mock','operator_comp')) OR (provider_name IS NULL AND provider_subscription_ref IS NOT NULL))
      UNION ALL SELECT 1 FROM foundation_billing_events WHERE tenant_id=$1 AND provider NOT IN ('mock','operator_comp')`, [tenantId]);
    if (external.rows.length) throw new AccountDeletionError("billing_resolution_required");
    await client.query("INSERT INTO foundation_deletion_ledger (tenant_id, erased_at) VALUES ($1, now()) ON CONFLICT (tenant_id) DO NOTHING", [tenantId]);
    await client.query("DELETE FROM foundation_tenants WHERE id=$1", [tenantId]);
    committing = true;
    await client.query("COMMIT");
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    if (committing) {
      discard = true;
      client.release(true);
      released = true;
      try {
        const check = await pool.query("SELECT id FROM foundation_tenants WHERE id=$1", [tenantId]);
        if (!check.rows.length) return;
      } catch {
      }
      throw new AccountDeletionError("deletion_outcome_unconfirmed", 503);
    }
    if (e instanceof AccountDeletionError) throw e;
    throw new AccountDeletionError("account_deletion_failed", 503);
  } finally {
    if (!released) client.release(discard);
  }
}
var USAGE_COLUMN = {
  analyses: "analyses",
  serpapiLookups: "serpapi_lookups"
};
var asDate = (v) => v instanceof Date ? v : new Date(v);
var asDateOrNull = (v) => v == null ? null : asDate(v);
function toUsage(row) {
  return {
    tenantId: row.tenant_id,
    periodKey: row.period_key,
    analyses: Number(row.analyses),
    serpapiLookups: Number(row.serpapi_lookups),
    bonusAnalyses: Number(row.bonus_analyses || 0)
  };
}
function toApplication(row) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    tenderRef: row.tender_ref,
    title: row.title,
    state: row.state,
    requirements: typeof row.requirements === "string" ? JSON.parse(row.requirements) : row.requirements,
    createdAt: asDate(row.created_at),
    updatedAt: asDate(row.updated_at)
  };
}
function createPostgresRepos(pool, tenantConstraintsReady = false) {
  return {
    pilot: typeof pool.connect === "function" ? createPostgresPilot(pool) : void 0,
    feedSnapshot: createPostgresFeedSnapshotStore(pool),
    tenderArchive: createPostgresTenderArchive(pool),
    accountDeletion: tenantConstraintsReady && typeof pool.connect === "function" ? {
      erase: (tenantId) => erasePostgresTenant(pool, tenantId)
    } : void 0,
    deletionLedger: tenantConstraintsReady ? {
      async list() {
        const r = await pool.query("SELECT tenant_id, erased_at FROM foundation_deletion_ledger ORDER BY erased_at");
        return r.rows.map((row) => ({ tenantId: row.tenant_id, erasedAt: new Date(row.erased_at) }));
      }
    } : void 0,
    beta: {
      async redeem(e) {
        await pool.query(
          `INSERT INTO foundation_entitlements
          (tenant_id,plan_id,status,current_period_end,cancel_at_period_end,provider_name,
           provider_subscription_ref,refunded_at,last_event_at,last_event_id,updated_at)
          SELECT $1,$2,$3,$4::timestamptz,$5::boolean,$6,$7,$8::timestamptz,$9::timestamptz,$10,$11::timestamptz
          WHERE EXISTS (SELECT 1 FROM foundation_tenants WHERE id=$1)
          ON CONFLICT (tenant_id) DO NOTHING`,
          [
            e.tenantId,
            e.planId,
            e.status,
            e.currentPeriodEnd,
            e.cancelAtPeriodEnd,
            e.providerName,
            e.providerSubscriptionRef,
            e.refundedAt,
            e.lastEventAt,
            e.lastEventId,
            e.updatedAt
          ]
        );
      }
    },
    tenants: {
      async create(t) {
        await pool.query(
          "INSERT INTO foundation_tenants (id, company_name, created_at) VALUES ($1, $2, $3)",
          [t.id, t.companyName, t.createdAt]
        );
      },
      async getById(id) {
        const { rows } = await pool.query("SELECT * FROM foundation_tenants WHERE id = $1", [id]);
        const r = rows[0];
        return r ? { id: r.id, companyName: r.company_name, createdAt: asDate(r.created_at) } : null;
      }
    },
    users: {
      async create(u) {
        try {
          await pool.query(
            "INSERT INTO foundation_users (id, tenant_id, email, password_hash, created_at, signup_ref) VALUES ($1, $2, $3, $4, $5, $6)",
            [u.id, u.tenantId, u.email.toLowerCase(), u.passwordHash, u.createdAt, u.signupRef ?? null]
          );
        } catch (err) {
          if (err?.code === "23505") throw new Error("email_already_registered");
          throw err;
        }
      },
      async getByEmail(email) {
        const { rows } = await pool.query("SELECT * FROM foundation_users WHERE email = $1", [email.toLowerCase()]);
        const r = rows[0];
        return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, passwordHash: r.password_hash, createdAt: asDate(r.created_at), signupRef: r.signup_ref ?? null } : null;
      },
      async getById(id) {
        const { rows } = await pool.query("SELECT * FROM foundation_users WHERE id = $1", [id]);
        const r = rows[0];
        return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, passwordHash: r.password_hash, createdAt: asDate(r.created_at), signupRef: r.signup_ref ?? null } : null;
      }
    },
    mfaEmail: {
      async put(rec) {
        await pool.query(
          `INSERT INTO foundation_mfa_email_codes (user_id, tenant_id, email, code_hash, attempts, issued_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id) DO UPDATE SET tenant_id=$2, email=$3, code_hash=$4, attempts=$5, issued_at=$6, expires_at=$7`,
          [rec.userId, rec.tenantId, rec.email, rec.codeHash, rec.attempts, rec.issuedAt, rec.expiresAt]
        );
      },
      async get(userId) {
        const { rows } = await pool.query("SELECT * FROM foundation_mfa_email_codes WHERE user_id = $1", [userId]);
        const r = rows[0];
        return r ? {
          userId: r.user_id,
          tenantId: r.tenant_id,
          email: r.email,
          codeHash: r.code_hash,
          attempts: Number(r.attempts ?? 0),
          issuedAt: asDate(r.issued_at),
          expiresAt: asDate(r.expires_at)
        } : null;
      },
      async consumeIfMatches(userId, codeHash, now) {
        const { rows } = await pool.query(
          "DELETE FROM foundation_mfa_email_codes WHERE user_id = $1 AND code_hash = $2 AND expires_at > $3 RETURNING user_id",
          [userId, codeHash, now]
        );
        return rows.length === 1;
      },
      async recordFailure(userId) {
        const { rows } = await pool.query(
          "UPDATE foundation_mfa_email_codes SET attempts = attempts + 1 WHERE user_id = $1 RETURNING attempts",
          [userId]
        );
        return Number(rows[0]?.attempts ?? 0);
      },
      async delete(userId) {
        await pool.query("DELETE FROM foundation_mfa_email_codes WHERE user_id = $1", [userId]);
      }
    },
    mfa: {
      async get(userId) {
        const { rows } = await pool.query("SELECT * FROM foundation_mfa WHERE user_id = $1", [userId]);
        const r = rows[0];
        return r ? {
          userId: r.user_id,
          tenantId: r.tenant_id,
          secretEnc: r.secret_enc,
          enabled: r.enabled,
          recoveryHashes: Array.isArray(r.recovery_hashes) ? r.recovery_hashes : [],
          lastTotpCounter: Number(r.last_totp_counter ?? -1),
          enrolledAt: r.enrolled_at ? asDate(r.enrolled_at) : null,
          updatedAt: asDate(r.updated_at)
        } : null;
      },
      async put(m) {
        await pool.query(
          `INSERT INTO foundation_mfa (user_id, tenant_id, secret_enc, enabled, recovery_hashes, enrolled_at, updated_at, last_totp_counter)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (user_id) DO UPDATE SET secret_enc=$3, enabled=$4, recovery_hashes=$5, enrolled_at=$6, updated_at=$7, last_totp_counter=$8`,
          [m.userId, m.tenantId, m.secretEnc, m.enabled, JSON.stringify(m.recoveryHashes), m.enrolledAt, m.updatedAt, m.lastTotpCounter]
        );
      },
      async delete(userId) {
        await pool.query("DELETE FROM foundation_mfa WHERE user_id = $1", [userId]);
      },
      async consumeRecoveryCode(userId, hash) {
        const { rows } = await pool.query(
          `UPDATE foundation_mfa
             SET recovery_hashes = COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements_text(recovery_hashes) AS x WHERE x <> $2), '[]'::jsonb),
                 updated_at = now()
           WHERE user_id = $1 AND recovery_hashes ? $2
           RETURNING user_id`,
          [userId, hash]
        );
        return rows.length === 1;
      },
      async stampTotpCounter(userId, counter) {
        const { rows } = await pool.query(
          "UPDATE foundation_mfa SET last_totp_counter = $2, updated_at = now() WHERE user_id = $1 AND last_totp_counter < $2 RETURNING user_id",
          [userId, counter]
        );
        return rows.length === 1;
      }
    },
    sessions: {
      async create(s) {
        await pool.query(
          "INSERT INTO foundation_sessions (id, user_id, tenant_id, token_hash, expires_at, created_at, mfa_verified, pending_mfa) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
          [s.id, s.userId, s.tenantId, s.tokenHash, s.expiresAt, s.createdAt, Boolean(s.mfaVerified), Boolean(s.pendingMfa)]
        );
      },
      async update(s) {
        await pool.query(
          "UPDATE foundation_sessions SET mfa_verified=$2, pending_mfa=$3, expires_at=$4 WHERE id=$1",
          [s.id, Boolean(s.mfaVerified), Boolean(s.pendingMfa), s.expiresAt]
        );
      },
      async getByTokenHash(tokenHash) {
        const { rows } = await pool.query("SELECT * FROM foundation_sessions WHERE token_hash = $1", [tokenHash]);
        const r = rows[0];
        return r ? {
          id: r.id,
          userId: r.user_id,
          tenantId: r.tenant_id,
          tokenHash: r.token_hash,
          expiresAt: asDate(r.expires_at),
          createdAt: asDate(r.created_at),
          mfaVerified: Boolean(r.mfa_verified),
          pendingMfa: Boolean(r.pending_mfa)
        } : null;
      },
      async delete(id) {
        await pool.query("DELETE FROM foundation_sessions WHERE id = $1", [id]);
      },
      async pruneExpired(now) {
        const r = await pool.query("DELETE FROM foundation_sessions WHERE expires_at < $1", [now]);
        return r.rowCount ?? 0;
      }
    },
    entitlements: {
      async get(tenantId) {
        const { rows } = await pool.query("SELECT * FROM foundation_entitlements WHERE tenant_id = $1", [tenantId]);
        const r = rows[0];
        if (!r) return null;
        return {
          tenantId: r.tenant_id,
          planId: r.plan_id,
          status: r.status,
          currentPeriodEnd: asDateOrNull(r.current_period_end),
          cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
          providerName: r.provider_name,
          providerSubscriptionRef: r.provider_subscription_ref,
          refundedAt: asDateOrNull(r.refunded_at),
          lastEventAt: asDateOrNull(r.last_event_at),
          lastEventId: r.last_event_id ?? null,
          updatedAt: asDate(r.updated_at)
        };
      },
      async getByProviderRef(provider, ref) {
        const { rows } = await pool.query("SELECT * FROM foundation_entitlements WHERE provider_name = $1 AND provider_subscription_ref = $2", [provider, ref]);
        const r = rows[0];
        if (!r) return null;
        return {
          tenantId: r.tenant_id,
          planId: r.plan_id,
          status: r.status,
          currentPeriodEnd: asDateOrNull(r.current_period_end),
          cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
          providerName: r.provider_name,
          providerSubscriptionRef: r.provider_subscription_ref,
          refundedAt: asDateOrNull(r.refunded_at),
          lastEventAt: asDateOrNull(r.last_event_at),
          lastEventId: r.last_event_id ?? null,
          updatedAt: asDate(r.updated_at)
        };
      },
      async put(e) {
        await pool.query(
          `INSERT INTO foundation_entitlements
             (tenant_id, plan_id, status, current_period_end, cancel_at_period_end,
              provider_name, provider_subscription_ref, refunded_at, last_event_at, last_event_id, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (tenant_id) DO UPDATE SET
             plan_id = EXCLUDED.plan_id, status = EXCLUDED.status,
             current_period_end = EXCLUDED.current_period_end,
             cancel_at_period_end = EXCLUDED.cancel_at_period_end,
             provider_name = EXCLUDED.provider_name,
             provider_subscription_ref = EXCLUDED.provider_subscription_ref,
             refunded_at = EXCLUDED.refunded_at,
             last_event_at = EXCLUDED.last_event_at,
             last_event_id = EXCLUDED.last_event_id,
             updated_at = EXCLUDED.updated_at`,
          [
            e.tenantId,
            e.planId,
            e.status,
            e.currentPeriodEnd,
            e.cancelAtPeriodEnd,
            e.providerName,
            e.providerSubscriptionRef,
            e.refundedAt,
            e.lastEventAt,
            e.lastEventId,
            e.updatedAt
          ]
        );
      }
    },
    billingEvents: {
      async has(eventId) {
        const { rows } = await pool.query("SELECT 1 FROM foundation_billing_events WHERE event_id = $1", [eventId]);
        return rows.length > 0;
      },
      async record(e) {
        await pool.query(
          `INSERT INTO foundation_billing_events (event_id, provider, type, tenant_id, occurred_at, received_at)
           VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_id) DO NOTHING`,
          [e.eventId, e.provider, e.type, e.tenantId, e.occurredAt, e.receivedAt]
        );
      }
    },
    usage: {
      async get(tenantId, periodKey) {
        const { rows } = await pool.query(
          "SELECT * FROM foundation_usage_counters WHERE tenant_id = $1 AND period_key = $2",
          [tenantId, periodKey]
        );
        return rows[0] ? toUsage(rows[0]) : { tenantId, periodKey, analyses: 0, serpapiLookups: 0 };
      },
      async increment(tenantId, periodKey, field) {
        const col = USAGE_COLUMN[field];
        const { rows } = await pool.query(
          `INSERT INTO foundation_usage_counters (tenant_id, period_key, ${col}) VALUES ($1, $2, 1)
           ON CONFLICT (tenant_id, period_key) DO UPDATE SET ${col} = foundation_usage_counters.${col} + 1
           RETURNING *`,
          [tenantId, periodKey]
        );
        return toUsage(rows[0]);
      },
      async tryConsume(tenantId, periodKey, field, limit) {
        const col = USAGE_COLUMN[field];
        await pool.query(
          "INSERT INTO foundation_usage_counters (tenant_id, period_key) VALUES ($1, $2) ON CONFLICT (tenant_id, period_key) DO NOTHING",
          [tenantId, periodKey]
        );
        const { rows } = await pool.query(
          `UPDATE foundation_usage_counters SET ${col} = ${col} + 1
           WHERE tenant_id = $1 AND period_key = $2 AND ${col} < $3
           RETURNING *`,
          [tenantId, periodKey, limit]
        );
        if (rows[0]) return { allowed: true, counter: toUsage(rows[0]) };
        return { allowed: false, counter: await this.get(tenantId, periodKey) };
      },
      async grant(tenantId, periodKey, amount) {
        const add = Math.max(0, Math.trunc(amount) || 0);
        const { rows } = await pool.query(
          `INSERT INTO foundation_usage_counters (tenant_id, period_key, bonus_analyses) VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, period_key) DO UPDATE SET bonus_analyses = foundation_usage_counters.bonus_analyses + $3
           RETURNING *`,
          [tenantId, periodKey, add]
        );
        return toUsage(rows[0]);
      },
      async release(tenantId, periodKey, field) {
        const col = USAGE_COLUMN[field];
        await pool.query(
          "INSERT INTO foundation_usage_counters (tenant_id, period_key) VALUES ($1, $2) ON CONFLICT (tenant_id, period_key) DO NOTHING",
          [tenantId, periodKey]
        );
        const { rows } = await pool.query(
          `UPDATE foundation_usage_counters SET ${col} = GREATEST(${col} - 1, 0)
           WHERE tenant_id = $1 AND period_key = $2
           RETURNING *`,
          [tenantId, periodKey]
        );
        return toUsage(rows[0]);
      }
    },
    profiles: {
      async get(tenantId) {
        const { rows } = await pool.query("SELECT * FROM foundation_profiles WHERE tenant_id = $1", [tenantId]);
        const r = rows[0];
        if (!r) return null;
        return {
          tenantId: r.tenant_id,
          profile: typeof r.profile === "string" ? JSON.parse(r.profile) : r.profile,
          updatedAt: asDate(r.updated_at)
        };
      },
      async put(p) {
        await pool.query(
          `INSERT INTO foundation_profiles (tenant_id, profile, updated_at) VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id) DO UPDATE SET profile = EXCLUDED.profile, updated_at = EXCLUDED.updated_at`,
          [p.tenantId, JSON.stringify(p.profile), p.updatedAt]
        );
      },
      async delete(tenantId) {
        await pool.query("DELETE FROM foundation_profiles WHERE tenant_id = $1", [tenantId]);
      },
      async listMorningEmailOptIns() {
        const { rows } = await pool.query(`SELECT * FROM foundation_profiles WHERE profile->'morningEmail'->>'optedIn' = 'true'`);
        return rows.map((r) => ({ tenantId: r.tenant_id, profile: typeof r.profile === "string" ? JSON.parse(r.profile) : r.profile, updatedAt: asDate(r.updated_at) }));
      }
    },
    applications: {
      async create(a) {
        await pool.query(
          `INSERT INTO foundation_applications (id, tenant_id, tender_ref, title, state, requirements, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [a.id, a.tenantId, a.tenderRef, a.title, a.state, JSON.stringify(a.requirements), a.createdAt, a.updatedAt]
        );
      },
      async getById(tenantId, id) {
        const { rows } = await pool.query(
          "SELECT * FROM foundation_applications WHERE tenant_id = $1 AND id = $2",
          [tenantId, id]
        );
        return rows[0] ? toApplication(rows[0]) : null;
      },
      async listByTenant(tenantId) {
        const { rows } = await pool.query(
          "SELECT * FROM foundation_applications WHERE tenant_id = $1 ORDER BY updated_at DESC",
          [tenantId]
        );
        return rows.map(toApplication);
      },
      async delete(tenantId, id) {
        await pool.query("DELETE FROM foundation_applications WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
      },
      async put(a) {
        await pool.query(
          `UPDATE foundation_applications SET tender_ref = $3, title = $4, state = $5, requirements = $6, updated_at = $7
           WHERE tenant_id = $1 AND id = $2`,
          [a.tenantId, a.id, a.tenderRef, a.title, a.state, JSON.stringify(a.requirements), a.updatedAt]
        );
      }
    },
    stats: {
      async paidClients() {
        const ents = await pool.query(`SELECT e.*, t.company_name, (SELECT u.email FROM foundation_users u WHERE u.tenant_id = e.tenant_id ORDER BY u.created_at LIMIT 1) AS email
          FROM foundation_entitlements e LEFT JOIN foundation_tenants t ON t.id = e.tenant_id`);
        const evs = await pool.query("SELECT * FROM foundation_billing_events ORDER BY occurred_at DESC");
        return ents.rows.map((r) => ({
          entitlement: {
            tenantId: r.tenant_id,
            planId: r.plan_id,
            status: r.status,
            currentPeriodEnd: asDateOrNull(r.current_period_end),
            cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
            providerName: r.provider_name,
            providerSubscriptionRef: r.provider_subscription_ref,
            refundedAt: asDateOrNull(r.refunded_at),
            lastEventAt: asDateOrNull(r.last_event_at),
            lastEventId: r.last_event_id ?? null,
            updatedAt: asDate(r.updated_at)
          },
          email: r.email ?? null,
          companyName: r.company_name ?? null,
          events: evs.rows.filter((x) => x.tenant_id === r.tenant_id).map((x) => ({ eventId: x.event_id, provider: x.provider, type: x.type, occurredAt: asDate(x.occurred_at), receivedAt: asDate(x.received_at) }))
        }));
      },
      async overview(periodKey) {
        const counts = await pool.query(
          `SELECT (SELECT count(*)::int FROM foundation_tenants) AS tenants,
                  (SELECT count(*)::int FROM foundation_users) AS users`
        );
        const ent = await pool.query(
          `SELECT coalesce(status, 'none') AS status, count(*)::int AS n
           FROM foundation_entitlements GROUP BY 1`
        );
        const usageRows = await pool.query(
          `SELECT coalesce(sum(analyses), 0)::int AS analyses,
                  coalesce(sum(serpapi_lookups), 0)::int AS serpapi_lookups
           FROM foundation_usage_counters WHERE period_key = $1`,
          [periodKey]
        );
        const entitlementsByStatus = {};
        for (const row of ent.rows) entitlementsByStatus[row.status] = row.n;
        return {
          tenants: counts.rows[0].tenants,
          users: counts.rows[0].users,
          entitlementsByStatus,
          usage: {
            analyses: usageRows.rows[0].analyses,
            serpapiLookups: usageRows.rows[0].serpapi_lookups
          }
        };
      }
    }
  };
}

// src/lib/server/repos/postgresRemoval.ts
import { randomBytes as randomBytes8 } from "node:crypto";
var asRemoval = (r) => ({
  id: r.id,
  userId: r.user_id,
  tenantId: r.tenant_id,
  email: r.email,
  companyName: r.company_name || "",
  removedAt: new Date(r.removed_at),
  removedByUserId: r.removed_by_user_id,
  removedByEmail: r.removed_by_email
});
function createPostgresAccountRemoval(pool) {
  const transaction = async (fn) => {
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const result = await fn(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await db.query("ROLLBACK");
      } catch {
      }
      throw error;
    } finally {
      db.release();
    }
  };
  return {
    async remove(target, actor, now) {
      return transaction(async (db) => {
        const tenant = await db.query("SELECT id FROM foundation_tenants WHERE id=$1 FOR UPDATE", [target.tenantId]);
        if (!tenant.rows.length) throw new Error("account_not_found");
        const paid = await db.query(
          `SELECT 1 FROM foundation_entitlements WHERE tenant_id=$1
             AND ((provider_name IS NOT NULL AND provider_name NOT IN ('mock','operator_comp'))
                  OR (provider_name IS NULL AND provider_subscription_ref IS NOT NULL))
           UNION ALL SELECT 1 FROM foundation_billing_events WHERE tenant_id=$1 AND provider NOT IN ('mock','operator_comp')`,
          [target.tenantId]
        );
        if (paid.rows.length) throw new Error("billing_resolution_required");
        const removal = {
          id: randomBytes8(16).toString("hex"),
          userId: target.userId,
          tenantId: target.tenantId,
          email: target.email,
          companyName: target.companyName,
          removedAt: now,
          removedByUserId: actor.userId,
          removedByEmail: actor.email
        };
        await db.query(
          `INSERT INTO foundation_account_removals
             (id,user_id,tenant_id,email,company_name,removed_at,removed_by_user_id,removed_by_email)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [removal.id, removal.userId, removal.tenantId, removal.email, removal.companyName, removal.removedAt, removal.removedByUserId, removal.removedByEmail]
        );
        const owned = [
          "DELETE FROM foundation_sessions WHERE tenant_id=$1",
          "DELETE FROM foundation_mfa WHERE tenant_id=$1",
          "DELETE FROM foundation_mfa_email_codes WHERE tenant_id=$1",
          "DELETE FROM foundation_profiles WHERE tenant_id=$1",
          "DELETE FROM foundation_usage_counters WHERE tenant_id=$1",
          "DELETE FROM foundation_billing_events WHERE tenant_id=$1",
          "DELETE FROM foundation_applications WHERE tenant_id=$1",
          "DELETE FROM foundation_beta_invites WHERE tenant_id=$1",
          // Only mock or operator_comp rows can reach here: a paid subscription
          // is refused above. Leaving the row behind would point a dead tenant
          // at a live entitlement.
          "DELETE FROM foundation_entitlements WHERE tenant_id=$1",
          "DELETE FROM foundation_users WHERE tenant_id=$1"
        ];
        for (const sql of owned) await db.query(sql, [target.tenantId]);
        await db.query("DELETE FROM foundation_tenants WHERE id=$1", [target.tenantId]);
        return removal;
      });
    },
    async list(limit) {
      const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
      const rows = (await pool.query(
        "SELECT id,user_id,tenant_id,email,company_name,removed_at,removed_by_user_id,removed_by_email FROM foundation_account_removals ORDER BY removed_at DESC, id DESC LIMIT $1",
        [bounded]
      )).rows;
      return rows.map(asRemoval);
    }
  };
}

// src/lib/server/repos/index.ts
async function createStoreRepos(config) {
  if (config.store === "postgres") {
    const pool = await connectPostgres(config.postgresUri, config.accountDeletionEnabled);
    try {
      if (fieldEncryptionEnabled(config.profileFieldKey)) {
        const counts = await migrateProfilePins(pool, config.profileFieldKey);
        console.log("[Profile PIN migration]", counts);
      }
      const repos = createPostgresRepos(pool, config.accountDeletionEnabled);
      return { ...repos, accountRemoval: createPostgresAccountRemoval(pool) };
    } catch (error) {
      try {
        await pool.end();
      } catch {
      }
      throw error;
    }
  }
  if (config.store === "mongo") {
    await connectMongo(config.mongoUri);
    return createMongoRepos();
  }
  return createMemoryRepos();
}

// src/lib/server/betaActivation.ts
async function activateApprovedBetaAccounts(repos, config, now = /* @__PURE__ */ new Date()) {
  assertSafeConfig(config);
  const c = config.betaCampaign;
  if (!c?.directAccounts?.length) return 0;
  if (now >= new Date(c.endsAt)) return 0;
  if (!repos.beta || now < new Date(c.startsAt)) {
    throw new Error("Direct beta activation requires a supported store and an open approved window.");
  }
  const blocked = /* @__PURE__ */ new Set();
  for (const account of c.directAccounts) {
    const user = await repos.users.getById(account.userId);
    const tenant = await repos.tenants.getById(account.tenantId);
    if (!user || !tenant || user.tenantId !== account.tenantId || user.email.toLowerCase() !== account.email) {
      throw new Error("Direct beta activation account binding mismatch. No account credentials are needed.");
    }
    const existing = await repos.entitlements.get(account.tenantId);
    if (existing && (existing.planId !== "test_cohort" || existing.providerName !== "operator_comp" || existing.providerSubscriptionRef !== `beta:${c.id}` || entitlementStatus(existing, config, now) !== "active" || existing.currentPeriodEnd?.getTime() !== Date.parse(c.endsAt))) {
      blocked.add(account.tenantId);
    }
  }
  let confirmed = 0;
  for (const account of c.directAccounts) {
    if (blocked.has(account.tenantId)) continue;
    await repos.beta.redeem({
      tenantId: account.tenantId,
      planId: "test_cohort",
      status: "active",
      currentPeriodEnd: new Date(c.endsAt),
      cancelAtPeriodEnd: true,
      providerName: "operator_comp",
      providerSubscriptionRef: `beta:${c.id}`,
      refundedAt: null,
      lastEventAt: now,
      lastEventId: `beta:${c.id}`,
      updatedAt: now
    });
    const ent = await repos.entitlements.get(account.tenantId);
    if (ent?.planId !== "test_cohort" || ent.providerName !== "operator_comp" || ent.providerSubscriptionRef !== `beta:${c.id}` || entitlementStatus(ent, config, now) !== "active" || ent.currentPeriodEnd?.getTime() !== Date.parse(c.endsAt)) {
      blocked.add(account.tenantId);
      continue;
    }
    confirmed++;
  }
  if (blocked.size) console.warn(`[beta] ${blocked.size} approved account(s) not activated: existing access was preserved.`);
  return confirmed;
}

// src/lib/server/parseJobs.ts
import crypto2 from "node:crypto";
var OCR_JOB_BUDGET_MS = Number(process.env.OCR_JOB_BUDGET_MS) > 0 ? Number(process.env.OCR_JOB_BUDGET_MS) : 15e4;
var TTL_MS = 10 * 6e4;
var MAX_RUNNING = 3;
var BUSY_WAIT_MS = 12e4;
function registerParseJobRoutes(app2, deps = {}) {
  const read = deps.read || readDocumentText;
  const jobs = /* @__PURE__ */ new Map();
  const sweep = () => {
    const now = Date.now();
    for (const [id, j] of jobs) if (now - j.createdAt > TTL_MS) jobs.delete(id);
  };
  const WHY = {
    unsupported: "This file type is not read here. Use a PDF or a Word .docx file.",
    own_skeleton: "This is the draft Bid Skeleton that TenderAgent produced, not a tender. Upload the tender document itself (the PDF or Word file from the municipality or department).",
    old_doc: "This is an old-format Word .doc that cannot be read here. Open it in Word and use Save As .docx (or PDF), then upload that.",
    no_text: "No readable text was found, even after trying OCR.",
    ocr_busy: "Other scanned documents are being read right now. Try again in a minute.",
    ocr_unavailable: "This is a scanned PDF and OCR is not available on this server.",
    bad_file: "The file could not be read."
  };
  async function run(job, buffer) {
    try {
      const started = Date.now();
      for (; ; ) {
        const doc = await read(buffer, { ocr: { budgetMs: OCR_JOB_BUDGET_MS, onProgress: (pagesRead, totalPages) => {
          job.progress = { pagesRead, totalPages, phase: "reading" };
        } } });
        if (!doc.ok && doc.failure === "ocr_busy" && Date.now() - started < BUSY_WAIT_MS) {
          job.progress = { ...job.progress, phase: "waiting" };
          await new Promise((r) => setTimeout(r, 3e3));
          continue;
        }
        if (doc.ok) {
          job.result = { ...doc.parsed || { success: true, text: doc.text, pageCount: doc.pageCount || 1 }, kind: doc.kind, ...doc.ocr ? { ocr: doc.ocr } : {} };
          job.status = "done";
        } else {
          job.error = WHY[doc.failure || "bad_file"];
          job.status = "failed";
        }
        return;
      }
    } catch {
      job.error = WHY.bad_file;
      job.status = "failed";
    }
  }
  app2.post("/api/parse-jobs", async (req, res) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: "authentication_required" });
      return;
    }
    const { base64Data } = req.body || {};
    if (typeof base64Data !== "string" || !base64Data) {
      res.status(400).json({ success: false, error: "No file provided." });
      return;
    }
    if (base64Data.length > 4e7) {
      res.status(413).json({ success: false, error: "document too large (max ~30MB PDF)" });
      return;
    }
    sweep();
    const running = [...jobs.values()].filter((j) => j.status === "running");
    if (running.some((j) => j.userId === req.auth.userId)) {
      res.status(429).json({ success: false, error: "You already have a document being read. Wait for it to finish." });
      return;
    }
    if (running.length >= MAX_RUNNING) {
      res.status(429).json({ success: false, error: "server_busy" });
      return;
    }
    const job = { id: crypto2.randomBytes(16).toString("hex"), userId: req.auth.userId, createdAt: Date.now(), status: "running", progress: { pagesRead: 0, totalPages: null, phase: "reading" } };
    jobs.set(job.id, job);
    const buffer = Buffer.from(base64Data, "base64");
    setImmediate(() => {
      void run(job, buffer);
    });
    res.status(202).json({ success: true, jobId: job.id });
  });
  app2.get("/api/parse-jobs/:id", (req, res) => {
    if (!req.auth) {
      res.status(401).json({ success: false, error: "authentication_required" });
      return;
    }
    sweep();
    const job = jobs.get(String(req.params.id));
    if (!job || job.userId !== req.auth.userId) {
      res.status(404).json({ success: false, error: "job_not_found" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    if (job.status === "running") {
      res.json({ success: true, status: "running", progress: job.progress });
      return;
    }
    jobs.delete(job.id);
    if (job.status === "done") {
      res.json({ success: true, status: "done", result: job.result });
      return;
    }
    res.json({ success: true, status: "failed", error: job.error });
  });
  return { jobs };
}

// server.ts
dotenv.config();
var foundationConfig = loadConfig();
assertSafeConfig(foundationConfig);
var resendKey = process.env.RESEND_API_KEY;
var emailProvider = process.env.EMAIL_PROVIDER || (resendKey ? "resend" : void 0);
var emailFrom = process.env.EMAIL_FROM || (resendKey ? "TenderAgent <no-reply@jertinetech.co.za>" : void 0);
var emailSender = new LogEmailSender();
try {
  emailSender = createEmailSender({ provider: emailProvider, apiKey: resendKey, from: emailFrom });
} catch (err) {
  console.error(`[email] ${err.message} Using the log sender (nothing is sent).`);
}
var foundation = createFoundation({
  config: foundationConfig,
  repos: await createStoreRepos(foundationConfig),
  emailSender,
  eraseEphemeral: (tenantId) => {
    eraseTenantEphemeral(tenantId, {
      tenders: inMemoryTenderStore,
      datasets: inMemoryDatasets,
      jobs: inMemoryJobs,
      timers: simulatedJobTimers
    });
    void forgetTenantReadings(inMemoryTenderStore, tenderArchive, tenantId).then(async (n) => {
      if (n) console.log(`[tender-feed] removed ${n} stored requirement reading(s) for an erased account`);
      await saveFeedSnapshot(feedSnapshot, feedStatus, inMemoryTenderStore);
    }).catch((err) => console.error(`[tender-feed] could not remove an erased account's readings: ${String(err?.message || err)}`));
  }
});
var directBetaActive = await activateApprovedBetaAccounts(foundation.repos, foundation.config);
if (foundation.config.betaCampaign?.directAccounts?.length) console.log(`[beta] ${directBetaActive} approved account(s) confirmed active.`);
if (foundation.repos.sessions.pruneExpired) {
  const pruneExpiredSessions = () => foundation.repos.sessions.pruneExpired(/* @__PURE__ */ new Date()).then((removed) => {
    if (removed) console.log(`[foundation] Removed ${removed} expired session row(s).`);
  }).catch(() => console.error("[foundation] Expired-session housekeeping failed; will retry on schedule."));
  void pruneExpiredSessions();
  setInterval(pruneExpiredSessions, 6 * 60 * 60 * 1e3).unref();
}
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
var app = express2();
var PORT = Number(process.env.PORT) || 3001;
app.set("trust proxy", foundation.config.trustProxy);
function isLoopbackEndpoint(raw2) {
  try {
    const u = new URL(raw2);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(u.hostname);
  } catch {
    return false;
  }
}
var heavyOpsInFlight = 0;
var HEAVY_OPS_MAX = Number(process.env.HEAVY_OPS_MAX || 4);
function heavyOpLimiter(req, res, next) {
  if (heavyOpsInFlight >= HEAVY_OPS_MAX) {
    res.status(429).json({ success: false, error: "server_busy", retry: "Please retry shortly." });
    return;
  }
  heavyOpsInFlight += 1;
  res.on("finish", () => {
    heavyOpsInFlight -= 1;
  });
  next();
}
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});
app.use((req, res, next) => {
  if (req.path === "/api/health") {
    next();
    return;
  }
  foundation.restoreReconciliationMiddleware(req, res, next);
});
app.use("/api/billing/webhook", foundation.webhookRouter);
app.use(express2.json({ limit: "50mb" }));
app.use(foundation.originCheckMiddleware);
app.use("/api", foundation.apiCacheHeaders);
app.use(foundation.sessionMiddleware);
app.use(foundation.tenantWorkMiddleware);
app.use(foundation.guardMiddleware);
app.use("/api", foundation.router);
app.use("/api/admin", foundation.adminRouter);
app.use(express2.urlencoded({ limit: "50mb", extended: true }));
var userSmeProfile = {};
var PLATFORM_MODELS = [
  {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash (Gemma 2 Persona)",
    provider: "google-genai",
    baseArchitecture: "Gemini",
    description: "Fast statutory auditor persona fine-tuned for South African PPPFA & SBD validation.",
    isOpenWeights: false,
    isFineTuned: false,
    contextWindow: "1M tokens",
    isAvailable: Boolean(process.env.GEMINI_API_KEY)
  },
  {
    id: "llama-3.1-8b-instruct",
    name: "Meta Llama 3.1 8B Instruct (Open LLM)",
    provider: "ollama",
    baseArchitecture: "Llama 3.1 8B",
    description: "Open-weights 8B model served from your own infrastructure via Ollama/vLLM.",
    isOpenWeights: true,
    isFineTuned: false,
    contextWindow: "128k tokens",
    defaultEndpoint: "http://localhost:11434/v1",
    isAvailable: true
  },
  {
    id: "gemma-2-9b-it",
    name: "Google Gemma 2 9B Instruct (Open LLM)",
    provider: "ollama",
    baseArchitecture: "Gemma 2",
    description: "High-precision open weights architecture with sliding window attention for complex tenders.",
    isOpenWeights: true,
    isFineTuned: false,
    contextWindow: "8k tokens",
    defaultEndpoint: "http://localhost:11434/v1",
    isAvailable: true
  },
  {
    id: "fine-tuned-sa-tender-8b",
    name: "Llama 3.1 8B - SA Procurement LoRA v1",
    provider: "custom-finetuned",
    baseArchitecture: "Custom LoRA",
    description: "Preview entry for the fine-tuning studio (simulated - no trained adapter artifact exists yet).",
    isOpenWeights: true,
    isFineTuned: true,
    contextWindow: "32k tokens",
    defaultEndpoint: "http://localhost:11434/v1",
    isAvailable: false,
    isDemo: true
  },
  {
    id: "gemma2-local",
    name: "Gemma 2 Local Simulator (Deterministic)",
    provider: "local-simulator",
    baseArchitecture: "Gemma 2",
    description: "Deterministic rule-based fallback. Runs offline with no external API calls.",
    isOpenWeights: true,
    isFineTuned: false,
    contextWindow: "16k tokens",
    isAvailable: true
  }
];
var inMemoryDatasets = [
  {
    id: "dataset-sa-procure-v1",
    name: "SA Procurement Legislation & SBD Compliance (PPPFA 2022)",
    description: "Curated instruction dataset teaching LLMs the 2022 Preferential Procurement Regulations, SBD 1, 4, 6.1, CIDB Act grading, and CSD MAAA verification requirements.",
    category: "National Statutory",
    version: "1.2.0",
    exampleCount: 42,
    tokenCountEst: 118400,
    format: "alpaca",
    createdAt: "2026-10-10T10:00:00.000Z",
    examples: [
      {
        id: "ex-01",
        domain: "PPPFA 2022",
        prompt: "Analyze RFP for procurement value R48,000,000 issued by Western Cape Government. Determine applicable point system and 30% subcontracting requirement under PPPFA 2022 regulations.",
        completion: JSON.stringify({
          system: "80/20 Preference Point System",
          statutoryBasis: "PPR 2022 Section 4: 80/20 applies for tenders up to R50,000,000 (VAT inclusive). Price = 80 points, Specific Goals (B-BBEE / designated EME) = 20 points.",
          subcontracting30Percent: false,
          notes: "30% mandatory subcontracting only triggers when contract estimate exceeds R30M and market feasibility permits."
        }, null, 2),
        referenceRfp: "WCG/DOTP-ADV/2026/01",
        createdAt: "2026-10-10T10:05:00.000Z"
      },
      {
        id: "ex-02",
        domain: "CIDB Act",
        prompt: "RFP requires civil works with estimate R45,000,000. Specify mandatory CIDB grading designation and emerging contractor concessions under CIDB Act 38 of 2000.",
        completion: JSON.stringify({
          requiredGrading: "7CE (Civil Engineering)",
          thresholdRange: "R20,000,000 to R60,000,000",
          potentiallyEmergingConcession: "Grade 6CE PE contractors are eligible to tender in terms of CIDB Regulation 25(8)",
          coidaRequired: true,
          safetyCert: "SACPCMP Safety Manager registration mandatory"
        }, null, 2),
        referenceRfp: "SANRAL/N.001-140-2026/1",
        createdAt: "2026-10-10T10:15:00.000Z"
      },
      {
        id: "ex-03",
        domain: "Western Cape SCM",
        prompt: "Extract mandatory returnable schedules for Drakenstein Municipality security & tactical supply tender.",
        completion: JSON.stringify({
          mandatoryReturnables: [
            "National Treasury CSD Registration Report (Active MAAA number)",
            "Verified SARS Tax Compliance Status PIN",
            "SAPS Central Firearms Register Dealer License (FCA 60 of 2000)",
            "MBD 4 Declaration of Interest",
            "MBD 6.1 Preference Points Claim in terms of PPR 2022"
          ],
          disqualificationTriggers: "Failure to submit active CSD MAAA, SARS PIN, or valid dealer license results in immediate bid invalidation."
        }, null, 2),
        referenceRfp: "CES 04/2026",
        createdAt: "2026-10-10T10:30:00.000Z"
      }
    ]
  },
  {
    id: "dataset-wc-tenders-v2",
    name: "Western Cape Municipal Notices & SCM Frameworks",
    description: "Specific goal allocation matrices for City of Cape Town, Drakenstein, Swellendam, and Cape Agulhas municipalities.",
    category: "Provincial & Municipal",
    version: "2.0.0",
    exampleCount: 28,
    tokenCountEst: 78500,
    format: "sharegpt",
    createdAt: "2026-10-12T14:00:00.000Z",
    examples: []
  }
];
var inMemoryJobs = [
  {
    simulated: true,
    id: "ft-job-001",
    jobName: "llama-3.1-8b-sa-procurement-lora-v1",
    baseModel: "meta-llama/Meta-Llama-3.1-8B-Instruct",
    datasetId: "dataset-sa-procure-v1",
    datasetName: "SA Procurement Legislation & SBD Compliance (PPPFA 2022)",
    status: "completed",
    progress: 100,
    currentEpoch: 3,
    totalEpochs: 3,
    currentStep: 60,
    totalSteps: 60,
    currentLoss: 0.312,
    learningRate: 2e-5,
    vramUsageGb: 7.4,
    etaSeconds: 0,
    lossHistory: [
      { step: 5, loss: 2.451 },
      { step: 10, loss: 1.823 },
      { step: 20, loss: 1.204 },
      { step: 30, loss: 0.812 },
      { step: 40, loss: 0.541 },
      { step: 50, loss: 0.389 },
      { step: 60, loss: 0.312, valLoss: 0.334 }
    ],
    loraRank: 16,
    loraAlpha: 32,
    loraDropout: 0.05,
    adapterArtifactName: "adapter_model.safetensors",
    outputModelName: "Llama 3.1 8B - SA Procurement LoRA v1",
    createdAt: "2026-10-14T09:00:00.000Z",
    completedAt: "2026-10-14T09:28:40.000Z"
  }
];
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    engine: "TenderAgent RFP pipeline",
    configuredModel: activeLlmConfig.modelId,
    configuredProvider: activeLlmConfig.provider,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    localModelCheck: "on-demand via /api/models/detect",
    sentryTracing: Boolean(process.env.SENTRY_DSN),
    authRequired: foundation.config.authRequired,
    profileFieldEncryption: fieldEncryptionEnabled(foundation.config.profileFieldKey) ? "on" : "off",
    store: foundation.config.store,
    restoreReconciliation: foundation.config.restoreReconciliationRequired ? "required" : "off",
    privacyNote: DOCUMENT_REDACTION_NOTICE
  });
});
app.post("/api/parse-document", heavyOpLimiter, async (req, res) => {
  try {
    const { rawText, base64Data, filename } = req.body;
    if (typeof base64Data === "string" && base64Data.length > 4e7) {
      res.status(413).json({ success: false, error: "document too large (max ~30MB PDF)" });
      return;
    }
    if (typeof rawText === "string" && rawText.length > 5e6) {
      res.status(413).json({ success: false, error: "text too large (max 5M characters)" });
      return;
    }
    if (base64Data) {
      const buffer = Buffer.from(base64Data, "base64");
      const doc = await readDocumentText(buffer);
      if (doc.ok) {
        res.json({
          ...doc.parsed || { success: true, text: doc.text, pageCount: doc.pageCount || 1 },
          kind: doc.kind,
          ...doc.ocr ? { ocr: doc.ocr } : {}
        });
      } else {
        const why = {
          unsupported: `This file type is not read here (${doc.detail || "unknown"}). Use a PDF or a Word .docx file.`,
          own_skeleton: "This is the draft Bid Skeleton that TenderAgent produced, not a tender. Upload the tender document itself (the PDF or Word file from the municipality or department).",
          old_doc: "This is an old-format Word .doc that cannot be read here. Open it in Word and use Save As .docx (or PDF), then upload that.",
          no_text: "No readable text was found, even after trying OCR.",
          ocr_busy: "Another scanned document is being read. Try again in a minute.",
          ocr_unavailable: "This is a scanned PDF and OCR is not available on this server.",
          bad_file: "The file could not be read."
        };
        res.json({ success: false, text: "", pageCount: 0, error: why[doc.failure || "bad_file"] });
      }
      return;
    }
    if (rawText && typeof rawText === "string") {
      if (isRawPdfString(rawText)) {
        const result = await parseRawPdfString(rawText);
        res.json(result);
        return;
      }
      const refMatch = rawText.match(/(?:TENDER|BID|REF|RFP|RFQ|CONTRACT)[\s.:#№\/-]*([A-Z0-9\/\-_.]{3,35})/i);
      const deptMatch = rawText.match(/(?:ISSUING AUTHORITY|ORGAN OF STATE|DEPARTMENT|MUNICIPALITY)[:\s]+([^\n\r]{4,80})/i);
      const dateMatch = rawText.match(/(?:CLOSING DATE|DEADLINE)[:\s]+([0-9]{1,2}[\s\/\-][A-Za-z0-9]+[\s\/\-][0-9]{2,4})/i);
      res.json({
        success: true,
        text: rawText.trim(),
        pageCount: 1,
        referenceGuess: refMatch ? refMatch[1].trim() : void 0,
        issuingDeptGuess: deptMatch ? deptMatch[1].trim() : void 0,
        closingDateGuess: dateMatch ? dateMatch[1].trim() : void 0
      });
      return;
    }
    res.status(400).json({ success: false, error: "No rawText or base64Data provided for document parsing" });
  } catch (err) {
    console.error("[API /api/parse-document Error]:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to parse document" });
  }
});
registerParseJobRoutes(app);
var feedStatus = createFeedStatus();
var feedSnapshot = foundation.repos.feedSnapshot;
var tenderArchive = foundation.repos.tenderArchive;
var feedRestored = await restoreFeedSnapshot(feedSnapshot, inMemoryTenderStore, feedStatus);
if (feedRestored) {
  console.log(`[tender-feed] restored ${feedStatus.openCount} tenders from the last good sync at ${feedStatus.lastSyncedAt}`);
}
if (tenderArchive) {
  try {
    const stored = await tenderArchive.readAll();
    let added = 0;
    for (const record of stored) {
      const key = OCDS_KEY_PREFIX + record.referenceNumber;
      if (inMemoryTenderStore.has(key)) continue;
      inMemoryTenderStore.set(key, record);
      added += 1;
    }
    if (added) console.log(`[tender-feed] loaded ${added} tenders from the database`);
  } catch (err) {
    console.error(`[tender-feed] could not read the stored tender list: ${String(err?.message || err)}`);
  }
}
var refreshFeed = async () => {
  await refreshOcdsFeed(inMemoryTenderStore, feedStatus, { days: 60 });
  if (!feedStatus.lastError && feedStatus.lastSyncedAt) {
    const fresh = Array.from(inMemoryTenderStore.entries()).filter(([key]) => key.startsWith(OCDS_KEY_PREFIX)).map(([, record]) => record);
    await archiveTenders(tenderArchive, fresh);
  }
  await saveFeedSnapshot(feedSnapshot, feedStatus, inMemoryTenderStore);
};
registerTenderFeedRoutes(app, { foundation, store: inMemoryTenderStore, status: feedStatus, refresh: refreshFeed, archive: tenderArchive });
var morningSender = emailSender;
var morningDeps = {
  foundation,
  store: inMemoryTenderStore,
  status: feedStatus,
  sender: morningSender,
  // The stored list is what the email sends from when the live feed is stale,
  // so a Treasury outage no longer means silence for every client.
  archive: tenderArchive,
  appUrl: (foundation.config.publicOrigin || "").replace(/\/$/, ""),
  deliveryEnabled: !(morningSender instanceof LogEmailSender) && process.env.MORNING_EMAIL_ENABLED === "true" && !!foundation.config.publicOrigin,
  allowlist: (process.env.MORNING_EMAIL_ALLOWLIST || "").split(",").map((a) => a.trim()).filter(Boolean)
};
if (!morningDeps.allowlist.length) delete morningDeps.allowlist;
registerMorningEmailRoutes(app, morningDeps);
if (morningDeps.deliveryEnabled) {
  scheduleMorningDigest(() => runMorningDigest(morningDeps).then((r) => console.log("[morning-email] run", JSON.stringify(r))));
  console.log(`[morning-email] scheduled for 06:00 SAST${morningDeps.allowlist ? " (test mode: allowlist only)" : ""}.`);
}
app.get("/api/models", (req, res) => {
  res.json({
    success: true,
    activeModel: activeLlmConfig.modelId,
    activeProvider: activeLlmConfig.provider,
    models: PLATFORM_MODELS
  });
});
app.get("/api/models/detect", foundation.requireAdmin, async (req, res) => {
  try {
    const customEndpoint = typeof req.query.endpoint === "string" ? req.query.endpoint : void 0;
    if (customEndpoint && !isLoopbackEndpoint(customEndpoint)) {
      res.status(400).json({ success: false, error: "endpoint must be a loopback address (localhost / 127.0.0.1 / ::1)" });
      return;
    }
    const report = await detectLocalModels(customEndpoint);
    if (report.isLocalServerRunning) {
      PLATFORM_MODELS.forEach((m) => {
        if (m.baseArchitecture === "Llama 3.1 8B" && report.hasLlama31) m.isAvailable = true;
        if (m.baseArchitecture === "Gemma 2" && report.hasGemma) m.isAvailable = true;
      });
    }
    res.json({
      success: true,
      report,
      activeModel: activeLlmConfig.modelId,
      activeProvider: activeLlmConfig.provider,
      cloudFailoverConfigured: Boolean(process.env.GEMINI_API_KEY),
      cloudFailoverPolicy: "Paid cloud AI is used only for subscribed accounts."
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});
app.post("/api/models/active", foundation.requireAdmin, async (req, res) => {
  try {
    const { modelId } = req.body || {};
    if (typeof modelId !== "string" || !modelId) {
      res.status(400).json({ success: false, error: "modelId required" });
      return;
    }
    const allowed = PLATFORM_MODELS.filter((m) => m.isAvailable && !m.isDemo).map((m) => m.id);
    if (!allowed.includes(modelId)) {
      res.status(400).json({ success: false, error: "unknown_or_unavailable_model", allowed });
      return;
    }
    const existing = await foundation.repos.profiles.get(req.auth.tenantId);
    const merged = { ...existing ? existing.profile : {}, llmModelId: modelId };
    await foundation.repos.profiles.put({ tenantId: req.auth.tenantId, profile: merged, updatedAt: /* @__PURE__ */ new Date() });
    res.json({ success: true, selectedModelId: modelId, serverDefault: publicLlmConfigView() });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});
app.get("/api/profile", foundation.requireAuth, async (req, res) => {
  const stored = await foundation.repos.profiles.get(req.auth.tenantId);
  const profile = stored ? profileForClient(foundation.config.profileFieldKey, stored.profile) : {};
  res.json({ success: true, profile });
});
app.delete("/api/profile", foundation.requireAuth, async (req, res) => {
  await foundation.repos.profiles.delete(req.auth.tenantId);
  res.json({ success: true, message: "Saved company profile deleted." });
});
app.post("/api/profile", foundation.requireAuth, async (req, res) => {
  try {
    const existing = await foundation.repos.profiles.get(req.auth.tenantId);
    const key = foundation.config.profileFieldKey;
    const saved = prepareProfileSave(key, existing?.profile || {}, stripClientMorningEmail(req.body || {}));
    await foundation.repos.profiles.put({ tenantId: req.auth.tenantId, profile: saved, updatedAt: /* @__PURE__ */ new Date() });
    res.json({ success: true, profile: profileForClient(key, saved) });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});
app.post("/api/analyze", heavyOpLimiter, async (req, res) => {
  try {
    const { rawText, referenceId, companyProfile } = req.body || {};
    if (!rawText || typeof rawText !== "string") {
      res.status(400).json({ success: false, error: "rawText string is required for RFP analysis" });
      return;
    }
    if (rawText.length > 2e6) {
      res.status(413).json({ success: false, error: "rawText too large (max 2M characters per analysis)" });
      return;
    }
    const ref = typeof referenceId === "string" ? referenceId.trim() : "";
    let profile = companyProfile || (Object.keys(userSmeProfile).length ? userSmeProfile : void 0);
    let selectedModelId = null;
    if (req.auth) {
      const stored = await foundation.repos.profiles.get(req.auth.tenantId);
      if (stored?.profile) {
        stored.profile = decryptProfileFields(foundation.config.profileFieldKey, stored.profile);
        selectedModelId = typeof stored.profile.llmModelId === "string" ? stored.profile.llmModelId : null;
        if (!companyProfile) profile = stored.profile;
      }
    }
    const isBeta = req.auth && (await foundation.repos.entitlements.get(req.auth.tenantId))?.planId === "test_cohort";
    const llmConfig = resolveServerLlmConfig(isBeta ? "gemma2-local" : selectedModelId);
    const allowCloudLlm = await foundation.cloudLlmAccess(req);
    let result;
    try {
      result = await executeRfpPipeline({
        rawText,
        referenceId: ref,
        companyProfile: profile,
        llmConfig,
        allowCloudLlm
      });
    } catch (pipelineErr) {
      await foundation.releaseConsumption(req, "analysis");
      throw pipelineErr;
    }
    let tenderUpdated = false;
    if (req.auth) {
      tenderUpdated = await recordTenderRequirements(inMemoryTenderStore, tenderArchive, ref, req.auth.tenantId, result.record, /* @__PURE__ */ new Date());
    }
    res.json({
      success: true,
      tender: result.record,
      traceLogs: result.traceLogs,
      spans: result.spans,
      skeleton: result.skeleton,
      usedModel: result.usedModel,
      tenderUpdated
    });
  } catch (error) {
    console.error("[API /api/analyze Error]:", error);
    res.status(500).json({ success: false, error: error.message || "Pipeline analysis failed" });
  }
});
app.get("/api/finetune/datasets", foundation.requireAdmin, (req, res) => {
  const visible = inMemoryDatasets.filter((d) => !d.tenantId || req.auth && d.tenantId === req.auth.tenantId);
  res.json({ success: true, datasets: visible });
});
app.post("/api/finetune/datasets", foundation.requireAdmin, (req, res) => {
  try {
    const { name, description, category, examples, format } = req.body;
    const newDs = {
      tenantId: req.auth.tenantId,
      id: `dataset-custom-${Date.now()}`,
      name: name || "Custom Procurement Dataset",
      description: description || "User-defined training dataset",
      category: category || "Custom",
      version: "1.0.0",
      exampleCount: Array.isArray(examples) ? examples.length : 0,
      tokenCountEst: (Array.isArray(examples) ? examples.length : 0) * 1250,
      format: format || "alpaca",
      examples: Array.isArray(examples) ? examples : [],
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    inMemoryDatasets.unshift(newDs);
    res.json({ success: true, dataset: newDs });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});
registerGeneratedDatasetRoute(app, { foundation, store: inMemoryTenderStore, datasets: inMemoryDatasets });
app.get("/api/finetune/jobs", foundation.requireAdmin, (req, res) => {
  const visible = inMemoryJobs.filter((j) => !j.tenantId || req.auth && j.tenantId === req.auth.tenantId);
  res.json({ success: true, jobs: visible });
});
var simulatedJobTimers = /* @__PURE__ */ new Map();
registerSimulatedTrainingRoute(app, { foundation, datasets: inMemoryDatasets, jobs: inMemoryJobs, timers: simulatedJobTimers });
var deployHandler = (req, res) => {
  try {
    const jobId = req.params.jobId || (req.body || {}).jobId;
    const job = inMemoryJobs.find((j) => j.id === jobId && j.tenantId === req.auth.tenantId);
    if (!job) {
      res.status(404).json({ success: false, error: "job_not_found" });
      return;
    }
    res.json({
      success: true,
      simulated: true,
      message: `Simulated deploy of "${job.outputModelName}". No model artifact exists yet, so the active engine was not changed.`,
      engineChanged: false
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};
app.post("/api/finetune/deploy", foundation.requireAdmin, deployHandler);
app.post("/api/finetune/deploy/:jobId", foundation.requireAdmin, deployHandler);
app.post("/api/finetune/compare", foundation.requireAdmin, async (req, res) => {
  try {
    const { prompt } = req.body;
    const testPrompt = prompt || "What are the mandatory returnables and PPPFA formula for Drakenstein Municipality basic services tender?";
    const baseResponse = `The tender will likely require typical procurement documents including registration details, tax documents, and financial offers. Under South African law, general preferential points apply. Detailed criteria are listed in the tender pack.`;
    const fineTunedResponse = JSON.stringify({
      statutoryAudit: "DRAKENSTEIN MUNICIPALITY - CIVIL ENGINEERING (CE 08/2026)",
      mandatedSystem: "90/10 Preference Point System (Tender estimate R58M > R50M statutory threshold under 2022 PPPFA Regulations)",
      cidbRequirement: "Grade 7CE (Civil Engineering) or Grade 6CE PE (Potentially Emerging)",
      mandatoryReturnables: [
        "National Treasury Central Supplier Database (CSD) active MAAA report",
        "SARS Tax Compliance Status PIN (verified compliant)",
        "Valid COIDA Letter of Good Standing (Compensation Commissioner / FEM)",
        "Municipal MBD 4 (Declaration of Interest) & MBD 6.1 (Specific Goals Claim)",
        "Minimum 30% subcontracting agreement to local emerging EME/QSE contractors in Drakenstein"
      ],
      complianceHurdle: "Minimum technical functionality cut-off is 70 points out of 100 before price evaluation."
    }, null, 2);
    res.json({
      success: true,
      illustrative: true,
      note: "Illustrative example outputs for comparison UI - not live model inference.",
      prompt: testPrompt,
      baseModel: "meta-llama/Meta-Llama-3.1-8B-Instruct (Baseline, example output)",
      baseOutput: baseResponse,
      fineTunedModel: "Llama 3.1 8B - SA Procurement LoRA v1 (example output, simulated)",
      fineTunedOutput: fineTunedResponse
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});
app.get("/api/finetune/export-script", foundation.requireAdmin, (req, res) => {
  const pythonScript = `# ==============================================================================
# TenderAgent South Africa - Llama 3.1 8B / Gemma 2 LoRA Fine-Tuning Pipeline
# Optimized for Unsloth / Hugging Face PEFT on NVIDIA GPUs (RTX 3090/4090, A100, H100)
# Legislation: PPPFA 2022, CIDB Act, National Treasury SCM Instructions
# ==============================================================================

import torch
from datasets import load_dataset
from trl import SFTTrainer
from transformers import TrainingArguments, AutoTokenizer, AutoModelForCausalLM
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training

# 1. Configuration
MODEL_ID = "meta-llama/Meta-Llama-3.1-8B-Instruct" # or "google/gemma-2-9b-it"
OUTPUT_DIR = "./tenderagent-lora-sa-procure"
DATASET_PATH = "./sa_procurement_dataset.jsonl"

# 2. QLoRA 4-bit Quantization Config
lora_config = LoraConfig(
    r=16,
    lora_alpha=32,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    lora_dropout=0.05,
    bias="none",
    task_type="CAUSAL_LM"
)

print(f"[*] Initializing model {MODEL_ID} for South African Procurement Fine-Tuning...")
tokenizer = AutoTokenizer.from_pretrained(MODEL_ID)
tokenizer.pad_token = tokenizer.eos_token

# 3. Training Arguments
training_args = TrainingArguments(
    output_dir=OUTPUT_DIR,
    per_device_train_batch_size=2,
    gradient_accumulation_steps=4,
    learning_rate=2e-4,
    lr_scheduler_type="cosine",
    logging_steps=10,
    num_train_epochs=3,
    weight_decay=0.01,
    fp16=not torch.cuda.is_bf16_supported(),
    bf16=torch.cuda.is_bf16_supported(),
    optim="paged_adamw_8bit",
    report_to="none"
)

print("[*] Ready. Run this script in Google Colab, RunPod, or local GPU instance.")
`;
  res.setHeader("Content-Type", "text/x-python");
  res.setHeader("Content-Disposition", 'attachment; filename="train_lora_sa_tenders.py"');
  res.send(pythonScript);
});
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = [path2.resolve(__dirname, "dist"), path2.resolve(__dirname, "..", "dist"), path2.resolve(process.cwd(), "dist")].find((d) => fs2.existsSync(path2.join(d, "index.html"))) || path2.resolve(__dirname, "dist");
    app.use(express2.static(distDir));
    app.get("*", (req, res) => {
      res.sendFile(path2.resolve(distDir, "index.html"));
    });
  }
  if (process.env.OCDS_SYNC !== "off") {
    void refreshFeed();
    setInterval(() => {
      void refreshFeed();
    }, 60 * 60 * 1e3).unref();
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[TenderAgent Server] Listening on http://0.0.0.0:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("[TenderAgent] Fatal server bootstrap error:", err);
  process.exit(1);
});
export {
  PLATFORM_MODELS
};
