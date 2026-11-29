// Importer clipboard internal Lakar (spec-clipboard-internal): viewer menulis envelope
// `{"$lakar":1,"nodes":[…]}` ke text/plain lewat ClipboardItem (berdampingan dengan image/png).
// Node Lakar sudah berbentuk ImportedNode — mapping nyaris tanpa rugi: yang dibuang hanya `id`
// (op `add` membuat id baru) dan kunci tak dikenal di akar envelope. Banyak akar dibungkus satu
// frame: semua akar ber-x/y angka → `layout:'none'` dinormalisasi ke pojok kiri atas bbox
// (geometri relatif dipertahankan); ada akar tanpa x/y (asalnya anak flow) → `layout:'column'`
// hug sehingga urutan tetap terjaga.
import type { ImportedNode } from './html.js';
import type { PasteDropped } from './svg.js';

export class LakarImportError extends Error {}

export type LakarReport = { kind: 'lakar'; layers: number; autoLayout: number; texts: number; vectors: number; dropped: PasteDropped[] };
export type LakarImport = { node: ImportedNode; report: LakarReport };

/** Kunci penanda envelope clipboard internal. */
export const LAKAR_MARKER = '$lakar';

const isNode = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && typeof (v as { type?: unknown }).type === 'string' && typeof (v as { name?: unknown }).name === 'string';

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Salin node tanpa `id` (rekursif); properti lain diteruskan apa adanya. */
function stripIds(n: Record<string, unknown>): ImportedNode {
  const { id: _id, children, ...rest } = n;
  const kids = Array.isArray(children) ? children.filter((c): c is Record<string, unknown> => isNode(c)) : [];
  const out: ImportedNode = { ...(rest as ImportedNode) };
  if (kids.length) out.children = kids.map(stripIds);
  return out;
}

/** content JSON → ImportedNode; lempar LakarImportError bila bukan envelope internal yang sah. */
export function importLakar(content: string, opts: { name?: string } = {}): LakarImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new LakarImportError('content bukan JSON');
  }
  const env = parsed as Record<string, unknown> | null;
  if (!env || env[LAKAR_MARKER] !== 1 || !Array.isArray(env.nodes)) throw new LakarImportError('content bukan envelope clipboard Lakar');
  const roots = env.nodes.filter(isNode);
  if (!roots.length) throw new LakarImportError('envelope Lakar tanpa node sah (perlu type+name)');
  const kids = roots.map(stripIds);
  let root: ImportedNode;
  if (kids.length === 1) {
    root = kids[0]!;
  } else {
    const allPos = kids.every((k) => num(k.x) && num(k.y));
    const name = opts.name ?? `Pasted ${kids.length} layers`;
    if (allPos) {
      const minX = Math.min(...kids.map((k) => k.x as number));
      const minY = Math.min(...kids.map((k) => k.y as number));
      let w = 1;
      let h = 1;
      for (const k of kids) {
        k.x = Math.round((k.x as number) - minX);
        k.y = Math.round((k.y as number) - minY);
        k.position = 'absolute';
        w = Math.max(w, (k.x as number) + (num(k.width) ? k.width : 0));
        h = Math.max(h, (k.y as number) + (num(k.height) ? k.height : 0));
      }
      root = { type: 'frame', name, layout: 'none', width: Math.ceil(w), height: Math.ceil(h), children: kids };
    } else {
      root = { type: 'frame', name, layout: 'column', width: 'hug', height: 'hug', children: kids };
    }
  }
  let layers = 0;
  let autoLayout = 0;
  let texts = 0;
  let vectors = 0;
  const count = (n: ImportedNode) => {
    layers++;
    if (n.layout === 'row' || n.layout === 'column' || n.layout === 'grid') autoLayout++;
    if (n.type === 'text') texts++;
    if (n.type === 'path') vectors++;
    for (const c of n.children ?? []) count(c);
  };
  count(root);
  return { node: root, report: { kind: 'lakar', layers, autoLayout, texts, vectors, dropped: [] } };
}
