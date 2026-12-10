export {
    classifyAssetRef,
    getHtmlAttribute,
    matchHtmlAttribute,
    scanCssRefs,
    scanHtmlRefs,
    stripCssComments,
    stripHtmlComments,
    stripQueryAndHash,
    transformCssRefs,
    transformHtmlRefs,
} from './scanHtmlCssRefs.js';
export type {
    AssetRefKind,
    CssTransformHandlers,
    HtmlAttrMatch,
    HtmlTransformHandlers,
    ScannedCssRefs,
    ScannedHtmlLink,
    ScannedHtmlRefs,
} from './types.js';
