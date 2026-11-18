# Confirmed form submission tracking

## Website implementation

`lib/form-tracking.ts` defines the static analytics identities for all five placements.
Forms push an event only after their own API returns an HTTP success and `{ ok: true }`.
The APIs await the existing HubSpot CRM operations before returning success. A synchronous
ref prevents overlapping submission requests. Tracking runs in the submission handler,
not in a success-state effect, so rerendering does not repeat the event.

| Placement         | Event                         | form_id                            | form_type          | form_location   | business_unit |
| ----------------- | ----------------------------- | ---------------------------------- | ------------------ | --------------- | ------------- |
| Contact           | hs_form_submission            | contact_page_main                  | demo_request       | page_body       | wave          |
| Shared CTA        | hs_form_submission            | global_cta_demo                    | demo_request       | global_cta_band | wave          |
| Geo download      | hs_form_submission            | download_geo_resource_commitment   | gated_download     | modal           | wave          |
| Artwork checklist | hs_form_submission            | download_artwork_process_checklist | gated_download     | modal           | wave          |
| Consulting        | hs_form_submission_consulting | consulting_talk_to_consultant      | consulting_enquiry | anchor          | consulting    |

Each payload also includes `form_name`, `page_path`, `page_language`, `hs_form_guid`,
and `asset_name`. The page path is captured when the request starts and excludes
domain, query parameters and hash. English routes report `en`; `/de` routes report
`de`. The IDs and readable analytics labels do not depend on heading copy.
`asset_name` is a fixed resource label for downloads and `null` for other forms.
`hs_form_guid` is `null`: these forms use the contacts API, not embedded HubSpot forms.
No visitor contact details are included in the data-layer payload.

The shared Contact layout defaults to the global CTA configuration. The Consulting
page explicitly overrides it. All pages using this layout, including application
pages and podcast detail pages, inherit the tracking automatically.

CMS download post 363 maps to Geo Resource Commitment; post 359 maps to the artwork
checklist. These public CMS IDs were checked during implementation. Fallback cards
have the same explicit tracking keys. When adding a new download or migrating CMS
records to new IDs, add its explicit configuration and update
`DOWNLOAD_TRACKING_BY_POST_ID` in `lib/cms/download.ts`. Unmapped downloads continue
to accept leads but do not emit one of these conversions until configured.

## HubSpot

No new HubSpot properties or HubSpot forms are required for this change. Keep the
existing server-side `HUBSPOT_ACCESS_TOKEN` and existing property mappings.

The website now sends its fixed form ID to `/api/hubspot-lead`. The API accepts only
the three known lead-form IDs. For Consulting, the existing `n5flow_form_type`
property receives `Consulting Form`, which already exists in the dropdown shown
by the account owner. Other lead forms retain the visitor's selected request type.
The selected request type is still included in the existing HubSpot form-message
property for Consulting. No contact properties named `form_id` or `business_unit`
are created by this implementation.

The podcast notification signup is outside this specification and is unchanged.

## GTM handoff (external configuration still required)

The installed container is `GTM-MG3FF2TP`. In that container:

1. Create Version 2 Data Layer Variables for `form_id`, `form_name`, `form_type`,
   `form_location`, `business_unit`, `page_path`, `page_language`, `hs_form_guid`,
   and `asset_name`. Suggested names: `DLV - form_id`, etc.
2. Create an exact-name Custom Event trigger for `hs_form_submission` and another
   for `hs_form_submission_consulting`. Disable regex matching.
3. Create separate GA4 Event tags using the corresponding event names and triggers.
   Use the existing Google tag/GA4 destination. Attach the data-layer variables as
   event parameters with their matching keys. The GUID is currently unavailable;
   do not substitute a HubSpot contact ID for it.
4. In GA4, configure the two received events as separate key events. Register
   event-scoped custom dimensions for the parameters the reporting team needs
   (for example form_id, form_name, form_type, form_location, business_unit and
   asset_name).
5. Route Wave ad conversion tags only through the Wave trigger. Create or connect
   separate Consulting conversions for Google Ads/LinkedIn as required by the
   campaign owner. Choose the team's intended conversion path so the same
   submission is not counted through both a GA4 import and a direct ad tag.
6. Use GTM Preview to validate both event types and their tags before publishing.
   Keep existing generic tracking until validation is complete; at cutover,
   remove the old generic trigger from conversion tags that these replace so
   one submission is not counted twice.

This code change does not edit or publish GTM, GA4, Google Ads or LinkedIn settings.

## Verification

Run `npm run test:forms` for the focused mocked submission tests. Also run
`npx tsc --noEmit --incremental false` and lint the changed TypeScript files.
These checks do not send real leads to HubSpot.

After deploying to a test environment, verify each of the five placements in GTM
Preview with approved test contact details. Confirm the lead is recorded in HubSpot,
each successful submission emits exactly its one expected event, and all payload
fields match the placement and page. Test missing fields, missing privacy consent,
intermediate steps, rapid repeated clicks, and API failure: these must not produce
a conversion. Check the shared CTA on multiple pages, including a German route.
