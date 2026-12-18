import { useRef, useState } from 'react';
import type { Edits } from './use-photo-gestures';

const undoLimit = 24;

export function usePhotoHistory(initial: Edits, onChange: (frame: Edits['frame'], layers: Edits['layers']) => void) {
  const [edits, setEdits] = useState(initial);
  const current = useRef(edits);
  const history = useRef<Edits[]>([]);
  const session = useRef<{ before: Edits; history: Edits[] }>(undefined);
  const [canUndo, setCanUndo] = useState(false);
  const textBefore = useRef<Edits>(undefined);

  function record(before: Edits, next: Edits) {
    if (before === next) return;
    if (history.current.length === undoLimit) history.current.shift();
    history.current.push(before);
    setCanUndo(true);
  }

  function publish(next: Edits) {
    // Text edits are committed as one undo step when the tool closes.
    if (textBefore.current && textBefore.current !== next) setCanUndo(true);
    current.current = next;
    setEdits(next);
    if (!session.current) onChange(next.frame, next.layers);
  }

  function beginTool() {
    session.current = { before: current.current, history: history.current };
    history.current = [];
    setCanUndo(false);
  }

  function closeTool(commit: boolean) {
    const saved = session.current;
    if (!saved) return;
    session.current = undefined;
    textBefore.current = undefined;
    if (commit) {
      history.current = [...saved.history, ...history.current].slice(-undoLimit);
      if (current.current !== saved.before) onChange(current.current.frame, current.current.layers);
    } else {
      history.current = saved.history;
      current.current = saved.before;
      setEdits(saved.before);
    }
    setCanUndo(history.current.length > 0);
  }

  function beginTextEdit() {
    textBefore.current = current.current;
  }

  function endTextEdit() {
    if (textBefore.current) record(textBefore.current, current.current);
    textBefore.current = undefined;
  }

  function undoLast() {
    const before = history.current.pop();
    if (before) publish(before);
    setCanUndo(history.current.length > 0);
  }

  return { beginTool, closeTool, edits, setEdits, current, textBefore, canUndo, record, publish, beginTextEdit, endTextEdit, undoLast };
}
