import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ascClient, releaseToAppStore, loadScreenshots, waitForReviewVisibility } from './app-store-release.mjs';

const refData = {
  displayClasses: [
    { displayClassId: 'IPHONE_DYNAMIC_ISLAND_LARGE_DISPLAY', deviceFamily: 'IPHONE' },
    { displayClassId: 'IPHONE_FACE_ID_MEDIUM_DISPLAY', deviceFamily: 'IPHONE' },
    { displayClassId: 'IPAD_13_DISPLAY', deviceFamily: 'IPAD' },
  ],
  placementProfileGroups: [
    { placementProfileGroupId: 'IPHONE_LARGE', displayClassId: 'IPHONE_DYNAMIC_ISLAND_LARGE_DISPLAY' },
    { placementProfileGroupId: 'IPHONE_OLD', displayClassId: 'IPHONE_FACE_ID_MEDIUM_DISPLAY' },
    { placementProfileGroupId: 'IPAD_13', displayClassId: 'IPAD_13_DISPLAY' },
  ],
  placementTypes: [{ placementTypeId: 'APP_SCREENSHOT', specMappings: [
    { placementGroupId: 'IPHONE_LARGE', specs: ['spec-6.9'] },
    { placementGroupId: 'IPHONE_OLD', specs: ['spec-6.1'] },
    { placementGroupId: 'IPAD_13', specs: ['spec-ipad'] },
  ] }],
};

function fakeApi({ versions = [{ id: 'v1', attributes: { versionString: '1.9.0', appVersionState: 'PREPARE_FOR_SUBMISSION' } }], builds = [{ id: 'b2', attributes: { version: '200' } }, { id: 'b1', attributes: { version: '100' } }], active = [], openSubmission, items = [], imageSpec = 'spec-6.9', placements = [] } = {}) {
  const calls = [];
  const record = (method, target, body) => { calls.push({ method, path: new URL(target, 'https://x').pathname, body }); };
  const api = {
    calls,
    mutations: () => calls.filter(c => c.method !== 'GET').map(c => `${c.method} ${c.path}`),
    async get(target) {
      record('GET', target);
      const { pathname, searchParams } = new URL(target, 'https://x');
      if (pathname === '/v1/builds') {
        const exact = searchParams.get('filter[version]');
        api.buildFilter = exact;
        api.platformFilter = searchParams.get('filter[preReleaseVersion.platform]');
        return { data: exact ? builds.filter(b => b.attributes.version === exact) : builds };
      }
      if (pathname.endsWith('/appStoreVersions')) return { data: versions };
      if (pathname === '/v1/appStoreVersions/v1') return { data: versions[0] };
      if (pathname === '/v1/appStoreVersions/v1/build') return { data: { id: 'b2' } };
      if (pathname === '/v1/reviewSubmissions') {
        return { data: searchParams.get('filter[state]').includes('IN_REVIEW') ? active : (openSubmission ? [openSubmission] : []) };
      }
      if (pathname.endsWith('/appStoreReviewDetail')) return { data: { attributes: {
        notes: 'private notes', contactEmail: 'review@example.invalid', demoAccountName: 'private demo',
      } } };
      if (pathname.endsWith('/appStoreVersionLocalizations')) return { data: [{ id: 'loc', attributes: { locale: 'en-GB' } }] };
      if (pathname.endsWith('/assetLibrary')) return { data: { id: 'lib' } };
      if (pathname === '/v1/appAssetLibraryRefData') return { data: [{ attributes: refData }] };
      if (pathname.endsWith('/placements')) return { data: placements };
      if (pathname.startsWith('/v1/appAssetLibraryImages/')) return { data: { id: 'img', attributes: { state: 'PREPARE_FOR_SUBMISSION', specId: imageSpec } } };
      if (pathname.endsWith('/items')) return { data: items };
      throw new Error(`unexpected GET ${pathname}`);
    },
    async post(target, body) {
      record('POST', target, body);
      if (target === '/v1/appAssetLibraryImages') return { data: { id: 'img', attributes: { uploadOperations: [{ method: 'PUT', url: 'https://upload', offset: 0, length: 3 }] } } };
      if (target === '/v1/appAssetLibraryPlacements') return { data: { id: 'new-placement' } };
      if (target === '/v1/appStoreVersions') return { data: { id: 'created', attributes: { versionString: '1.12.0' } } };
      return { data: { id: 'sub' } };
    },
    async patch(target, body) { record('PATCH', target, body); return { data: {} }; },
    async delete(target) { record('DELETE', target); return null; },
    async upload(operation) { record('PUT', operation.url); },
  };
  return api;
}
const run = (api, options = {}) => releaseToAppStore(api, { appId: 'app', version: '1.12.0', log: () => {}, sleep: async () => {}, ...options });

