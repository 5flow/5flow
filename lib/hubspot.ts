import { ATTRIBUTION_FIELDS, readSubmissionAttribution, type SubmissionAttribution } from '@/lib/form-attribution';

export type DownloadLeadPayload = SubmissionAttribution & {
  email: string;
  formType: string;
  consentContact?: boolean;
  downloadedResource: string;
  downloadedResourceUrl: string;
  sourcePage?: string;
  sourceUrl?: string;
  referrer?: string;
};

export type WebsiteLeadPayload = SubmissionAttribution & {
  formId?: 'contact_page_main' | 'global_cta_demo' | 'consulting_talk_to_consultant';
  firstName?: string;
  lastName: string;
  email: string;
  phone?: string;
  company: string;
  position?: string;
  zip?: string;
  country: string;
  requestType: 'Demo' | 'General information' | 'Other' | string;
  message?: string;
  consentContact?: boolean;
  consentMarketing?: boolean;
  sourcePage?: string;
  sourceUrl?: string;
  referrer?: string;
};

export type PodcastNotificationPayload = SubmissionAttribution & {
  email: string;
  formType: string;
  sourcePage?: string;
  sourceUrl?: string;
  referrer?: string;
};

type HubSpotContactResponse = {
  id: string;
  properties?: Record<string, string | null>;
};

const DEFAULT_ONE_TO_ONE_SUBSCRIPTION_ID = '1265798245';

const HUBSPOT_CONTACT_PROPERTIES = {
  formType: 'n5flow_form_type',
  formSourceUrl: 'n5flow_form_source_url',
  formSourcePage: 'n5flow_form_source_page',
  formReferrer: 'n5flow_form_referrer',
  consentToContact: 'n5flow_consent_to_contact',
  companyName: 'n5flow_company_name',
  downloadedResource: 'n5flow_downloaded_resource',
  downloadedResourceUrl: 'n5flow_downloaded_resource_url',
  leadSourcePage: 'n5flow_lead_source_page',
  referrer: 'n5flow_referrer',
  podcastNotificationNewsletter: 'podcast_notification_newsletter',
} as const;

function getHubSpotToken() {
  const token = process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token) {
    throw new Error('Missing HubSpot env var: HUBSPOT_ACCESS_TOKEN');
  }
  return token;
}

function getOneToOneSubscriptionId() {
  return process.env.HUBSPOT_ONE_TO_ONE_SUBSCRIPTION_ID || DEFAULT_ONE_TO_ONE_SUBSCRIPTION_ID;
}

function attributionProperties(payload: SubmissionAttribution) {
  const attribution = readSubmissionAttribution(payload);
  return Object.fromEntries(
    ATTRIBUTION_FIELDS.filter(field => attribution[field]).map(field => [field, attribution[field]])
  );
}

function buildContactProperties(payload: DownloadLeadPayload) {
  return Object.fromEntries(
    Object.entries({
      ...attributionProperties(payload),
      email: payload.email,
      [HUBSPOT_CONTACT_PROPERTIES.formType]: payload.formType,
      [HUBSPOT_CONTACT_PROPERTIES.formSourceUrl]: payload.sourceUrl,
      [HUBSPOT_CONTACT_PROPERTIES.formSourcePage]: payload.sourcePage || payload.sourceUrl,
      [HUBSPOT_CONTACT_PROPERTIES.formReferrer]: payload.referrer || undefined,
      [HUBSPOT_CONTACT_PROPERTIES.consentToContact]: payload.consentContact === true ? 'true' : 'false',
      [HUBSPOT_CONTACT_PROPERTIES.downloadedResource]: payload.downloadedResource,
      [HUBSPOT_CONTACT_PROPERTIES.downloadedResourceUrl]: payload.downloadedResourceUrl,
      [HUBSPOT_CONTACT_PROPERTIES.leadSourcePage]: payload.sourcePage || payload.sourceUrl,
      [HUBSPOT_CONTACT_PROPERTIES.referrer]: payload.referrer || undefined,
    }).filter(([, value]) => value !== undefined && value !== '')
  );
}

function buildWebsiteLeadProperties(payload: WebsiteLeadPayload) {
  return Object.fromEntries(
    Object.entries({
      ...attributionProperties(payload),
      firstname: payload.firstName || undefined,
      lastname: payload.lastName,
      email: payload.email,
      phone: payload.phone || undefined,
      company: payload.company,
      [HUBSPOT_CONTACT_PROPERTIES.companyName]: payload.company,
      jobtitle: payload.position || undefined,
      zip: payload.zip || undefined,
      country: payload.country,
      [HUBSPOT_CONTACT_PROPERTIES.formType]:
        payload.formId === 'consulting_talk_to_consultant' ? 'Consulting Form' : payload.requestType,
      [HUBSPOT_CONTACT_PROPERTIES.formSourceUrl]: payload.sourceUrl,
      [HUBSPOT_CONTACT_PROPERTIES.formSourcePage]: payload.sourcePage || payload.sourceUrl,
      [HUBSPOT_CONTACT_PROPERTIES.formReferrer]: payload.referrer || undefined,
      [HUBSPOT_CONTACT_PROPERTIES.consentToContact]: payload.consentContact === true ? 'true' : 'false',
      n5flow_form_message: buildWebsiteLeadMessage(payload),
    }).filter(([, value]) => value !== undefined && value !== '')
  );
}

