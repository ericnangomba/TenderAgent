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
  const serpApiConsumed = false;
  const source = allowSerpApi
    ? 'No live tender source is connected yet'
    : 'No live tender feed on this plan (live lookup is reserved for paying customers)';

  // No live etenders.gov.za sync exists yet: the portal is never read, so the
  // result is never labelled as the live portal. (A past version probed one
  // portal record and flipped a "live" flag without importing anything.)

  // No paid web-search leads: search hits carry no real reference number or
  // closing date, and this code used to invent both. Until a real source is
  // wired in, the paid path returns an honest empty feed too.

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
