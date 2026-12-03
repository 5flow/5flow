import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const resolveDependency = createRequire(import.meta.url);
const testDirectory = path.dirname(fileURLToPath(import.meta.url));

// Exercise the real TypeScript modules without introducing a test dependency.
function loadTs(relativePath, globals = {}, mocks = {}) {
  const filename = path.resolve(testDirectory, '..', relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const sandboxModule = { exports: {} };
  vm.runInNewContext(
    source,
    {
      module: sandboxModule,
      exports: sandboxModule.exports,
      console,
      URL,
      URLSearchParams,
      process: { env: { HUBSPOT_ACCESS_TOKEN: 'test-token' } },
      require(name) {
        if (Object.hasOwn(mocks, name)) return mocks[name];
        if (name.startsWith('@/')) {
          const base = name.slice(2);
          const extension = fs.existsSync(path.resolve(testDirectory, '..', `${base}.ts`)) ? '.ts' : '.tsx';
          return loadTs(`${base}${extension}`, globals, mocks);
        }
        return resolveDependency(name);
      },
      ...globals,
    },
    { filename }
  );
  return sandboxModule.exports;
}

function formHarness(kind, { success = true, confirmed = true, valid = true, step, deferred = false } = {}) {
  const events = [];
  const requests = [];
  let release;
  const window = {
    location: {
      pathname: '/contact',
      href: 'https://example.com/contact',
      search:
        '?utm_source=linkedin&utm_medium=paid_social&utm_campaign=wave&utm_content=ad1&utm_term=artwork&gclid=google-click&li_fat_id=linkedin-click',
    },
    dataLayer: events,
    open() {},
  };
  const globals = {
    window,
    document: { referrer: '', cookie: 'hubspotutk=0123456789abcdef0123456789abcdef' },
    fetch: async (...args) => {
      requests.push(args);
      if (deferred)
        await new Promise(resolve => {
          release = resolve;
        });
      return { ok: success, json: async () => (success ? { ok: confirmed } : { error: 'Rejected' }) };
    },
  };
  const tracking = loadTs('lib/form-tracking.ts', globals);
  const values = {
    firstName: 'Test',
    lastName: 'Person',
    email: 'test@example.com',
    phoneCountryIso: 'in',
    phoneCountryCode: '+91',
    phone: '9876543210',
    company: 'Example',
    position: '',
    zip: '',
    country: 'India',
    requestType: 'Demo',
    message: '',
    consentPrivacy: valid,
    consentContact: false,
    consentMarketing: false,
  };
  let stateIndex = 0;
  const mocks = {
    react: {
      useState(initial) {
        const index = stateIndex++;
        const value =
          kind === 'podcast'
            ? index === 0
              ? true
              : index === 1
                ? values.email
                : initial
            : index === 0
              ? values
              : index === (kind === 'lead' ? 2 : 1)
                ? (step ?? 2)
                : initial;
        return [value, () => {}];
      },
      useRef: value => ({ current: value }),
      useMemo: fn => fn(),
      useEffect() {},
    },
    '@/lib/form-tracking': tracking,
    '@/lib/hubspot-browser': { identifyHubSpotVisitor() {} },
    '@/lib/countries': { countries: [] },
    '@/lib/phone-country-codes': { phoneCountryCodes: [] },
    '@/lib/utils': { cn: (...args) => args.filter(Boolean).join(' ') },
    sonner: { toast: { success() {}, error() {} } },
  };
  for (const name of [
    '@/components/core/localized-link',
    '@/components/ui/checkbox',
    '@/components/ui/button',
    '@/components/ui/input',
    '@/components/ui/textarea',
  ]) {
    mocks[name] = new Proxy(() => null, { get: () => () => null });
  }
  mocks['@/public/lottie/5flow_failed.json'] = {};
  mocks['@/public/lottie/5flow_submitted.json'] = {};
  const component = loadTs(
    kind === 'lead'
      ? 'components/page/contact/LeadForm.tsx'
      : kind === 'podcast'
        ? 'components/page/resources/PodcastNotificationPopup.tsx'
        : 'components/page/resources/DownloadLeadForm.tsx',
    globals,
    mocks
  ).default;
  const tree = component(
    kind === 'lead'
      ? { trackingKey: 'consulting' }
      : {
          item: { title: 'Editable CMS title', href: '/asset.pdf', trackingKey: 'geoDownload' },
          onClose() {},
        }
  );
  function findForm(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'form') return node;
    return [node.props?.children].flat(Infinity).map(findForm).find(Boolean);
  }
  return {
    events,
    requests,
    submit: () => findForm(tree).props.onSubmit({ preventDefault() {} }),
    release: () => release(),
  };
}

