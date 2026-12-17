import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    type PopoverPosition,
    computePopoverPosition,
    splitMethodParams,
} from '../../geometry/methodSignature.js';
import { VisibilityBadge } from '../ClassCard/VisibilityBadge.js';
import { CopyButton } from '../CopyButton.js';
import type { ActiveMethodPopover } from './hooks/useMethodSignaturePopover.js';

export interface MethodSignaturePopoverProps {
    popover: ActiveMethodPopover;
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
    onMouseEnter: () => void;
    onMouseLeave: () => void;
}

/** Zoom-independent 1:1 overlay popover showing full formatted method signature and copy button. */
export const MethodSignaturePopover = React.memo(function MethodSignaturePopover({
    popover,
    copiedKey,
    onCopyText,
    onMouseEnter,
    onMouseLeave,
}: MethodSignaturePopoverProps): React.ReactElement {
    const { nodeId, method, anchorRect } = popover;
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const [position, setPosition] = useState<PopoverPosition>({
        left: 12,
        top: 12,
        placement: 'below',
    });

    const params = useMemo(() => splitMethodParams(method.params), [method.params]);
    const copyKey = `${nodeId}:method:${method.id}`;

    useLayoutEffect(() => {
        const el = popoverRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const next = computePopoverPosition(
            anchorRect,
            { width: rect.width, height: rect.height },
            { width: window.innerWidth, height: window.innerHeight },
        );
        setPosition((prev) =>
            prev.left === next.left && prev.top === next.top && prev.placement === next.placement
                ? prev
                : next,
        );
    }, [anchorRect, method]);

    return (
        <div
            className={`dg-signature-popover-shell is-${position.placement}`}
            data-signature-popover="true"
            style={{ left: position.left, top: position.top }}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
            onPointerDown={(e) => e.stopPropagation()}
        >
            <div ref={popoverRef} className="dg-signature-popover" role="tooltip">
                <div className="dg-signature-popover-head">
                    <div className="dg-signature-popover-title">
                        <VisibilityBadge visibility={method.visibility} />
                        {method.isStatic ? (
                            <span className="dg-method-static-badge">static</span>
                        ) : null}
                        <span className="dg-method-name">{method.name}</span>
                        <span className="dg-method-params">{params.length === 0 ? '()' : '('}</span>
                    </div>
                    {onCopyText ? (
                        <CopyButton
                            text={method.name}
                            copyKey={copyKey}
                            label={`Kopírovat název metody ${method.name}`}
                            copied={copiedKey === copyKey}
                            onCopy={onCopyText}
                            className="is-always-visible"
                        />
                    ) : null}
                </div>

                {params.length > 0 ? (
                    <div className="dg-signature-popover-params">
                        {params.map((param, idx) => (
                            <div key={`${param}-${idx}`} className="dg-signature-popover-param">
                                {param}
                                {idx < params.length - 1 ? ',' : ''}
                            </div>
                        ))}
                    </div>
                ) : null}

                {params.length > 0 || method.returnType ? (
                    <div className="dg-signature-popover-close">
                        {params.length > 0 ? <span className="dg-method-params">)</span> : null}
                        {method.returnType ? (
                            <span className="dg-method-return">: {method.returnType}</span>
                        ) : null}
                    </div>
                ) : null}

                {method.note ? (
                    <div className="dg-signature-popover-note">{method.note}</div>
                ) : null}
            </div>
        </div>
    );
});
