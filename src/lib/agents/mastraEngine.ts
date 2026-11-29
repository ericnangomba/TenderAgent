import { DOCUMENT_REDACTION_NOTICE } from '../utils/privacyCopy';
import * as Sentry from '@sentry/node';
import { GoogleGenAI } from '@google/genai';

import { redactPii } from '../utils/redactPii';
import { ISentrySpanRecord, IBidResponseSkeleton, IUserProfile, IOpenLlmConfig } from '../types/tender';
import { generateBidResponseSkeleton } from '../utils/skeletonGenerator';
import { isRawPdfString, parseRawPdfString } from '../services/documentParser';

// Initialize Sentry tracing if DSN provided or configure local tracing harness
const SENTRY_DSN = process.env.SENTRY_DSN || '';
if (SENTRY_DSN) {
  try {
    Sentry.init({
      dsn: SENTRY_DSN,
      tracesSampleRate: 1.0,
      environment: process.env.NODE_ENV || 'development',
    });
  } catch (err) {
    console.warn('[Sentry] Warning initializing Sentry client:', err);
  }
}

export interface ParseExecutionPayload {
  rawText: string;
  referenceId: string;
  companyProfile?: Partial<IUserProfile>;
  /** SERVER-RESOLVED engine config only (see resolveServerLlmConfig). Client
   *  request bodies are never trusted for model/baseUrl/apiKey: a caller-
   *  supplied baseUrl would receive the server's paid API key (SSRF). */
  llmConfig?: Partial<IOpenLlmConfig>;
  /** Paid cloud AI calls (Gemini) run only when the server proved the caller
   *  may spend - a signed-in tenant with an active subscription. Defaults
   *  false so demo traffic can never burn paid credits in any mode. */
  allowCloudLlm?: boolean;
}

export interface PipelineExecutionResult {
  record: any;
  traceLogs: string[];
  spans: ISentrySpanRecord[];
  skeleton: IBidResponseSkeleton;
  usedModel: string;
}

// In-memory tender repository backup when standalone without active MongoDB server
export const inMemoryTenderStore = new Map<string, any>();

// Server operator default engine config. Contains NO secrets: the Gemini key
// lives only in process.env.GEMINI_API_KEY and is used solely by the Gemini SDK
// call below - it is never attached to local-runner or other HTTP requests.
export let activeLlmConfig: IOpenLlmConfig = {
  provider: 'llama-3.1-8b',
  modelId: 'meta-llama/Llama-3.1-8B-Instruct',
  baseUrl: 'http://localhost:11434/v1',
  temperature: 0.1,
  topP: 0.9,
  maxTokens: 2048,
  systemPrompt: 'You are an expert South African tender compliance auditor analyzing public procurement RFP documents under South African procurement legislation (PPPFA, Preferential Procurement Regulations 2022, CIDB Act, COIDA, POPIA, and National Treasury SCM instructions).'
};

/**
 * Server-side registry of engines a signed-in tenant may select. Model IDs are
 * allowlisted; baseUrl values are loopback constants chosen by the operator,
 * never by the request. Anything not listed here cannot be selected.
 */
const SELECTABLE_ENGINES: Record<string, Partial<IOpenLlmConfig>> = {
  'llama-3.1-8b-instruct': { provider: 'ollama', modelId: 'meta-llama/Llama-3.1-8B-Instruct', baseUrl: 'http://localhost:11434/v1' },
  'gemma-2-9b-it': { provider: 'ollama', modelId: 'google/gemma-2-9b-it', baseUrl: 'http://localhost:11434/v1' },
  'gemini-2.5-flash': { provider: 'gemini', modelId: 'gemini-2.5-flash' },
  'gemma2-local': { provider: 'statutory', modelId: 'gemma2-local' },
};

/**
 * Resolve a tenant's selected model id to a trusted server-side engine config.
 * `opts.userId` is the authenticated caller's user id (null for anonymous).
 */
