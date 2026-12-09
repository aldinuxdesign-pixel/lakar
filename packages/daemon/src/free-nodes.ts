// Node bebas (v20, spec-free-canvas-nodes): anak non-board halaman. Daftar board (list_boards, check, ekspor
// board) tetap hanya board; respons yang menyebut isi halaman menambah field `freeNodes` (AD-4: hanya menambah
// field) — dihilangkan bila halaman tidak punya node bebas, jadi respons dokumen lama tidak berubah.
import type { ResolvedDocument } from '@lakar/schema';

export type FreeNodeInfo = { id: string; name: string; type: string; page: string; x: number; y: number; width?: number; height?: number };

/** Node bebas semua halaman (urutan dokumen). */
export function freeNodes(doc: Pick<ResolvedDocument, 'pages'>): FreeNodeInfo[] {
  return doc.pages.flatMap((p) =>
    p.children
      .filter((c) => c.type !== 'board')
      .map((c) => {
        const n = c as { id: string; name: string; type: string; x?: unknown; y?: unknown; width?: unknown; height?: unknown };
        return {
          id: n.id,
          name: n.name,
          type: n.type,
          page: p.name,
          x: typeof n.x === 'number' ? n.x : 0,
          y: typeof n.y === 'number' ? n.y : 0,
          ...(typeof n.width === 'number' ? { width: n.width } : {}),
          ...(typeof n.height === 'number' ? { height: n.height } : {}),
        };
      }),
  );
}

/** `{freeNodes}` bila ada node bebas; `{}` bila tidak (respons lama tetap sama persis). */
export function freeNodesField(doc: Pick<ResolvedDocument, 'pages'>): { freeNodes?: FreeNodeInfo[] } {
  const list = freeNodes(doc);
  return list.length ? { freeNodes: list } : {};
}

/**
 * Anak halaman sebagai "board" untuk penelusur berbasis board (glyph, ikon, aset): board apa adanya; node bebas
 * dibungkus board semu satu anak (tanpa ukuran) — render sendiri me-mount node bebas tanpa pembungkus ini.
 */
export function boardLike<B extends { type: string; id: string; name: string }>(root: B): Extract<B, { type: 'board' }> {
  if (root.type === 'board') return root as Extract<B, { type: 'board' }>;
  return { type: 'board', id: root.id, name: root.name, x: 0, y: 0, width: 0, height: 'hug', children: [root] } as unknown as Extract<B, { type: 'board' }>;
}
