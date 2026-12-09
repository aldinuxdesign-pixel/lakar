// Quick actions (paritas Figma ⌘/): palet pencarian aksi edit, tampilan, seleksi, halaman, dan layer. Daftar item
// disusun Viewer; komponen ini hanya menyaring (semua kata harus cocok), navigasi panah, dan Enter menjalankan.
import { useMemo, useRef, useState } from 'react';
import { Modal } from './NewFileDialog';

export type QuickItem = { id: string; label: string; group: string; hint?: string | undefined; disabled?: boolean | undefined; run: () => void };

/** Item yang cocok dengan `query`: setiap kata (huruf kecil) termuat di label/grup; layer hanya saat ada kueri. */
export function filterQuick(items: readonly QuickItem[], query: string, max = 60): QuickItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: QuickItem[] = [];
  for (const it of items) {
    if (!words.length && it.group === 'Layers') continue;
    const hay = `${it.label} ${it.group}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) out.push(it);
    if (out.length >= max) break;
  }
  // Awalan label yang cocok dengan kata pertama naik ke atas (urutan stabil selain itu).
  const first = words[0];
  return first ? [...out.filter((i) => i.label.toLowerCase().startsWith(first)), ...out.filter((i) => !i.label.toLowerCase().startsWith(first))] : out;
}

export function QuickActions({ items, onClose }: { items: readonly QuickItem[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => filterQuick(items, query), [items, query]);
  const cur = Math.min(active, Math.max(0, shown.length - 1));
  const run = (it: QuickItem | undefined) => {
    if (!it || it.disabled) return;
    onClose();
    it.run();
  };
  const move = (d: number) => {
    if (!shown.length) return;
    const next = (cur + d + shown.length) % shown.length;
    setActive(next);
    list.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  let lastGroup = '';
  return (
    <Modal label="Quick actions" onClose={onClose} className="quick-actions">
      <input
        data-autofocus
        className="quick-input"
        role="combobox"
        aria-expanded="true"
        aria-controls="quick-list"
        aria-activedescendant={shown[cur] ? `quick-${cur}` : undefined}
        placeholder="Search actions and layers…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            move(e.key === 'ArrowDown' ? 1 : -1);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            run(shown[cur]);
          }
        }}
      />
      <div ref={list} id="quick-list" role="listbox" aria-label="Results" className="quick-list">
        {shown.length === 0 && <div className="quick-empty">No matching actions</div>}
        {shown.map((it, i) => {
          const head = it.group !== lastGroup ? it.group : undefined;
          lastGroup = it.group;
          return (
            <div key={it.id} role="presentation">
              {head && <div className="quick-group">{head}</div>}
              <div
                id={`quick-${i}`}
                data-index={i}
                role="option"
                aria-selected={i === cur}
                aria-disabled={it.disabled || undefined}
                className={`quick-item${i === cur ? ' active' : ''}${it.disabled ? ' disabled' : ''}`}
                onMouseMove={() => i !== cur && setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => run(it)}
              >
                <span className="quick-label">{it.label}</span>
                {it.hint && <span className="quick-hint">{it.hint}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
