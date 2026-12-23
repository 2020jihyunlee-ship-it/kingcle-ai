import * as fs from 'fs';
import * as path from 'path';
import { RawNote } from './ManagerG';

const EXT = new Set(['.md', '.markdown', '.txt']);
const SKIP_DIR = new Set(['.git', '.obsidian', 'node_modules', '.trash', '.vscode']);
const MAX_FILES = 4000;
const MAX_TEXT = 8000;

/** 폴더를 재귀 스캔해 .md/.txt 노트를 RawNote[] 로 수집 */
export function collectNotes(root: string): RawNote[] {
  const notes: RawNote[] = [];
  const walk = (dir: string) => {
    if (notes.length >= MAX_FILES) return;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    for (const e of entries) {
      if (notes.length >= MAX_FILES) return;
      if (e.name.startsWith('.') && e.isDirectory()) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIR.has(e.name)) continue;
        walk(full);
      } else if (EXT.has(path.extname(e.name).toLowerCase())) {
        try {
          const raw = fs.readFileSync(full, 'utf-8');
          notes.push({ path: full, title: titleOf(raw, e.name), text: raw.slice(0, MAX_TEXT) });
        } catch { /* skip unreadable */ }
      }
    }
  };
  walk(root);
  return notes;
}

/** 제목: 첫 # 헤딩 → 없으면 파일명(확장자 제거) */
function titleOf(raw: string, filename: string): string {
  const m = raw.match(/^\s*#\s+(.+)$/m);
  if (m) return m[1].trim().slice(0, 80);
  return filename.replace(/\.(md|markdown|txt)$/i, '').trim();
}
