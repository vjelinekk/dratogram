import React, { useLayoutEffect, useMemo, useRef } from 'react';
import type { Note, Point } from '../../../src/core/model/types.js';
import { renderNoteMarkdown } from '../markdown.js';

export interface NoteCardProps {
  note: Note;
  position: Point;
  width: number;
  darkMode?: boolean;
  onDragStart: (e: React.PointerEvent, noteId: string) => void;
  onResizeStart: (e: React.PointerEvent, noteId: string, initialWidth: number) => void;
  onMeasure?: (noteId: string, size: { width: number; height: number }) => void;
}

export const NoteCard = React.memo(function NoteCard(props: NoteCardProps) {
  const { note, position, width, darkMode = true, onDragStart, onResizeStart, onMeasure } = props;

  const cardRef = useRef<HTMLDivElement | null>(null);
  const onMeasureRef = useRef(onMeasure);
  onMeasureRef.current = onMeasure;

  const renderedHtml = useMemo(
    () => renderNoteMarkdown(note.content, darkMode),
    [note.content, darkMode],
  );

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el || !onMeasureRef.current) return;

    const report = (): void => {
      onMeasureRef.current?.(note.id, {
        width: el.offsetWidth,
        height: el.offsetHeight,
      });
    };

    report();

    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => report());
    observer.observe(el);
    return () => observer.disconnect();
  }, [note.id, width, renderedHtml]);

  return (
    <div
      ref={cardRef}
      className="dg-note-card"
      data-note-id={note.id}
      style={{
        left: position.x,
        top: position.y,
        width,
      }}
      onPointerDown={(e) => onDragStart(e, note.id)}
    >
      {note.title ? (
        <div className="dg-note-header">
          <span className="dg-note-title">{note.title}</span>
        </div>
      ) : null}
      <div
        className="dg-note-body"
        dangerouslySetInnerHTML={{ __html: renderedHtml }}
      />
      <div
        className="dg-note-resize-handle"
        title="Změnit šířku poznámky"
        onPointerDown={(e) => {
          e.stopPropagation();
          onResizeStart(e, note.id, width);
        }}
      />
    </div>
  );
});