test('stale draft is renamed, gets the latest build and is submitted for review', async () => {
  const api = fakeApi();
  assert.equal((await run(api)).status, 'submitted');
  assert.deepEqual(api.mutations(), [
    'PATCH /v1/appStoreVersions/v1',
    'PATCH /v1/appStoreVersions/v1/relationships/build',
    'POST /v1/reviewSubmissions',
    'POST /v1/reviewSubmissionItems',
    'PATCH /v1/reviewSubmissions/sub',
  ]);
  assert.equal(api.calls.find(c => c.path.endsWith('/relationships/build')).body.data.id, 'b2');
  assert.equal(api.calls.at(-1).body.data.attributes.submitted, true);
});

test('an exact build number is honoured and a missing one fails', async () => {
  const api = fakeApi();
  assert.equal((await run(api, { buildNumber: '100' })).buildId, 'b1');
  await assert.rejects(run(fakeApi(), { buildNumber: '999' }), /No processed build 999/);
});

test('a different version in review blocks without claiming the selected build', async () => {
  const api = fakeApi({ versions: [{ id: 'v1', attributes: { versionString: '1.11.0', appVersionState: 'WAITING_FOR_REVIEW' } }] });
  await assert.rejects(run(api), /1.11.0 is WAITING_FOR_REVIEW/);
  assert.deepEqual(api.mutations(), []);
});

test('only the exact build attached to the version is already in review', async () => {
  const api = fakeApi({ versions: [{ id: 'v1', attributes: { versionString: '1.12.0', appVersionState: 'IN_REVIEW' } }] });
  assert.equal((await run(api, { buildNumber: '200' })).status, 'already-in-review');
  await assert.rejects(run(api, { buildNumber: '100' }), /selected build is not attached/);
  assert.deepEqual(api.mutations(), []);
});

test('an active review submission blocks renaming the draft', async () => {
  const api = fakeApi({ active: [{ id: 'busy' }] });
  await assert.rejects(run(api), /a review submission is already waiting/);
  assert.deepEqual(api.mutations(), []);
});

test('dry run reports without mutating', async () => {
  const api = fakeApi();
  const lines = [];
  assert.equal((await run(api, { dryRun: true, log: line => lines.push(line) })).status, 'dry-run');
  assert.match(lines.join(' '), /Review contact complete: false/);
  assert.doesNotMatch(lines.join(' '), /private notes|review@example|private demo/);
  assert.deepEqual(api.mutations(), []);
});

test('release notes are only set once the app has a public release', async () => {
  const first = fakeApi();
  await run(first, { whatsNew: 'Fixes' });
  assert.ok(!first.mutations().includes('PATCH /v1/appStoreVersionLocalizations/loc'));

  const later = fakeApi({ versions: [
    { id: 'v0', attributes: { versionString: '1.11.0', appVersionState: 'READY_FOR_DISTRIBUTION' } },
    { id: 'v1', attributes: { versionString: '1.12.0', appVersionState: 'PREPARE_FOR_SUBMISSION' } },
  ] });
  await run(later, { whatsNew: 'Fixes' });
  assert.ok(later.mutations().includes('PATCH /v1/appStoreVersionLocalizations/loc'));
});

test('a new version is created when nothing is editable', async () => {
  const api = fakeApi({ versions: [{ id: 'v0', attributes: { versionString: '1.11.0', appVersionState: 'READY_FOR_DISTRIBUTION' } }] });
  await run(api);
  assert.equal(api.mutations()[0], 'POST /v1/appStoreVersions');
  assert.equal(api.mutations()[1], 'PATCH /v1/appStoreVersions/created/relationships/build');
});