for (const kind of ['lead', 'download']) {
  test(`${kind}: confirmed success fires exactly one correctly identified event`, async () => {
    const form = formHarness(kind);
    await form.submit();
    assert.equal(form.events.length, 1);
    assert.equal(form.events[0].event, kind === 'lead' ? 'hs_form_submission_consulting' : 'hs_form_submission');
    assert.equal(
      form.events[0].form_id,
      kind === 'lead' ? 'consulting_talk_to_consultant' : 'download_geo_resource_commitment'
    );
    assert.equal(form.events[0].hs_form_guid, null);
    assert.equal('email' in form.events[0], false);
  });

  test(`${kind}: failed API response fires no conversion`, async () => {
    const form = formHarness(kind, { success: false });
    await form.submit();
    assert.equal(form.events.length, 0);
  });

  test(`${kind}: HTTP success without explicit success confirmation fires no conversion`, async () => {
    const form = formHarness(kind, { confirmed: false });
    await form.submit();
    assert.equal(form.events.length, 0);
  });

  test(`${kind}: missing required privacy consent sends no request or conversion`, async () => {
    const form = formHarness(kind, { valid: false });
    await form.submit();
    assert.equal(form.requests.length, 0);
    assert.equal(form.events.length, 0);
  });

  test(`${kind}: intermediate step does not submit or track`, async () => {
    const form = formHarness(kind, { step: 1 });
    await form.submit();
    assert.equal(form.requests.length, 0);
    assert.equal(form.events.length, 0);
  });

  test(`${kind}: repeated submit while awaiting the API sends one request`, async () => {
    const form = formHarness(kind, { deferred: true });
    const pending = form.submit();
    await form.submit();
    assert.equal(form.requests.length, 1);
    form.release();
    await pending;
    assert.equal(form.events.length, 1);
  });
}

test('all five configurations include required fields and report the route language', () => {
  const window = { dataLayer: [] };
  const tracking = loadTs('lib/form-tracking.ts', { window });
  for (const key of Object.keys(tracking.FORM_TRACKING)) {
    tracking.trackConfirmedFormSubmission(key, '/de/products/wave');
  }
  assert.equal(window.dataLayer.length, 5);
  for (const event of window.dataLayer) {
    assert.equal(event.page_language, 'de');
    assert.equal(event.page_path, '/de/products/wave');
    for (const field of [
      'form_id',
      'form_name',
      'form_type',
      'form_location',
      'business_unit',
      'asset_name',
      'hs_form_guid',
    ]) {
      assert.ok(Object.hasOwn(event, field), field);
    }
  }
});

test('Consulting uses its existing HubSpot dropdown option and preserves the selected request in the message', async () => {
  const requests = [];
  const hubspot = loadTs('lib/hubspot.ts', {
    fetch: async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body) });
      return { ok: true, text: async () => JSON.stringify({ id: 'test-contact' }) };
    },
  });
  const payload = {
    email: 'test@example.com',
    lastName: 'Person',
    company: 'Example',
    country: 'India',
    requestType: 'Demo',
  };
  await hubspot.createOrUpdateHubSpotWebsiteLead({ ...payload, formId: 'consulting_talk_to_consultant' });
  await hubspot.createOrUpdateHubSpotWebsiteLead({ ...payload, formId: 'contact_page_main' });
  assert.equal(requests[0].body.properties.n5flow_form_type, 'Consulting Form');
  assert.match(requests[0].body.properties.n5flow_form_message, /Request Type: Demo/);
  assert.equal(requests[1].body.properties.n5flow_form_type, 'Demo');
});

