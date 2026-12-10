export const MIME_TYPES = new Map<string, string>([
    ['.png', 'image/png'],
    ['.jpg', 'image/jpeg'],
    ['.jpeg', 'image/jpeg'],
    ['.webp', 'image/webp'],
    ['.gif', 'image/gif'],
    ['.svg', 'image/svg+xml'],
    ['.ico', 'image/x-icon'],
    ['.woff2', 'font/woff2'],
    ['.woff', 'font/woff'],
    ['.ttf', 'font/ttf'],
    ['.otf', 'font/otf'],
    ['.eot', 'application/vnd.ms-fontobject'],
    ['.css', 'text/css'],
]);

export const PAYLOAD_PLACEHOLDER = '<!--DRATOGRAM_PAYLOAD-->';

export const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export const IGNORED_DIRS = new Set([
    '.git',
    'node_modules',
    'vendor',
    'dist',
    'build',
    '.superpowers',
]);
