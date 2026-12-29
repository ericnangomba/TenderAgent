export interface IComplianceChecklist {
  /** Semantics: true means THIS tender's text lists the item as a requirement.
   *  false means "not found in this tender's text" - it never asserts the item
   *  is unnecessary; the tender's own returnables list governs. */
  csdRequired: boolean;
  sarsPinRequired: boolean;
  bbbeeRequired: boolean;
  coidaRequired: boolean;
  compulsoryBriefing?: boolean;
  subcontracting30Percent?: boolean;
  additionalDocuments: string[];
}

export interface IEvaluationCriteria {
  preferencePointsSystem: '80/20' | '90/10' | 'unknown';
  technicalThresholdPercentage: number | null;
  priceWeight?: number;
  specificGoalsWeight?: number;
}

export interface ITender {
  id?: string;
  _id?: string;
  title: string;
  referenceNumber: string;
  issuingDepartment: string;
  closingDate: string | Date;
  estimatedBudget?: string;
  province?: string;
  category?: 'ICT & Technology' | 'Civil & Construction' | 'Security & Facilities' | 'Logistics & Fleet' | 'Professional Services' | 'Medical & Healthcare' | 'General Services';
  cidbGradingRequired?: string;
  extractedComplianceChecklist: IComplianceChecklist;
  evaluationCriteria: IEvaluationCriteria;
  rawTextExcerpt?: string;
  /** Verbatim passage (and page, when known) behind each reported requirement. */
  sourceClauses?: import('../utils/sourceClauses').SourceClauseMap;
  /** Municipal accounts, functionality, bid validity, insurance and forms, each with the passage and page. */
  extraRequirements?: import('../utils/extraRequirements').ExtraRequirement[];
  /** Forms, statutory documents, technical proposal and filing order read from the tender text. */
  submissionPack?: import('../utils/tenderPack').TenderPack;
  complianceReliability?: import('../utils/complianceReliability').ComplianceReliability;
  scrapedSource?: string;
  /** Selected from the live portal feed: title, department, category and closing date come from the portal record, not guessed from text. */
  fromFeed?: boolean;
  createdAt: string | Date;
}

/** Plain labels for source records that are notices, not opportunities to bid. */
export const NOTICE_LABEL: Record<'cancellation' | 'regret' | 'bidder_list' | 'award', string> = {
  cancellation: 'Cancellation notice',
  regret: 'Regret letter',
  bidder_list: 'Bidder list',
  award: 'Award notice',
};

export interface IDiscoveredLead {
  id: string;
  title: string;
  referenceNumber: string;
  department: string;
  closingDate: string;
  province: string;
  category: string;
  budgetEst: string;
  link: string;
  snippet: string;
  source: string;
  csdMandatory: boolean;
  cidbGrading?: string;
  rawSampleText?: string;
  /** Public documents the portal lists for this tender. */
  documentCount?: number;
  /**
   * Set when the source record is a cancellation, regret letter, award notice or
   * bidder list rather than an invitation to bid. Kept visible for reference and
   * never counted as an open opportunity.
   */
  noticeType?: 'cancellation' | 'regret' | 'bidder_list' | 'award' | null;
  /** False for a notice: nothing to bid on. */
  opportunity?: boolean;
}

export interface IUserProfile {
  companyName: string;
  registrationNumber: string;
  csdNumber: string; // MAAAxxxxxxx
  taxComplianceStatusPin: string;
  /** API-only status, never stored as profile content. */
  taxComplianceStatusPinUnavailable?: boolean;
  bbbeeLevel: number; // 1 to 8
  bbbeeType: 'EME' | 'QSE' | 'Generic';
  cidbGrading: string; // e.g. "7GB PE" or "1CE"
  coidaGoodStandingValid: boolean;
  coidaExpiryDate: string;
  contactEmail: string;
  contactPhone: string;
  province: string;
}