const campaign = {
  utm_source: 'linkedin',
  utm_medium: 'paid_social',
  utm_campaign: 'wave',
  utm_content: 'ad1',
  utm_term: 'artwork',
  gclid: 'google-click',
  li_fat_id: 'linkedin-click',
};
const hutk = '0123456789abcdef0123456789abcdef';

function attributionBrowser(search = `?${new URLSearchParams(campaign)}`) {
  const storage = new Map();
  const window = {
    location: { search },
    sessionStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
  };
  const document = { cookie: `unrelated=other; hubspotutk=${hutk}` };
  return { window, document, storage };
}

test('landing attribution survives navigation, reloads, and later campaign parameters without mixing campaigns', () => {
  const browser = attributionBrowser();
  const attribution = loadTs('lib/form-attribution.ts', browser);
  assert.deepEqual(JSON.parse(JSON.stringify(attribution.captureLandingAttribution())), campaign);
  browser.window.location.search = '';
  assert.equal(attribution.getSubmissionAttribution().utm_source, 'linkedin');
  // A new module simulates reloading the page with the same tab session storage.
  const reloaded = loadTs('lib/form-attribution.ts', browser);
  browser.window.location.search = '?utm_source=google&utm_campaign=other';
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded.captureLandingAttribution())), campaign);
});

test('direct visits submit no invented campaign values and a fresh tab starts a fresh campaign', () => {
  const direct = loadTs('lib/form-attribution.ts', attributionBrowser(''));
  assert.deepEqual(Object.keys(direct.captureLandingAttribution()), []);
  const fresh = loadTs('lib/form-attribution.ts', attributionBrowser('?utm_source=google'));
  assert.deepEqual(JSON.parse(JSON.stringify(fresh.captureLandingAttribution())), { utm_source: 'google' });
});

test('blocked storage preserves attribution during client navigation without preventing submission', () => {
  const browser = attributionBrowser();
  browser.window.sessionStorage = {
    getItem() {
      throw new Error('Storage disabled');
    },
    setItem() {
      throw new Error('Storage disabled');
    },
  };
  const attribution = loadTs('lib/form-attribution.ts', browser);
  attribution.captureLandingAttribution();
  browser.window.location.search = '';
  assert.equal(attribution.getSubmissionAttribution().gclid, campaign.gclid);
});

test('cookie is read at submission time, never invented or persisted with campaign parameters', () => {
  const browser = attributionBrowser();
  browser.document.cookie = '';
  const attribution = loadTs('lib/form-attribution.ts', browser);
  assert.equal(attribution.getSubmissionAttribution().hutk, undefined);
  browser.document.cookie = `hubspotutk=${hutk}`;
  assert.equal(attribution.getSubmissionAttribution().hutk, hutk);
  assert.equal(
    [...browser.storage.values()].some(value => value.includes('hutk')),
    false
  );
  browser.document.cookie = 'hubspotutk=%bad';
  assert.equal(attribution.getSubmissionAttribution().hutk, undefined);
});

test('attribution normalization accepts only bounded strings and never writes empty campaign properties', () => {
  const attribution = loadTs('lib/form-attribution.ts');
  const result = attribution.readSubmissionAttribution(
    {
      utm_source: '  linkedin  ',
      utm_medium: '',
      utm_campaign: 'a'.repeat(3000),
      utm_content: {},
      utm_term: ['bad'],
      gclid: null,
      li_fat_id: false,
      hutk: 'invalid',
      unwanted: 'drop',
    },
    hutk
  );
  assert.equal(result.utm_source, 'linkedin');
  assert.equal(result.utm_campaign.length, 2048);
  assert.equal(result.hutk, hutk);
  assert.equal(Object.keys(result).length, 3);
});

for (const kind of ['lead', 'download', 'podcast']) {
  test(`${kind}: actual form submission includes all seven campaign fields and existing hutk`, async () => {
    const form = formHarness(kind);
    await form.submit();
    assert.equal(form.requests.length, 1);
    const body = JSON.parse(form.requests[0][1].body);
    for (const [key, value] of Object.entries(campaign)) assert.equal(body[key], value, key);
    assert.equal(body.hutk, hutk);
  });
}

