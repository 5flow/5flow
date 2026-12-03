export const ATTRIBUTION_FIELDS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'gclid',
  'li_fat_id',
] as const;

export type AttributionField = (typeof ATTRIBUTION_FIELDS)[number];
export type CampaignAttribution = Partial<Record<AttributionField, string>>;
export type SubmissionAttribution = CampaignAttribution & { hutk?: string };

const STORAGE_KEY = '5flow:landing-attribution:v1';
const MAX_VALUE_LENGTH = 2048;
let landingAttribution: CampaignAttribution | undefined;

function campaignValues(input: Record<string, unknown>): CampaignAttribution {
  const values: CampaignAttribution = {};
  for (const field of ATTRIBUTION_FIELDS) {
    const value = input[field];
    if (typeof value === 'string' && value.trim()) {
      values[field] = value.trim().slice(0, MAX_VALUE_LENGTH);
    }
  }
  return values;
}

function campaignValuesFromSearch(search: string): CampaignAttribution {
  const params = new URLSearchParams(search);
  return campaignValues(Object.fromEntries(ATTRIBUTION_FIELDS.map(field => [field, params.get(field)])));
}

function validHutk(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const token = value.trim();
  return /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(token) ? token : undefined;
}

// Used by every API route. Empty values do not overwrite existing CRM attribution.
export function readSubmissionAttribution(body: Record<string, unknown>, hutkCookie?: string): SubmissionAttribution {
  const hutk = validHutk(hutkCookie) || validHutk(body.hutk);
  let campaign = campaignValues(body);
  // Older/cached clients may send only sourceUrl. Recover its campaign parameters
  // server-side, but never mix a later URL's fields into a saved landing snapshot.
  if (Object.keys(campaign).length === 0 && typeof body.sourceUrl === 'string') {
    try {
      const url = new URL(body.sourceUrl);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        campaign = campaignValuesFromSearch(url.search);
      }
    } catch {
      // An invalid source URL must not block an otherwise valid submission.
    }
  }
  return { ...campaign, ...(hutk ? { hutk } : {}) };
}

// Preserve one complete campaign snapshot, rather than mixing fields from different visits.
// sessionStorage survives page navigation/reloads in this tab, but not a new browser session.
export function captureLandingAttribution(): CampaignAttribution {
  if (typeof window === 'undefined') return {};
  if (landingAttribution) return { ...landingAttribution };

  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed: unknown = JSON.parse(stored);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const values = campaignValues(parsed as Record<string, unknown>);
        if (Object.keys(values).length > 0) {
          landingAttribution = values;
          return { ...values };
        }
      }
    }
  } catch {
    // Keep collection working in memory if storage is blocked or malformed.
  }

  const values = campaignValuesFromSearch(window.location.search || '');
  if (Object.keys(values).length > 0) {
    landingAttribution = values;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(values));
    } catch {
      // The in-memory snapshot still survives client-side navigation.
    }
  }
  return { ...values };
}

export function getSubmissionAttribution(): SubmissionAttribution {
  if (typeof window === 'undefined') return {};
  const campaign = captureLandingAttribution();
  let hutk: string | undefined;
  try {
    const cookie = document.cookie
      .split(';')
      .map(part => part.trim())
      .find(part => part.startsWith('hubspotutk='));
    if (cookie) hutk = validHutk(decodeURIComponent(cookie.slice('hubspotutk='.length)));
  } catch {
    // A missing, blocked or malformed cookie must not prevent a form submission.
  }
  return { ...campaign, ...(hutk ? { hutk } : {}) };
}