function buildPodcastNotificationProperties(payload: PodcastNotificationPayload) {
  return Object.fromEntries(
    Object.entries({
      ...attributionProperties(payload),
      email: payload.email,
      [HUBSPOT_CONTACT_PROPERTIES.formType]: payload.formType,
      [HUBSPOT_CONTACT_PROPERTIES.formSourceUrl]: payload.sourceUrl,
      [HUBSPOT_CONTACT_PROPERTIES.formSourcePage]: payload.sourcePage || payload.sourceUrl,
      [HUBSPOT_CONTACT_PROPERTIES.formReferrer]: payload.referrer || undefined,
      [HUBSPOT_CONTACT_PROPERTIES.leadSourcePage]: payload.sourcePage || payload.sourceUrl,
      [HUBSPOT_CONTACT_PROPERTIES.referrer]: payload.referrer || undefined,
      [HUBSPOT_CONTACT_PROPERTIES.podcastNotificationNewsletter]: 'true',
    }).filter(([, value]) => value !== undefined && value !== '')
  );
}

async function hubSpotFetch(path: string, init: RequestInit) {
  const res = await fetch(`https://api.hubapi.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${getHubSpotToken()}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
    cache: 'no-store',
  });

  const text = await res.text();
  const json = text ? JSON.parse(text) : null;

  return { res, json };
}

type SubmissionKind = 'lead' | 'consulting' | 'download' | 'podcast';
const FORM_ID_ENV: Record<SubmissionKind, string> = {
  lead: 'HUBSPOT_LEAD_FORM_ID',
  consulting: 'HUBSPOT_CONSULTING_FORM_ID',
  download: 'HUBSPOT_DOWNLOAD_FORM_ID',
  podcast: 'HUBSPOT_PODCAST_FORM_ID',
};
const warnedMissingForms = new Set<SubmissionKind>();

// Forms API context associates the existing visitor cookie with this submission.
// A hutk value sent as a CRM contact property would not establish that association.
async function submitConfiguredHubSpotForm(
  kind: SubmissionKind,
  properties: Record<string, string | undefined>,
  payload: SubmissionAttribution & { sourceUrl?: string }
) {
  const formGuid = process.env[FORM_ID_ENV[kind]] || process.env.HUBSPOT_FORM_ID;
  if (!formGuid) {
    if (!warnedMissingForms.has(kind)) {
      console.warn(`HubSpot ${kind} form GUID is not configured; using Contacts API without hutk form context.`);
      warnedMissingForms.add(kind);
    }
    return null;
  }

  const portalId = process.env.HUBSPOT_PORTAL_ID;
  if (!portalId || !/^\d+$/.test(portalId) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(formGuid)) {
    throw new Error(`Invalid HubSpot Forms API configuration for ${kind}`);
  }

  const hutk = readSubmissionAttribution(payload).hutk;
  let pageUri: string | undefined;
  try {
    const url = new URL(payload.sourceUrl || '');
    if (url.protocol === 'https:' || url.protocol === 'http:') pageUri = url.href;
  } catch {
    // A missing page URI does not prevent a form submission.
  }

  const response = await fetch(
    `https://api.hsforms.com/submissions/v3/integration/secure/submit/${portalId}/${formGuid}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${getHubSpotToken()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: Object.entries(properties)
          .filter(([, value]) => value !== undefined && value !== '')
          .map(([name, value]) => ({ objectTypeId: '0-1', name, value })),
        context: { ...(hutk ? { hutk } : {}), ...(pageUri ? { pageUri } : {}) },
      }),
      cache: 'no-store',
    }
  );

  // Never fall back to a second lead write after an unsuccessful/ambiguous form request.
  if (!response.ok) {
    throw new Error(`HubSpot ${kind} form submission failed: ${response.status}`);
  }
  return { formGuid };
}

async function subscribeToOneToOne(payload: {
  email: string;
  consent?: boolean;
  formLabel: string;
  consentLabel?: string;
}) {
  if (payload.consent !== true) return;

  const subscribe = await hubSpotFetch('/communication-preferences/v3/subscribe', {
    method: 'POST',
    body: JSON.stringify({
      emailAddress: payload.email,
      subscriptionId: getOneToOneSubscriptionId(),
      legalBasis: 'CONSENT_WITH_NOTICE',
      legalBasisExplanation: `Contact submitted the ${payload.formLabel} form and checked the 5Flow ${payload.consentLabel || 'communication consent'} checkbox.`,
    }),
  });

  if (!subscribe.res.ok) {
    throw new Error(`HubSpot subscription update failed: ${subscribe.res.status} ${JSON.stringify(subscribe.json)}`);
  }
}

