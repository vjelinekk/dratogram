import React, { useEffect, useMemo, useRef } from 'react';
import { resolveHeaderColor } from '../../../../src/core/model/status.js';
import type { Diagram, ViewLayout } from '../../../../src/core/model/types.js';

interface NodeDescriptor {
    id: string;
    title: string;
    subtitle?: string;
    color: string;
}

interface VisibilitySection {
    id: string;
    title: string;
    color?: string;
    members: NodeDescriptor[];
}

/** Return true if the diagram has at least one declared layer with at least one node assigned. */
export function hasAnyLayerMembers(diagram: Diagram): boolean {
    const layers = diagram.layers ?? [];
    if (layers.length === 0) return false;
    const layerIds = new Set(layers.map((l) => l.id));
    return [...diagram.classes, ...diagram.pages].some(
        (node) => node.layer !== undefined && layerIds.has(node.layer),
    );
}

function buildVisibilityData(
    diagram: Diagram,
    darkMode: boolean,
): {
    allNodes: NodeDescriptor[];
    layerSections: VisibilitySection[];
    groupedSections: VisibilitySection[];
    ungroupedNodes: NodeDescriptor[];
} {
    const allNodes: NodeDescriptor[] = [
        ...diagram.classes.map((cls) => ({
            id: cls.id,
            title: cls.title,
            subtitle: cls.file ?? cls.namespace,
            color: resolveHeaderColor(cls.status, cls.color, darkMode),
        })),
        ...diagram.pages.map((page) => ({
            id: page.id,
            title: page.title,
            subtitle: page.route,
            color: resolveHeaderColor(page.status, page.color, darkMode),
        })),
    ];

    const byId = new Map(allNodes.map((n) => [n.id, n]));
    const owned = new Set<string>();
    const groupedSections: VisibilitySection[] = [];

    for (const group of diagram.groups) {
        const members: NodeDescriptor[] = [];
        for (const memberId of group.members) {
            const desc = byId.get(memberId);
            if (desc && !owned.has(memberId)) {
                owned.add(memberId);
                members.push(desc);
            }
        }
        if (members.length > 0) {
            groupedSections.push({ id: group.id, title: group.title, color: group.color, members });
        }
    }

    const ungroupedNodes = allNodes.filter((n) => !owned.has(n.id));
    const membersByLayer = new Map<string, NodeDescriptor[]>();
    for (const node of [...diagram.classes, ...diagram.pages]) {
        if (!node.layer) continue;
        const desc = byId.get(node.id);
        if (!desc) continue;
        let list = membersByLayer.get(node.layer);
        if (!list) {
            list = [];
            membersByLayer.set(node.layer, list);
        }
        list.push(desc);
    }

    const layerSections = (diagram.layers ?? [])
        .map((layer) => ({
            id: layer.id,
            title: layer.title,
            color: layer.color,
            members: membersByLayer.get(layer.id) ?? [],
        }))
        .filter((s) => s.members.length > 0);

    return { allNodes, layerSections, groupedSections, ungroupedNodes };
}

function GroupCheckbox(props: {
    checked: boolean;
    indeterminate: boolean;
    onChange: () => void;
    label: string;
    countText: string;
    color?: string;
}): React.ReactElement {
    const { checked, indeterminate, onChange, label, countText, color } = props;
    const inputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        if (inputRef.current) {
            inputRef.current.indeterminate = indeterminate;
        }
    }, [indeterminate]);

    return (
        <label className="dg-vis-group-row">
            <input ref={inputRef} type="checkbox" checked={checked} onChange={onChange} />
            {color ? (
                <span
                    className="dg-status-dot"
                    style={{ backgroundColor: color }}
                    aria-hidden="true"
                />
            ) : null}
            <span className="dg-vis-group-title">{label}</span>
            <span className="dg-vis-group-count">{countText}</span>
        </label>
    );
}

function VisibilityNodeRow(props: {
    node: NodeDescriptor;
    visible: boolean;
    isNew: boolean;
    flat?: boolean;
    onToggle: (nodeId: string) => void;
}): React.ReactElement {
    const { node, visible, isNew, flat, onToggle } = props;
    return (
        <label className={`dg-vis-node-row${flat ? ' is-flat' : ''}`}>
            <input type="checkbox" checked={visible} onChange={() => onToggle(node.id)} />
            <span
                className="dg-status-dot"
                style={{ backgroundColor: node.color }}
                aria-hidden="true"
            />
            <span className="dg-vis-node-title" title={node.subtitle ?? node.id}>
                {node.title}
            </span>
            {isNew ? <span className="dg-badge-new">nový</span> : null}
        </label>
    );
}

