import React, { useEffect, useMemo, useRef, useState } from 'react';
import { resolveHeaderColor } from '../../../src/core/model/status.js';
import type {
  DetailLevel,
  Diagram,
  EdgeMode,
  LayoutFile,
  ViewLayout,
} from '../../../src/core/model/types.js';

export interface TopBarProps {
  diagram: Diagram;
  layout: LayoutFile;
  activeViewId: string;
  activeView: ViewLayout;
  newNodesByView: Record<string, string[]>;
  isDirty: boolean;
  isAutoLayoutRunning: boolean;
  canUseFsaa: boolean;
  statusMessage: string | null;
  onSwitchView: (viewId: string) => void;
  onCreateView: (label: string) => void;
  onDuplicateView: (viewId: string) => void;
  onRenameView: (viewId: string, label: string) => void;
  onDeleteView: (viewId: string) => void;
  onRevealNewNodes: (viewId: string) => void;
  onToggleNodeVisibility: (nodeId: string) => void;
  onSetNodesVisibility: (nodeIds: string[], visible: boolean) => void;
  onChangeDetailLevel: (detailLevel: DetailLevel) => void;
  onChangeEdgeMode: (edgeMode: EdgeMode) => void;
  onOpenSearch: () => void;
  onToggleGrid: () => void;
  onToggleLayers?: () => void;
  onToggleTheme: () => void;
  onRunAutoLayout: () => void;
  onExportLayout: (mode: 'download' | 'copy' | 'fsaa') => void;
  onImportLayoutFile: (file: File) => void;
}

type OpenMenu = 'views' | 'visibility' | 'export' | null;

