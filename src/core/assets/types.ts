export type AssetRefKind = 'external' | 'data' | 'ignore' | 'local';

export interface HtmlAttrMatch {
    prefix: string;
    value: string;
    index: number;
    length: number;
}

export interface ScannedHtmlLink {
    href: string;
    hasStylesheetRel: boolean;
    isStylesheet: boolean;
}

export interface ScannedHtmlRefs {
    links: ScannedHtmlLink[];
    images: string[];
    styleBlocks: string[];
    inlineStyles: string[];
}

export interface ScannedCssRefs {
    imports: string[];
    urls: string[];
}

export interface CssTransformHandlers {
    onImport: (rawRef: string, mediaOrLayer: string) => Promise<string | undefined>;
    onUrl: (rawRef: string) => Promise<string | undefined>;
}

export interface HtmlTransformHandlers {
    onStyleBlock: (cssBody: string) => Promise<string>;
    onStylesheetLink: (href: string) => Promise<string | undefined>;
    onInlineStyle: (styleBody: string) => Promise<string>;
    onImageSrc: (rawSrc: string) => Promise<string | undefined>;
}