export interface ISentrySpanRecord {
  id: string;
  name: string;
  op: 'agent.pipeline' | 'agent.llm.call' | 'db.mongo' | 'popia.sanitize' | 'compliance.evaluate' | 'serp.scrape';
  status: 'pending' | 'running' | 'success' | 'failed';
  startTime: number;
  durationMs?: number;
  description?: string;
  metadata?: Record<string, any>;
}

export interface IBidResponseSkeleton {
  tenderReference: string;
  tenderTitle: string;
  issuingDepartment: string;
  closingDate: string;
  bidderProfile: Partial<IUserProfile>;
  sections: {
    title: string;
    description: string;
    content: string;
  }[];
  complianceChecklist: {
    item: string;
    requirement: string;
    smeStatus: string;
    referenceDocument: string;
  }[];
  priceScheduleFramework: {
    item: string;
    unit: string;
    quantity: number | string;
    estimatedRate: string;
    notes: string;
  }[];
  recommendedSbdForms: string[];
}

export type LLMModelId = 
  | 'gemini-2.5-flash'
  | 'gemma-2-9b-it'
  | 'gemma-2-27b-it'
  | 'llama-3.1-8b-instruct'
  | 'fine-tuned-sa-tender-8b'
  | 'gemma2-local';

export type LLMProvider = 
  | 'google-genai' 
  | 'ollama' 
  | 'huggingface' 
  | 'openrouter' 
  | 'vllm' 
  | 'local-simulator' 
  | 'llama-3.1-8b' 
  | 'gemma-2-9b'
  | 'gemini'
  | 'statutory';

export interface IOpenLlmConfig {
  provider: LLMProvider;
  modelId: string;
  baseUrl?: string;
  apiKey?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  systemPrompt?: string;
}

export interface IPlatformModel {
  id: LLMModelId;
  name: string;
  provider: LLMProvider;
  baseArchitecture: 'Gemini' | 'Gemma 2' | 'Llama 3.1 8B' | 'Custom LoRA';
  description: string;
  isOpenWeights: boolean;
  isFineTuned: boolean;
  contextWindow: string;
  defaultEndpoint?: string;
  isAvailable: boolean;
  /** Demo/preview entry, not a deployed model. */
  isDemo?: boolean;
}

export interface IFineTuningExample {
  id: string;
  prompt: string;
  completion: string;
  domain: 'PPPFA 2022' | 'CIDB Act' | 'SBD Returnables' | 'Western Cape SCM' | 'Financial & General' | 'Functionality Scoring';
  referenceRfp?: string;
  createdAt: string;
}

export interface IFineTuningDataset {
  id: string;
  name: string;
  description: string;
  category: string;
  version: string;
  exampleCount: number;
  tokenCountEst: number;
  format: 'alpaca' | 'sharegpt' | 'chatml';
  examples: IFineTuningExample[];
  createdAt: string;
  /** Owning tenant; absent on curated sample datasets. */
  tenantId?: string;
}

export interface IFineTuningJob {
  id: string;
  jobName: string;
  baseModel: 'meta-llama/Meta-Llama-3.1-8B-Instruct' | 'google/gemma-2-9b-it' | 'google/gemma-2-27b-it';
  datasetId: string;
  datasetName: string;
  status: 'idle' | 'preparing' | 'training' | 'evaluating' | 'completed' | 'failed';
  progress: number; // 0 - 100
  currentEpoch: number;
  totalEpochs: number;
  currentStep: number;
  totalSteps: number;
  currentLoss: number;
  learningRate: number;
  vramUsageGb: number;
  etaSeconds: number;
  lossHistory: { step: number; loss: number; valLoss?: number }[];
  loraRank: number;
  loraAlpha: number;
  loraDropout: number;
  adapterArtifactName: string;
  outputModelName: string;
  createdAt: string;
  /** Owning tenant; absent on sample jobs. */
  tenantId?: string;
  /** True for simulated training runs (no GPU execution, no model artifact). */
  simulated?: boolean;
  completedAt?: string;
}