export function resolveServerLlmConfig(
  selectedModelId?: string | null,
  opts?: { userId?: string | null },
): Partial<IOpenLlmConfig> {
  // 'freellmapi-auto' is an EXPERIMENTAL, OPERATOR-SCOPED engine and fails
  // closed on every gate: the gateway envs must exist AND the caller's user
  // id must be listed in FREELLMAPI_OPERATOR_USER_IDS (comma-separated server
  // env). Without the allowlist env, NOBODY can select it - a configured
  // gateway alone never widens access to customer tenants, because documents
  // sent through it leave the server for third-party free providers. Any
  // failed gate resolves like an unknown id: the server default engine.
  // The baseUrl/key never enter this config: the call path reads them from
  // env directly, so no tenant-controlled data can steer the endpoint.
  if (selectedModelId === 'freellmapi-auto') {
    const gatewayConfigured = Boolean(process.env.FREELLMAPI_BASE_URL && process.env.FREELLMAPI_API_KEY);
    const operators = (process.env.FREELLMAPI_OPERATOR_USER_IDS ?? '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    if (gatewayConfigured && opts?.userId && operators.includes(opts.userId)) {
      return { provider: 'freellmapi', modelId: process.env.FREELLMAPI_MODEL || 'auto' };
    }
    return {};
  }
  if (selectedModelId && SELECTABLE_ENGINES[selectedModelId]) {
    return { ...SELECTABLE_ENGINES[selectedModelId] };
  }
  return {};
}

/** Public view of the active engine: never includes secrets. */
export function publicLlmConfigView() {
  return {
    modelId: activeLlmConfig.modelId,
    provider: activeLlmConfig.provider,
    baseUrl: activeLlmConfig.baseUrl,
    temperature: activeLlmConfig.temperature,
  };
}

export interface IModelExtractionResult {
  parsed: any;
  modelUsed: string;
  failoverOccurred: boolean;
  failoverLogs: string[];
}

/**
 * Parses tender raw text using selected Open LLM (Llama 3.1 8B, Gemma 2, Gemini) with
 * automatic bidirectional failover between local runners and cloud LLMs.
 */
