const GITHUB_API = 'https://api.github.com';

function getConfig() {
  const token = String(process.env.GITHUB_TOKEN || '').trim();
  const repo = String(process.env.GITHUB_STORAGE_REPO || '').trim().replace(/^\/+|\/+$/g, '');
  const branch = String(process.env.GITHUB_STORAGE_BRANCH || 'main').trim() || 'main';

  if (!token) throw new Error('GITHUB_TOKEN is not configured');
  if (!repo || !repo.includes('/')) {
    throw new Error('GITHUB_STORAGE_REPO must be configured as "owner/repo"');
  }

  const [owner, name, ...rest] = repo.split('/');
  if (!owner || !name || rest.length > 0) {
    throw new Error('GITHUB_STORAGE_REPO must be formatted as "owner/repo"');
  }

  return { token, owner, repo: name, branch };
}

function encodeRepoPath(filePath) {
  return String(filePath || '')
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
}

function githubHeaders(token, accept = 'application/vnd.github+json') {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'rymec-campus-navigator'
  };
}

function contentsUrl({ owner, repo }, filePath, branch) {
  const encodedPath = encodeRepoPath(filePath);
  const query = branch ? `?ref=${encodeURIComponent(branch)}` : '';
  return `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}${query}`;
}

async function getFileSha(cfg, filePath) {
  const res = await fetch(contentsUrl(cfg, filePath, cfg.branch), {
    method: 'GET',
    headers: githubHeaders(cfg.token),
    cache: 'no-store'
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GitHub metadata read failed (${res.status}): ${body.slice(0, 200)}`);
  }

  const data = await res.json();
  if (Array.isArray(data) || !data?.sha) {
    throw new Error(`Path "${filePath}" is not a file in GitHub storage`);
  }
  return data.sha;
}

/**
 * Reads raw file bytes from GitHub repository storage, or returns null when absent.
 */
export async function getStoredFile(filePath) {
  const cfg = getConfig();
  const res = await fetch(contentsUrl(cfg, filePath, cfg.branch), {
    method: 'GET',
    headers: githubHeaders(cfg.token, 'application/vnd.github.raw+json'),
    cache: 'no-store'
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GitHub file read failed (${res.status}): ${body.slice(0, 200)}`);
  }

  return Buffer.from(await res.arrayBuffer());
}

/**
 * Reads and parses a UTF-8 JSON file from GitHub repository storage, or returns null when absent.
 */
export async function getStoredJson(filePath) {
  const buf = await getStoredFile(filePath);
  if (!buf) return null;
  return JSON.parse(buf.toString('utf8'));
}

/**
 * Creates or overwrites a file in GitHub repository storage.
 */
export async function putStoredFile(filePath, content, commitMessage) {
  const cfg = getConfig();
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  const encodedContent = buffer.toString('base64');
  const message = commitMessage || `Update ${filePath}`;
  const url = contentsUrl(cfg, filePath);

  for (let attempt = 0; attempt < 2; attempt++) {
    const sha = await getFileSha(cfg, filePath);
    const payload = {
      message,
      content: encodedContent,
      branch: cfg.branch,
      ...(sha ? { sha } : {})
    };

    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        ...githubHeaders(cfg.token),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (res.status === 409 && attempt === 0) continue;

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`GitHub file write failed (${res.status}): ${body.slice(0, 200)}`);
    }

    return { pathname: filePath };
  }

  throw new Error('GitHub file write failed due to repeated conflicts');
}

/**
 * Deletes a file from GitHub repository storage if it exists.
 */
export async function deleteStoredFile(filePath, commitMessage) {
  const cfg = getConfig();
  const message = commitMessage || `Delete ${filePath}`;
  const url = contentsUrl(cfg, filePath);

  for (let attempt = 0; attempt < 2; attempt++) {
    const sha = await getFileSha(cfg, filePath);
    if (!sha) return false;

    const res = await fetch(url, {
      method: 'DELETE',
      headers: {
        ...githubHeaders(cfg.token),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        message,
        sha,
        branch: cfg.branch
      })
    });

    if (res.status === 404) return false;
    if (res.status === 409 && attempt === 0) continue;

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`GitHub file delete failed (${res.status}): ${body.slice(0, 200)}`);
    }

    return true;
  }

  throw new Error('GitHub file delete failed due to repeated conflicts');
}
