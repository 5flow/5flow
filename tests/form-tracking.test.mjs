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
      process: { env: { HUBSPOT_ACCESS_TOKEN: 'test-token' } },
      require(name) {
        if (Object.hasOwn(mocks, name)) return mocks[name];
        if (name.startsWith('@/')) return loadTs(`${name.slice(2)}.ts`, globals, mocks);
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
    location: { pathname: '/contact', href: 'https://example.com/contact' },
    dataLayer: events,
    open() {},
  };
  const globals = {
    window,
    document: { referrer: '' },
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
        const value = index === 0 ? values : index === (kind === 'lead' ? 2 : 1) ? (step ?? 2) : initial;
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
    kind === 'lead' ? 'components/page/contact/LeadForm.tsx' : 'components/page/resources/DownloadLeadForm.tsx',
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
