import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Sidebar, TabKey } from './components/Sidebar';
import { Header } from './components/Header';
import { RfpAnalyzer } from './components/RfpAnalyzer';
import { TenderDiscovery } from './components/TenderDiscovery';
import { PointsCalculator } from './components/PointsCalculator';
import { FineTuningStudio } from './components/FineTuningStudio';
import { ProfileVault } from './components/ProfileVault';
import { SbdFormsGuide } from './components/SbdFormsGuide';
import { SentryTraceViewer } from './components/SentryTraceViewer';
import { Settings } from './components/Settings';
import { MorningEmailCard } from './components/MorningEmailCard';
import { Account } from './components/Account';
import { AuthState } from './components/AuthCard';
import { Landing } from './components/Landing';
import { AdminDashboard } from './components/AdminDashboard';
import { BidReadiness } from './components/BidReadiness';
import { BidSkeletonModal } from './components/BidSkeletonModal';
import { PwaInstallPrompt } from './components/PwaInstallPrompt';
import { SwUpdatePrompt } from './components/SwUpdatePrompt';
import { ViewErrorBoundary } from './components/ViewErrorBoundary';
import { IUserProfile, ITender, IBidResponseSkeleton, ISentrySpanRecord } from './lib/types/tender';
import { generateBidResponseSkeleton } from './lib/utils/skeletonGenerator';

