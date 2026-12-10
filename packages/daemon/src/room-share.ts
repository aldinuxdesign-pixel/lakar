// Share kolaborasi live (tombol Share ala Figma): file lokal dipindah ke room `@lakar/sync` dan link
// undangan dibagikan dengan akses edit atau view. Room punya dua capability token dari sync server:
// `token` (edit) dan `viewToken` (lihat saja) — `POST {sync}/api/rooms` dengan Bearer session sign-in
// (atau `LAKAR_CLOUD_KEY`, sama dengan share snapshot). Route di bawah `/viewer/*` → guard Origin otomatis.
import type { FastifyInstance } from 'fastify';
import { LakarError, SLUG_PATTERN, errorMessage, type LakarDocument } from '@lakar/schema';
import { z } from 'zod';
import { notFound } from './errors.js';
import type { ActivityBus } from './events.js';
import type { RoomRegistry } from './rooms.js';
import { ROOM_SLUG_PREFIX } from './rooms.js';
import { cloudAuth, cloudBase, type SessionStore } from './session.js';
import type { DocStore } from './store.js';
import { peekDocument } from './viewer.js';

/** Batas waktu panggilan ke sync server (create mengirim dokumen penuh). */
const SYNC_TIMEOUT_MS = 30_000;

/**
 * Basis URL HTTP sync server tanpa garis miring ujung. `LAKAR_SYNC_URL` bila diset (`off`/`none`/`false`
 * menonaktifkan); selain itu diturunkan dari cloud: host `api.<domain>` → `sync.<domain>` (tata letak
 * deploy resmi). Cloud mati atau host lain tanpa `LAKAR_SYNC_URL` → undefined (kolaborasi tidak tersedia).
 */
