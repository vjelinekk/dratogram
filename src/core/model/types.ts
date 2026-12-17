export type DiagramKind = 'classes' | 'pages';

export type StatusKind = 'unchanged' | 'changed' | 'new' | 'proposed' | 'removed' | 'reference';

export type Visibility = '+' | '-' | '#' | '~' | '';

export type EdgeStyle = 'solid' | 'dashed';

export type EdgeDirection = 'forward' | 'bidirectional';

export type ViewportPreset = 'desktop' | 'tablet' | 'mobile';

export type DetailLevel = 'all' | 'methods' | 'classes';

export type EdgeMode = 'all' | 'focus' | 'none';

export interface Point {
    x: number;
    y: number;
}

export interface ClassProperty {
    visibility: Visibility;
    name: string;
    type?: string;
}

export interface ClassMethod {
    id: string;
    visibility: Visibility;
    isStatic?: boolean;
    name: string;
    params: string;
    returnType?: string;
    status?: StatusKind;
    tag?: string;
    note?: string;
}

export interface ClassNode {
    id: string;
    title: string;
    kind?: string;
    layer?: string;
    status: StatusKind;
    color?: string;
    file?: string;
    namespace?: string;
    props: ClassProperty[];
    methods: ClassMethod[];
    note?: string;
}

export type PageSource =
    | { type: 'html'; content: string }
    | { type: 'src'; path: string }
    | { type: 'image'; path: string };

export interface PageNode {
    id: string;
    title: string;
    route?: string;
    layer?: string;
    status: StatusKind;
    color?: string;
    viewport: ViewportPreset;
    source: PageSource;
    note?: string;
}

export interface EdgeEndpoint {
    nodeId: string;
    memberId?: string;
}

export interface Edge {
    id?: string;
    from: EdgeEndpoint;
    to: EdgeEndpoint;
    style: EdgeStyle;
    direction: EdgeDirection;
    kind?: string;
    label?: string;
    status?: StatusKind;
    color?: string;
}

export interface Layer {
    id: string;
    title: string;
    color?: string;
}

export interface Group {
    id: string;
    title: string;
    color?: string;
    members: string[];
}

export interface Note {
    id: string;
    title?: string;
    content: string;
}

export interface Diagram {
    kind: DiagramKind;
    title: string;
    note?: string;
    layers?: Layer[];
    classes: ClassNode[];
    pages: PageNode[];
    edges: Edge[];
    groups: Group[];
    notes: Note[];
}

export interface ViewLayout {
    label: string;
    detailLevel: DetailLevel;
    edgeMode: EdgeMode;
    viewport: {
        x: number;
        y: number;
        zoom: number;
    };
    nodes: Record<string, Point>;
    notes: Record<string, Point & { width?: number }>;
    groups: Record<string, { collapsed: boolean }>;
    edges: Record<string, { bendPoints: Point[] }>;
    hiddenNodes: string[];
}

export interface LayoutFile {
    version: '1.0';
    darkMode: boolean;
    showGrid: boolean;
    showLayers?: boolean;
    currentView: string;
    views: Record<string, ViewLayout>;
}

export interface BundledPageAsset {
    kind: 'html' | 'image';
    content: string;
}

export interface ViewerPayload {
    diagram: Diagram;
    layout: LayoutFile;
    newNodesByView: Record<string, string[]>;
    assets: Record<string, BundledPageAsset>;
    suggestedLayoutFilename: string;
}
