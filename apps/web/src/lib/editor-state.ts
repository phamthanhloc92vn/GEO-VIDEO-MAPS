import type { VideoSpec } from '@geovideo/scene-spec';

/**
 * The document being edited (spec + project name) with undo/redo. The spec may be temporarily
 * invalid while someone types; validation is separate (spec-validate.ts).
 */
export interface Doc {
  spec: VideoSpec;
  name: string;
}

export interface EditorState {
  present: Doc;
  past: Doc[];
  future: Doc[];
  /** Edits with the same key within COALESCE_MS share one undo step (typing in one field). */
  lastKey: string | null;
  lastAt: number;
}

export type EditorAction =
  | { type: 'edit'; patch: Partial<Doc>; key?: string; at?: number }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset'; doc: Doc };

export const HISTORY_LIMIT = 80;
export const COALESCE_MS = 1000;

export const initialEditorState = (doc: Doc): EditorState => ({
  present: doc,
  past: [],
  future: [],
  lastKey: null,
  lastAt: 0,
});

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'edit': {
      const next: Doc = { ...state.present, ...action.patch };
      if (next.spec === state.present.spec && next.name === state.present.name) return state;
      const at = action.at ?? Date.now();
      const coalesce =
        action.key !== undefined && action.key === state.lastKey && at - state.lastAt < COALESCE_MS;
      return {
        present: next,
        past: coalesce ? state.past : [...state.past, state.present].slice(-HISTORY_LIMIT),
        future: [],
        lastKey: action.key ?? null,
        lastAt: at,
      };
    }
    case 'undo': {
      const prev = state.past.at(-1);
      if (!prev) return state;
      return {
        present: prev,
        past: state.past.slice(0, -1),
        future: [state.present, ...state.future],
        lastKey: null,
        lastAt: 0,
      };
    }
    case 'redo': {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return {
        present: next,
        past: [...state.past, state.present],
        future: rest,
        lastKey: null,
        lastAt: 0,
      };
    }
    case 'reset':
      return initialEditorState(action.doc);
  }
}