const apiCases = [
  [
    'hubspot-lead',
    'createOrUpdateHubSpotWebsiteLead',
    {
      firstName: 'Test',
      lastName: 'Person',
      email: 'test@example.com',
      phone: '+91 9876543210',
      company: 'Example',
      country: 'India',
      requestType: 'Demo',
      consentPrivacy: true,
    },
  ],
  [
    'download-lead',
    'createOrUpdateHubSpotDownloadLead',
    {
      email: 'test@example.com',
      consentPrivacy: true,
      downloadedResource: 'Resource',
      downloadedResourceUrl: 'https://example.com/asset.pdf',
    },
  ],
  ['podcast-notification', 'createOrUpdateHubSpotPodcastNotificationLead', { email: 'test@example.com' }],
];

for (const [routeName, handlerName, body] of apiCases) {
  test(`${routeName}: API preserves campaign fields and prefers the request's HubSpot cookie`, async () => {
    let submitted;
    const route = loadTs(
      `app/api/${routeName}/route.ts`,
      {},
      {
        'next/server': { NextResponse: { json: (value, options) => ({ value, status: options?.status ?? 200 }) } },
        '@/lib/hubspot': {
          [handlerName]: async payload => {
            submitted = payload;
            return { id: 'contact' };
          },
        },
      }
    );
    const response = await route.POST({
      json: async () => ({ ...body, ...campaign, hutk: '00000000000000000000000000000000' }),
      cookies: { get: () => ({ value: hutk }) },
    });
    assert.equal(response.status, 200);
    for (const [key, value] of Object.entries(campaign)) assert.equal(submitted[key], value, key);
    assert.equal(submitted.hutk, hutk);
  });
}

test('CRM fallback sends campaign properties for all form types and never sends hutk as a contact property', async () => {
  const writes = [];
  const hubspot = loadTs('lib/hubspot.ts', {
    console: { ...console, warn() {} },
    fetch: async (_url, init) => {
      writes.push(JSON.parse(init.body).properties);
      return { ok: true, text: async () => JSON.stringify({ id: 'contact' }) };
    },
  });
  await hubspot.createOrUpdateHubSpotWebsiteLead({ ...apiCases[0][2], ...campaign, hutk });
  await hubspot.createOrUpdateHubSpotDownloadLead({ ...apiCases[1][2], formType: 'Download', ...campaign, hutk });
  await hubspot.createOrUpdateHubSpotPodcastNotificationLead({
    ...apiCases[2][2],
    formType: 'Podcast notification newsletter',
    ...campaign,
    hutk,
  });
  assert.equal(writes.length, 3);
  for (const properties of writes) {
    for (const [key, value] of Object.entries(campaign)) assert.equal(properties[key], value, key);
    assert.equal('hutk' in properties, false);
  }
});

test('configured Forms API sends hutk in context with campaign fields and no duplicate CRM write', async () => {
  const requests = [];
  const formGuid = '12345678-1234-1234-1234-123456789abc';
  const hubspot = loadTs('lib/hubspot.ts', {
    process: { env: { HUBSPOT_ACCESS_TOKEN: 'test-token', HUBSPOT_PORTAL_ID: '123456', HUBSPOT_FORM_ID: formGuid } },
    fetch: async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body) });
      return { ok: true };
    },
  });
  const result = await hubspot.createOrUpdateHubSpotDownloadLead({
    ...apiCases[1][2],
    formType: 'Download',
    ...campaign,
    hutk,
    sourceUrl: 'https://example.com/resources/downloads',
  });
  assert.equal(result.formGuid, formGuid);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, `https://api.hsforms.com/submissions/v3/integration/secure/submit/123456/${formGuid}`);
  assert.equal(requests[0].body.context.hutk, hutk);
  assert.equal(requests[0].body.context.pageUri, 'https://example.com/resources/downloads');
  const fields = Object.fromEntries(requests[0].body.fields.map(field => [field.name, field.value]));
  for (const [key, value] of Object.entries(campaign)) assert.equal(fields[key], value, key);
  assert.equal('hutk' in fields, false);
});

