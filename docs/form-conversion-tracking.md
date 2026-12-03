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
`hs_form_guid` is `null` with the Contacts API; when a HubSpot Forms API submission
is configured, the confirmed form GUID is returned by the API and included here.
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

The conversion-event configuration itself requires no new HubSpot properties.
Campaign attribution additionally requires the seven properties listed below.
Keep the existing server-side `HUBSPOT_ACCESS_TOKEN` and existing property mappings.

The website now sends its fixed form ID to `/api/hubspot-lead`. The API accepts only
the three known lead-form IDs. For Consulting, the existing `n5flow_form_type`
property receives `Consulting Form`, which already exists in the dropdown shown
by the account owner. Other lead forms retain the visitor's selected request type.
The selected request type is still included in the existing HubSpot form-message
property for Consulting. No contact properties named `form_id` or `business_unit`
are created by this implementation.

The podcast notification signup does not emit a Wave/Consulting conversion event,
but now shares the same campaign-attribution handling as all other website forms.

## Campaign fields on all forms

Create or verify these Contact properties in HubSpot as Single-line text, with
these exact internal names:

| Internal name | Suggested label                     |
| ------------- | ----------------------------------- |
| utm_source    | UTM Source                          |
| utm_medium    | UTM Medium                          |
| utm_campaign  | UTM Campaign                        |
| utm_content   | UTM Content                         |
| utm_term      | UTM Term                            |
| gclid         | Google Click ID                     |
| li_fat_id     | LinkedIn First-party Ad Tracking ID |

These names are used directly in the HubSpot property payload. They are not
automatically created by the website. Create them before deploying this feature;
unknown property names can cause HubSpot to reject a tagged submission. If the
account uses different internal names, update the mapping in `lib/hubspot.ts`
before deployment. Creating properties requires HubSpot property-edit permissions.

`LandingAttributionCapture` runs on every website page. The first nonempty set of
these URL parameters in a browser tab is stored as one complete snapshot in
sessionStorage. It survives internal navigation and reloads in that tab; it is not
long-term first-touch attribution across browser sessions. Later parameters do not
partially overwrite the first snapshot. If sessionStorage is unavailable, memory
preserves the snapshot during client-side navigation only. No new tracking cookies
are created by this implementation.

All form implementations render the named hidden inputs and read the saved values
again when constructing their JSON submission. This covers Contact, shared CTA,
Consulting, both download modals, and the podcast notification popup. All three API
routes normalize and forward the same allowlisted fields. Empty/unavailable values
are omitted from HubSpot writes rather than clearing existing contact properties.
Values are limited to 2048 characters. These fields are not added to GTM events.

If a cached client omits the dedicated campaign fields, all three API routes also
extract them from `sourceUrl` when it is a valid HTTP(S) URL. This fallback is used
only when no nonempty explicit campaign fields were received, so a saved landing
snapshot is never mixed with campaign parameters from a later page.

Website lead submissions also include readable UTM/click-ID lines in
`n5flow_form_message`. The existing notification template shown by the account
owner already includes this property, so those values can appear in its Message
section without changing the email template. Missing values and the visitor's
`hutk` are not included in the message. Separate email sections or notification
templates for other form types must be configured in HubSpot.

To verify saved attribution on a contact, search for each exact property in
HubSpot's View all properties screen. A populated source URL, a blank Campaigns
card, or an About panel that does not display the UTM fields is not evidence of
whether the dedicated property values were saved. UTM values alone do not attach
the contact to a native HubSpot marketing campaign.

## HubSpot cookie association (next activation step)

The existing `hubspotutk` cookie is read at submission time, sent as `hutk`, and
validated again server-side. The API also reads the first-party request cookie.
The cookie is never generated by this code, stored with campaign parameters, or
written as a custom Contact property. A missing or malformed cookie does not block
submission. Cookie availability continues to depend on the HubSpot tracking script
and the site's consent setup.

Cookie association is **not active through the Contacts API**. To activate it later,
configure `HUBSPOT_PORTAL_ID` and HubSpot form GUIDs in the server environment:

| Submission group       | Environment variable       |
| ---------------------- | -------------------------- |
| Contact and shared CTA | HUBSPOT_LEAD_FORM_ID       |
| Consulting             | HUBSPOT_CONSULTING_FORM_ID |
| Downloads              | HUBSPOT_DOWNLOAD_FORM_ID   |
| Podcast notification   | HUBSPOT_PODCAST_FORM_ID    |

Alternatively `HUBSPOT_FORM_ID` is a shared fallback for groups without an explicit
form GUID. The portal ID is numeric; a form GUID has the UUID format. Find the
portal/account ID in the HubSpot account menu and form GUIDs in the selected form's
embed code. These IDs are not private-app access tokens.

Before enabling this path, configure each target HubSpot form to accept its existing
contact properties and the seven new campaign properties. Its required fields,
spam prevention and privacy/consent settings must match the existing website flow.
Keep the existing token server-side and verify that it has Forms API access.

When a GUID is configured, the server uses HubSpot's authenticated Forms API with
`context.hutk` and the actual submitting `context.pageUri`, plus the existing
contact fields and campaign fields. It does not also create/update the contact via
the Contacts API. Existing explicit marketing-subscription handling is preserved.
A failed form request does not fall back to a second CRM write or produce a
successful conversion. Without a configured GUID, the server keeps using the
Contacts API and logs that cookie form context is unavailable.

Passing the cookie supports HubSpot visitor association; it does not force or
overwrite HubSpot's built-in Original Traffic Source properties. Confirm the
attribution result with an approved live test after setup.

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
