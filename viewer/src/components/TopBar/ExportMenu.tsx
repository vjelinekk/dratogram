import React from 'react';

export interface ExportMenuProps {
    isDirty: boolean;
    canUseFsaa: boolean;
    isOpen: boolean;
    fileInputRef: React.RefObject<HTMLInputElement | null>;
    onToggleOpen: () => void;
    onClose: () => void;
    onExportLayout: (mode: 'download' | 'copy' | 'fsaa') => void;
    onImportLayoutFile: (file: File) => void;
}

/** Split layout export button (download, clipboard copy, import JSON, optional FSAA overwrite). */
export function ExportMenu(props: ExportMenuProps): React.ReactElement {
    const {
        isDirty,
        canUseFsaa,
        isOpen,
        fileInputRef,
        onToggleOpen,
        onClose,
        onExportLayout,
        onImportLayoutFile,
    } = props;

    return (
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
                    onClick={onToggleOpen}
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
                        onClose();
                    }
                }}
            />

            {isOpen ? (
                <div className="dg-popover dg-export-popover" role="menu">
                    <button
                        type="button"
                        className="dg-menu-item"
                        onClick={() => {
                            onExportLayout('copy');
                            onClose();
                        }}
                    >
                        Kopírovat layout JSON
                    </button>
                    <button
                        type="button"
                        className="dg-menu-item"
                        onClick={() => {
                            onClose();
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
                                onClose();
                            }}
                        >
                            Přepsat soubor
                        </button>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