test('failed configured form submission is rejected without a fallback duplicate write', async () => {
  let requests = 0;
  const hubspot = loadTs('lib/hubspot.ts', {
    process: {
      env: {
        HUBSPOT_ACCESS_TOKEN: 'test-token',
        HUBSPOT_PORTAL_ID: '123456',
        HUBSPOT_FORM_ID: '12345678-1234-1234-1234-123456789abc',
      },
    },
    fetch: async () => {
      requests++;
      return { ok: false, status: 400 };
    },
  });
  await assert.rejects(
    hubspot.createOrUpdateHubSpotPodcastNotificationLead({
      email: 'test@example.com',
      formType: 'Podcast notification newsletter',
      hutk,
    }),
    /submission failed/
  );
  assert.equal(requests, 1);
});

test('source URL fallback recovers all seven fields for clients that omit the attribution payload', () => {
  const attribution = loadTs('lib/form-attribution.ts');
  const result = attribution.readSubmissionAttribution({
    sourceUrl: `https://www.5flowtech.com/?${new URLSearchParams(campaign)}`,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), campaign);
});

test('source URL fallback never mixes a later campaign into an explicit landing snapshot', () => {
  const attribution = loadTs('lib/form-attribution.ts');
  const result = attribution.readSubmissionAttribution({
    utm_source: 'original-source',
    sourceUrl: 'https://www.5flowtech.com/?utm_source=later-source&utm_medium=later-medium&gclid=later-click',
  });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { utm_source: 'original-source' });
});

test('malformed or non-HTTP source URLs do not create attribution or block submissions', () => {
  const attribution = loadTs('lib/form-attribution.ts');
  for (const sourceUrl of ['not a URL', 'javascript:alert(1)?utm_source=bad', null, { utm_source: 'bad' }]) {
    assert.deepEqual(Object.keys(attribution.readSubmissionAttribution({ sourceUrl })), []);
  }
});

for (const [routeName, handlerName, body] of apiCases) {
  test(`${routeName}: API recovers campaign fields from the source URL when hidden values are absent`, async () => {
    let submitted;
    const route = loadTs(
      `app/api/${routeName}/route.ts`,
      {},
      {
        'next/server': { NextResponse: { json: (value, options) => ({ value, status: options?.status ?? 200 }) } },
        '@/lib/hubspot': {
          [handlerName]: async payload => {
            submitted = payload;
            return { id: 'contact' };
          },
        },
      }
    );
    const response = await route.POST({
      json: async () => ({ ...body, sourceUrl: `https://www.5flowtech.com/?${new URLSearchParams(campaign)}` }),
      cookies: { get: () => undefined },
    });
    assert.equal(response.status, 200);
    for (const [key, value] of Object.entries(campaign)) assert.equal(submitted[key], value, key);
  });
}

test('notification message and dedicated contact fields contain the same campaign values, excluding hutk', async () => {
  const writes = [];
  const hubspot = loadTs('lib/hubspot.ts', {
    console: { ...console, warn() {} },
    fetch: async (_url, init) => {
      writes.push(JSON.parse(init.body).properties);
      return { ok: true, text: async () => JSON.stringify({ id: 'contact' }) };
    },
  });
  await hubspot.createOrUpdateHubSpotWebsiteLead({
    ...apiCases[0][2],
    hutk,
    sourceUrl: `https://www.5flowtech.com/?${new URLSearchParams(campaign)}`,
  });
  const properties = writes[0];
  for (const [key, value] of Object.entries(campaign)) assert.equal(properties[key], value, key);
  for (const expected of [
    'UTM Source: linkedin',
    'UTM Medium: paid_social',
    'UTM Campaign: wave',
    'UTM Content: ad1',
    'UTM Term: artwork',
    'Google Click ID: google-click',
    'LinkedIn Click ID: linkedin-click',
  ])
    assert.ok(properties.n5flow_form_message.split('\n').includes(expected), expected);
  assert.equal(properties.n5flow_form_message.includes(hutk), false);
});