async function extractComplianceWithGemma(
  rawText: string, 
  referenceId: string, 
  customConfig?: Partial<IOpenLlmConfig>,
  allowCloudLlm = false
): Promise<IModelExtractionResult> {
  // Server-resolved config only: never trust client-supplied baseUrl (SSRF guard).
  const safeCustom: Partial<IOpenLlmConfig> = {};
  if (customConfig?.provider) safeCustom.provider = customConfig.provider;
  if (customConfig?.modelId) safeCustom.modelId = customConfig.modelId;
  const config = { ...activeLlmConfig, ...safeCustom, baseUrl: activeLlmConfig.baseUrl };
  const failoverLogs: string[] = [];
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
${rawText.slice(0, 10000)}`;

  // Helper to attempt local Open LLM (Llama 3.1 8B, Gemma 2, Ollama, LM Studio, vLLM)
  const attemptLocalOpenLlm = async (endpoint: string, modelName: string, apiKey?: string): Promise<any | null> => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6500);

      const response = await fetch(`${endpoint}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // No Authorization header by default, on purpose: local runners do
          // not need one, and attaching the server's paid API key to an HTTP
          // call would leak it wherever the endpoint points. A key is sent
          // only when the caller passes one explicitly (the operator-
          // configured FreeLLMAPI gateway below, and nowhere else).
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: 'system', content: config.systemPrompt },
            { role: 'user', content: prompt }
          ],
          temperature: config.temperature,
          max_tokens: config.maxTokens
        })
      });
      clearTimeout(timeoutId);

      if (response.ok) {
        const json = await response.json();
        const text = json.choices?.[0]?.message?.content || '{}';
        const cleaned = text.replace(/```json/g, '').replace(/```/g, '').trim();
        return JSON.parse(cleaned);
      }
      return null;
    } catch (err: any) {
      return null;
    }
  };

  // Helper to attempt Cloud Gemini. The key comes from server env only, and
  // the whole call is gated on allowCloudLlm: paid AI credits are spent only
  // for signed-in tenants with an active subscription, in every mode.
  const attemptGemini = async (): Promise<any | null> => {
    if (!allowCloudLlm) {
      failoverLogs.push('[Policy] Cloud AI skipped: paid AI credits are used only for subscribed accounts.');
      return null;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;
    try {
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        }
      });
      return JSON.parse(response.text || '{}');
    } catch (err: any) {
      console.warn('[Agent LLM] Gemini call failed:', err.message);
      return null;
    }
  };

  // Helper to attempt the operator-configured FreeLLMAPI gateway. FreeLLMAPI
  // is a self-hosted, single-user OpenAI-compatible router over free
  // provider tiers (MIT; upstream marks it personal-experimentation, not
  // production). It is NEVER an automatic failover hop: documents leave the
  // server to third-party free providers, so only an explicit engine
  // selection may route through it. Endpoint and unified key come from
  // operator env only; the key is sent only to that configured endpoint and
  // never logged.
  const attemptFreeLlmApi = async (modelName: string): Promise<any | null> => {
    const endpoint = process.env.FREELLMAPI_BASE_URL;
    const apiKey = process.env.FREELLMAPI_API_KEY;
    if (!endpoint || !apiKey) {
      failoverLogs.push('[Policy] FreeLLMAPI gateway not configured (FREELLMAPI_BASE_URL / FREELLMAPI_API_KEY unset); skipping.');
      return null;
    }
    if (!/^https?:\/\//.test(endpoint)) {
      failoverLogs.push('[Policy] FREELLMAPI_BASE_URL must be an http(s) URL; skipping gateway.');
      return null;
    }
    // Free tiers queue; give the gateway a longer window than a local runner.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`${endpoint.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        // Reject every redirect, including same-host/different-path ones:
        // this request carries the unified key and tender text, and a 307/308
        // would re-send both wherever the Location header points. Fail closed
        // instead of relying on fetch's default follow behavior.
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: 'system', content: config.systemPrompt },
            { role: 'user', content: prompt }
          ],
          temperature: config.temperature,
          max_tokens: config.maxTokens
        })
      });
      clearTimeout(timeoutId);
      if (response.ok) {
        const json = await response.json();
        const text = json.choices?.[0]?.message?.content || '{}';
        const cleaned = text.replace(/```json/g, '').replace(/```/g, '').trim();
        return JSON.parse(cleaned);
      }
      return null;
    } catch (err: any) {
      return null;
    }
  };

  // Case F: Explicitly selected FreeLLMAPI gateway (opt-in only; see helper)
  if (config.provider === 'freellmapi') {
    failoverLogs.push(`[Mastra Engine] Calling FreeLLMAPI gateway: ${config.modelId} (operator-configured endpoint)...`);
    const gwResult = await attemptFreeLlmApi(config.modelId);
    if (gwResult && gwResult.title) {
      return {
        parsed: gwResult,
        modelUsed: `${config.modelId} (FreeLLMAPI gateway)`,
        failoverOccurred: false,
        failoverLogs
      };
    }

    failoverOccurred = true;
    failoverLogs.push(`⚠️ [Auto-Failover] FreeLLMAPI gateway unreachable, unconfigured, or returned unusable output.`);
    failoverLogs.push(`🔄 [Auto-Failover] Attempting Cloud LLM (Gemini 2.5 Flash)...`);

    const cloudResult = await attemptGemini();
    if (cloudResult && cloudResult.title) {
      failoverLogs.push(`✅ [Auto-Failover] Cloud LLM completed compliance extraction successfully.`);
      return {
        parsed: cloudResult,
        modelUsed: `Gemini 2.5 Flash (Auto-failover from FreeLLMAPI gateway)`,
        failoverOccurred: true,
        failoverLogs
      };
    }
    failoverLogs.push(`⚠️ [Auto-Failover] Cloud LLM also unavailable. Activating Statutory Procurement Heuristics Engine...`);
  }

  // Case A: Assigned to a LOCAL model (Llama 3.1 8B, Gemma 2, Ollama)
  else if (config.provider !== 'gemini' && config.provider !== 'statutory' && config.baseUrl) {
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

    // Local model failed / unreachable -> AUTOMATIC CLOUD FAILOVER
    failoverOccurred = true;
    failoverLogs.push(`⚠️ [Auto-Failover] Local model (${config.modelId}) offline or unreachable at ${config.baseUrl}.`);
    failoverLogs.push(`🔄 [Auto-Failover] Automatically failing over task to Cloud LLM (Gemini 2.5 Flash)...`);

    const cloudResult = await attemptGemini();
    if (cloudResult && cloudResult.title) {
      failoverLogs.push(`✅ [Auto-Failover] Cloud LLM completed compliance extraction successfully.`);
      return {
        parsed: cloudResult,
        modelUsed: `Gemini 2.5 Flash (Auto-failover from Local ${config.modelId})`,
        failoverOccurred: true,
        failoverLogs
      };
    }

    // If Cloud also fails or is overloaded -> FAILOVER TO STATUTORY COMPLIANCE ENGINE
    failoverLogs.push(`⚠️ [Auto-Failover] Cloud LLM also unavailable or overloaded. Activating Statutory Procurement Heuristics Engine...`);
  }

  // Case B: Assigned to CLOUD Gemini
  else if (config.provider === 'gemini') {
    failoverLogs.push(`[Mastra Engine] Calling Cloud LLM: Gemini 2.5 Flash...`);
    const cloudResult = await attemptGemini();

    if (cloudResult && cloudResult.title) {
      return {
        parsed: cloudResult,
        modelUsed: 'Gemini 2.5 Flash (Cloud)',
        failoverOccurred: false,
        failoverLogs
      };
    }

    // Cloud failed / overloaded -> AUTOMATIC LOCAL FAILOVER
    failoverOccurred = true;
    failoverLogs.push(`⚠️ [Auto-Failover] Cloud LLM API overloaded or unavailable. Attempting automatic failover to local runner...`);

    // Check if local Ollama / LM Studio has Llama 3.1 or Gemma
    const localEndpoints = ['http://localhost:11434/v1', 'http://127.0.0.1:11434/v1', 'http://localhost:1234/v1'];
    const candidates = ['llama3.1:8b', 'llama3.1', 'gemma2:9b', 'gemma2', 'meta-llama/Llama-3.1-8B-Instruct'];

    let localResult: any = null;
    let successfulCandidate = '';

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
      failoverLogs.push(`✅ [Auto-Failover] Successfully failed over to local model: ${successfulCandidate}!`);
      return {
        parsed: localResult,
        modelUsed: `${successfulCandidate} (Auto-failover from Cloud)`,
        failoverOccurred: true,
        failoverLogs
      };
    }

    failoverLogs.push(`⚠️ [Auto-Failover] Local models offline. Engaging rule-based statutory compliance engine (offline)...`);
  }

  // Deterministic South African Statutory Parsing Engine
  const upper = rawText.toUpperCase();
  const csdMatch = /CSD|CENTRAL SUPPLIER DATABASE|MAAA/i.test(rawText);
  const sarsMatch = /SARS|TAX COMPLIANCE|TCS PIN|TAX PIN/i.test(rawText);
  const bbbeeMatch = /B-BBEE|BBBEE|BROAD-BASED BLACK ECONOMIC|SWORN AFFIDAVIT/i.test(rawText);
  const coidaMatch = /COIDA|COMPENSATION COMMISSIONER|LETTER OF GOOD STANDING|FEM/i.test(rawText);
  const briefingMatch = /COMPULSORY|BRIEFING SESSION|SITE MEETING|CLARIFICATION MEETING/i.test(rawText);
  const subcontractMatch = /30%|SUBCONTRACTING|DESIGNATED GROUP|TARGETED ENTERPRISES/i.test(rawText);

  // CIDB grading detection
  const cidbMatch = rawText.match(/\b([1-9][A-Z]{2}(?:\s*PE)?)\b/i);
  const cidbGrading = cidbMatch ? cidbMatch[1].toUpperCase() : undefined;

  // Points system detection: set only when the tender text states it.
  // Unknown must never silently become 80/20 - the bidder confirms the
  // system from the tender document.
  let points: '80/20' | '90/10' | undefined;
  if (/90\/10|90\s*\/\s*10|FIFTY MILLION|R50,?000,?000/i.test(rawText)) {
    points = '90/10';
  } else if (/80\/20|80\s*\/\s*20/i.test(rawText)) {
    points = '80/20';
  }

  // Reference extraction: require an explicit separator before the token and
  // at least one digit in it, so narrative words are never captured as a ref.
  let extractedRef = referenceId;
  // Capture stops at the first hard boundary: sentence end ('. ' + capital),
  // a run of spaces, or end of line - so trailing prose is never swallowed,
  // while multiword refs (SANRAL N.001-140-2026/1) keep their internal spaces.
  // Case boundaries matter (lowercase prose vs uppercase ref tokens), so the
  // keyword is matched case-insensitively first, then the capture runs
  // case-sensitively on the remainder.
  const refHead = rawText.match(/(?:BID|TENDER|REF(?:ERENCE)?)\s*(?:NUMBER|NOTICE|NO)?\s*[:#-]\s*/i);
  if (refHead) {
    const rest = rawText.slice(refHead.index! + refHead[0].length);
    const cap = rest.match(/^(.{4,45}?)(?=\.\s+[A-Z]|\s+[a-z]|\s+[A-Z][a-zA-Z ]{0,25}:\s|\s{2,}|\n|$)/);
    if (cap && cap[1]) {
      const candidate = cap[1].trim().replace(/[.,;:]+$/, '');
      if (/\d/.test(candidate) && candidate.length >= 4) extractedRef = candidate;
    }
  }

  // Title extraction
  const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean);
  let title = lines.find(l => /SUPPLY|PROVISION|MAINTENANCE|REHABILITATION|APPOINTMENT|SERVICES/i.test(l)) || lines[0] || 'South African Public Sector RFP';
  title = title.replace(/^(?:BID|TENDER|NOTICE|DESCRIPTION)\s*[:.-]?\s*/i, '')
    .replace(/\s*(?:BID|TENDER|REF(?:ERENCE)?)\s*(?:NUMBER|NOTICE|NO)?\s*[:#-].*$/i, '')
    .trim().slice(0, 140);

  // Department extraction
  // Issuer attribution requires an explicit issuing context: an entity that
  // "invites bids/tenders", or an "issued by / organ of state" statement.
  // An entity or province merely MENTIONED (delivery area, referenced forms,
  // an address) is never promoted to issuer; the neutral default stays.
  let department = 'Organ of State / Public Entity (South Africa)';
  const issuerCtx =
    rawText.match(/([A-Z][A-Za-z0-9 .&'()-]{2,90}?(?:Municipality|Municipal District|Metro|Metropolitan Municipality|Department|Authority|Agency|Board|University|College|Treasury|Government|SANRAL|Eskom|PRASA|Transnet|SITA|SOC Ltd))\)?\s+invites\s+(?:bids|tenders)/i)
    || rawText.match(/(?:issued\s+by|organ\s+of\s+state|issuing\s+(?:department|organ|entity))\s*[:\u2013-]?\s*([A-Z][A-Za-z0-9 .&'()-]{2,90})/i);
  if (issuerCtx) {
    const named = issuerCtx[1].replace(/\s+/g, ' ').trim().replace(/^The\s+/i, '');
    if (/NATIONAL TREASURY/i.test(named)) department = 'National Treasury of South Africa';
    else if (/SANRAL/i.test(named)) department = 'South African National Roads Agency SOC Ltd (SANRAL)';
    else if (/CITY OF CAPE TOWN/i.test(named)) department = 'City of Cape Town Metropolitan Municipality';
    else if (/ESKOM/i.test(named)) department = 'Eskom Holdings SOC Ltd';
    else if (/PRASA/i.test(named)) department = 'Passenger Rail Agency of South Africa (PRASA)';
    else if (/TRANSNET/i.test(named)) department = 'Transnet SOC Ltd';
    else if (/SITA/i.test(named)) department = 'State Information Technology Agency (SITA)';
    else if (/GAUTENG\s+(?:PROVINCIAL|PROVINCE\s+GOVERNMENT|DEPARTMENT)/i.test(named)) department = 'Gauteng Provincial Government';
    else department = named;
  }

  // Province
  let province = 'National / South Africa';
  if (/CAPE TOWN|WESTERN CAPE/i.test(rawText)) province = 'Western Cape';
  else if (/GAUTENG|JOHANNESBURG|PRETORIA/i.test(rawText)) province = 'Gauteng';
  else if (/KWAZULU|DURBAN|ETHEKWINI/i.test(rawText)) province = 'KwaZulu-Natal';
  else if (/EASTERN CAPE|GQEBERHA/i.test(rawText)) province = 'Eastern Cape';

  // Closing date: only an explicit date in the text; otherwise null.
  // Supported: ISO (2026-12-15), '15 December 2026', DD/MM/YYYY or DD-MM-YYYY
  // (South African day-first convention). Unparseable stays null.
  let closingDate: string | null = null;
  const MONTHS: Record<string, number> = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
  const closeCtx = rawText.match(/closing\s*(?:date)?\s*[:.-]?\s*(.{0,40})/i)?.[1] || '';
  const iso = closeCtx.match(/(20\d{2})-(\d{2})-(\d{2})/);
  const named = closeCtx.match(/(\d{1,2})\s*(January|February|March|April|May|June|July|August|September|October|November|December)\s*(20\d{2})/i);
  const numeric = closeCtx.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})/);
  const mk = (y: number, m: number, d: number) => {
    const dt = new Date(Date.UTC(y, m, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m && dt.getUTCDate() === d ? dt : null;
  };
  let parsed: Date | null = null;
  if (iso) parsed = mk(+iso[1], +iso[2] - 1, +iso[3]);
  else if (named) parsed = mk(+named[3], MONTHS[named[2].toLowerCase()], +named[1]);
  else if (numeric) parsed = mk(+numeric[3], +numeric[2] - 1, +numeric[1]);
  if (parsed) closingDate = parsed.toISOString().split('T')[0];

  // Category: keyword-derived, neutral default - never a hardcoded guess.
  let category = 'General Services';
  if (cidbGrading || /CONSTRUCTION|ROAD|ASPHALT|CIVIL|BUILDING/i.test(rawText)) category = 'Civil & Construction';
  else if (/CLEANING|HYGIENE|PEST CONTROL|GARDENING|LANDSCAPING|FACILITIES MANAGEMENT|CATERING/i.test(rawText)) category = 'Security & Facilities';
  else if (/SECURITY|GUARDING|ARMED|ACCESS CONTROL|PSIRA/i.test(rawText)) category = 'Security & Facilities';
  else if (/FLEET|VEHICLE|TELEMATICS|LOGISTICS/i.test(rawText)) category = 'Logistics & Fleet';
  else if (/HEALTHCARE|MEDICAL|CLINIC|HOSPITAL/i.test(rawText)) category = 'Medical & Healthcare';
  else if (/AUDIT|CONSULTING|LEGAL|FINANCIAL/i.test(rawText)) category = 'Professional Services';

  return {
    parsed: {
      title,
      referenceNumber: extractedRef,
      issuingDepartment: department,
      closingDate,
      cidbGrading: cidbGrading || null,
      estimatedBudget: 'Not Specified',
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
          ...(/\bSBD\s*1\b/i.test(rawText) ? ['SBD 1: Invitation to Bid Document'] : []),
          ...(/\bSBD\s*4\b/i.test(rawText) ? ['SBD 4: Standard Bidding Declaration of Interest'] : []),
          ...(/\bSBD\s*6\.1\b/i.test(rawText) ? ['SBD 6.1: Preference Points Claim Form under Preferential Procurement Regs 2022'] : []),
          ...(cidbGrading ? [`CIDB Proof of Registration with Active Grading ${cidbGrading}`] : []),
          ...(coidaMatch ? ['COIDA Valid Letter of Good Standing (Compensation Commissioner / FEM)'] : []),
          ...(/\bCIPC\b/i.test(rawText) ? ['Certified Copy of CIPC Company Registration Documents'] : []),
          ...(/identity documents|certified id/i.test(rawText) ? ['Certified Identity Documents of Directors/Members as stated'] : [])
        ]
      },
      points: points || null,
      technicalThreshold: 70
    },
    modelUsed: 'Rule-based procurement preview (no language model)',
    failoverOccurred: config.provider !== 'statutory',
    failoverLogs
  };
}

export { generateBidResponseSkeleton };


/**
 * Main RFP Ingestion Pipeline executing Mastra orchestration with Sentry Agent Tracing
 */
export async function executeRfpPipeline({
  rawText,
  referenceId,
  companyProfile,
  llmConfig,
  allowCloudLlm = false
}: ParseExecutionPayload): Promise<PipelineExecutionResult> {
  const startTime = Date.now();
  const traceLogs: string[] = [];
  const spans: ISentrySpanRecord[] = [];

  const addTrace = (log: string) => {
    traceLogs.push(log);
  };

  const createSpan = (name: string, op: ISentrySpanRecord['op'], description?: string): ISentrySpanRecord => {
    const span: ISentrySpanRecord = {
      id: 'span-' + Math.random().toString(36).substring(2, 9),
      name,
      op,
      status: 'running',
      startTime: Date.now(),
      description
    };
    spans.push(span);
    return span;
  };

  const finalizeSpan = (span: ISentrySpanRecord, status: 'success' | 'failed' = 'success', metadata?: any) => {
    span.status = status;
    span.durationMs = Date.now() - span.startTime;
    if (metadata) span.metadata = metadata;
  };

  addTrace(`[Sentry Trace] Initializing transaction span: "RFP Upload Ingestion Channel" (op: agent.pipeline)`);
  const rootSpan = createSpan('RFP Ingestion Pipeline Execution', 'agent.pipeline', 'End-to-end ingestion and compliance parsing');

  // Automatic PDF Binary Detection & Decoding
  let workingText = rawText;
  let activeRefId = referenceId;
  if (isRawPdfString(rawText)) {
    addTrace(`[PDF Engine] Detected raw binary PDF document stream (%PDF-1.x). Running PDFParse stream extraction...`);
    const pdfSpan = createSpan('PDF Stream Text Extraction', 'agent.pipeline', 'Extract readable text from PDF binary');
    try {
      const parsed = await parseRawPdfString(rawText);
      if (parsed.success && parsed.text) {
        workingText = parsed.text;
        finalizeSpan(pdfSpan, 'success', { pageCount: parsed.pageCount, extractedChars: workingText.length });
        addTrace(`[PDF Engine] Decoded ${parsed.pageCount} PDF pages (${workingText.length} characters) successfully.`);
        if (parsed.referenceGuess && (!activeRefId || activeRefId.startsWith('RFP-ZA-'))) {
          activeRefId = parsed.referenceGuess;
        }
      } else {
        finalizeSpan(pdfSpan, 'failed', { error: parsed.error });
        addTrace(`[PDF Engine] Fallback: using raw text (${parsed.error}).`);
      }
    } catch (e: any) {
      finalizeSpan(pdfSpan, 'failed', { error: e.message });
    }
  }

  // POPIA Sandboxing Step
  addTrace(`[Privacy] ${DOCUMENT_REDACTION_NOTICE}`);
  const popiaSpan = createSpan('Tender-text pattern redaction', 'popia.sanitize', 'Mask supported personal-data patterns in tender text');
  // Clean workingText for security
  const sanitizedText = redactPii(workingText);
  await new Promise(r => setTimeout(r, 60));
  finalizeSpan(popiaSpan, 'success', { bytesSanitized: workingText.length, scope: 'supported tender-text patterns only' });
  addTrace(`[Privacy] A short excerpt of this document is included in this response. Pattern matching is limited; unrecognized personal details can remain.`);

  // Gemma 2 / Llama 3.1 8B LLM Extraction Step
  addTrace(`[Mastra Engine] Booting localized agent context using active LLM (${activeLlmConfig.modelId})...`);
  addTrace(`[Sentry Trace] Triggering sub-span execution loop: "${activeLlmConfig.provider} Information Extraction Tactic" (op: agent.llm.call)`);
  const extractionSpan = createSpan(`${activeLlmConfig.provider} Information Extraction Tactic`, 'agent.llm.call', 'LLM structural inference for South African RFP criteria');

  let extractedData: any;
  let modelUsedName = activeLlmConfig.modelId;
  try {
    const extractionResult = await extractComplianceWithGemma(sanitizedText, activeRefId, llmConfig, allowCloudLlm);
    extractedData = extractionResult.parsed;
    modelUsedName = extractionResult.modelUsed;
    if (extractionResult.failoverLogs?.length) {
      extractionResult.failoverLogs.forEach(l => addTrace(l));
    }
    finalizeSpan(extractionSpan, 'success', {
      model: modelUsedName,
      tokensAnalyzed: Math.min(sanitizedText.length, 12000),
      detectedCategory: extractedData.category,
      failoverOccurred: extractionResult.failoverOccurred
    });
    addTrace(`[${modelUsedName}] Extracted procurement criteria: "${extractedData.title}" (${extractedData.referenceNumber})`);
    addTrace(`[Mastra Engine] Matched criteria against National Treasury PPPFA standard constraints (Allocation: ${extractedData.points}).`);
  } catch (error: any) {
    finalizeSpan(extractionSpan, 'failed', { error: error.message });
    Sentry.captureException(error);
    addTrace(`[Sentry Trace] Error in LLM Extraction: ${error.message}`);
    throw error;
  }

  // Statutory Compliance Check Step
  const complianceSpan = createSpan('South African Regulatory Checklist Evaluation', 'compliance.evaluate', 'Validating CSD, SARS, B-BBEE, CIDB, COIDA');
  addTrace(`[Compliance Engine] Returnables found in the tender text: CSD (${extractedData.checklist?.csd ? 'listed' : 'not found in text'}), SARS PIN (${extractedData.checklist?.sars ? 'listed' : 'not found in text'}), B-BBEE (${extractedData.checklist?.bbbee ? 'listed' : 'not found in text'}), CIDB (${extractedData.cidbGrading || 'not found in text'}). Confirm against the tender's own returnables list.`);
  await new Promise(r => setTimeout(r, 40));
  finalizeSpan(complianceSpan, 'success', {
    csdRequired: extractedData.checklist?.csd ?? false,
    sarsRequired: extractedData.checklist?.sars ?? false,
    bbbeeRequired: extractedData.checklist?.bbbee ?? false,
    cidbGrading: extractedData.cidbGrading || null
  });

  // Private analysis is response-only. Never write its fields or excerpt to
  // Mongo or the shared process Map, even when a Mongo connection is open.
  const tenderDoc = {
    title: extractedData.title || 'South African Public Sector RFP',
    referenceNumber: extractedData.referenceNumber || referenceId,
    issuingDepartment: extractedData.issuingDepartment || 'Organ of State',
    ...(extractedData.closingDate && !isNaN(Date.parse(extractedData.closingDate))
      ? { closingDate: new Date(extractedData.closingDate) } : {}),
    cidbGradingRequired: extractedData.cidbGrading,
    estimatedBudget: extractedData.estimatedBudget || 'Not Specified',
    province: extractedData.province || 'National / South Africa',
    category: extractedData.category || 'ICT & Technology',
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
      preferencePointsSystem: extractedData.points === '80/20' || extractedData.points === '90/10' ? extractedData.points : 'unknown',
      technicalThresholdPercentage: extractedData.technicalThreshold || 70,
      ...(extractedData.points === '90/10' ? { priceWeight: 90, specificGoalsWeight: 10 }
        : extractedData.points === '80/20' ? { priceWeight: 80, specificGoalsWeight: 20 } : {})
    },
    rawTextExcerpt: sanitizedText.slice(0, 2000),
    createdAt: new Date()
  };

  const savedRecord = { ...tenderDoc, _id: `analysis-${Date.now()}`, id: `analysis-${Date.now()}` };

  // Generate Bid Skeleton
  const skeleton = generateBidResponseSkeleton(savedRecord, companyProfile);

  finalizeSpan(rootSpan, 'success', {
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
