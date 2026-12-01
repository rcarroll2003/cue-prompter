// Google Drive access using Google Identity Services (browser-only OAuth).
// Only needs an OAuth Client ID (not secret). Read-only access.

const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const API = 'https://www.googleapis.com/drive/v3';

let gisPromise = null;
let tokenClient = null;
let token = null; // {value, expires}

function loadGis() {
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = resolve;
      s.onerror = () => { gisPromise = null; reject(new Error('Could not load Google sign-in (offline?)')); };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

try {
  const saved = JSON.parse(sessionStorage.getItem('drive-token') || 'null');
  if (saved && saved.expires > Date.now() + 60000) token = saved;
} catch { /* storage unavailable */ }

export function isSignedIn() {
  return !!token && token.expires > Date.now() + 60000;
}

export async function signIn(clientId, { interactive = true } = {}) {
  if (!clientId) throw new Error('Add your Google OAuth Client ID in Settings first.');
  if (isSignedIn()) return token.value;
  await loadGis();
  return new Promise((resolve, reject) => {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error) { reject(new Error(resp.error_description || resp.error)); return; }
        token = { value: resp.access_token, expires: Date.now() + resp.expires_in * 1000 };
        try { sessionStorage.setItem('drive-token', JSON.stringify(token)); } catch { /* ignore */ }
        resolve(token.value);
      },
      error_callback: (err) => reject(new Error(err.message || err.type || 'Sign-in cancelled')),
    });
    tokenClient.requestAccessToken({ prompt: interactive ? '' : 'none' });
  });
}

export function signOut() {
  if (token && window.google) window.google.accounts.oauth2.revoke(token.value, () => {});
  token = null;
  try { sessionStorage.removeItem('drive-token'); } catch { /* ignore */ }
}

async function api(path, clientId) {
  const t = await signIn(clientId);
  const res = await fetch(API + path, { headers: { Authorization: 'Bearer ' + t } });
  if (res.status === 401) {
    token = null;
    try { sessionStorage.removeItem('drive-token'); } catch { /* ignore */ }
    throw new Error('Google session expired, tap again to sign in.');
  }
  if (!res.ok) throw new Error(`Drive error ${res.status}`);
  return res;
}

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/** Most recently edited Google Docs, optionally filtered by name or folder. */
export async function listDocs(clientId, { search = '', folderName = '' } = {}) {
  const q = ["mimeType='application/vnd.google-apps.document'", 'trashed=false'];
  if (search) q.push(`name contains '${esc(search)}'`);
  if (folderName) {
    const fq = encodeURIComponent(`mimeType='application/vnd.google-apps.folder' and name='${esc(folderName)}' and trashed=false`);
    const folders = await (await api(`/files?q=${fq}&fields=files(id)&pageSize=10`, clientId)).json();
    if (!folders.files.length) throw new Error(`No Drive folder named "${folderName}"`);
    q.push('(' + folders.files.map((f) => `'${f.id}' in parents`).join(' or ') + ')');
  }
  const params = new URLSearchParams({
    q: q.join(' and '),
    orderBy: 'modifiedTime desc',
    pageSize: '50',
    fields: 'files(id,name,modifiedTime)',
  });
  const data = await (await api('/files?' + params, clientId)).json();
  return data.files;
}

/** Plain text of a Google Doc. */
export async function fetchDoc(clientId, id) {
  const res = await api(`/files/${encodeURIComponent(id)}/export?mimeType=text/plain`, clientId);
  return res.text();
}

export async function fetchMeta(clientId, id) {
  const res = await api(`/files/${encodeURIComponent(id)}?fields=id,name,modifiedTime`, clientId);
  return res.json();
}
