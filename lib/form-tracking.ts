import { isGermanPath } from '@/lib/i18n';

export const FORM_TRACKING = {
  contact: {
    event: 'hs_form_submission',
    form_id: 'contact_page_main',
    form_name: 'Contact / demo form',
    form_type: 'demo_request',
    form_location: 'page_body',
    business_unit: 'wave',
    asset_name: null,
  },
  globalCta: {
    event: 'hs_form_submission',
    form_id: 'global_cta_demo',
    form_name: 'Global CTA band',
    form_type: 'demo_request',
    form_location: 'global_cta_band',
    business_unit: 'wave',
    asset_name: null,
  },
  geoDownload: {
    event: 'hs_form_submission',
    form_id: 'download_geo_resource_commitment',
    form_name: 'Geo Resource Commitment',
    form_type: 'gated_download',
    form_location: 'modal',
    business_unit: 'wave',
    asset_name: 'Geo Resource Commitment',
  },
  artworkDownload: {
    event: 'hs_form_submission',
    form_id: 'download_artwork_process_checklist',
    form_name: 'Artwork process checklist',
    form_type: 'gated_download',
    form_location: 'modal',
    business_unit: 'wave',
    asset_name: 'Artwork process checklist',
  },
  consulting: {
    event: 'hs_form_submission_consulting',
    form_id: 'consulting_talk_to_consultant',
    form_name: 'Talk to a consultant',
    form_type: 'consulting_enquiry',
    form_location: 'anchor',
    business_unit: 'consulting',
    asset_name: null,
  },
} as const;

export type LeadFormTrackingKey = 'contact' | 'globalCta' | 'consulting';
export type DownloadFormTrackingKey = 'geoDownload' | 'artworkDownload';
export type FormTrackingKey = keyof typeof FORM_TRACKING;

export type FormSubmissionEvent = (typeof FORM_TRACKING)[FormTrackingKey] & {
  page_path: string;
  page_language: 'en' | 'de';
  hs_form_guid: string | null;
};

declare global {
  interface Window {
    dataLayer?: Array<Record<string, unknown>>;
  }
}

// Call only from the confirmed API-success branch, never from a render effect.
export function trackConfirmedFormSubmission(key: FormTrackingKey, pagePath: string) {
  if (typeof window === 'undefined') return;

  const event: FormSubmissionEvent = {
    ...FORM_TRACKING[key],
    page_path: pagePath,
    page_language: isGermanPath(pagePath) ? 'de' : 'en',
    // These custom forms use the CRM contacts API, not embedded HubSpot forms.
    hs_form_guid: null,
  };

  try {
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(event);
  } catch {
    // Analytics must not turn an accepted lead into a failed form submission.
    console.error('Unable to track confirmed form submission');
  }
}
