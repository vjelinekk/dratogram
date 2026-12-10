import { describe, expect, it } from 'vitest';
import {
    classifyAssetRef,
    getHtmlAttribute,
    scanCssRefs,
    scanHtmlRefs,
    stripQueryAndHash,
} from '../../src/core/assets/scanHtmlCssRefs.js';

describe('scanHtmlCssRefs', () => {
    it('classifies asset references and strips query/hash fragments', () => {
        expect(classifyAssetRef('https://cdn.example.com/app.css')).toBe('external');
        expect(classifyAssetRef('http://example.com/a.png')).toBe('external');
        expect(classifyAssetRef('//cdn.example.com/a.js')).toBe('external');
        expect(classifyAssetRef('data:image/png;base64,AAA')).toBe('data');
        expect(classifyAssetRef('mailto:hi@example.com')).toBe('ignore');
        expect(classifyAssetRef('tel:+420123456')).toBe('ignore');
        expect(classifyAssetRef('blob:https://example.com/1')).toBe('ignore');
        expect(classifyAssetRef('javascript:void(0)')).toBe('ignore');
        expect(classifyAssetRef('#clip')).toBe('ignore');
        expect(classifyAssetRef('')).toBe('ignore');
        expect(classifyAssetRef('   ')).toBe('ignore');
        expect(classifyAssetRef('/')).toBe('ignore');
        expect(classifyAssetRef('./img/logo.svg?v=2#top')).toBe('local');
        expect(classifyAssetRef('/shared.css')).toBe('local');
        expect(stripQueryAndHash(' ./img/logo.svg?v=2#top ')).toBe('./img/logo.svg');
    });

    it('respects attribute boundaries so data-src and data-style are ignored', () => {
        expect(getHtmlAttribute(' data-src="./lazy.png" alt="x"', 'src')).toBeUndefined();
        expect(getHtmlAttribute(' data-src="./lazy.png" src="./real.png"', 'src')).toBe(
            './real.png',
        );
        expect(getHtmlAttribute('/src="./slash.png"', 'src')).toBe('./slash.png');

        const html = `
      <!-- <link rel="stylesheet" href="./commented.css"><img src="./commented.png"> -->
      <link rel="stylesheet" href="./app.css?v=1">
      <link rel="icon" href="./favicon.ico">
      <img data-src="./lazy.png" src="./hero.png">
      <div data-style="background: url(./ignored.png)" style="background: url('./bg.png')"></div>
      <style>
        /* @import "./ignored.css"; */
        @import url("./tokens.css");
        .x { background: url("../img/icon.svg#id"); }
      </style>
    `;
        const scanned = scanHtmlRefs(html);
        expect(scanned.links).toEqual([
            { href: './app.css?v=1', hasStylesheetRel: true, isStylesheet: true },
            { href: './favicon.ico', hasStylesheetRel: false, isStylesheet: false },
        ]);
        expect(scanned.images).toEqual(['./hero.png']);
        expect(scanned.inlineStyles).toEqual(["background: url('./bg.png')"]);
        expect(scanned.styleBlocks).toHaveLength(1);

        const cssScanned = scanCssRefs(scanned.styleBlocks[0]);
        expect(cssScanned.imports).toEqual(['./tokens.css']);
        expect(cssScanned.urls).toEqual(['../img/icon.svg#id']);
    });
});