interface NodeDescriptor {
  id: string;
  title: string;
  subtitle?: string;
  color: string;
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
      <input
        ref={inputRef}
        type="checkbox"
        checked={checked}
        onChange={onChange}
      />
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

export function TopBar(props: TopBarProps): React.ReactElement {
  const {
    diagram,
    layout,
    activeViewId,
    activeView,
    newNodesByView,
    isDirty,
    isAutoLayoutRunning,
    canUseFsaa,
    statusMessage,
    onSwitchView,
    onCreateView,
    onDuplicateView,
    onRenameView,
    onDeleteView,
    onRevealNewNodes,
    onToggleNodeVisibility,
    onSetNodesVisibility,
    onChangeDetailLevel,
    onChangeEdgeMode,
    onOpenSearch,
    onToggleGrid,
    onToggleLayers,
    onToggleTheme,
    onRunAutoLayout,
    onExportLayout,
    onImportLayoutFile,
  } = props;

  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [newViewLabel, setNewViewLabel] = useState('');
  const [renamingViewId, setRenamingViewId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [visFilter, setVisFilter] = useState('');

  const topbarRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!openMenu) return undefined;

    const handlePointerDown = (e: PointerEvent): void => {
      if (topbarRef.current && !topbarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
        setRenamingViewId(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        setRenamingViewId(null);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  const hiddenSet = useMemo(() => new Set(activeView.hiddenNodes), [activeView.hiddenNodes]);

  const pendingByView = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const [viewId, view] of Object.entries(layout.views)) {
      const tracked = newNodesByView[viewId];
      if (!tracked || tracked.length === 0) continue;
      const viewHidden = new Set(view.hiddenNodes);
      const pending = tracked.filter((id) => viewHidden.has(id));
      if (pending.length > 0) {
        out[viewId] = pending;
      }
    }
    return out;
  }, [layout.views, newNodesByView]);

  const activePendingNew = pendingByView[activeViewId] ?? [];
  const activePendingSet = useMemo(() => new Set(activePendingNew), [activePendingNew]);

  const allNodeDescriptors = useMemo<NodeDescriptor[]>(() => {
    const list: NodeDescriptor[] = [];
    for (const cls of diagram.classes) {
      list.push({
        id: cls.id,
        title: cls.title,
        subtitle: cls.file ?? cls.namespace,
        color: resolveHeaderColor(cls.status, cls.color, layout.darkMode),
      });
    }
    for (const page of diagram.pages) {
      list.push({
        id: page.id,
        title: page.title,
        subtitle: page.route,
        color: resolveHeaderColor(page.status, page.color, layout.darkMode),
      });
    }
    return list;
  }, [diagram.classes, diagram.pages, layout.darkMode]);

  const { groupedSections, ungroupedNodes } = useMemo(() => {
    const byId = new Map<string, NodeDescriptor>();
    for (const n of allNodeDescriptors) {
      byId.set(n.id, n);
    }
    const owned = new Set<string>();
    const sections: Array<{
      id: string;
      title: string;
      color?: string;
      members: NodeDescriptor[];
    }> = [];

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
        sections.push({
          id: group.id,
          title: group.title,
          color: group.color,
          members,
        });
      }
    }

    const ungrouped = allNodeDescriptors.filter((n) => !owned.has(n.id));
    return { groupedSections: sections, ungroupedNodes: ungrouped };
  }, [allNodeDescriptors, diagram.groups]);

  const visQuery = visFilter.trim().toLowerCase();
  const matchesFilter = (desc: NodeDescriptor): boolean => {
    if (!visQuery) return true;
    return (
      desc.title.toLowerCase().includes(visQuery) ||
      desc.id.toLowerCase().includes(visQuery) ||
      (desc.subtitle?.toLowerCase().includes(visQuery) ?? false)
    );
  };

  const hiddenCount = allNodeDescriptors.filter((n) => hiddenSet.has(n.id)).length;
  const layerSections = useMemo(() => {
    const layers = diagram.layers ?? [];
    if (layers.length === 0) return [];
    const nodeById = new Map<string, NodeDescriptor>();
    for (const d of allNodeDescriptors) nodeById.set(d.id, d);

    const membersByLayer = new Map<string, NodeDescriptor[]>();
    for (const node of [...diagram.classes, ...diagram.pages]) {
      if (!node.layer) continue;
      const desc = nodeById.get(node.id);
      if (!desc) continue;
      let list = membersByLayer.get(node.layer);
      if (!list) {
        list = [];
        membersByLayer.set(node.layer, list);
      }
      list.push(desc);
    }

    return layers
      .map((layer) => ({
        id: layer.id,
        title: layer.title,
        color: layer.color,
        members: membersByLayer.get(layer.id) ?? [],
      }))
      .filter((s) => s.members.length > 0);
  }, [diagram.layers, diagram.classes, diagram.pages, allNodeDescriptors]);

  const totalCount = allNodeDescriptors.length;
  const visibleCount = totalCount - hiddenCount;

  const detailOptions: Array<{ value: DetailLevel; label: string; title: string }> =
    diagram.kind === 'classes'
      ? [
          { value: 'all', label: 'Vše', title: 'Hlavička, vlastnosti a plné signatury metod' },
          { value: 'methods', label: 'Metody', title: 'Hlavička a názvy metod' },
          { value: 'classes', label: 'Třídy', title: 'Pouze hlavičky tříd' },
        ]
      : [
          { value: 'classes', label: '0.75×', title: 'Kompaktní náhledy stránek (210 px)' },
          { value: 'all', label: '1×', title: 'Výchozí velikost náhledů (280 px)' },
          { value: 'methods', label: '1.4×', title: 'Zvětšené náhledy stránek (392 px)' },
        ];

  const edgeOptions: Array<{ value: EdgeMode; label: string; title: string }> = [
    { value: 'all', label: 'Vše', title: 'Zobrazit všechny vazby' },
    { value: 'focus', label: 'Fokus', title: 'Zobrazit jen vazby vybraného nebo najetého uzlu' },
    { value: 'none', label: 'Skrýt', title: 'Skrýt všechny vazby' },
  ];

  const toggleMenu = (menu: OpenMenu): void => {
    setOpenMenu((prev) => (prev === menu ? null : menu));
    setRenamingViewId(null);
  };

  const handleSubmitNewView = (e: React.FormEvent): void => {
    e.preventDefault();
    const trimmed = newViewLabel.trim();
    if (!trimmed) return;
    onCreateView(trimmed);
    setNewViewLabel('');
  };

  const handleSaveRename = (viewId: string): void => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameView(viewId, trimmed);
    }
    setRenamingViewId(null);
  };

  return (
    <header ref={topbarRef} className="dg-topbar">
      {/* Left: Title + Views + Visibility */}
      <div className="dg-topbar-group dg-topbar-left">
        <div className="dg-topbar-brand">
          <span className="dg-topbar-title" title={diagram.title}>
            {diagram.title}
          </span>
          {isDirty ? (
            <span
              className="dg-unsaved-dot"
              title="Neuložené změny rozložení"
              aria-label="Neuložené změny rozložení"
            />
          ) : null}
        </div>

        <span className="dg-topbar-sep" />

        {/* Pohledy dropdown + +N nové badge */}
        <div className="dg-popover-anchor">
          <div className="dg-view-trigger-wrap">
            <button
              type="button"
              className={`dg-tb-btn${openMenu === 'views' ? ' is-open' : ''}`}
              onClick={() => toggleMenu('views')}
              title={`Aktivní pohled: ${activeView.label}`}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="2" y="3" width="12" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
                <path d="M2 6.5h12" stroke="currentColor" strokeWidth="1.2" />
              </svg>
              <span className="dg-tb-value">{activeView.label}</span>
              <span className="dg-chevron" aria-hidden="true">
                ▾
              </span>
            </button>
            {activePendingNew.length > 0 ? (
              <button
                type="button"
                className="dg-new-nodes-badge"
                title="Kliknutím zobrazíte nově přidané uzly v tomto pohledu"
                onClick={() => onRevealNewNodes(activeViewId)}
              >
                +{activePendingNew.length} nové
              </button>
            ) : null}
          </div>

          {openMenu === 'views' ? (
            <div className="dg-popover dg-views-popover" role="menu" aria-label="Pohledy">
              <div className="dg-popover-header">
                <span>Pohledy</span>
                <button
                  type="button"
                  className="dg-link-btn"
                  onClick={() => onDuplicateView(activeViewId)}
                >
                  Duplikovat aktuální
                </button>
              </div>

              {activePendingNew.length > 0 ? (
                <button
                  type="button"
                  className="dg-reveal-banner-btn"
                  onClick={() => onRevealNewNodes(activeViewId)}
                >
                  Zobrazit +{activePendingNew.length} nové uzly v tomto pohledu
                </button>
              ) : null}

              <div className="dg-views-list">
                {Object.entries(layout.views).map(([viewId, view]) => {
                  const isActive = viewId === activeViewId;
                  const pending = pendingByView[viewId]?.length ?? 0;
                  const isRenaming = renamingViewId === viewId;

                  return (
                    <div
                      key={viewId}
                      className={`dg-view-row${isActive ? ' is-active' : ''}`}
                    >
                      {isRenaming ? (
                        <form
                          className="dg-view-rename-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleSaveRename(viewId);
                          }}
                        >
                          <input
                            type="text"
                            className="dg-inline-input"
                            value={renameDraft}
                            autoFocus
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                setRenamingViewId(null);
                              }
                            }}
                          />
                          <button type="submit" className="dg-icon-mini-btn" title="Uložit">
                            ✓
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="dg-view-select-btn"
                            onClick={() => {
                              onSwitchView(viewId);
                              setOpenMenu(null);
                            }}
                          >
                            <span className="dg-view-check" aria-hidden="true">
                              {isActive ? '✓' : ''}
                            </span>
                            <span className="dg-view-name">{view.label}</span>
                            {viewId === 'default' ? (
                              <span className="dg-badge-muted">výchozí</span>
                            ) : null}
                            {pending > 0 ? (
                              <span className="dg-badge-new">+{pending}</span>
                            ) : null}
                          </button>
                          <div className="dg-view-actions">
                            <button
                              type="button"
                              className="dg-icon-mini-btn"
                              title="Přejmenovat pohled"
                              aria-label={`Přejmenovat ${view.label}`}
                              onClick={() => {
                                setRenamingViewId(viewId);
                                setRenameDraft(view.label);
                              }}
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              className="dg-icon-mini-btn"
                              title="Duplikovat pohled"
                              aria-label={`Duplikovat ${view.label}`}
                              onClick={() => onDuplicateView(viewId)}
                            >
                              ⧉
                            </button>
                            {viewId !== 'default' ? (
                              <button
                                type="button"
                                className="dg-icon-mini-btn is-danger"
                                title="Smazat pohled"
                                aria-label={`Smazat ${view.label}`}
                                onClick={() => onDeleteView(viewId)}
                              >
                                ×
                              </button>
                            ) : null}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              <form className="dg-new-view-form" onSubmit={handleSubmitNewView}>
                <input
                  type="text"
                  className="dg-inline-input"
                  placeholder="Název nového pohledu…"
                  value={newViewLabel}
                  onChange={(e) => setNewViewLabel(e.target.value)}
                />
                <button
                  type="submit"
                  className="dg-tb-btn is-accent"
                  disabled={!newViewLabel.trim()}
                >
                  + Přidat
                </button>
              </form>
            </div>
          ) : null}
        </div>

        {/* Viditelnost popover */}
        <div className="dg-popover-anchor">
          <button
            type="button"
            className={`dg-tb-btn${openMenu === 'visibility' ? ' is-open' : ''}`}
            onClick={() => toggleMenu('visibility')}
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

          {openMenu === 'visibility' ? (
            <div className="dg-popover dg-vis-popover" aria-label="Viditelnost uzlů">
              <div className="dg-popover-header">
                <span>Viditelnost v pohledu</span>
                <div className="dg-vis-quick-actions">
                  <button
                    type="button"
                    className="dg-link-btn"
                    onClick={() =>
                      onSetNodesVisibility(
                        allNodeDescriptors.map((n) => n.id),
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
                        allNodeDescriptors.map((n) => n.id),
                        false,
                      )
                    }
                  >
                    Skrýt vše
                  </button>
                </div>
              </div>

              {allNodeDescriptors.length > 6 ? (
                <div className="dg-vis-filter-wrap">
                  <input
                    type="text"
                    className="dg-inline-input"
                    placeholder="Filtrovat uzly…"
                    value={visFilter}
                    onChange={(e) => setVisFilter(e.target.value)}
                  />
                </div>
              ) : null}

              {activePendingNew.length > 0 ? (
                <button
                  type="button"
                  className="dg-reveal-banner-btn"
                  onClick={() => onRevealNewNodes(activeViewId)}
                >
                  Zobrazit +{activePendingNew.length} nové uzly
                </button>
              ) : null}

              <div className="dg-vis-list">
                {layerSections.length > 0 ? (
                  <div className="dg-vis-section dg-vis-layers-section">
                    <div className="dg-vis-sublabel">Vrstvy</div>
                    {layerSections.map((layer) => {
                      const visibleMembers = layer.members.filter((m) => !hiddenSet.has(m.id));
                      const allVisible = visibleMembers.length === layer.members.length;
                      const someVisible =
                        visibleMembers.length > 0 && visibleMembers.length < layer.members.length;
                      return (
                        <GroupCheckbox
                          key={layer.id}
                          checked={allVisible}
                          indeterminate={someVisible}
                          label={layer.title}
                          countText={`${visibleMembers.length}/${layer.members.length}`}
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
                ) : null}

                {groupedSections.map((group) => {
                  const visibleMembers = group.members.filter((m) => !hiddenSet.has(m.id));
                  const allVisible = visibleMembers.length === group.members.length;
                  const someVisible =
                    visibleMembers.length > 0 && visibleMembers.length < group.members.length;
                  const filteredMembers = group.members.filter(matchesFilter);
                  if (visQuery && filteredMembers.length === 0) {
                    return null;
                  }

                  return (
                    <div key={group.id} className="dg-vis-section">
                      <GroupCheckbox
                        checked={allVisible}
                        indeterminate={someVisible}
                        label={group.title}
                        countText={`${visibleMembers.length}/${group.members.length}`}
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
                          <label key={member.id} className="dg-vis-node-row">
                            <input
                              type="checkbox"
                              checked={!hiddenSet.has(member.id)}
                              onChange={() => onToggleNodeVisibility(member.id)}
                            />
                            <span
                              className="dg-status-dot"
                              style={{ backgroundColor: member.color }}
                              aria-hidden="true"
                            />
                            <span className="dg-vis-node-title" title={member.subtitle ?? member.id}>
                              {member.title}
                            </span>
                            {activePendingSet.has(member.id) ? (
                              <span className="dg-badge-new">nový</span>
                            ) : null}
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}

                {(() => {
                  const filteredUngrouped = ungroupedNodes.filter(matchesFilter);
                  if (filteredUngrouped.length === 0) return null;
                  return (
                    <div className="dg-vis-section">
                      {groupedSections.length > 0 ? (
                        <div className="dg-vis-section-label">Ostatní uzly</div>
                      ) : null}
                      {filteredUngrouped.map((node) => (
                        <label key={node.id} className="dg-vis-node-row is-flat">
                          <input
                            type="checkbox"
                            checked={!hiddenSet.has(node.id)}
                            onChange={() => onToggleNodeVisibility(node.id)}
                          />
                          <span
                            className="dg-status-dot"
                            style={{ backgroundColor: node.color }}
                            aria-hidden="true"
                          />
                          <span className="dg-vis-node-title" title={node.subtitle ?? node.id}>
                            {node.title}
                          </span>
                          {activePendingSet.has(node.id) ? (
                            <span className="dg-badge-new">nový</span>
                          ) : null}
                        </label>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Center: Detail level & Edge mode */}
      <div className="dg-topbar-group dg-topbar-center">
        <div className="dg-seg-group" role="group" aria-label={diagram.kind === 'classes' ? 'Úroveň detailu' : 'Měřítko karet'}>
          <span className="dg-seg-prefix">
            {diagram.kind === 'classes' ? 'Detail' : 'Měřítko'}
          </span>
          {detailOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`dg-seg-btn${activeView.detailLevel === opt.value ? ' is-active' : ''}`}
              title={opt.title}
              onClick={() => onChangeDetailLevel(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="dg-seg-group" role="group" aria-label="Režim hran">
          <span className="dg-seg-prefix">Hrany</span>
          {edgeOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`dg-seg-btn${activeView.edgeMode === opt.value ? ' is-active' : ''}`}
              title={opt.title}
              onClick={() => onChangeEdgeMode(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Right: Search, Grid, Theme, Auto-layout, Export */}
      <div className="dg-topbar-group dg-topbar-right">
        {statusMessage ? (
          <span className="dg-status-toast" role="status">
            {statusMessage}
          </span>
        ) : null}

        <button
          type="button"
          className="dg-tb-btn"
          onClick={onOpenSearch}
          title="Hledat v diagramu (Cmd/Ctrl+K)"
        >
          <span>Hledat</span>
          <kbd className="dg-kbd">⌘K</kbd>
        </button>

        {layerSections.length > 0 && onToggleLayers ? (
          <button
            type="button"
            className={`dg-tb-btn${layout.showLayers !== false ? ' is-active' : ''}`}
            onClick={onToggleLayers}
            title={layout.showLayers !== false ? 'Skrýt pruhy vrstev' : 'Zobrazit pruhy vrstev'}
          >
            Vrstvy
          </button>
        ) : null}

        <button
          type="button"
          className={`dg-tb-btn dg-tb-icon-btn${layout.showGrid ? ' is-active' : ''}`}
          onClick={onToggleGrid}
          title={layout.showGrid ? 'Skrýt mřížku' : 'Zobrazit mřížku'}
          aria-label="Přepnout mřížku"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="4" cy="4" r="1.2" fill="currentColor" />
            <circle cx="8" cy="4" r="1.2" fill="currentColor" />
            <circle cx="12" cy="4" r="1.2" fill="currentColor" />
            <circle cx="4" cy="8" r="1.2" fill="currentColor" />
            <circle cx="8" cy="8" r="1.2" fill="currentColor" />
            <circle cx="12" cy="8" r="1.2" fill="currentColor" />
            <circle cx="4" cy="12" r="1.2" fill="currentColor" />
            <circle cx="8" cy="12" r="1.2" fill="currentColor" />
            <circle cx="12" cy="12" r="1.2" fill="currentColor" />
          </svg>
        </button>

        <button
          type="button"
          className="dg-tb-btn dg-tb-icon-btn"
          onClick={onToggleTheme}
          title={layout.darkMode ? 'Přepnout na světlý motiv' : 'Přepnout na tmavý motiv'}
          aria-label={layout.darkMode ? 'Přepnout na světlý motiv' : 'Přepnout na tmavý motiv'}
        >
          {layout.darkMode ? '☀' : '☾'}
        </button>

        <button
          type="button"
          className="dg-tb-btn"
          disabled={isAutoLayoutRunning}
          onClick={onRunAutoLayout}
          title="Přepočítat rozložení aktivního pohledu pomocí ELK.js"
        >
          {isAutoLayoutRunning ? 'Rozkládám…' : 'Auto-layout'}
        </button>

        {/* Split button: Stáhnout layout (⌘S) + dropdown */}
        <div className="dg-popover-anchor">
          <div className="dg-split-btn">
            <button
              type="button"
              className="dg-split-primary"
              onClick={() => onExportLayout('download')}
              title="Stáhnout .dg.layout.json (Cmd/Ctrl+S)"
            >
              {isDirty ? <span className="dg-unsaved-dot" aria-hidden="true" /> : null}
              <span>Stáhnout layout</span>
              <kbd className="dg-kbd is-on-primary">⌘S</kbd>
            </button>
            <button
              type="button"
              className="dg-split-toggle"
              aria-label="Další možnosti uložení layoutu"
              onClick={() => toggleMenu('export')}
            >
              ▾
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                onImportLayoutFile(file);
                setOpenMenu(null);
              }
            }}
          />

          {openMenu === 'export' ? (
            <div className="dg-popover dg-export-popover" role="menu">
              <button
                type="button"
                className="dg-menu-item"
                onClick={() => {
                  onExportLayout('copy');
                  setOpenMenu(null);
                }}
              >
                Kopírovat layout JSON
              </button>
              <button
                type="button"
                className="dg-menu-item"
                onClick={() => {
                  setOpenMenu(null);
                  fileInputRef.current?.click();
                }}
              >
                Načíst layout JSON…
              </button>
              {canUseFsaa ? (
                <button
                  type="button"
                  className="dg-menu-item"
                  onClick={() => {
                    onExportLayout('fsaa');
                    setOpenMenu(null);
                  }}
                >
                  Přepsat soubor
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
