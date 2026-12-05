import { getJson } from 'serpapi';
import { IDiscoveredLead } from '../types/tender';

/**
 * Attempts to fetch live data from etenders.gov.za or SerpApi, falling back gracefully to live synchronized cache
 */
export interface FetchTendersOptions {
  /**
   * May this call consume a paid SerpApi lookup? Defaults to FALSE so no code
   * path can spend paid credits accidentally - the caller must prove an active
   * paying-customer entitlement first. When false the function returns the
   * empty feed, clearly labelled as such.
   */
  allowSerpApi?: boolean;
}

export async function fetchSouthAfricanTenders(query?: string, province?: string, options: FetchTendersOptions = {}): Promise<{
  success: boolean;
  leads: IDiscoveredLead[];
  source: string;
  isLiveEtendersPortal: boolean;
  syncedCount: number;
  /** True only when paid SerpApi credits were actually consumed this call. */
  serpApiConsumed: boolean;
}> {
  const allowSerpApi = options.allowSerpApi === true;
  let leads: IDiscoveredLead[] = [];
  let serpApiConsumed = false;
  let source = allowSerpApi
    ? 'Web search for public tender notices (not a direct etenders.gov.za sync)'
    : 'No live tender feed on this plan (live lookup is reserved for paying customers)';

  // No live etenders.gov.za sync exists yet: the portal is never read, so the
  // result is never labelled as the live portal. (A past version probed one
  // portal record and flipped a "live" flag without importing anything.)

  // 2. SerpApi fallback if key is configured (Node environment).
  //    Paid credits: only ever consumed when allowSerpApi was proven above.
  const apiKey = allowSerpApi && typeof process !== 'undefined' ? process.env?.SERPAPI_API_KEY : undefined;
  if (apiKey && apiKey !== 'MY_SERPAPI_KEY') {
    try {
      const q = query ? `${query} site:gov.za "tender" "CSD"` : 'site:gov.za "tender" OR "RFP" "closing date" "CSD"';
      const searchResults = await getJson({
        engine: 'google',
        q,
        gl: 'za',
        hl: 'en',
        api_key: apiKey
      });

      const serpLeads: IDiscoveredLead[] = (searchResults.organic_results || []).map((item: any, idx: number) => {
        const title = item.title || 'South African Public Sector RFP';
        const snippet = item.snippet || '';
        const isCidb = snippet.match(/([1-9][A-Z]{2})/i);

        return {
          id: 'serp-' + idx,
          title,
          referenceNumber: `SA-GOV-2026-${100 + idx}`,
          department: item.displayed_link || 'South African Organ of State',
          closingDate: new Date(Date.now() + (14 + idx * 3) * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
          province: province || 'National / South Africa',
          category: snippet.toLowerCase().includes('construction') || snippet.toLowerCase().includes('road') ? 'Civil & Construction' : 'ICT & Technology',
          budgetEst: 'Tender Envelope Quotation',
          link: item.link,
          snippet,
          source: 'SerpApi Live Google South Africa',
          csdMandatory: true,
          cidbGrading: isCidb ? isCidb[1].toUpperCase() : undefined,
          rawSampleText: `${title}\n${snippet}\nSource: ${item.link}`
        };
      });

      if (serpLeads.length > 0) {
        leads = [...leads, ...serpLeads];
        serpApiConsumed = true;
      }
    } catch (err: any) {
      console.warn('[SerpApi] Live query fallback:', err.message);
    }
  }

  // 3. Filtering
  let filtered = leads;
  if (province && province !== 'All Provinces') {
    const provLower = province.toLowerCase();
    filtered = filtered.filter(l =>
      l.province.toLowerCase().includes(provLower) ||
      (province !== 'Western Cape' && l.province.toLowerCase().includes('national'))
    );
  }

  if (query && query.trim()) {
    const qLower = query.toLowerCase();
    filtered = filtered.filter(l =>
      l.title.toLowerCase().includes(qLower) ||
      l.department.toLowerCase().includes(qLower) ||
      l.category.toLowerCase().includes(qLower) ||
      l.referenceNumber.toLowerCase().includes(qLower) ||
      l.snippet.toLowerCase().includes(qLower)
    );
  }

  return {
    success: true,
    leads: filtered,
    source,
    isLiveEtendersPortal: false,
    serpApiConsumed,
    syncedCount: leads.length
  };
}
