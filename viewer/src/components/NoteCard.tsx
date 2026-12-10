import React, { useCallback, useMemo, useRef } from 'react';
import type { Note, Point } from '../../../src/core/model/index.js';
import type { Size } from '../geometry/bounds.js';
import { renderNoteMarkdown } from '../geometry/markdown.js';
import { useElementSize } from '../hooks/useElementSize.js';

export interface NoteCardProps {
    note: Note;
    position: Point;
    width: number;
    darkMode?: boolean;
    onDragStart: (e: React.PointerEvent, noteId: string) => void;
    onResizeStart: (e: React.PointerEvent, noteId: string, initialWidth: number) => void;
    onMeasure?: (noteId: string, size: { width: number; height: number }) => void;
}

/** Draggable and horizontally resizable markdown sticky note card. */
export const NoteCard = React.memo(function NoteCard(props: NoteCardProps) {
    const { note, position, width, darkMode = true, onDragStart, onResizeStart, onMeasure } = props;

    const cardRef = useRef<HTMLDivElement | null>(null);
    const renderedHtml = useMemo(
        () => renderNoteMarkdown(note.content, darkMode),
        [note.content, darkMode],
    );

    const handleSize = useCallback(
        (size: Size) => {
            onMeasure?.(note.id, size);
        },
        [note.id, onMeasure],
    );
    useElementSize(cardRef, handleSize, {
        enabled: Boolean(onMeasure),
        deps: [note.id, width, renderedHtml],
    });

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
            <div className="dg-note-body" dangerouslySetInnerHTML={{ __html: renderedHtml }} />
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
