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
  const clean2 = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean2) {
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
import { createHash as createHash2, randomBytes as randomBytes4 } from "node:crypto";
function hashRecoveryCode(code) {
  return createHash2("sha256").update(code.trim().toLowerCase()).digest("hex");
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
var CIDB_CLASS = "CE|GB|EB|ME|EP|SQ|SH|SK|SF|SO";
function detectCidbGrade(text) {
  const src = text || "";
  const re = new RegExp(`\\b([1-9])\\s?(${CIDB_CLASS})\\b(\\s*PE)?`, "g");
  for (const m of src.matchAll(re)) {
    const near = src.slice(Math.max(0, m.index - 300), m.index + 300);
    if (/CIDB|contractor\s+grading|construction\s+industry\s+development/i.test(near)) {
      return `${m[1]}${m[2]}${m[3] ? " PE" : ""}`;
    }
  }
  return null;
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

// src/lib/utils/sourceClauses.ts
var PATTERNS = {
  csd: /CSD|CENTRAL SUPPLIER DATABASE|MAAA/i,
  sars: /SARS|TAX COMPLIANCE|TCS PIN|TAX PIN/i,
  bbbee: /B-BBEE|BBBEE|BROAD-BASED BLACK ECONOMIC|SWORN AFFIDAVIT/i,
  coida: /COIDA|COMPENSATION COMMISSIONER|LETTER OF GOOD STANDING/i,
  cidb: /CIDB|CONSTRUCTION INDUSTRY DEVELOPMENT BOARD/i,
  briefing: /COMPULSORY|BRIEFING SESSION|SITE MEETING|CLARIFICATION MEETING/i,
  subcontracting: /30%|SUBCONTRACTING|DESIGNATED GROUP|TARGETED ENTERPRISES/i,
  sbd1: /\bSBD\s*1\b/i,
  sbd4: /\bSBD\s*4\b/i,
  sbd61: /\bSBD\s*6\.1\b/i,
  cipc: /\bCIPC\b/i,
  identity: /identity documents|certified id/i
};
var OBLIGATION = /\b(must|shall|required|requirement|submit|attach|compulsory|mandatory|returnable|proof of|failure to)\b/i;
var MAX_LEN = 320;
var PAGE_MARKER2 = /^\s*--\s*(\d+)\s+of\s+\d+\s*--\s*$/;
function segments(text) {
  const out = [];
  let page2 = /^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/m.test(text) ? 1 : void 0;
  for (const line of text.split("\n")) {
    const m = PAGE_MARKER2.exec(line);
    if (m) {
      page2 = Number(m[1]) + 1;
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;
    for (const s of trimmed.split(/(?<=[.!?])\s+(?=[A-Z(])/)) {
      const t = s.trim();
      if (t) out.push({ text: t, page: page2 });
    }
  }
  return out;
}
function windowAround(text, re) {
  if (text.length <= MAX_LEN) return text;
  const m = re.exec(text);
  const at = m ? m.index : 0;
  let start = Math.max(0, at - MAX_LEN / 2);
  let end = Math.min(text.length, start + MAX_LEN);
  start = Math.max(0, end - MAX_LEN);
  if (start > 0) {
    const sp = text.indexOf(" ", start);
    if (sp !== -1 && sp < at) start = sp + 1;
  }
  if (end < text.length) {
    const sp = text.lastIndexOf(" ", end);
    if (sp > at) end = sp;
  }
  return `${start > 0 ? "... " : ""}${text.slice(start, end)}${end < text.length ? " ..." : ""}`;
}
function findSourceClauses(text, keys) {
  const segs = segments(text || "");
  const result = {};
  for (const key of keys ?? Object.keys(PATTERNS)) {
    const re = PATTERNS[key];
    const hits = segs.filter((s) => re.test(s.text));
    if (!hits.length) continue;
    const best = hits.find((s) => OBLIGATION.test(s.text)) ?? hits[0];
    result[key] = { clause: windowAround(best.text, re), ...best.page ? { page: best.page } : {} };
  }
  return result;
}

// src/lib/services/documentParser.ts
import { PDFParse } from "pdf-parse";
async function extractTextFromPdf(data) {
  try {
    const uint8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    const parser = new PDFParse({ data: uint8 });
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
    const refMatch = cleanText.match(/(?:TENDER|BID|REF|RFP|RFQ|CONTRACT)[\s.:#№\/-]*([A-Z0-9\/\-_.]{3,35})/i) || cleanText.match(/\b([A-Z]{2,6}[\s\/-]?\d{1,5}[\/-]\d{2,4}(?:-[A-Z0-9]+)?)\b/);
    const deptMatch = cleanText.match(/(?:ISSUING AUTHORITY|ORGAN OF STATE|DEPARTMENT|MUNICIPALITY|ENTITY|AGENCY)[:\s]+([^\n\r]{4,80})/i) || cleanText.match(/\b(Small Enterprise Development Agency|SEDA|National Treasury|SANRAL|City of Cape Town|Drakenstein Municipality|Western Cape Government|PRASA|Eskom)\b/i);
    const dateMatch = cleanText.match(/(?:CLOSING DATE|DEADLINE|CLOSES)[:\s]+([0-9]{1,2}[\s\/\-][A-Za-z0-9]+[\s\/\-][0-9]{2,4})/i) || cleanText.match(/([0-9]{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+202[4-9])/i);
    const titleCandidate = cleanText.split("\n").map((line) => line.trim()).filter((line) => line.length > 15 && !line.startsWith("%") && !line.includes("Page ") && !line.includes("www."))[0] || "South African Public Sector RFP Document";
    return {
      success: true,
      text: cleanText,
      pageCount,
      referenceGuess: refMatch ? refMatch[1].trim() : void 0,
      issuingDeptGuess: deptMatch ? (deptMatch[1] || deptMatch[0]).trim() : void 0,
      closingDateGuess: dateMatch ? dateMatch[1].trim() : void 0,
      titleGuess: titleCandidate.slice(0, 120)
    };
  } catch (err) {
    console.error("[DocumentParser] PDF parsing error:", err);
    return {
      success: false,
      text: "",
      pageCount: 0,
      error: err.message || "Failed to extract text from PDF file"
    };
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
  "technicalThreshold": 75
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
  const lines = rawText.split("\n").map((l) => l.trim()).filter(Boolean);
  let title = lines.find((l) => /SUPPLY|PROVISION|MAINTENANCE|REHABILITATION|APPOINTMENT|SERVICES/i.test(l)) || lines[0] || "South African Public Sector RFP";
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
      technicalThreshold: 70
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
      if (parsed.success && parsed.text) {
        workingText = parsed.text;
        finalizeSpan(pdfSpan, "success", { pageCount: parsed.pageCount, extractedChars: workingText.length });
        addTrace(`[PDF Engine] Decoded ${parsed.pageCount} PDF pages (${workingText.length} characters) successfully.`);
        if (parsed.referenceGuess && (!activeRefId || activeRefId.startsWith("RFP-ZA-"))) {
          activeRefId = parsed.referenceGuess;
        }
      } else {
        finalizeSpan(pdfSpan, "failed", { error: parsed.error });
        addTrace(`[PDF Engine] Fallback: using raw text (${parsed.error}).`);
      }
    } catch (e) {
      finalizeSpan(pdfSpan, "failed", { error: e.message });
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
  const complianceSpan = createSpan("South African Regulatory Checklist Evaluation", "compliance.evaluate", "Validating CSD, SARS, B-BBEE, CIDB, COIDA");
  addTrace(`[Compliance Engine] Returnables found in the tender text: CSD (${extractedData.checklist?.csd ? "listed" : "not found in text"}), SARS PIN (${extractedData.checklist?.sars ? "listed" : "not found in text"}), B-BBEE (${extractedData.checklist?.bbbee ? "listed" : "not found in text"}), CIDB (${extractedData.cidbGrading || "not found in text"}). Confirm against the tender's own returnables list.`);
  await new Promise((r) => setTimeout(r, 40));
  finalizeSpan(complianceSpan, "success", {
    csdRequired: extractedData.checklist?.csd ?? false,
    sarsRequired: extractedData.checklist?.sars ?? false,
    bbbeeRequired: extractedData.checklist?.bbbee ?? false,
    cidbGrading: extractedData.cidbGrading || null
  });
  const tenderDoc = {
    title: extractedData.title || "South African Public Sector RFP",
    referenceNumber: extractedData.referenceNumber || referenceId,
    issuingDepartment: extractedData.issuingDepartment || "Organ of State",
    ...extractedData.closingDate && !isNaN(Date.parse(extractedData.closingDate)) ? { closingDate: new Date(extractedData.closingDate) } : {},
    cidbGradingRequired: extractedData.cidbGrading,
    estimatedBudget: extractedData.estimatedBudget || "Not Specified",
    province: extractedData.province || "National / South Africa",
    category: extractedData.category || "ICT & Technology",
    extractedComplianceChecklist: {
      csdRequired: extractedData.checklist?.csd ?? false,
      sarsPinRequired: extractedData.checklist?.sars ?? false,
      bbbeeRequired: extractedData.checklist?.bbbee ?? false,
      coidaRequired: extractedData.checklist?.coida ?? false,
      compulsoryBriefing: extractedData.checklist?.compulsoryBriefing ?? false,
      subcontracting30Percent: extractedData.checklist?.subcontracting30Percent ?? false,
      additionalDocuments: extractedData.checklist?.additionalDocuments || []
    },
    evaluationCriteria: {
      preferencePointsSystem: extractedData.points === "80/20" || extractedData.points === "90/10" ? extractedData.points : "unknown",
      technicalThresholdPercentage: extractedData.technicalThreshold || 70,
      ...extractedData.points === "90/10" ? { priceWeight: 90, specificGoalsWeight: 10 } : extractedData.points === "80/20" ? { priceWeight: 80, specificGoalsWeight: 20 } : {}
    },
    rawTextExcerpt: sanitizedText.slice(0, 2e3),
    // Verbatim passages (from the redacted text) behind each reported requirement.
    sourceClauses: findSourceClauses(sanitizedText),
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

// src/lib/server/ocdsSync.ts
var OCDS_BASE = "https://ocds-api.etenders.gov.za/api/OCDSReleases";
var OCDS_SOURCE_LABEL = "National Treasury eTenders open data (ocds-api.etenders.gov.za)";
var PORTAL_SOURCE_LABEL = "National Treasury eTenders portal (etenders.gov.za)";
var PORTAL_BASE = "https://www.etenders.gov.za";
var OCDS_KEY_PREFIX = "ocds:";
function createFeedStatus() {
  return { source: OCDS_SOURCE_LABEL, lastAttemptAt: null, lastSyncedAt: null, lastError: null, warning: null, openCount: 0 };
}
function clean(text) {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}
function findCidbGrade(text) {
  const m = text.match(/\b([1-9])\s?(CE|GB|ME|EP|SQ|SH|SO|EB)\b/i);
  return m ? `${m[1]}${m[2].toUpperCase()}` : void 0;
}
function mapOcdsRelease(release, now) {
  const tender = release?.tender;
  if (!tender?.id) return null;
  const end = tender.tenderPeriod?.endDate;
  const endMs = end ? Date.parse(end) : NaN;
  if (Number.isNaN(endMs) || endMs <= now.getTime()) return null;
  const description = clean(tender.description);
  const title = clean(tender.title) || description.slice(0, 120) || `Tender ${tender.id}`;
  const amount = Number(tender.value?.amount);
  const docs = Array.isArray(tender.documents) ? tender.documents : [];
  return {
    title,
    referenceNumber: String(tender.id),
    issuingDepartment: clean(tender.procuringEntity?.name) || clean(release.buyer?.name),
    closingDate: new Date(endMs).toISOString(),
    province: "",
    category: clean(tender.mainProcurementCategory),
    estimatedBudget: amount > 0 ? `R ${amount.toLocaleString("en-ZA")}` : "",
    cidbGradingRequired: findCidbGrade(`${title} ${description}`),
    rawTextExcerpt: description,
    sourceUrl: `https://www.etenders.gov.za/Home/opportunities?id=${encodeURIComponent(String(tender.id))}`,
    documents: docs.filter((d) => typeof d?.url === "string" && d.url.startsWith("https://www.etenders.gov.za/")).map((d) => ({ title: clean(d.title), url: d.url })),
    publishedAt: tender.tenderPeriod?.startDate || release.date || null,
    requirementsKnown: false,
    source: OCDS_SOURCE_LABEL
  };
}
var fmt = (d) => d.toISOString().slice(0, 10);
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchOpenTenders(opts = {}) {
  const doFetch = opts.fetchImpl || fetch;
  const now = opts.now || /* @__PURE__ */ new Date();
  const days = opts.days ?? 30;
  const pageSize = opts.pageSize ?? 100;
  const maxPages = opts.maxPages ?? 30;
  const retryDelay = opts.retryDelayMs ?? 1500;
  const from = fmt(new Date(now.getTime() - days * 864e5));
  const to = fmt(new Date(now.getTime() + 864e5));
  const byId = /* @__PURE__ */ new Map();
  let failedPages = 0;
  let okPages = 0;
  let lastStatus = 0;
  for (let page2 = 1; page2 <= maxPages; page2++) {
    const url = `${OCDS_BASE}?PageNumber=${page2}&PageSize=${pageSize}&dateFrom=${from}&dateTo=${to}`;
    let body = null;
    for (let attempt = 1; attempt <= 3 && !body; attempt++) {
      try {
        const res = await doFetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(3e4) });
        lastStatus = res.status;
        if (res.ok) body = await res.json();
      } catch {
      }
      if (!body && attempt < 3) await sleep(retryDelay);
    }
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
    const name = clean(d.fileName) || `${d.supportDocumentID}${ext}`;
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
  const description = clean(row.description);
  const ref = clean(row.tender_No) || String(row.id);
  return {
    title: shortTitle(description) || `Tender ${ref}`,
    referenceNumber: ref,
    issuingDepartment: clean(row.department) || clean(row.organ_of_State),
    closingDate: closing,
    province: clean(row.province),
    category: clean(row.category),
    estimatedBudget: "",
    cidbGradingRequired: findCidbGrade(description),
    rawTextExcerpt: description,
    sourceUrl: `${PORTAL_BASE}/Home/opportunities?id=${encodeURIComponent(String(row.id))}`,
    documents: portalDocuments(row.supportDocument),
    publishedAt: portalDateToIso(row.date_Published),
    requirementsKnown: false,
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
  const byRef = /* @__PURE__ */ new Map();
  let failedPages = 0;
  let okPages = 0;
  let lastStatus = 0;
  let total = Infinity;
  for (let page2 = 0; page2 < maxPages && page2 * length < total; page2++) {
    const url = `${PORTAL_BASE}/Home/PaginatedTenderOpportunities?draw=${page2 + 1}&start=${page2 * length}&length=${length}&status=1&order%5B0%5D%5Bcolumn%5D=2&order%5B0%5D%5Bdir%5D=desc`;
    let body = null;
    for (let attempt = 1; attempt <= 3 && !body; attempt++) {
      try {
        const res = await doFetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(3e4) });
        lastStatus = res.status;
        if (res.ok) body = await res.json();
      } catch {
      }
      if (!body && attempt < 3) await sleep(retryDelay);
    }
    if (!body || !Array.isArray(body.data)) {
      failedPages += 1;
      body = null;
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
      result = await fetchOpenTenders({ ...opts, now });
      sourceLabel = OCDS_SOURCE_LABEL;
    }
    const { records, failedPages } = result;
    status.source = sourceLabel;
    for (const key of Array.from(store.keys())) if (key.startsWith(OCDS_KEY_PREFIX)) store.delete(key);
    for (const r of records) store.set(OCDS_KEY_PREFIX + r.referenceNumber, r);
    status.openCount = records.length;
    status.lastSyncedAt = now.toISOString();
    status.lastError = null;
    status.warning = failedPages > 0 ? `${failedPages} page${failedPages === 1 ? "" : "s"} could not be read; the list may be incomplete.` : null;
  } catch (err) {
    status.lastError = String(err?.message || err).slice(0, 200);
  }
  return status;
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
function parseClosingDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
function cidbGradeDigits(grading) {
  if (!grading) return [];
  const out = [];
  for (const m of grading.matchAll(/([1-9])\s*[A-Z]{2}/g)) out.push(Number(m[1]));
  return out;
}
function cidbQualifies(required, held) {
  const requiredDigits = cidbGradeDigits(required);
  if (requiredDigits.length === 0) return true;
  const heldDigits = cidbGradeDigits(held);
  if (heldDigits.length === 0) return false;
  const bar = Math.max(...requiredDigits);
  return heldDigits.some((d) => d <= bar);
}
function rankTenderAgainstProfile(tender, profile, now) {
  const closing = parseClosingDate(tender.closingDate);
  if (!closing) return null;
  const daysToClose = Math.ceil((closing.getTime() - now.getTime()) / DAY_MS);
  if (daysToClose < 0) return null;
  const requirementsKnown = Boolean(tender.extractedComplianceChecklist);
  const checklist = tender.extractedComplianceChecklist || {};
  const met = [];
  const gaps = [];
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
  const hasSarsPin = Boolean((profile.taxComplianceStatusPin || "").trim()) || Boolean(profile.taxComplianceStatusPinUnavailable);
  check(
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
  if (tender.cidbGradingRequired) {
    applicable += 1;
    if (cidbQualifies(tender.cidbGradingRequired, profile.cidbGrading)) {
      met.push(`CIDB grading ${profile.cidbGrading} meets the required ${tender.cidbGradingRequired}.`);
    } else if ((profile.cidbGrading || "").trim()) {
      gaps.push(`Tender requires CIDB ${tender.cidbGradingRequired}; profile holds ${profile.cidbGrading}.`);
    } else {
      gaps.push(`Tender requires CIDB ${tender.cidbGradingRequired}; profile has no CIDB grading on file.`);
    }
  }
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
    met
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
  const lines = [];
  for (const para of xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    let line = "";
    for (const tok of para[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<\/w:tc>/g)) {
      if (tok[0] === "</w:tc>") line += "	";
      else if (tok[0].startsWith("<w:tab")) line += "	";
      else if (tok[0].startsWith("<w:br")) line += "\n";
      else line += decode(tok[1]);
    }
    lines.push(line.replace(/[ \t]+$/g, ""));
  }
  const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return { ok: true, text };
}

// src/lib/server/ocr.ts
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { PDFParse as PDFParse2 } from "pdf-parse";
var OCR_MAX_PAGES = 30;
var OCR_TIME_BUDGET_MS = 15e4;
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
      const o = await ocrPdf(new Uint8Array(buf));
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
  if (isOle(buf)) return { ok: false, failure: "unsupported", detail: "old Word .doc or Excel .xls (save as .docx)" };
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
function registerTenderFeedRoutes(app2, deps) {
  const { foundation: foundation2, store, refresh } = deps;
  const status = deps.status || createFeedStatus();
  const readDocuments = deps.readDocuments || ((docs) => readTenderDocuments(docs));
  const docHits = /* @__PURE__ */ new Map();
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
  app2.get("/api/scrape", (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
    const province = typeof req.query.province === "string" ? req.query.province : "";
    let records = Array.from(store.values()).filter((t) => !t.tenantId && t.closingDate && Date.parse(t.closingDate) > Date.now());
    if (q) records = records.filter((t) => `${t.title} ${t.issuingDepartment} ${t.referenceNumber} ${t.rawTextExcerpt}`.toLowerCase().includes(q));
    if (province && province !== "All Provinces") records = records.filter((t) => (t.province || "").toLowerCase().includes(province.toLowerCase()));
    records.sort((a, b) => Date.parse(a.closingDate) - Date.parse(b.closingDate));
    const leads = records.map((t) => ({
      id: `ocds-${t.referenceNumber}`,
      title: t.title,
      referenceNumber: t.referenceNumber,
      department: t.issuingDepartment || "",
      closingDate: t.closingDate,
      province: t.province || "",
      category: t.category || "",
      budgetEst: t.estimatedBudget || "",
      link: t.sourceUrl || "",
      snippet: String(t.rawTextExcerpt || "").slice(0, 240),
      source: t.source || status.source,
      csdMandatory: false,
      cidbGrading: t.cidbGradingRequired,
      rawSampleText: t.rawTextExcerpt,
      documents: t.documents || [],
      documentCount: Array.isArray(t.documents) ? t.documents.length : 0
    }));
    res.json({ success: true, leads, count: leads.length, source: leads.length ? status.source : "No tenders loaded yet", status });
  });
  app2.get("/api/tenders", (req, res) => {
    let tenders = Array.from(store.values());
    tenders = req.auth ? tenders.filter((t) => !t.tenantId || t.tenantId === req.auth.tenantId) : tenders.filter((t) => !t.tenantId);
    res.json({ success: true, count: tenders.length, tenders, status });
  });
  app2.get("/api/shortlist", foundation2.requireAuth, async (req, res) => {
    const stored = await foundation2.repos.profiles.get(req.auth.tenantId);
    const profile = stored ? profileForClient(foundation2.config.profileFieldKey, stored.profile) : {};
    const tenders = Array.from(store.values()).filter(
      (t) => !t.tenantId || t.tenantId === req.auth.tenantId
    );
    const docCounts = /* @__PURE__ */ new Map();
    for (const t of tenders) docCounts.set(t.referenceNumber, Array.isArray(t.documents) ? t.documents.length : 0);
    const items = buildMorningShortlist(tenders, profile, /* @__PURE__ */ new Date()).map((i) => ({ ...i, documentCount: docCounts.get(i.referenceNumber) || 0 }));
    res.json({ success: true, count: items.length, items, generatedAt: (/* @__PURE__ */ new Date()).toISOString(), status });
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
var esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function buildDigestEmail(input) {
  const items = input.items.filter((i) => i.daysToClose >= 0).slice(0, DIGEST_MAX_ITEMS);
  if (!items.length) return null;
  const updated = input.feedUpdatedAt ? new Date(input.feedUpdatedAt) : null;
  const updatedText = updated && !Number.isNaN(updated.getTime()) ? `Tender feed last updated ${sast(updated.toISOString())} (SA time).` : "Tender feed last-updated time is not available.";
  const anyUnchecked = items.some((i) => i.verdict === "unchecked");
  const note = "Requirements not read yet: open the tender in TenderAgent and press Analyze to read its document. This list is a first pass from the public feed, so check every requirement against the tender document.";
  const head = `${items.length} open tender${items.length === 1 ? "" : "s"} matched against your saved profile`;
  const rows = items.map((i) => {
    const ref = realReference(i.referenceNumber);
    const meta = [i.issuingDepartment || "Issuer not stated", ref ? `Ref ${ref}` : null].filter(Boolean);
    const gaps = i.verdict === "unchecked" ? [] : i.gaps.slice(0, 2);
    return { title: tidyTitle(i.title), meta, closes: `Closes ${sast(i.closingDate)} (${left(i.daysToClose)})`, v: VERDICT[i.verdict], gaps };
  });
  const text = [head, updatedText, ""];
  rows.forEach((r, n) => {
    text.push(`${n + 1}. ${r.title}`);
    text.push(`   ${r.meta.join(" | ")}`);
    text.push(`   ${r.closes}`);
    text.push(`   ${r.v.label}${r.gaps.length ? ": " + r.gaps.join("; ") : ""}`);
    text.push("");
  });
  if (anyUnchecked) text.push(note, "");
  else text.push("This list is a first pass from the public feed. Check every requirement against the tender document.", "");
  text.push(`Open TenderAgent: ${input.appUrl}`, "", `You get this because you turned on the morning email. Stop it any time: ${input.unsubscribeUrl}`);
  const card = rows.map((r) => `
<tr><td style="padding:14px 0;border-top:1px solid #e7e5df">
  <div style="font-size:16px;font-weight:600;line-height:1.35;color:#14201c">${esc(r.title)}</div>
  <div style="font-size:13px;color:#5f6b66;margin-top:3px">${esc(r.meta.join("  \xB7  "))}</div>
  <div style="font-size:13px;color:#14201c;margin-top:3px">${esc(r.closes)}</div>
  <div style="font-size:13px;font-weight:600;color:${r.v.color};margin-top:3px">${esc(r.v.label)}${r.gaps.length ? `<span style="font-weight:400;color:#5f6b66">: ${esc(r.gaps.join("; "))}</span>` : ""}</div>
</td></tr>`).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#fbfaf7;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border:1px solid #e7e5df;border-radius:10px" cellpadding="0" cellspacing="0"><tr><td style="padding:22px 24px">
  <div style="font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#0f7a4d;font-weight:600">TenderAgent</div>
  <div style="font-size:20px;font-weight:700;color:#14201c;margin-top:4px">Your morning shortlist</div>
  <div style="font-size:14px;color:#5f6b66;margin-top:4px">${esc(head)}.</div>
  <div style="font-size:12px;color:#8a938f;margin-top:2px">${esc(updatedText)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px">${card}</table>
  <div style="margin-top:6px;padding:12px;background:#f5f3ec;border-radius:8px;font-size:13px;line-height:1.5;color:#3b4742">${esc(anyUnchecked ? note : "This list is a first pass from the public feed. Check every requirement against the tender document.")}</div>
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
    const mail = buildDigestEmail({ to: r.email, items: r.items, feedUpdatedAt: opts.feedUpdatedAt, unsubscribeUrl: r.unsubscribeUrl, appUrl: opts.appUrl });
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
var MAX_FEED_AGE_MS = 30 * 60 * 60 * 1e3;
async function runMorningDigest(deps, now = /* @__PURE__ */ new Date()) {
  const { foundation: foundation2, store, status } = deps;
  const repo = foundation2.repos.profiles;
  const key = foundation2.config.profileFieldKey;
  if (!deps.deliveryEnabled) return { ran: false, reason: "delivery_off" };
  if (!key) return { ran: false, reason: "no_unsubscribe_key" };
  if (!repo.listMorningEmailOptIns) return { ran: false, reason: "driver_cannot_list" };
  const synced = status.lastSyncedAt ? new Date(status.lastSyncedAt) : null;
  if (!synced || now.getTime() - synced.getTime() > MAX_FEED_AGE_MS) return { ran: false, reason: "feed_stale" };
  const today = dayKey(now);
  const rows = await repo.listMorningEmailOptIns();
  const tenders = Array.from(store.values());
  const recipients = [];
  for (const row of rows) {
    const me = row.profile.morningEmail;
    if (!me?.optedIn || typeof me.email !== "string" || !me.email || me.lastSentDay === today) continue;
    const profile = profileForClient(key, row.profile);
    const visible = tenders.filter((t) => !t.tenantId || t.tenantId === row.tenantId);
    recipients.push({
      tenantId: row.tenantId,
      email: me.email,
      optedIn: true,
      items: buildMorningShortlist(visible, profile, now),
      unsubscribeUrl: `${deps.appUrl}/api/unsubscribe?t=${makeUnsubscribeToken(key, row.tenantId)}`
    });
  }
  const run = await sendDigests({ recipients, sender: deps.sender, feedUpdatedAt: status.lastSyncedAt, appUrl: deps.appUrl, allowlist: deps.allowlist });
  for (const r of recipients.filter((r2) => run.sent.includes(r2.email))) {
    const cur = await repo.get(r.tenantId);
    if (!cur || !cur.profile.morningEmail?.optedIn) continue;
    await repo.put({ tenantId: r.tenantId, profile: { ...cur.profile, morningEmail: { ...cur.profile.morningEmail, lastSentDay: today } }, updatedAt: cur.updatedAt });
  }
  return { ran: true, sent: run.sent.length, skipped: run.skipped.length };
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
    res.json({ success: true, optedIn: me?.optedIn === true, email: me?.optedIn ? me.email : null, deliveryAvailable: deps.deliveryEnabled && !!key() });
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
  }
  async send(message) {
    try {
      const res = await this.fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, text: message.text, ...message.html ? { html: message.html } : {}, ...message.headers ? { headers: message.headers } : {} }),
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
      const tenders = Array.from(store.values()).filter((t) => !t.tenantId || t.tenantId === req.auth.tenantId);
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
  const clone = (v) => structuredClone(v);
  const repos = {
    deletionLedger: {
      async list() {
        return [...deletionLedger.values()].map((e) => ({ ...e }));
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
          return { userId: u.id, tenantId: u.tenantId, email: u.email, companyName: tenants.get(u.tenantId)?.companyName || "", status: e?.planId === "test_cohort" && (!pilotOpen(pilotCampaign, /* @__PURE__ */ new Date()) || !e.currentPeriodEnd || e.currentPeriodEnd <= /* @__PURE__ */ new Date()) ? "cancelled" : e?.status || "none", planId: e?.planId || null, analyses: usage.get(`${u.tenantId}:beta_pilot_v1`)?.analyses || 0, lookups: usage.get(`${u.tenantId}:beta_pilot_v1`)?.serpapiLookups || 0, hasSavedProfile: profiles.has(u.tenantId), issuedAt: i?.issuedAt || null, redeemedAt: i?.redeemedAt || null };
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
import { randomBytes as randomBytes5, createHash as createHash3 } from "node:crypto";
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

// src/lib/server/auth.ts
var SESSION_COOKIE = "ta_session";
var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function hashToken(token) {
  return createHash3("sha256").update(token).digest("hex");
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
    }
  };
}
function isSecureRequest(req, config) {
  return config.cookieSecure || req.secure || req.headers["x-forwarded-proto"] === "https";
}
function createAuthRouter(repos, config) {
  const router = Router();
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
        createdAt: now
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
      if (isAdmin && mfa?.enabled) {
        const pending = await createSession(repos, config, user, { pendingMfa: true, ttlMs: 10 * 60 * 1e3 });
        setSessionCookie(res, pending.token, 10 * 60 * 1e3, isSecureRequest(req, config));
        res.json({ success: true, mfaRequired: true });
        return;
      }
      const { token } = await createSession(repos, config, user);
      setSessionCookie(res, token, config.sessionTtlHours * 60 * 60 * 1e3, isSecureRequest(req, config));
      res.json({ success: true, tenantId: user.tenantId, email: user.email, userId: user.id, isAdmin, mfaSetupRequired: isAdmin && !mfa?.enabled });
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
      if (!result.ok) {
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
      res.json({ success: true, via: result.via, recoveryCodesLeft: result.recoveryCodesLeft, userId: session.userId, tenantId: session.tenantId, email: user?.email, isAdmin: config.adminUserIds.includes(session.userId) });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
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
    const usage = await repos.usage.get(tenantId, currentPeriodKey(now));
    if (usage.analyses >= FREEMIUM_INCLUDED_ANALYSES) return { allowed: false, reason: "freemium_limit_reached", status };
    const claim2 = await repos.usage.tryConsume(tenantId, currentPeriodKey(now), "analyses", FREEMIUM_INCLUDED_ANALYSES);
    if (!claim2.allowed) return { allowed: false, reason: "no_subscription", status };
    return { allowed: true, status, periodKey: currentPeriodKey(now) };
  }
  if (status === "cancelled" || status === "past_due") {
    return { allowed: false, reason: "subscription_inactive", status };
  }
  const plan = getPlan(ent?.planId, config.plans);
  if (!plan) return { allowed: false, reason: "unknown_plan", status };
  const limit = ent?.planId === "test_cohort" ? action === "analysis" ? 20 : 0 : action === "analysis" ? plan.includedAnalyses : plan.includedSerpapiLookups;
  const field = action === "analysis" ? "analyses" : "serpapiLookups";
  const claim = await repos.usage.tryConsume(tenantId, usagePeriodKey(ent, now), field, limit);
  if (!claim.allowed) return { allowed: false, reason: "plan_limit_reached", status };
  return { allowed: true, status, periodKey: usagePeriodKey(ent, now) };
}
function usagePeriodKey(ent, now = /* @__PURE__ */ new Date()) {
  return ent?.planId === "test_cohort" ? "beta_pilot_v1" : currentPeriodKey(now);
}
function currentPeriodKey(now = /* @__PURE__ */ new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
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
function evaluateReadiness(app2) {
  if (app2.requirements.length === 0) {
    return {
      ready: false,
      blockers: [{ requirementId: "", label: "No requirements recorded for this tender yet", reason: "no_requirements" }],
      resolvedCount: 0,
      totalCount: 0
    };
  }
  const blockers = app2.requirements.filter((r) => !RESOLVED.includes(r.status)).map((r) => ({ requirementId: r.id, label: r.label, reason: r.status }));
  const resolvedCount = app2.requirements.length - blockers.length;
  return { ready: blockers.length === 0, blockers, resolvedCount, totalCount: app2.requirements.length };
}
function seedRequirementsForTender(input) {
  const text = input.rawText || "";
  const cidbMentioned = /\bCIDB\b|\b[1-9](CE|GB|EB|EP|ME|SF|SQ|SW|SB|SC|SD|SE|SH|SI|SJ|SK|SL|SM|SN|SO)\b/i.test(text);
  const csdMentioned = /\bCSD\b|central supplier database|\bMAAA\d+/i.test(text);
  const sarsMentioned = /\bSARS\b|\bTCS\b|tax compliance status|tax pin/i.test(text);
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
  return reqs;
}

// src/lib/server/foundation.ts
import { randomBytes as randomBytes6, createHash as createHash4 } from "node:crypto";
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
  const authRouter = createAuthRouter(repos, config);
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
      await repos.pilot.issue({ userId, tenantId, campaignId: campaign2.id, codeHash: createHash4("sha256").update(code).digest("hex"), issuedBy: req.auth.userId, issuedAt: (/* @__PURE__ */ new Date()).toISOString(), redeemedAt: null });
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
        freemium: onFreemium ? { includedAnalyses: FREEMIUM_INCLUDED_ANALYSES, resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString() } : null,
        usage,
        // Own plan's usage allowances only. No plan catalog or pricing here.
        allowances: plan ? { includedAnalyses: ent?.planId === "test_cohort" ? 20 : plan.includedAnalyses, includedSerpapiLookups: ent?.planId === "test_cohort" ? 0 : plan.includedSerpapiLookups } : null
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
        const ent = await repos.pilot.redeem(key, createHash4("sha256").update(code).digest("hex"), now);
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
    if (!c || !repos.beta || now < new Date(c.startsAt) || now >= new Date(c.endsAt) || typeof code !== "string" || code.length < 24 || code.length > 256 || !c.invites.some((i) => i.userId === key && i.codeHash === createHash4("sha256").update(code).digest("hex"))) {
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
    const now = /* @__PURE__ */ new Date();
    const app2 = {
      id: randomBytes6(12).toString("hex"),
      tenantId: req.auth.tenantId,
      tenderRef: tenderRef.trim(),
      title: title.trim(),
      state: "draft",
      // Compulsory-requirement starters: only officially verified rules, each
      // with its source; uncertain applicability stays needs_review.
      requirements: seedRequirementsForTender({ tenderRef: tenderRef.trim(), rawText: typeof rawText === "string" ? rawText.slice(0, 2e5) : void 0 }),
      createdAt: now,
      updatedAt: now
    };
    await repos.applications.create(app2);
    res.json({ success: true, application: app2, readiness: evaluateReadiness(app2) });
  });
  applicationsRouter.get("/", async (req, res) => {
    const apps = await repos.applications.listByTenant(req.auth.tenantId);
    res.json({ success: true, applications: apps });
  });
  applicationsRouter.get("/:id", async (req, res) => {
    const app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    res.json({ success: true, application: app2, readiness: evaluateReadiness(app2) });
  });
  applicationsRouter.delete("/:id", async (req, res) => {
    const app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    await repos.applications.delete(req.auth.tenantId, req.params.id);
    res.json({ success: true, message: "Bid draft deleted." });
  });
  applicationsRouter.post("/:id/requirements", async (req, res) => {
    const app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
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
    const app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    const requirement = app2.requirements.find((r) => r.id === req.params.reqId);
    if (!requirement) {
      res.status(404).json({ success: false, error: "requirement_not_found" });
      return;
    }
    const { evidenceNote } = req.body || {};
    requirement.status = "satisfied";
    requirement.evidenceNote = typeof evidenceNote === "string" ? evidenceNote.slice(0, 500) : void 0;
    delete requirement.notApplicableReason;
    applyReadyInvariant(app2);
    app2.updatedAt = /* @__PURE__ */ new Date();
    await repos.applications.put(app2);
    res.json({ success: true, application: app2, readiness: evaluateReadiness(app2) });
  });
  applicationsRouter.post("/:id/requirements/:reqId/not-applicable", async (req, res) => {
    const app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
    const requirement = app2.requirements.find((r) => r.id === req.params.reqId);
    if (!requirement) {
      res.status(404).json({ success: false, error: "requirement_not_found" });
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
    const app2 = await repos.applications.getById(req.auth.tenantId, req.params.id);
    if (!app2) {
      res.status(404).json({ success: false, error: "not_found" });
      return;
    }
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
  createdAt: Date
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
  serpapiLookups: Number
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
          await m.User.create({ _id: u.id, tenantId: u.tenantId, email: u.email.toLowerCase(), passwordHash: u.passwordHash, createdAt: u.createdAt });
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
      const rows = (await pool.query(`SELECT u.id,u.tenant_id,u.email,t.company_name,e.status,e.plan_id,e.current_period_end,i.issued_at,i.redeemed_at,COALESCE(usage.analyses,0) AS analyses,COALESCE(usage.serpapi_lookups,0) AS lookups,CASE WHEN p.tenant_id IS NULL THEN false ELSE true END AS has_profile
        FROM foundation_users u JOIN foundation_tenants t ON t.id=u.tenant_id
        LEFT JOIN foundation_entitlements e ON e.tenant_id=u.tenant_id
        LEFT JOIN foundation_beta_invites i ON i.user_id=u.id
        LEFT JOIN foundation_profiles p ON p.tenant_id=u.tenant_id
        LEFT JOIN foundation_usage_counters usage ON usage.tenant_id=u.tenant_id AND usage.period_key='beta_pilot_v1'
        WHERE u.email ILIKE $1 OR t.company_name ILIKE $1 ORDER BY u.created_at DESC,u.id LIMIT 50`, [`%${query}%`])).rows;
      return rows.map((r) => ({ userId: r.id, tenantId: r.tenant_id, email: r.email, companyName: r.company_name, status: r.plan_id === "test_cohort" && (!r.current_period_end || new Date(r.current_period_end) <= /* @__PURE__ */ new Date()) ? "cancelled" : r.status || "none", planId: r.plan_id || null, analyses: Number(r.analyses), lookups: Number(r.lookups), hasSavedProfile: r.has_profile, issuedAt: r.issued_at ? new Date(r.issued_at).toISOString() : null, redeemedAt: r.redeemed_at ? new Date(r.redeemed_at).toISOString() : null }));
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
  PRIMARY KEY (tenant_id, period_key)
);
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
  for (const table of ["users", "sessions", "entitlements", "billing_events", "usage_counters", "profiles", "applications", "mfa"]) {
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
    serpapiLookups: Number(row.serpapi_lookups)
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
            "INSERT INTO foundation_users (id, tenant_id, email, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)",
            [u.id, u.tenantId, u.email.toLowerCase(), u.passwordHash, u.createdAt]
          );
        } catch (err) {
          if (err?.code === "23505") throw new Error("email_already_registered");
          throw err;
        }
      },
      async getByEmail(email) {
        const { rows } = await pool.query("SELECT * FROM foundation_users WHERE email = $1", [email.toLowerCase()]);
        const r = rows[0];
        return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, passwordHash: r.password_hash, createdAt: asDate(r.created_at) } : null;
      },
      async getById(id) {
        const { rows } = await pool.query("SELECT * FROM foundation_users WHERE id = $1", [id]);
        const r = rows[0];
        return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, passwordHash: r.password_hash, createdAt: asDate(r.created_at) } : null;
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

// src/lib/server/repos/index.ts
async function createStoreRepos(config) {
  if (config.store === "postgres") {
    const pool = await connectPostgres(config.postgresUri, config.accountDeletionEnabled);
    try {
      if (fieldEncryptionEnabled(config.profileFieldKey)) {
        const counts = await migrateProfilePins(pool, config.profileFieldKey);
        console.log("[Profile PIN migration]", counts);
      }
      return createPostgresRepos(pool, config.accountDeletionEnabled);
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

// server.ts
dotenv.config();
var foundationConfig = loadConfig();
assertSafeConfig(foundationConfig);
var foundation = createFoundation({
  config: foundationConfig,
  repos: await createStoreRepos(foundationConfig),
  eraseEphemeral: (tenantId) => eraseTenantEphemeral(tenantId, {
    tenders: inMemoryTenderStore,
    datasets: inMemoryDatasets,
    jobs: inMemoryJobs,
    timers: simulatedJobTimers
  })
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
var feedStatus = createFeedStatus();
var refreshFeed = () => refreshOcdsFeed(inMemoryTenderStore, feedStatus, { days: 60 });
registerTenderFeedRoutes(app, { foundation, store: inMemoryTenderStore, status: feedStatus, refresh: refreshFeed });
var morningSender = new LogEmailSender();
try {
  morningSender = createEmailSender({ provider: process.env.EMAIL_PROVIDER, apiKey: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM });
} catch (err) {
  console.error(`[morning-email] ${err.message} Using the log sender (nothing is sent).`);
}
var morningDeps = {
  foundation,
  store: inMemoryTenderStore,
  status: feedStatus,
  sender: morningSender,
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
    const ref = referenceId || `RFP-ZA-${Date.now().toString().slice(-5)}`;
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
    res.json({
      success: true,
      tender: result.record,
      traceLogs: result.traceLogs,
      spans: result.spans,
      skeleton: result.skeleton,
      usedModel: result.usedModel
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
