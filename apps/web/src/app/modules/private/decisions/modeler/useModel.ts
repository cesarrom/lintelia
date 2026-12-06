import { useCallback, useMemo, useState } from 'react';
import type { DecisionModel } from '@repo/dmn';

interface History { past: DecisionModel[]; present: DecisionModel; future: DecisionModel[]; last: { key: string; at: number } | null }
const LIMIT = 200;

/** The model being edited, with undo and redo. Edits of the same thing in a row are undone together. */
export function useModel(initial: DecisionModel) {
  const [history, setHistory] = useState<History>({ past: [], present: initial, future: [], last: null });
  const change = useCallback((next: DecisionModel, key = '') => setHistory((h) => {
    if (next === h.present) return h;
    const now = Date.now();
    const merges = !!key && h.last?.key === key && now - h.last.at < 1500 && h.past.length > 0;
    return { past: merges ? h.past : [...h.past.slice(-LIMIT), h.present], present: next, future: [], last: { key, at: now } };
  }), []);
  const undo = useCallback(() => setHistory((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past.at(-1)!, future: [h.present, ...h.future], last: null } : h)), []);
  const redo = useCallback(() => setHistory((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), last: null } : h)), []);
  /** Another model altogether (a version restored, a file imported): undoable too. */
  return useMemo(() => ({ model: history.present, change, undo, redo, canUndo: history.past.length > 0, canRedo: history.future.length > 0 }), [history, change, undo, redo]);
}