export async function createOrUpdateHubSpotDownloadLead(payload: DownloadLeadPayload) {
  const properties = buildContactProperties(payload);
  const formResult = await submitConfiguredHubSpotForm('download', properties, payload);
  if (formResult) return formResult;

  const update = await hubSpotFetch(`/crm/v3/objects/contacts/${encodeURIComponent(payload.email)}?idProperty=email`, {
    method: 'PATCH',
    body: JSON.stringify({ properties }),
  });

  if (update.res.ok) {
    return update.json as HubSpotContactResponse;
  }

  if (update.res.status !== 404) {
    throw new Error(`HubSpot contact update failed: ${update.res.status} ${JSON.stringify(update.json)}`);
  }

  const create = await hubSpotFetch('/crm/v3/objects/contacts', {
    method: 'POST',
    body: JSON.stringify({ properties }),
  });

  if (!create.res.ok) {
    throw new Error(`HubSpot contact create failed: ${create.res.status} ${JSON.stringify(create.json)}`);
  }

  return create.json as HubSpotContactResponse;
}

export async function createOrUpdateHubSpotWebsiteLead(payload: WebsiteLeadPayload) {
  const properties = buildWebsiteLeadProperties(payload);
  const formResult = await submitConfiguredHubSpotForm(
    payload.formId === 'consulting_talk_to_consultant' ? 'consulting' : 'lead',
    properties,
    payload
  );
  if (formResult) {
    await subscribeToOneToOne({
      email: payload.email,
      consent: payload.consentMarketing,
      formLabel: 'website contact',
      consentLabel: 'marketing information subscription',
    });
    return formResult;
  }

  const update = await hubSpotFetch(`/crm/v3/objects/contacts/${encodeURIComponent(payload.email)}?idProperty=email`, {
    method: 'PATCH',
    body: JSON.stringify({ properties }),
  });

  if (update.res.ok) {
    await subscribeToOneToOne({
      email: payload.email,
      consent: payload.consentMarketing,
      formLabel: 'website contact',
      consentLabel: 'marketing information subscription',
    });
    return update.json as HubSpotContactResponse;
  }

  if (update.res.status !== 404) {
    throw new Error(`HubSpot contact update failed: ${update.res.status} ${JSON.stringify(update.json)}`);
  }

  const create = await hubSpotFetch('/crm/v3/objects/contacts', {
    method: 'POST',
    body: JSON.stringify({ properties }),
  });

  if (!create.res.ok) {
    throw new Error(`HubSpot contact create failed: ${create.res.status} ${JSON.stringify(create.json)}`);
  }

  await subscribeToOneToOne({
    email: payload.email,
    consent: payload.consentMarketing,
    formLabel: 'website contact',
    consentLabel: 'marketing information subscription',
  });

  return create.json as HubSpotContactResponse;
}

export async function createOrUpdateHubSpotPodcastNotificationLead(payload: PodcastNotificationPayload) {
  const properties = buildPodcastNotificationProperties(payload);
  const formResult = await submitConfiguredHubSpotForm('podcast', properties, payload);
  if (formResult) return formResult;

  const update = await hubSpotFetch(`/crm/v3/objects/contacts/${encodeURIComponent(payload.email)}?idProperty=email`, {
    method: 'PATCH',
    body: JSON.stringify({ properties }),
  });

  if (update.res.ok) {
    return update.json as HubSpotContactResponse;
  }

  if (update.res.status !== 404) {
    throw new Error(`HubSpot contact update failed: ${update.res.status} ${JSON.stringify(update.json)}`);
  }

  const create = await hubSpotFetch('/crm/v3/objects/contacts', {
    method: 'POST',
    body: JSON.stringify({ properties }),
  });

  if (!create.res.ok) {
    throw new Error(`HubSpot contact create failed: ${create.res.status} ${JSON.stringify(create.json)}`);
  }

  return create.json as HubSpotContactResponse;
}

function buildWebsiteLeadMessage(payload: WebsiteLeadPayload) {
  const attribution = readSubmissionAttribution(payload);
  const attributionLabels = {
    utm_source: 'UTM Source',
    utm_medium: 'UTM Medium',
    utm_campaign: 'UTM Campaign',
    utm_content: 'UTM Content',
    utm_term: 'UTM Term',
    gclid: 'Google Click ID',
    li_fat_id: 'LinkedIn Click ID',
  } as const;
  const lines = [
    payload.message ? `Message: ${payload.message}` : undefined,
    payload.requestType ? `Request Type: ${payload.requestType}` : undefined,
    `Subscribed to Marketing Information: ${payload.consentMarketing === true ? 'Yes' : 'No'}`,
    payload.zip ? `ZIP: ${payload.zip}` : undefined,
    ...ATTRIBUTION_FIELDS.filter(field => attribution[field]).map(
      field => `${attributionLabels[field]}: ${attribution[field]}`
    ),
    payload.sourcePage ? `Source Page: ${payload.sourcePage}` : undefined,
    payload.sourceUrl ? `Source URL: ${payload.sourceUrl}` : undefined,
    payload.referrer ? `Referrer: ${payload.referrer}` : undefined,
  ].filter(Boolean);

  return lines.join('\n');
}