test('rejected submissions are reused rather than duplicated', async () => {
  const api = fakeApi({ openSubmission: { id: 'rejected' } });
  await run(api);
  assert.ok(!api.mutations().includes('POST /v1/reviewSubmissions'));
  assert.ok(api.mutations().includes('PATCH /v1/reviewSubmissions/rejected'));
});

async function iphoneScreenshots() {
  const dir = await mkdtemp(path.join(tmpdir(), 'shots-'));
  await mkdir(path.join(dir, 'iphone'));
  await writeFile(path.join(dir, 'iphone', '01-progress.jpg'), 'abc');
  return loadScreenshots(dir);
}

test('screenshots go through the asset library and replace every stale iPhone placement', async () => {
  const screenshots = await iphoneScreenshots();
  assert.deepEqual(Object.keys(screenshots), ['IPHONE']);

  const api = fakeApi({ placements: [
    { id: 'old-large', attributes: { placementGroup: 'IPHONE_LARGE' } },
    { id: 'old-small', attributes: { placementGroup: 'IPHONE_OLD' } },
    { id: 'ipad', attributes: { placementGroup: 'IPAD_13' } },
  ] });
  await run(api, { screenshots });
  const mutations = api.mutations();
  const order = ['POST /v1/appAssetLibraryImages', 'PUT /', 'PATCH /v1/appAssetLibraryImages/img', 'POST /v1/appAssetLibraryPlacements',
    'DELETE /v1/appAssetLibraryPlacements/old-large', 'POST /v1/appAssetLibraryPlacementOrderingRequests', 'POST /v1/reviewSubmissions'];
  assert.deepEqual(order.map(m => mutations.indexOf(m)).every((i, n, all) => i >= 0 && (n === 0 || i > all[n - 1])), true);
  assert.ok(mutations.includes('DELETE /v1/appAssetLibraryPlacements/old-small'));
  assert.ok(!mutations.includes('DELETE /v1/appAssetLibraryPlacements/ipad'));
  assert.ok(!mutations.some(m => m.includes('appScreenshot')));
  assert.deepEqual(api.calls.find(c => c.path === '/v1/appAssetLibraryImages/img' && c.method === 'PATCH').body.data.attributes, { uploaded: true });
  assert.equal(api.calls.find(c => c.path === '/v1/appAssetLibraryPlacements' && c.method === 'POST').body.data.attributes.placementGroup, 'IPHONE_LARGE');
});

test('a screenshot matching no screenshot group for its device stops before placements change', async () => {
  const api = fakeApi({ imageSpec: 'spec-ipad', placements: [{ id: 'old-large', attributes: { placementGroup: 'IPHONE_LARGE' } }] });
  await assert.rejects(run(api, { screenshots: await iphoneScreenshots() }), /no IPHONE App Store screenshot group/);
  assert.ok(!api.mutations().some(m => m.includes('Placement')));
});

test('a rejected item is marked resolved before resubmitting', async () => {
  const api = fakeApi({
    openSubmission: { id: 'rejected' },
    items: [{ id: 'item', attributes: { state: 'REJECTED' }, relationships: { appStoreVersion: { data: { id: 'v1' } } } }],
  });
  await run(api);
  const mutations = api.mutations();
  assert.ok(!mutations.includes('POST /v1/reviewSubmissionItems'));
  assert.ok(mutations.indexOf('PATCH /v1/reviewSubmissionItems/item') < mutations.indexOf('PATCH /v1/reviewSubmissions/rejected'));
  assert.equal(api.calls.find(c => c.path === '/v1/reviewSubmissionItems/item').body.data.attributes.resolved, true);
});

test('a submission with unresolved issues for other items stops before any change', async () => {
  const api = fakeApi({
    openSubmission: { id: 'stuck', attributes: { state: 'UNRESOLVED_ISSUES' } },
    items: [{ id: 'cpp', attributes: { state: 'REJECTED' }, relationships: { appStoreVersion: { data: null } } }],
  });
  await assert.rejects(run(api), /unresolved issues/);
  assert.deepEqual(api.mutations(), []);
});