export interface VisibilityMenuProps {
    diagram: Diagram;
    darkMode: boolean;
    activeViewId: string;
    activeView: ViewLayout;
    activePendingNew: string[];
    isOpen: boolean;
    visFilter: string;
    onToggleOpen: () => void;
    onChangeVisFilter: (value: string) => void;
    onRevealNewNodes: (viewId: string) => void;
    onToggleNodeVisibility: (nodeId: string) => void;
    onSetNodesVisibility: (nodeIds: string[], visible: boolean) => void;
}

function VisibilityLayerSections(props: {
    layerSections: VisibilitySection[];
    hiddenSet: Set<string>;
    onSetNodesVisibility: (nodeIds: string[], visible: boolean) => void;
}): React.ReactElement | null {
    const { layerSections, hiddenSet, onSetNodesVisibility } = props;
    if (layerSections.length === 0) return null;
    return (
        <div className="dg-vis-section dg-vis-layers-section">
            <div className="dg-vis-sublabel">Vrstvy</div>
            {layerSections.map((layer) => {
                const visibleCount = layer.members.filter((m) => !hiddenSet.has(m.id)).length;
                const allVisible = visibleCount === layer.members.length;
                return (
                    <GroupCheckbox
                        key={layer.id}
                        checked={allVisible}
                        indeterminate={visibleCount > 0 && visibleCount < layer.members.length}
                        label={layer.title}
                        countText={`${visibleCount}/${layer.members.length}`}
                        color={layer.color}
                        onChange={() =>
                            onSetNodesVisibility(
                                layer.members.map((m) => m.id),
                                !allVisible,
                            )
                        }
                    />
                );
            })}
        </div>
    );
}

function VisibilitySectionList(props: {
    layerSections: VisibilitySection[];
    groupedSections: VisibilitySection[];
    ungroupedNodes: NodeDescriptor[];
    hiddenSet: Set<string>;
    activePendingSet: Set<string>;
    visQuery: string;
    matchesFilter: (desc: NodeDescriptor) => boolean;
    onToggleNodeVisibility: (nodeId: string) => void;
    onSetNodesVisibility: (nodeIds: string[], visible: boolean) => void;
}): React.ReactElement {
    const {
        layerSections,
        groupedSections,
        ungroupedNodes,
        hiddenSet,
        activePendingSet,
        visQuery,
        matchesFilter,
        onToggleNodeVisibility,
        onSetNodesVisibility,
    } = props;
    const filteredUngrouped = ungroupedNodes.filter(matchesFilter);

    return (
        <div className="dg-vis-list">
            <VisibilityLayerSections
                layerSections={layerSections}
                hiddenSet={hiddenSet}
                onSetNodesVisibility={onSetNodesVisibility}
            />

            {groupedSections.map((group) => {
                const visibleCount = group.members.filter((m) => !hiddenSet.has(m.id)).length;
                const allVisible = visibleCount === group.members.length;
                const filteredMembers = group.members.filter(matchesFilter);
                if (visQuery && filteredMembers.length === 0) return null;
                return (
                    <div key={group.id} className="dg-vis-section">
                        <GroupCheckbox
                            checked={allVisible}
                            indeterminate={visibleCount > 0 && visibleCount < group.members.length}
                            label={group.title}
                            countText={`${visibleCount}/${group.members.length}`}
                            color={group.color}
                            onChange={() =>
                                onSetNodesVisibility(
                                    group.members.map((m) => m.id),
                                    !allVisible,
                                )
                            }
                        />
                        <div className="dg-vis-members">
                            {filteredMembers.map((member) => (
                                <VisibilityNodeRow
                                    key={member.id}
                                    node={member}
                                    visible={!hiddenSet.has(member.id)}
                                    isNew={activePendingSet.has(member.id)}
                                    onToggle={onToggleNodeVisibility}
                                />
                            ))}
                        </div>
                    </div>
                );
            })}

            {filteredUngrouped.length > 0 ? (
                <div className="dg-vis-section">
                    {groupedSections.length > 0 ? (
                        <div className="dg-vis-section-label">Ostatní uzly</div>
                    ) : null}
                    {filteredUngrouped.map((node) => (
                        <VisibilityNodeRow
                            key={node.id}
                            node={node}
                            visible={!hiddenSet.has(node.id)}
                            isNew={activePendingSet.has(node.id)}
                            flat
                            onToggle={onToggleNodeVisibility}
                        />
                    ))}
                </div>
            ) : null}
        </div>
    );
}