export function syncBase(env: NodeJS.ProcessEnv): string | undefined {
  const raw = env.LAKAR_SYNC_URL;
  if (raw !== undefined) {
    const v = raw.trim().replace(/\/+$/, '');
    if (!v || /^(off|none|false|disabled)$/i.test(v)) return undefined;
    return v.replace(/^ws(s?):\/\//i, 'http$1://');
  }
  const cloud = cloudBase(env);
  if (!cloud) return undefined;
  try {
    const u = new URL(cloud);
    if (!u.hostname.startsWith('api.')) return undefined;
    u.hostname = `sync.${u.hostname.slice(4)}`;
    return u.origin;
  } catch {
    return undefined;
  }
}

const syncMissing = () =>
  new LakarError('NOT_SUPPORTED', 'sync server untuk kolaborasi live tidak dikonfigurasi', {
    hint: 'set LAKAR_SYNC_URL di lakard ke sync server (mis. https://sync.lakar.dev), lalu coba lagi',
  });

export type RoomShareOptions = {
  docs: ReadonlyMap<string, LakarDocument>;
  store: DocStore;
  rooms: RoomRegistry;
  session?: SessionStore;
  activity?: ActivityBus;
  /** Sumber konfigurasi (default `process.env`); untuk tes. */
  env?: NodeJS.ProcessEnv;
  /** Fetch ke sync server (default `fetch` global); untuk tes. */
  fetchFn?: typeof fetch;
};

/** Link room untuk dialog Share: token per akses yang boleh dibagikan klien ini. */
export type RoomShareInfo = {
  slug: string;
  /** Origin sync server (ws/wss) — dipakai link undangan `#/join?server=…&token=…`. */
  server: string;
  /** Akses klien ini di room. */
  access: 'edit' | 'view';
  /** Token edit (hanya bila klien ini punya akses edit). */
  editToken?: string;
  /** Token lihat saja (dikenal bila room dibuat di sini, klien ini pemilik, atau masuk lewat link view). */
  viewToken?: string;
};

/** Panggil JSON ke sync server dengan kredensial cloud; error dipetakan ke LakarError (daemon tidak mati). */
async function syncCall(
  opts: RoomShareOptions,
  base: string,
  path: string,
  init: { method: 'GET' | 'POST'; body?: string },
): Promise<{ status: number; data: Record<string, unknown> | undefined; message?: string; hint?: string }> {
  const env = opts.env ?? process.env;
  const fetchFn = opts.fetchFn ?? fetch;
  const { authorization, session: used } = await cloudAuth(opts.session, env);
  let res: Response;
  try {
    res = await fetchFn(`${base}${path}`, {
      method: init.method,
      headers: { ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(authorization ? { authorization } : {}) },
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
    throw new LakarError('EXEC_ERROR', timeout ? `sync server ${base} tidak merespons dalam ${SYNC_TIMEOUT_MS / 1000} detik` : `sync server ${base} tidak bisa dihubungi: ${errorMessage(e)}`, {
      hint: 'periksa koneksi dan LAKAR_SYNC_URL, lalu coba lagi',
      retryable: true,
    });
  }
  let payload: { ok?: boolean; data?: Record<string, unknown>; error?: { message?: string; hint?: string } };
  try {
    payload = (await res.json()) as typeof payload;
  } catch {
    payload = {};
  }
  // Session basi (kedaluwarsa/dicabut): bersihkan dan kabari viewer, sama dengan share snapshot.
  if (res.status === 401 && used) {
    await opts.session?.clear().catch(() => {});
    opts.activity?.auth({ signedIn: false, reason: 'expired' });
  }
  return {
    status: res.status,
    data: res.ok && payload.ok === true ? payload.data : undefined,
    ...(payload.error?.message !== undefined ? { message: payload.error.message } : {}),
    ...(payload.error?.hint !== undefined ? { hint: payload.error.hint } : {}),
  };
}

const CreateBody = z.object({ slug: z.string().min(1) }).strict();

/**
 * `POST /viewer/rooms/create {slug}` → buat room dari dokumen lokal `slug` di sync server, gabung dengan token edit,
 *   dan kembalikan {@link RoomShareInfo} untuk slug room baru (dokumen lokal tidak diubah).
 * `GET /viewer/rooms/:slug/share` → link room yang sedang digabung (token edit/view yang boleh dibagikan).
 */
export function registerRoomShareRoutes(app: FastifyInstance, opts: RoomShareOptions): void {
  const env = () => opts.env ?? process.env;
  /** viewToken room yang dibuat lewat daemon ini (key: token edit) — pemilik tidak perlu bertanya ke server lagi. */
  const viewTokens = new Map<string, string>();

  app.post('/viewer/rooms/create', async (req, reply) => {
    const parsed = CreateBody.safeParse(req.body);
    if (!parsed.success) throw new LakarError('SCHEMA_INVALID', parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), { hint: 'kirim {slug} dokumen lokal' });
    const { slug } = parsed.data;
    if (!SLUG_PATTERN.test(slug)) throw notFound(`dokumen ${slug} tidak ada`, 'pakai slug dari GET /viewer/docs');
    if (opts.rooms.has(slug)) throw new LakarError('CONFLICT', `${slug} sudah berupa room bersama`, { hint: 'ambil link-nya lewat GET /viewer/rooms/:slug/share' });
    const base = syncBase(env());
    if (!base) throw syncMissing();
    const doc = opts.docs.get(slug) ?? (await peekDocument(opts.store, slug));
    if (!doc) throw notFound(`dokumen ${slug} tidak ada`, 'pakai slug dari GET /viewer/docs');
    const r = await syncCall(opts, base, '/api/rooms', { method: 'POST', body: `{"title":${JSON.stringify(slug)},"doc":${JSON.stringify(doc)}}` });
    const token = typeof r.data?.token === 'string' ? r.data.token : undefined;
    const viewToken = typeof r.data?.viewToken === 'string' ? r.data.viewToken : undefined;
    if (!token) {
      // Pola yang sama dengan share snapshot: EXPORT_FAILED + hint "sign in" → viewer menampilkan CTA sign-in.
      if (r.status === 401) throw new LakarError('EXPORT_FAILED', 'sync server menolak pembuatan room: perlu sign in ke Lakar Cloud', { hint: 'sign in dari Settings → Connections, lalu coba lagi' });
      throw new LakarError(r.status >= 500 ? 'EXEC_ERROR' : 'EXPORT_FAILED', `sync server menolak pembuatan room: ${r.message ?? `HTTP ${r.status}`}`, {
        hint: r.hint ?? 'periksa versi sync server, lalu coba lagi',
        retryable: r.status >= 500,
      });
    }
    if (viewToken) viewTokens.set(token, viewToken);
    const joined = await opts.rooms.join(base, token);
    const entry = opts.rooms.get(joined.slug);
    const info: RoomShareInfo = { slug: joined.slug, server: entry?.server ?? base, access: 'edit', editToken: token, ...(viewToken ? { viewToken } : {}) };
    return reply.code(200).send({ ok: true, data: info });
  });

  app.get('/viewer/rooms/:slug/share', async (req, reply) => {
    const { slug } = req.params as { slug: string };
    if (!slug.startsWith(ROOM_SLUG_PREFIX) || !SLUG_PATTERN.test(slug)) throw notFound(`room ${slug} tidak ada`, 'buat room dulu lewat POST /viewer/rooms/create');
    const entry = opts.rooms.get(slug);
    if (!entry) throw notFound(`room ${slug} tidak sedang digabung`, 'gabung lewat POST /viewer/rooms/join');
    const { token } = entry.client;
    const access = entry.client.access ?? 'view';
    if (access === 'view') return reply.code(200).send({ ok: true, data: { slug, server: entry.server, access, viewToken: token } satisfies RoomShareInfo });
    let viewToken = viewTokens.get(token);
    // Pemilik (atau admin key) boleh membaca meta room yang membawa viewToken; editor lain hanya bisa
    // membagikan link edit yang ia pegang — 401/403/404 di sini bukan error untuk dialog.
    const base = syncBase(env()) ?? entry.server.replace(/^ws(s?):\/\//i, 'http$1://');
    if (!viewToken) {
      const meta = await syncCall(opts, base, `/api/rooms/${encodeURIComponent(token)}`, { method: 'GET' }).catch(() => undefined);
      const v = meta?.data?.viewToken;
      if (typeof v === 'string' && v) {
        viewToken = v;
        viewTokens.set(token, v);
      }
    }
    return reply.code(200).send({ ok: true, data: { slug, server: entry.server, access, editToken: token, ...(viewToken ? { viewToken } : {}) } satisfies RoomShareInfo });
  });
}
