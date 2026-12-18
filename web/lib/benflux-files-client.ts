// Client du service benflux-files, à copier tel quel dans chaque application
// (Node 18+, aucune dépendance). Variables d'environnement attendues :
//   FILES_API_URL        ex. http://benflux-files.benflux-files-production.svc.cluster.local
//   FILES_SERVICE_NAME   nom de l'application chez benflux-files (ex. fluxchat)
//   FILES_SERVICE_SECRET secret propre à l'application (scellé)
import { createHash, createHmac, randomUUID } from 'crypto';

export type FileVisibility = 'public' | 'private';

export interface StoredFile {
  key: string;
  visibility: FileVisibility;
  url: string | null; // adresse publique (CDN) si public, sinon null
  size: number;
  contentType: string;
  sha256: string;
  originalName: string;
}

export class BenfluxFilesError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function cfg() {
  const base = (process.env.FILES_API_URL || '').replace(/\/+$/, '');
  const service = process.env.FILES_SERVICE_NAME || '';
  const secret = process.env.FILES_SERVICE_SECRET || '';
  if (!base || !service || !secret) throw new Error('benflux-files : FILES_API_URL, FILES_SERVICE_NAME et FILES_SERVICE_SECRET sont requis');
  return { base, service, secret };
}

async function call(method: string, pathWithQuery: string, body?: Buffer): Promise<Response> {
  const { base, service, secret } = cfg();
  const ts = Date.now().toString();
  const nonce = randomUUID();
  const bodyHash = createHash('sha256').update(body ?? Buffer.alloc(0)).digest('hex');
  const payload = ['v1', service, method, pathWithQuery, ts, nonce, bodyHash].join('\n');
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  const res = await fetch(base + pathWithQuery, {
    method,
    headers: {
      'x-files-service': service,
      'x-files-timestamp': ts,
      'x-files-nonce': nonce,
      'x-files-signature': signature,
      'content-type': 'application/octet-stream',
    },
    body: body ? new Uint8Array(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok && res.status !== 204) {
    const text = await res.text().catch(() => '');
    throw new BenfluxFilesError(res.status, `benflux-files ${method} ${pathWithQuery.split('?')[0]} : ${res.status} ${text.slice(0, 200)}`);
  }
  return res;
}

/** Envoie un fichier. folder : sous-dossier de l'application (ex. "avatars", "tickets/2026"). */
export async function uploadFile(
  body: Buffer,
  opts: { visibility: FileVisibility; folder: string; name?: string },
): Promise<StoredFile> {
  const q = new URLSearchParams({ visibility: opts.visibility, folder: opts.folder });
  if (opts.name) q.set('name', opts.name);
  const res = await call('POST', `/v1/files?${q.toString()}`, body);
  return (await res.json()) as StoredFile;
}

/** Lien temporaire vers un fichier privé (par défaut 5 min, au plus 1 h). */
export async function signedUrl(
  key: string,
  opts: { expiresSeconds?: number; download?: boolean; name?: string } = {},
): Promise<{ url: string; expiresAt: string }> {
  const q = new URLSearchParams({ key });
  if (opts.expiresSeconds) q.set('expires', String(opts.expiresSeconds));
  if (opts.download) q.set('download', '1');
  if (opts.name) q.set('name', opts.name);
  const res = await call('GET', `/v1/files/signed-url?${q.toString()}`);
  return (await res.json()) as { url: string; expiresAt: string };
}

/** Supprime un fichier. */
export async function deleteFile(key: string, visibility: FileVisibility): Promise<void> {
  const q = new URLSearchParams({ key, visibility });
  await call('DELETE', `/v1/files?${q.toString()}`);
}