import { toolsAvailable, accessGuidance, type WorkspaceAccount } from './lib/access/workspaceAccess';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from './lib/supportContact';
import { JourneyProgress } from './components/JourneyProgress';
import { journeySteps, nextJourneyStep, journeyComplete, SKELETON_DOWNLOAD_FLAG, ANALYSIS_DONE_FLAG, type JourneyInput } from './lib/journey/journey';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('account');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  // Light-first product: theme toggle removed by product decision (redesign).
  const isDarkMode = false;
  const [selectedTender, setSelectedTender] = useState<ITender | null>(null);
  const [calculatorSystem, setCalculatorSystem] = useState<'80/20' | '90/10'>('80/20');
  const [calculatorTenderTitle, setCalculatorTenderTitle] = useState<string>('National Treasury RT57-2026-ICT');
  const [activeSkeleton, setActiveSkeleton] = useState<IBidResponseSkeleton | null>(null);
  const [isSkeletonModalOpen, setIsSkeletonModalOpen] = useState<boolean>(false);
  const [recentSpans, setRecentSpans] = useState<ISentrySpanRecord[]>([]);
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [customerMode, setCustomerMode] = useState(false);
  const operationsMode = Boolean(auth?.isAdmin) && !customerMode;

  const currentOwner = useRef(auth?.userId);
  currentOwner.current = auth?.userId;
  const [access, setAccess] = useState<WorkspaceAccount | null>(null);
  const [accessFailed, setAccessFailed] = useState(false);
  const refreshAccess = useCallback(async () => {
    const owner = auth?.userId;
    if (!owner || auth?.isAdmin) return;
    try {
      const response = await fetch('/api/account', { cache: 'no-store' });
      if (!response.ok) throw new Error('access');
      const data = await response.json();
      if (!data.success || !data.account) throw new Error('access');
      if (currentOwner.current === owner) { setAccess(data.account); setAccessFailed(false); }
    } catch { if (currentOwner.current === owner) { setAccess(null); setAccessFailed(true); } }
  }, [auth?.userId, auth?.isAdmin]);
  // Guided journey state: draft count is server-truth (null = unknown, never
  // treated as zero-with-confidence); the skeleton-download flag is local to
  // this browser and is cleared on sign-out for privacy on shared devices.
  const [journeyDraftCount, setJourneyDraftCount] = useState<number | null>(null);
  const [journeyLoadFailed, setJourneyLoadFailed] = useState(false);
  const [skeletonDownloaded, setSkeletonDownloaded] = useState<boolean>(() => {
    try { return localStorage.getItem(SKELETON_DOWNLOAD_FLAG) === '1'; } catch { return false; }
  });
  const [analysisCompleted, setAnalysisCompleted] = useState<boolean>(() => {
    try { return localStorage.getItem(ANALYSIS_DONE_FLAG) === '1'; } catch { return false; }
  });
  const loadJourney = useCallback(async () => {
    const owner = auth?.userId;
    if (!owner || operationsMode) return;
    try {
      const response = await fetch('/api/applications', { cache: 'no-store' });
      if (!response.ok) throw new Error('journey');
      const data = await response.json();
      if (!data.success || !Array.isArray(data.applications)) throw new Error('journey');
      if (currentOwner.current === owner) { setJourneyDraftCount(data.applications.length); setJourneyLoadFailed(false); }
    } catch { if (currentOwner.current === owner) { setJourneyDraftCount(null); setJourneyLoadFailed(true); } }
  }, [auth?.userId, operationsMode]);
  useEffect(() => {
    if (!auth || operationsMode) { setJourneyDraftCount(null); setJourneyLoadFailed(false); return; }
    void loadJourney();
  }, [auth?.userId, operationsMode, loadJourney]);
  useEffect(() => {
    if (!auth || auth.isAdmin) return;
    // No polling: recheck on entry and on returning to this browser tab.
    let current = true;
    const check = async () => {
      try {
        const response = await fetch('/api/account', { cache: 'no-store' });
        if (!response.ok) throw new Error('access');
        const data = await response.json();
        if (!data.success || !data.account) throw new Error('access');
        if (current) { setAccess(data.account); setAccessFailed(false); }
      } catch { if (current) { setAccess(null); setAccessFailed(true); } }
    };
    void check();
    const visible = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', visible);
    return () => { current = false; document.removeEventListener('visibilitychange', visible); };
  }, [auth?.userId, auth?.isAdmin]);
  useEffect(() => {
    const end = access?.entitlement?.currentPeriodEnd;
    if (!end || !toolsAvailable(access)) return;
    const timer = window.setTimeout(() => setAccess(current => current ? { ...current, entitlement: { ...current.entitlement, effectiveStatus: 'cancelled' } } : null), Math.min(Math.max(0, Date.parse(end) - Date.now()), 2147483647));
    return () => window.clearTimeout(timer);
  }, [access]);
  const toolsUnlocked = toolsAvailable(access, Boolean(auth?.isAdmin));
  const guidance = accessGuidance(access, accessFailed);
  // A signed-in account whose entitlement has not come back yet is still loading.
  // Nothing in the UI may describe the account (no plan, no subscription) before
  // the server has answered.
  const accessPending = Boolean(auth) && !auth?.isAdmin && !operationsMode && access === null && !accessFailed;
  const safeTab = toolsUnlocked || ['account', 'vault'].includes(activeTab) ? activeTab : 'account';
  const navigate = (tab: TabKey) => setActiveTab(toolsUnlocked || ['account', 'vault'].includes(tab) ? tab : 'account');

  // Restore an existing session on load.
  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d?.success) { setAuth({ tenantId: d.tenantId, email: d.email, userId: d.userId, isAdmin: Boolean(d.isAdmin) }); setActiveTab(d.isAdmin ? 'admin' : 'account'); }
      })
      .catch(() => undefined);
  }, []);

  const handleAuthChange = (next: AuthState | null) => {
    setAccess(null); setAccessFailed(false);
    setAuth(next);
    setCustomerMode(false);
    setActiveTab(next?.isAdmin ? 'admin' : 'account');
    setUserProfile(EMPTY_PROFILE);
    setProfileStatus('loading');
    // Privacy: the skeleton-download flag is per-browser and must not survive
    // sign-out or an account switch on a shared device.
    try { localStorage.removeItem(SKELETON_DOWNLOAD_FLAG); } catch { /* storage unavailable */ }
    try { localStorage.removeItem(ANALYSIS_DONE_FLAG); } catch { /* storage unavailable */ }
    setSkeletonDownloaded(false);
    setAnalysisCompleted(false);
    setJourneyDraftCount(null);
    setJourneyLoadFailed(false);
  };
  const handleSkeletonDownloaded = () => {
    try { localStorage.setItem(SKELETON_DOWNLOAD_FLAG, '1'); } catch { /* storage unavailable */ }
    setSkeletonDownloaded(true);
  };
  // The server keeps no analysis history (privacy), so completion is
  // recorded in this browser only, like the skeleton-download flag.
  const handleAnalysisComplete = () => {
    try { localStorage.setItem(ANALYSIS_DONE_FLAG, '1'); } catch { /* storage unavailable */ }
    setAnalysisCompleted(true);
  };

  // POPIA SME Profile
  // Empty until the workspace saves real company details; no sample company
  // is ever presented as a signed-in account's own data.
  // A complete empty profile (never partial): views render it even when the
  // profile fetch fails offline, so no account view can crash on a missing
  // field. Empty values - no sample company is ever presented as the account.
  const EMPTY_PROFILE: IUserProfile = {
    companyName: '', registrationNumber: '', csdNumber: '', taxComplianceStatusPin: '',
    bbbeeLevel: 0, bbbeeType: 'EME', cidbGrading: '', coidaGoodStandingValid: false,
    coidaExpiryDate: '', contactEmail: '', contactPhone: '', province: '',
  };
  const [userProfile, setUserProfile] = useState<IUserProfile>(EMPTY_PROFILE);
  // 'unavailable' = we could not load the account's profile (offline/failure).
  // Distinct from a KNOWN empty profile: views must not treat it as empty or overwrite it.
  const [profileStatus, setProfileStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const journeyInput: JourneyInput = {
    signedIn: Boolean(auth),
    profileSaved: profileStatus === 'ready' && Boolean(userProfile.companyName.trim()),
    draftCount: journeyDraftCount,
    skeletonDownloaded,
    analysisCompleted,
  };

  // Customer profile is not an operator onboarding dependency.
  useEffect(() => {
    if (!auth || operationsMode) { setUserProfile(EMPTY_PROFILE); return; }
    let current = true;
    fetch('/api/profile')
      .then(r => r.json())
      .then(data => {
        if (!current) return;
        if (data.success && data.profile) {
          setUserProfile(prev => ({ ...prev, ...data.profile }));
          setProfileStatus('ready');
        } else {
          setProfileStatus('unavailable');
        }
      })
      .catch(() => { if (current) setProfileStatus('unavailable'); });
    return () => { current = false; };
  }, [auth?.userId, operationsMode]);

  const handleOpenSkeleton = (skeleton?: IBidResponseSkeleton) => {
    if (skeleton && skeleton.sections) {
      setActiveSkeleton(skeleton);
    } else {
      // No analysed tender and no selected tender: nothing real to build from.
      if (!selectedTender) return;
      const generated = generateBidResponseSkeleton(selectedTender, userProfile);
      setActiveSkeleton(generated);
    }
    setIsSkeletonModalOpen(true);
  };

  const [analyzerNotice, setAnalyzerNotice] = useState<{ tone: 'info' | 'warn' | 'ok'; text: string } | null>(null);
  const [docVersion, setDocVersion] = useState(0);

  // Analyze from the feed: pull the tender's own public document from the
  // eTenders portal and read it. If the portal lists none, or it cannot be
  // read, say so plainly and fall back to the short description only.
  const handleSelectTenderFromDiscovery = async (tender: Partial<ITender> & { documentCount?: number }) => {
    const base = { ...buildSelectedTender(tender), fromFeed: tender.documentCount !== undefined };
    setSelectedTender(base);
    setActiveTab('analyzer');
    if (!tender.referenceNumber) { setAnalyzerNotice(null); return; }
    if (!tender.documentCount) {
      setAnalyzerNotice({ tone: 'warn', text: 'The eTenders portal lists no document for this tender, so only its short description is loaded. Upload the document if you have it.' });
      setDocVersion(v => v + 1);
      return;
    }
    setAnalyzerNotice({ tone: 'info', text: 'Fetching the tender document from the eTenders portal...' });
    setDocVersion(v => v + 1);
    try {
      const res = await fetch('/api/etenders/document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referenceNumber: tender.referenceNumber })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.text) {
        setSelectedTender({ ...base, rawTextExcerpt: data.text });
        const files = (data.read || []).map((r: any) => `${r.title} (${r.pages} p)`).join(', ');
        const skipped = (data.skipped || []).length ? ` Not read: ${data.skipped.map((s: any) => `${s.title} (${s.reason})`).join('; ')}.` : '';
        const cut = data.truncated ? ' The text was cut at the size limit.' : '';
        const ocrFiles = (data.read || []).filter((r: any) => r.ocr);
        const ocrNote = data.usedOcr
          ? ` Read by OCR from scanned pages (${ocrFiles.map((r: any) => `${r.ocr.pagesRead} of ${r.ocr.totalPages} pages`).join(', ')}), so words may be misread. Check it against the source document.`
          : '';
        setAnalyzerNotice({ tone: data.usedOcr ? 'warn' : 'ok', text: `Loaded from the eTenders portal: ${files}.${skipped}${cut}${ocrNote} Press "Check this document" to run the check.` });
      } else {
        setAnalyzerNotice({ tone: 'warn', text: `${data.message || 'Could not get the document from the eTenders portal.'} Only the short description is loaded. Upload the document if you have it.` });
      }
    } catch {
      setAnalyzerNotice({ tone: 'warn', text: 'Could not reach the server to fetch the document. Only the short description is loaded.' });
    }
    setDocVersion(v => v + 1);
  };

  const buildSelectedTender = (tender: Partial<ITender>): ITender => {
    const fullTender: ITender = {
      title: tender.title || 'South African Public Sector RFP',
      referenceNumber: tender.referenceNumber || '',
      issuingDepartment: tender.issuingDepartment || 'Organ of State',
      closingDate: tender.closingDate || '',
      category: tender.category || 'ICT & Technology',
      province: tender.province || 'National',
      cidbGradingRequired: tender.cidbGradingRequired,
      extractedComplianceChecklist: tender.extractedComplianceChecklist || {
        csdRequired: false, sarsPinRequired: false, bbbeeRequired: false,
        coidaRequired: false, additionalDocuments: []
      },
      evaluationCriteria: tender.evaluationCriteria || {
        preferencePointsSystem: 'unknown', technicalThresholdPercentage: null
      },
      ...(tender.complianceReliability?{complianceReliability:tender.complianceReliability}:{}),
      rawTextExcerpt: tender.rawTextExcerpt || tender.title,
      createdAt: new Date().toISOString()
    };
    return fullTender;
  };

  const handleSwitchToCalculator = (pointsSystem: '80/20' | '90/10', tenderTitle: string) => {
    setCalculatorSystem(pointsSystem);
    setCalculatorTenderTitle(tenderTitle);
    setActiveTab('calculator');
  };

  // Signed-out visitors see the public landing page only. The customer
  // dashboard and all operator tooling stay behind a live session.
  if (!auth) {
    // Install prompt lives pre-auth: the banner belongs on the landing, never
    // over the workspace where it would cover the form.
    return (
      <>
        <Landing onAuthChange={handleAuthChange} />
        <PwaInstallPrompt isDarkMode={isDarkMode} showInstall />
        <SwUpdatePrompt isDarkMode={isDarkMode} />
      </>
    );
  }

  return (
    <div className={`min-h-screen flex ${isDarkMode ? 'dark bg-slate-950 text-slate-100' : 'bg-[#FBFAF7] text-slate-900'} antialiased font-sans selection:bg-emerald-200 selection:text-emerald-900`}>

      {/* Sidebar Navigation */}
      <Sidebar
        activeTab={safeTab}
        setActiveTab={navigate}
        isOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        isDarkMode={isDarkMode}
        userProfile={userProfile}
        isAdmin={Boolean(auth?.isAdmin)}
        operationsMode={operationsMode}
        toolsLocked={!toolsUnlocked}
        accessPending={accessPending}
        onSwitchWorkspace={() => { setCustomerMode(!customerMode); setActiveTab(customerMode ? 'admin' : 'analyzer'); }}
        isSampleProfile={!auth}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">

        {/* Unclouded Clean Header */}
        <Header
          activeTab={safeTab}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          isDarkMode={isDarkMode}
          isAdmin={Boolean(auth?.isAdmin)}
          operationsMode={operationsMode}
          companyName={operationsMode ? auth.email : userProfile.companyName || auth.email}
          taxPinOnFile={Boolean(userProfile.taxComplianceStatusPin)}
          isSampleProfile={!auth}
        />

        {/* View Workspace: one view's failure must never blank the app */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {!operationsMode && accessPending && (
            <section role="status" aria-live="polite" className={`mb-6 rounded-2xl border px-5 py-4 flex items-center gap-3 text-sm ${isDarkMode ? 'border-slate-800 bg-slate-900 text-slate-400' : 'border-stone-200 bg-white text-stone-500'}`}>
              <span className={`w-2 h-2 rounded-full animate-pulse ${isDarkMode ? 'bg-slate-500' : 'bg-stone-300'}`} aria-hidden="true" />
              <span>Checking your workspace. This takes a moment.</span>
            </section>
          )}
          {!operationsMode && !accessPending && !toolsUnlocked && <section role="status" aria-live="polite" className="mb-6 rounded-2xl border-2 border-amber-400 bg-amber-50 p-5 text-amber-950">
            <h2 className="text-xl font-semibold">{guidance.title}</h2>
            <p className="mt-2 text-sm leading-relaxed">{guidance.body}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              {safeTab !== 'account' && <button onClick={() => navigate('account')} className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white">Open Account</button>}
              <button onClick={() => navigate('vault')} className="rounded-lg border border-amber-700 bg-white px-4 py-2 text-sm font-medium">Complete company information</button>
              {accessFailed && <button onClick={refreshAccess} className="rounded-lg border border-amber-700 bg-white px-4 py-2 text-sm">Retry access check</button>}
            </div>
          </section>}
          {auth && !operationsMode && (
            <JourneyProgress
              steps={journeySteps(journeyInput)}
              complete={journeyComplete(journeyInput)}
              nextStepId={journeyComplete(journeyInput) ? null : (nextJourneyStep(journeyInput)?.id ?? null)}
              loadFailed={journeyLoadFailed}
              onRetry={loadJourney}
              onNavigate={navigate}
              isDarkMode={isDarkMode}
            />
          )}
          <ViewErrorBoundary key={safeTab} isDarkMode={isDarkMode}>
          {safeTab === 'analyzer' && (
            <RfpAnalyzer
              userProfile={userProfile}
              onAnalysisComplete={handleAnalysisComplete}
              onOpenSkeleton={handleOpenSkeleton}
              onSwitchToCalculator={handleSwitchToCalculator}
              key={`${selectedTender?.referenceNumber || 'none'}-${docVersion}`}
              initialSelectedTender={selectedTender}
              notice={analyzerNotice}
              isAdmin={Boolean(auth?.isAdmin)}
              isDarkMode={isDarkMode}
            />
          )}

          {safeTab === 'discovery' && (
            <TenderDiscovery
              onSelectTenderForAnalysis={handleSelectTenderFromDiscovery}
              signedIn={Boolean(auth)}
              isDarkMode={isDarkMode}
            />
          )}

          {safeTab === 'finetuning' && auth?.isAdmin && (
            <FineTuningStudio
              isDarkMode={isDarkMode}
            />
          )}

          {safeTab === 'readiness' && (
            <BidReadiness
              isDarkMode={isDarkMode}
              signedIn={Boolean(auth)}
              onOpenAccount={() => setActiveTab('account')}
            />
          )}

          {safeTab === 'calculator' && (
            <PointsCalculator
              initialSystem={calculatorSystem}
              tenderTitle={calculatorTenderTitle}
              userBbbeeLevel={userProfile.bbbeeLevel}
              isDarkMode={isDarkMode}
            />
          )}

          {safeTab === 'vault' && (
            <ProfileVault
              userProfile={userProfile}
              profileStatus={profileStatus}
              onUpdateProfile={(updated) => setUserProfile(updated)}
              isDarkMode={isDarkMode}
            />
          )}

          {safeTab === 'sbd' && (
            <SbdFormsGuide
              isDarkMode={isDarkMode}
            />
          )}

          {safeTab === 'tracing' && auth?.isAdmin && (
            <SentryTraceViewer
              recentSpans={recentSpans}
              isDarkMode={isDarkMode}
            />
          )}

          {safeTab === 'settings' && auth?.isAdmin && (
            <Settings
              isDarkMode={isDarkMode}
            />
          )}

          {safeTab === 'admin' && auth?.isAdmin && (
            <AdminDashboard onOpenAccount={() => setActiveTab('account')} />
          )}
          {safeTab === 'account' && (
            <Account
              isDarkMode={isDarkMode}
              auth={auth}
              onAuthChange={handleAuthChange}
              operationsMode={operationsMode}
              accessInfo={access}
              accessPending={accessPending}
              onAccessChange={setAccess}
            />
          )}
          {safeTab === 'account' && !operationsMode && auth && <MorningEmailCard isDarkMode={isDarkMode} />}
                  </ViewErrorBoundary>
          </main>

        {/* Footer */}
        <footer className={`py-5 px-6 border-t text-xs ${isDarkMode ? 'border-slate-800 bg-slate-950 text-slate-500' : 'border-slate-200 bg-white text-slate-500'
          }`}>
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
            <span>{operationsMode ? 'TenderAgent · Operations' : 'TenderAgent · South African tender workspace'}</span>
            <a href={SUPPORT_MAILTO} className="underline underline-offset-2 hover:opacity-80">{SUPPORT_EMAIL}</a>
          </div>
        </footer>

      </div>

      {/* Bid Response Skeleton Modal */}
      {isSkeletonModalOpen && (
        <BidSkeletonModal
          skeleton={activeSkeleton}
          onClose={() => setIsSkeletonModalOpen(false)}
          onDownloaded={handleSkeletonDownloaded}
          isDarkMode={isDarkMode}
        />
      )}

      {/* PWA Mobile Installation & Offline Status Prompt */}
      <PwaInstallPrompt isDarkMode={isDarkMode} showInstall={false} />
      <SwUpdatePrompt isDarkMode={isDarkMode} />

    </div>
  );
}