test('an exact build number is looked up server-side', async () => {
  const api = fakeApi();
  await run(api, { buildNumber: '100' });
  assert.equal(api.buildFilter, '100');
  assert.equal(api.platformFilter, 'IOS');
});

test('ascClient retries GETs on 5xx but never repeats writes', async () => {
  const calls = [];
  const statuses = [500, 503, 200];
  const fetchImpl = async (url, init) => {
    calls.push(init.method);
    const status = init.method === 'GET' ? statuses.shift() : 500;
    return { ok: status < 400, status, json: async () => ({ data: [] }), text: async () => 'boom' };
  };
  const api = ascClient({ token: 't', fetchImpl, sleep: async () => {} });
  assert.deepEqual(await api.get('/v1/reviewSubmissions'), { data: [] });
  assert.deepEqual(calls, ['GET', 'GET', 'GET']);
  await assert.rejects(api.post('/v1/reviewSubmissions', {}), /500/);
  assert.deepEqual(calls.slice(3), ['POST']);
});

test('a failed review submission lookup only stops when no version is in flight', async () => {
  const failing = api => {
    const get = api.get;
    api.get = target => target.startsWith('/v1/reviewSubmissions') ? Promise.reject(new Error('App Store Connect GET /v1/reviewSubmissions 500')) : get(target);
    return api;
  };
  const inReview = failing(fakeApi({ versions: [{ id: 'v1', attributes: { versionString: '1.12.0', appVersionState: 'WAITING_FOR_REVIEW' } }] }));
  assert.equal((await run(inReview)).status, 'already-in-review');
  const draft = failing(fakeApi());
  await assert.rejects(run(draft), /500/);
  assert.deepEqual(draft.mutations(), []);
});

test('automatic release is opt-in, verified before submission, and read-only in dry runs', async () => {
  const attributes = { versionString: '1.12.0', appVersionState: 'REJECTED', releaseType: 'MANUAL' };
  const api = fakeApi({ versions: [{ id: 'v1', attributes }] });
  await run(api, { automaticRelease: true, dryRun: true });
  assert.deepEqual(api.mutations(), []);
  await assert.rejects(run(api, { automaticRelease: true }), /Automatic release after approval was not confirmed/);
  assert.equal(api.mutations().some(m => m.startsWith('POST')), false);
  assert.deepEqual(api.calls.find(c => c.method === 'PATCH' && c.path === '/v1/appStoreVersions/v1').body.data.attributes,
    { releaseType: 'AFTER_APPROVAL' });
  attributes.releaseType = 'AFTER_APPROVAL';
  assert.equal((await run(api, { automaticRelease: true })).status, 'submitted');
});

test('retrying a screenshot reserves a new library name and keeps the original file name', async () => {
  const screenshots = await iphoneScreenshots();
  const names = new Set(['IPHONE 01-progress.jpg']);
  for (let attempt = 0; attempt < 2; attempt++) {
    const api = fakeApi();
    await run(api, { screenshots });
    const { fileName, referenceName } = api.calls.find(c => c.path === '/v1/appAssetLibraryImages').body.data.attributes;
    assert.equal(fileName, '01-progress.jpg');
    assert.ok(referenceName.startsWith('IPHONE 01-progress.jpg '));
    assert.ok(!names.has(referenceName));
    names.add(referenceName);
  }
});

test('readback tolerates a stale draft without submitting twice', async () => {
  const states = ['READY_FOR_REVIEW', 'READY_FOR_REVIEW', 'WAITING_FOR_REVIEW'];
  const api = { get: async target => {
    assert.equal(target, '/v1/appStoreVersions/version');
    return { data: { attributes: { appVersionState: states.shift() } } };
  } };
  const delays = [];
  await waitForReviewVisibility(api, 'version', ms => delays.push(ms));
  assert.deepEqual(delays, [5000, 5000]);
  assert.deepEqual(states, []);
});

test('a persistent draft eventually reaches the exact candidate gate', async () => {
  const api = { get: async () => ({ data: { attributes: { appStoreState: 'READY_FOR_REVIEW' } } }) };
  let waits = 0;
  await waitForReviewVisibility(api, 'version', () => { waits++; });
  assert.equal(waits, 11);
});
