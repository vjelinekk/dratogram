import type { StatusKind, ViewportPreset } from '../model/index.js';
import type { TokenKind } from './types.js';

export const HEX_COLOR_RE =
    /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\p{L}\p{N}_$])/uy;
export const NUMBER_RE = /[0-9]+(?:\.[0-9]+)?/y;
export const IDENT_RE = /[\p{L}_$](?:[\p{L}\p{N}_$]|-(?=[\p{L}\p{N}_$])|\.(?=[\p{L}_$]))*/uy;
export const IDENT_EXACT_RE =
    /^(?:[\p{L}_$](?:[\p{L}\p{N}_$]|-(?=[\p{L}\p{N}_$])|\.(?=[\p{L}_$]))*)$/u;
export const HEX_COLOR_EXACT_RE =
    /^#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})$/;

export const SINGLE_CHAR_TOKENS = new Map<string, TokenKind>([
    ['{', 'lbrace'],
    ['}', 'rbrace'],
    ['[', 'lbracket'],
    [']', 'rbracket'],
    ['(', 'lparen'],
    [')', 'rparen'],
    [':', 'colon'],
    [',', 'comma'],
    ['+', 'plus'],
    ['-', 'minus'],
    ['~', 'tilde'],
]);

export const MULTI_CHAR_TOKENS: ReadonlyArray<readonly [string, TokenKind]> = [
    ['..>', 'dashedArrow'],
    ['-->', 'biArrow'],
    ['->', 'arrow'],
    ['=>', 'fatArrow'],
    ['...', 'symbol'],
];

export const TYPE_SYMBOL_CHARS = new Set(['<', '>', '?', '|', '&', '=', '*', '\\', ';', '/', '.']);

export const ESCAPE_MAP = new Map<string, string>([
    ['n', '\n'],
    ['r', '\r'],
    ['t', '\t'],
    ['\\', '\\'],
    ['"', '"'],
    ["'", "'"],
]);

export const VALID_STATUSES = new Set<StatusKind>([
    'unchanged',
    'changed',
    'new',
    'proposed',
    'removed',
    'reference',
]);

export const VALID_VIEWPORTS = new Set<ViewportPreset>(['desktop', 'tablet', 'mobile']);

export const CLASS_KEYWORDS = new Map<string, string | undefined>([
    ['Class', undefined],
    ['Interface', 'interface'],
    ['Trait', 'trait'],
    ['Enum', 'enum'],
]);

export const CLASS_KEYWORD_BY_KIND = new Map<string, string>([
    ['interface', 'Interface'],
    ['trait', 'Trait'],
    ['enum', 'Enum'],
]);

export const CLASS_ATTRS = new Set([
    'kind',
    'layer',
    'status',
    'color',
    'file',
    'namespace',
    'note',
]);
export const METHOD_ATTRS = new Set(['id', 'status', 'tag', 'note']);
export const PAGE_ATTRS = new Set(['route', 'layer', 'status', 'color', 'viewport', 'note']);
export const EDGE_ATTRS = new Set(['id', 'style', 'direction', 'kind', 'status', 'color', 'label']);
export const GROUP_ATTRS = new Set(['color']);
export const LAYER_ATTRS = new Set(['color']);
