import React, { useState, useEffect } from 'react';
import { Search, Globe, ExternalLink, Calendar, MapPin, Building, Tag, CheckCircle2, RefreshCw, ArrowRight, ShieldCheck, Clock, Flame, Info } from 'lucide-react';
import { IDiscoveredLead, ITender, NOTICE_LABEL } from '../lib/types/tender';
import { MorningShortlist } from './MorningShortlist';

interface TenderDiscoveryProps {
  onSelectTenderForAnalysis: (tender: Partial<ITender> & { documentCount?: number }) => void;
  signedIn?: boolean;
  isDarkMode?: boolean;
}

export const TenderDiscovery: React.FC<TenderDiscoveryProps> = ({
  onSelectTenderForAnalysis,
  signedIn = false,
  isDarkMode = false
}) => {
  const [query, setQuery] = useState('');
  const [selectedProvince, setSelectedProvince] = useState('All Provinces');
  const [selectedCategory, setSelectedCategory] = useState('All Categories');
  const [leads, setLeads] = useState<IDiscoveredLead[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [sourceNote, setSourceNote] = useState('');

  const [syncStatus, setSyncStatus] = useState<any>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [feedAsOf, setFeedAsOf] = useState<string | null>(null);
  const [feedLive, setFeedLive] = useState<boolean>(true);
  const [openCount, setOpenCount] = useState<number>(0);
  const [closedCount, setClosedCount] = useState<number>(0);
  const [noticeCount, setNoticeCount] = useState<number>(0);

  const provinces = ['All Provinces', 'Western Cape', 'National', 'Gauteng', 'KwaZulu-Natal', 'Mpumalanga', 'Eastern Cape', 'Free State', 'Limpopo', 'North West', 'Northern Cape'];
  const categories = ['All Categories', 'ICT & Technology', 'Civil & Construction', 'Security & Facilities', 'Logistics & Fleet', 'Professional Services'];

  const [feedStatus, setFeedStatus] = useState<any>(null);

  const fetchLeads = async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.append('q', query.trim());
      if (selectedProvince !== 'All Provinces') params.append('province', selectedProvince);
      const res = await fetch(`/api/scrape?${params.toString()}`).catch(() => null);
      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        if (data && data.success && Array.isArray(data.leads)) {
          setLeads(data.leads);
          setSourceNote(data.source || '');
          setFeedStatus(data.status || null);
          setFeedAsOf(data.asOf || null);
          setFeedLive(data.live !== false);
          setOpenCount(Number(data.openCount) || 0);
          setClosedCount(Number(data.closedCount) || 0);
          setNoticeCount(Number(data.noticeCount) || 0);
          return;
        }
      }
      // Backend unreachable: show nothing rather than invented tenders.
      setLeads([]);
      setSourceNote('Tender feed unavailable right now');
    } catch (err) {
      console.warn('[Discovery Feed fetch error]:', err);
      setLeads([]);
      setSourceNote('Tender feed unavailable right now');
    } finally {
      setIsLoading(false);
    }
  };

  // Ask the server to pull the latest Treasury open data (rate-limited server side).
  const syncLiveEtendersPortal = async () => {
    setIsSyncing(true);
    try {
      const res = await fetch('/api/etenders/sync', { method: 'POST' }).catch(() => null);
      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.success) setSyncStatus(data);
      }
      await fetchLeads();
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    fetchLeads();
  }, [selectedProvince]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchLeads();
  };

  const filteredLeads = leads.filter(l => {
    if (selectedCategory === 'All Categories') return true;
    return l.category === selectedCategory;
  });
  // Opportunities and notices are counted apart: a notice is shown for
  // reference, never as something to bid on.
  const visibleNotices = filteredLeads.filter(l => Boolean(l.noticeType)).length;
  const visibleOpportunities = filteredLeads.length - visibleNotices;

  // Urgency badge computed from the real closing date (no hardcoded labels).
  const getUrgencyTag = (lead: IDiscoveredLead) => {
    const closing = new Date(lead.closingDate.length <= 10 ? `${lead.closingDate}T23:59:59Z` : lead.closingDate);
    if (Number.isNaN(closing.getTime())) return null;
    const days = Math.ceil((closing.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
    if (days < 0) return { days: 'closed', isUrgent: false, label: 'Closed' };
    const when = days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`;
    if (days <= 10) return { days: when, isUrgent: true, label: `Closes ${when} \u2022 High Urgency` };
    return { days: when, isUrgent: false, label: `Closes ${when}` };
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">

      <MorningShortlist
        signedIn={signedIn}
        onSelectTenderForAnalysis={onSelectTenderForAnalysis}
        isDarkMode={isDarkMode}
      />

      {/* Header & Controls */}
      <div className={`${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-sm'} border rounded-xl p-4 sm:p-6`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <Globe className="w-5 h-5 text-emerald-600" />
              <h2 className={`text-base sm:text-lg font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                South African eTender Discovery Feed
              </h2>
            </div>
            <p className={`text-xs ${isDarkMode ? 'text-slate-400' : 'text-slate-600'} leading-relaxed`}>
              Open tenders from the National Treasury eTenders portal. The list does not include a tender's requirements, so use Analyze on its document to check what it asks for.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={syncLiveEtendersPortal}
              disabled={isSyncing}
              className="flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors shadow-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Checking...' : 'Check for tenders'}</span>
            </button>
            <button
              onClick={fetchLeads}
              disabled={isLoading}
              className={`flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] text-xs font-medium rounded-lg border transition-colors ${isDarkMode
                  ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                  : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
                }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {feedStatus && (
          <div className={`mb-4 p-2.5 rounded-lg border text-xs ${feedStatus.lastError ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'} dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200`}>
            {feedStatus.lastSyncedAt
              ? <span>{feedStatus.lastError ? 'Live feed unavailable - showing the tenders stored on ' : 'Updated '}{new Date(feedStatus.lastSyncedAt).toLocaleString()} from {feedStatus.source}. {feedStatus.openCount} open tenders.</span>
              : <span>{feedStatus.lastError ? 'The tender list has not loaded yet.' : `Waiting for the first update from ${feedStatus.source}.`}</span>}
            {feedStatus.lastError && <span> The last update could not reach the National Treasury site ({feedStatus.lastError}). {feedStatus.openCount > 0 ? 'The previous list is shown.' : 'You can still upload a tender document in the RFP Analyzer.'}</span>}
            {syncStatus && syncStatus.refreshed === false && <span> Refreshed recently; try again in a few minutes.</span>}
          </div>
        )}

        {/* Search & Filter Bar */}
        <form onSubmit={handleSearchSubmit} className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search tenders by keyword, commodity (e.g., 'cloud', 'asphalt', 'security')..."
                className={`w-full border rounded-lg pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-emerald-500 ${isDarkMode
                    ? 'bg-slate-950 border-slate-800 text-slate-200 placeholder:text-slate-500'
                    : 'bg-slate-50 border-slate-300 text-slate-800 placeholder:text-slate-400 focus:bg-white'
                  }`}
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg transition-colors shadow-2xs"
            >
              Search Tenders
            </button>
          </div>

          <div className={`flex flex-wrap items-center gap-1.5 sm:gap-2 pt-2 border-t ${isDarkMode ? 'border-slate-800' : 'border-slate-200'} text-xs`}>
            <div className={`flex items-center gap-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'} mr-1 sm:mr-2`}>
              <MapPin className="w-3.5 h-3.5 text-emerald-600" />
              <span>Province:</span>
            </div>
            {provinces.map(prov => (
              <button
                key={prov}
                type="button"
                onClick={() => setSelectedProvince(prov)}
                className={`px-2 sm:px-2.5 py-1 min-h-[40px] rounded text-[11px] transition-colors border ${selectedProvince === prov
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold'
                    : isDarkMode ? 'bg-slate-950 border-slate-800 text-slate-300 hover:bg-slate-800' : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
              >
                {prov}
              </button>
            ))}
          </div>
        </form>
      </div>

      {/* Results Header */}
      <div className={`flex items-center justify-between text-xs px-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
        <div>
          Showing <span className={`font-semibold ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>{visibleOpportunities}</span> {visibleNotices > 0
            ? `opportunit${visibleOpportunities === 1 ? 'y' : 'ies'}`
            : `tender${visibleOpportunities === 1 ? '' : 's'}`}
          {visibleNotices > 0 && <span> and <span className={`font-semibold ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>{visibleNotices}</span> notice{visibleNotices === 1 ? '' : 's'} for reference</span>}
          {closedCount > 0 && <span> ({openCount} open, {closedCount} closed)</span>}
          {sourceNote && <span> • Source: <span className="text-emerald-600 font-medium">{sourceNote}</span></span>}
        </div>
        <div className="flex items-center gap-1.5 text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span className="hidden sm:inline">Requirements checked against your profile</span>
        </div>
      </div>

      {filteredLeads.length === 0 && !isLoading && (
        <div className={`border rounded-xl p-6 text-center text-xs ${isDarkMode ? 'bg-slate-900 border-slate-800 text-slate-400' : 'bg-white border-slate-200 text-slate-600'}`}>
          <p className={`font-semibold mb-1 ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>
            {feedAsOf ? 'No tenders match this search' : 'No tenders stored yet'}
          </p>
          <p>
            {feedAsOf
              ? `The list is from ${new Date(feedAsOf).toLocaleString()}${feedLive ? '' : ', because the National Treasury site is not answering right now'}. Clear the search or try a different province.`
              : 'The list updates hourly from National Treasury open data, and nothing has been stored from a successful pull yet. You can also upload a tender document in the RFP Analyzer.'}
          </p>
        </div>
      )}

      {/* Tender Lead Cards List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filteredLeads.map((lead) => (
          <div
            key={lead.id}
            className={`${isDarkMode ? 'bg-slate-900 border-slate-800 hover:border-slate-700' : 'bg-white border-slate-200 hover:border-slate-300 shadow-sm'} border rounded-xl p-4 sm:p-5 flex flex-col justify-between transition-all group`}
          >
            <div>
              {/* Top row info */}
              <div className="flex items-start justify-between gap-3 mb-2">
                <span className="font-mono text-xs font-semibold text-emerald-600">
                  {lead.referenceNumber}
                </span>
                {/* A notice has no bid to close, so it carries no closing date here. */}
                {!lead.noticeType && (
                  <span className={`text-[11px] flex items-center gap-1 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                    <Calendar className="w-3 h-3 text-slate-400" />
                    <span>Closes: {lead.closingDate}</span>
                  </span>
                )}
              </div>

              {/* A notice is reference material: say what it is instead of a countdown. */}
              {lead.noticeType && (
                <div className="mb-2">
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${isDarkMode
                      ? 'bg-slate-800 text-slate-200 border border-slate-700'
                      : 'bg-slate-100 text-slate-700 border border-slate-300'
                    }`}>
                    <Info className="w-3 h-3" />
                    <span>{NOTICE_LABEL[lead.noticeType]}: not an opportunity to bid</span>
                  </span>
                </div>
              )}

              {/* Urgency Countdown Badge */}
              {!lead.noticeType && (() => {
                const urgency = getUrgencyTag(lead);
                if (!urgency) return null;
                return (
                  <div className="mb-2">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${urgency.isUrgent
                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 dark:border-rose-800 animate-pulse shadow-xs'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                      }`}>
                      {urgency.isUrgent ? <Flame className="w-3 h-3 text-rose-600" /> : <Clock className="w-3 h-3 text-amber-600" />}
                      <span>{urgency.label}</span>
                    </span>
                  </div>
                );
              })()}

              {/* Title */}
              <h3 className={`font-bold text-sm leading-snug mb-2 transition-colors ${isDarkMode ? 'text-white group-hover:text-emerald-300' : 'text-slate-900 group-hover:text-emerald-700'
                }`}>
                {lead.title}
              </h3>

              {/* Department & Location */}
              <div className={`text-xs mb-3 flex items-center gap-2 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{lead.department}</span>
                {lead.province && <><span>•</span><span className="shrink-0">{lead.province}</span></>}
              </div>

              {/* Snippet */}
              <p className={`text-xs leading-relaxed mb-4 line-clamp-3 ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>
                {lead.snippet}
              </p>

              {/* Badges / Requirements */}
              <div className="flex flex-wrap items-center gap-1.5 mb-4 text-[10px]">
                {lead.cidbGrading && (
                  <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800 font-semibold">
                    CIDB {lead.cidbGrading}
                  </span>
                )}
                {lead.category && (
                <span className={`px-2 py-0.5 rounded border ${isDarkMode ? 'bg-slate-950 text-slate-400 border-slate-800' : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}>
                  {lead.category}
                </span>
                )}
                {lead.budgetEst && (
                  <span className={`px-2 py-0.5 rounded border ${isDarkMode ? 'bg-slate-950 text-slate-300 border-slate-800' : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}>
                    Est: {lead.budgetEst}
                  </span>
                )}
              </div>
            </div>

            {/* Bottom Card Actions */}
            <div className={`pt-3 border-t flex items-center justify-between gap-2 ${isDarkMode ? 'border-slate-800' : 'border-slate-200'}`}>
              <a
                href={lead.link}
                target="_blank"
                rel="noreferrer"
                className={`text-[11px] inline-flex items-center gap-1 py-2.5 -my-1.5 transition-colors ${isDarkMode ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'
                  }`}
              >
                <span>View Source</span>
                <ExternalLink className="w-3 h-3" />
              </a>

              {/* A notice has nothing to bid on, so it never offers an analysis. */}
              {!lead.noticeType && (
              <button
                onClick={() => {
                  onSelectTenderForAnalysis({
                    title: lead.title,
                    referenceNumber: lead.referenceNumber,
                    issuingDepartment: lead.department,
                    closingDate: lead.closingDate,
                    category: lead.category as any,
                    province: lead.province,
                    cidbGradingRequired: lead.cidbGrading,
                    rawTextExcerpt: lead.rawSampleText || lead.snippet,
                    documentCount: lead.documentCount
                  });
                }}
                className="flex items-center gap-1 px-3 py-1.5 min-h-[40px] text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md transition-colors shadow-2xs"
              >
                <span>Analyze with Agent</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              )}
            </div>
          </div>
        ))}
      </div>

    </div>
  );
};
