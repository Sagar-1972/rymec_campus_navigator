import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'node:crypto';
import { getStoredFile, getStoredJson, putStoredFile, deleteStoredFile } from '../api/_storage.js';
import locationsHandler from '../api/campus-locations.js';
import routesHandler from '../api/campus-routes.js';
import indoorMapsHandler from '../api/indoor-maps.js';

function makeRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(k, v) { headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

function makeAdminToken(secret) {
  const ts = String(Date.now());
  const sig = crypto.createHmac('sha256', secret).update(ts).digest('hex');
  return `${ts}.${sig}`;
}

describe('GitHub repository storage helper', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.GITHUB_TOKEN = 'test-token';
    process.env.GITHUB_STORAGE_REPO = 'Sagar-1972/rymec-data';
    process.env.GITHUB_STORAGE_BRANCH = 'campus-data';
    process.env.ADMIN_PASSWORD = 'test-admin-password';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('throws when required GitHub config is missing', async () => {
    delete process.env.GITHUB_TOKEN;
    await expect(getStoredJson('campus/locations.json')).rejects.toThrow('GITHUB_TOKEN');
    process.env.GITHUB_TOKEN = 'test-token';
    process.env.GITHUB_STORAGE_REPO = 'invalid-repo-name';
    await expect(getStoredJson('campus/locations.json')).rejects.toThrow('GITHUB_STORAGE_REPO');
  });

  it('returns null when stored file is missing (404)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('Not Found', { status: 404 }));
    await expect(getStoredFile('campus/missing.json')).resolves.toBeNull();
    await expect(getStoredJson('campus/missing.json')).resolves.toBeNull();
  });

  it('reads raw binary and JSON files from GitHub contents API', async () => {
    const sample = Buffer.from(JSON.stringify([{ id: 'main', name: 'Main Block' }]));
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(sample, { status: 200 }));

    const data = await getStoredJson('campus/locations.json');
    expect(data).toEqual([{ id: 'main', name: 'Main Block' }]);
    const [url, init] = globalThis.fetch.mock.calls[0];
    expect(url).toBe('https://api.github.com/repos/Sagar-1972/rymec-data/contents/campus/locations.json?ref=campus-data');
    expect(init.headers.Accept).toBe('application/vnd.github.raw+json');
    expect(init.headers.Authorization).toBe('Bearer test-token');
  });

  it('creates new files and retries once on 409 conflict', async () => {
    const fetchMock = vi.fn()
      // 1st attempt: GET sha returns existing sha, PUT returns 409 conflict
      .mockResolvedValueOnce(new Response(JSON.stringify({ sha: 'stale-sha' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Conflict' }), { status: 409 }))
      // 2nd attempt: GET sha returns latest sha, PUT succeeds
      .mockResolvedValueOnce(new Response(JSON.stringify({ sha: 'fresh-sha' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ content: { path: 'campus/routes.json' } }), { status: 200 }));
    globalThis.fetch = fetchMock;

    const result = await putStoredFile('campus/routes.json', '[]', 'Update routes');
    expect(result).toEqual({ pathname: 'campus/routes.json' });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    const retryPutBody = JSON.parse(fetchMock.mock.calls[3][1].body);
    expect(retryPutBody.sha).toBe('fresh-sha');
    expect(retryPutBody.branch).toBe('campus-data');
    expect(Buffer.from(retryPutBody.content, 'base64').toString('utf8')).toBe('[]');
  });

  it('deletes existing files and returns false when already absent', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ sha: 'abc123' }), { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('Not Found', { status: 404 }));
    globalThis.fetch = fetchMock;

    await expect(deleteStoredFile('campus/indoor-maps/old.png')).resolves.toBe(true);
    await expect(deleteStoredFile('campus/indoor-maps/missing.png')).resolves.toBe(false);
    const deleteBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(deleteBody.sha).toBe('abc123');
    expect(deleteBody.branch).toBe('campus-data');
  });

  it('serves default and saved data via campus-locations, campus-routes, and indoor-maps handlers', async () => {
    const token = makeAdminToken(process.env.ADMIN_PASSWORD);

    // 1. Default GET for locations and routes when absent
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('Not Found', { status: 404 }));
    const locRes = makeRes();
    await locationsHandler({ method: 'GET' }, locRes);
    expect(locRes.statusCode).toBe(200);
    expect(locRes.body).toEqual({ ok: true, places: null, source: 'default' });

    const routeRes = makeRes();
    await routesHandler({ method: 'GET' }, routeRes);
    expect(routeRes.statusCode).toBe(200);
    expect(routeRes.body).toEqual({ ok: true, routes: [], source: 'default' });

    // 2. PUT locations with valid admin token
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
      .mockResolvedValueOnce(new Response('{}', { status: 201 }));
    const putLocRes = makeRes();
    await locationsHandler({
      method: 'PUT',
      headers: { 'x-admin-token': token },
      body: { places: [{ id: 'p1', name: 'Library' }] }
    }, putLocRes);
    expect(putLocRes.statusCode).toBe(200);
    expect(putLocRes.body).toEqual({ ok: true, count: 1, pathname: 'campus/locations.json' });

    // 3. GET indoor-maps hydrates stored image bytes to data URL
    const tinyPng = Buffer.from([137, 80, 78, 71]);
    const indexJson = JSON.stringify([
      { id: 'im_1', building: 'Main Block', floor: 'Ground Floor', imagePath: 'campus/indoor-maps/main-gf.png', contentType: 'image/png' }
    ]);
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(new Response(indexJson, { status: 200 }))
      .mockResolvedValueOnce(new Response(tinyPng, { status: 200 }));
    const mapsRes = makeRes();
    await indoorMapsHandler({ method: 'GET' }, mapsRes);
    expect(mapsRes.statusCode).toBe(200);
    expect(mapsRes.body.ok).toBe(true);
    expect(mapsRes.body.maps).toHaveLength(1);
    expect(mapsRes.body.maps[0].image).toBe(`data:image/png;base64,${tinyPng.toString('base64')}`);
  });
});