function VisibilityPopover(props: {
    allNodes: NodeDescriptor[];
    layerSections: VisibilitySection[];
    groupedSections: VisibilitySection[];
    ungroupedNodes: NodeDescriptor[];
    hiddenSet: Set<string>;
    activePendingSet: Set<string>;
    activePendingCount: number;
    activeViewId: string;
    visFilter: string;
    onChangeVisFilter: (value: string) => void;
    onRevealNewNodes: (viewId: string) => void;
    onToggleNodeVisibility: (nodeId: string) => void;
    onSetNodesVisibility: (nodeIds: string[], visible: boolean) => void;
}): React.ReactElement {
    const { allNodes, visFilter, onChangeVisFilter, onRevealNewNodes, onSetNodesVisibility } =
        props;
    const visQuery = visFilter.trim().toLowerCase();
    const matchesFilter = (desc: NodeDescriptor): boolean => {
        if (!visQuery) return true;
        return (
            desc.title.toLowerCase().includes(visQuery) ||
            desc.id.toLowerCase().includes(visQuery) ||
            (desc.subtitle?.toLowerCase().includes(visQuery) ?? false)
        );
    };

    return (
        <div className="dg-popover dg-vis-popover" aria-label="Viditelnost uzlů">
            <div className="dg-popover-header">
                <span>Viditelnost v pohledu</span>
                <div className="dg-vis-quick-actions">
                    <button
                        type="button"
                        className="dg-link-btn"
                        onClick={() =>
                            onSetNodesVisibility(
                                allNodes.map((n) => n.id),
                                true,
                            )
                        }
                    >
                        Zobrazit vše
                    </button>
                    <button
                        type="button"
                        className="dg-link-btn"
                        onClick={() =>
                            onSetNodesVisibility(
                                allNodes.map((n) => n.id),
                                false,
                            )
                        }
                    >
                        Skrýt vše
                    </button>
                </div>
            </div>

            {allNodes.length > 6 ? (
                <div className="dg-vis-filter-wrap">
                    <input
                        type="text"
                        className="dg-inline-input"
                        placeholder="Filtrovat uzly…"
                        value={visFilter}
                        onChange={(e) => onChangeVisFilter(e.target.value)}
                    />
                </div>
            ) : null}

            {props.activePendingCount > 0 ? (
                <button
                    type="button"
                    className="dg-reveal-banner-btn"
                    onClick={() => onRevealNewNodes(props.activeViewId)}
                >
                    Zobrazit +{props.activePendingCount} nové uzly
                </button>
            ) : null}

            <VisibilitySectionList
                layerSections={props.layerSections}
                groupedSections={props.groupedSections}
                ungroupedNodes={props.ungroupedNodes}
                hiddenSet={props.hiddenSet}
                activePendingSet={props.activePendingSet}
                visQuery={visQuery}
                matchesFilter={matchesFilter}
                onToggleNodeVisibility={props.onToggleNodeVisibility}
                onSetNodesVisibility={onSetNodesVisibility}
            />
        </div>
    );
}

/** Node, group, and layer visibility popover trigger and dropdown. */
export function VisibilityMenu(props: VisibilityMenuProps): React.ReactElement {
    const {
        diagram,
        darkMode,
        activeViewId,
        activeView,
        activePendingNew,
        isOpen,
        visFilter,
        onToggleOpen,
        onChangeVisFilter,
        onRevealNewNodes,
        onToggleNodeVisibility,
        onSetNodesVisibility,
    } = props;

    const hiddenSet = useMemo(() => new Set(activeView.hiddenNodes), [activeView.hiddenNodes]);
    const activePendingSet = useMemo(() => new Set(activePendingNew), [activePendingNew]);
    const { allNodes, layerSections, groupedSections, ungroupedNodes } = useMemo(
        () => buildVisibilityData(diagram, darkMode),
        [diagram, darkMode],
    );

    const totalCount = allNodes.length;
    const visibleCount = totalCount - allNodes.filter((n) => hiddenSet.has(n.id)).length;

    return (
        <div className="dg-popover-anchor">
            <button
                type="button"
                className={`dg-tb-btn${isOpen ? ' is-open' : ''}`}
                onClick={onToggleOpen}
                title="Viditelnost uzlů a skupin v aktivním pohledu"
            >
                <span>Viditelnost</span>
                <span className="dg-tb-count">
                    {visibleCount}/{totalCount}
                </span>
                <span className="dg-chevron" aria-hidden="true">
                    ▾
                </span>
            </button>

            {isOpen ? (
                <VisibilityPopover
                    allNodes={allNodes}
                    layerSections={layerSections}
                    groupedSections={groupedSections}
                    ungroupedNodes={ungroupedNodes}
                    hiddenSet={hiddenSet}
                    activePendingSet={activePendingSet}
                    activePendingCount={activePendingNew.length}
                    activeViewId={activeViewId}
                    visFilter={visFilter}
                    onChangeVisFilter={onChangeVisFilter}
                    onRevealNewNodes={onRevealNewNodes}
                    onToggleNodeVisibility={onToggleNodeVisibility}
                    onSetNodesVisibility={onSetNodesVisibility}
                />
            ) : null}
        </div>
    );
}
