import React, { useCallback, useRef } from 'react';
import type { Group } from '../../../src/core/model/index.js';
import type { Size } from '../geometry/bounds.js';
import type { Rect } from '../geometry/edgeRouter.js';
import { useElementSize } from '../hooks/useElementSize.js';

export interface GroupBoxProps {
    group: Group;
    bounds: Rect;
    memberCount: number;
    collapsed: boolean;
    selected: boolean;
    highlighted: boolean;
    dimmed: boolean;
    onToggleCollapse: (groupId: string) => void;
    onPointerDown: (e: React.PointerEvent, groupId: string) => void;
    onHoverGroup: (groupId: string | null) => void;
    onMeasureCollapsed: (groupId: string, size: { width: number; height: number }) => void;
}

function hexToRgba(hex: string, alpha: number): string | undefined {
    const cleaned = hex.trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
        return undefined;
    }
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function GroupHeaderContent(props: {
    group: Group;
    memberCount: number;
    accentColor: string;
    collapsed: boolean;
    onToggleCollapse: (groupId: string) => void;
}): React.ReactElement {
    const { group, memberCount, accentColor, collapsed, onToggleCollapse } = props;
    const label = collapsed ? 'Rozbalit skupinu' : 'Sbalit skupinu';
    return (
        <>
            <div className="dg-group-title-wrap">
                <span className="dg-group-dot" style={{ backgroundColor: accentColor }} />
                <span className="dg-group-title" title={group.title}>
                    {group.title}
                </span>
                <span className="dg-group-count">{memberCount}</span>
            </div>
            <button
                type="button"
                className="dg-group-toggle-btn"
                title={label}
                aria-label={`${label} ${group.title}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapse(group.id);
                }}
            >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                        d={collapsed ? 'M6 4l4 4-4 4' : 'M4 6l4 4 4-4'}
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            </button>
        </>
    );
}

function CollapsedGroupBox({
    group,
    bounds,
    memberCount,
    selected,
    highlighted,
    dimmed,
    accentColor,
    collapsedRef,
    onToggleCollapse,
    onPointerDown,
    onHoverGroup,
}: {
    group: Group;
    bounds: Rect;
    memberCount: number;
    selected: boolean;
    highlighted: boolean;
    dimmed: boolean;
    accentColor: string;
    collapsedRef: React.RefObject<HTMLDivElement | null>;
    onToggleCollapse: (groupId: string) => void;
    onPointerDown: (e: React.PointerEvent, groupId: string) => void;
    onHoverGroup: (groupId: string | null) => void;
}): React.ReactElement {
    const classes = [
        'dg-group-collapsed',
        selected ? 'is-selected' : '',
        highlighted ? 'is-highlighted' : '',
        dimmed ? 'is-dimmed' : '',
    ]
        .filter(Boolean)
        .join(' ');

    return (
        <div
            ref={collapsedRef}
            className={classes}
            data-group-id={group.id}
            style={{ left: bounds.x, top: bounds.y }}
            onPointerDown={(e) => onPointerDown(e, group.id)}
            onMouseEnter={() => onHoverGroup(group.id)}
            onMouseLeave={() => onHoverGroup(null)}
        >
            <div className="dg-group-collapsed-bar" style={{ backgroundColor: accentColor }} />
            <div className="dg-group-collapsed-body">
                <GroupHeaderContent
                    group={group}
                    memberCount={memberCount}
                    accentColor={accentColor}
                    collapsed
                    onToggleCollapse={onToggleCollapse}
                />
            </div>
        </div>
    );
}

/** Group container box supporting expanded bounding frame and collapsed pill mode. */
export const GroupBox = React.memo(function GroupBox(props: GroupBoxProps) {
    const {
        group,
        bounds,
        memberCount,
        collapsed,
        selected,
        highlighted,
        dimmed,
        onToggleCollapse,
        onPointerDown,
        onHoverGroup,
        onMeasureCollapsed,
    } = props;

    const collapsedRef = useRef<HTMLDivElement | null>(null);
    const handleCollapsedSize = useCallback(
        (size: Size) => onMeasureCollapsed(group.id, size),
        [group.id, onMeasureCollapsed],
    );
    useElementSize(collapsedRef, handleCollapsedSize, {
        enabled: collapsed,
        deps: [group.id, group.title, memberCount],
    });

    const accentColor = group.color?.trim() || '#3B4761';

    if (collapsed) {
        return (
            <CollapsedGroupBox
                group={group}
                bounds={bounds}
                memberCount={memberCount}
                selected={selected}
                highlighted={highlighted}
                dimmed={dimmed}
                accentColor={accentColor}
                collapsedRef={collapsedRef}
                onToggleCollapse={onToggleCollapse}
                onPointerDown={onPointerDown}
                onHoverGroup={onHoverGroup}
            />
        );
    }

    const boxClasses = [
        'dg-group-box',
        highlighted ? 'is-highlighted' : '',
        dimmed ? 'is-dimmed' : '',
    ]
        .filter(Boolean)
        .join(' ');

    const tintBg = group.color ? hexToRgba(group.color, 0.08) : undefined;

    return (
        <div
            className={boxClasses}
            data-group-id={group.id}
            style={{
                left: bounds.x,
                top: bounds.y,
                width: bounds.width,
                height: bounds.height,
                borderColor: group.color ?? undefined,
                backgroundColor: tintBg,
            }}
        >
            <div
                className="dg-group-header"
                onPointerDown={(e) => onPointerDown(e, group.id)}
                onMouseEnter={() => onHoverGroup(group.id)}
                onMouseLeave={() => onHoverGroup(null)}
            >
                <GroupHeaderContent
                    group={group}
                    memberCount={memberCount}
                    accentColor={accentColor}
                    collapsed={false}
                    onToggleCollapse={onToggleCollapse}
                />
            </div>
        </div>
    );
});
