import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cleanSvg, currentLogo, DIR, freeLicence, MAX_BYTES, MAX_RASTER_BYTES } from './logos.mjs';

const index = JSON.parse(readFileSync(join(DIR, 'index.json')));

test('every listed logo exists, is small, free and safe', () => {
  assert.ok(Object.keys(index).length);
  for (const [name, e] of Object.entries(index)) {
    assert.match(e.file, /^[a-z0-9-]+\.(svg|png|jpg)$/, name);
    assert.ok(statSync(join(DIR, e.file)).size <= (e.file.endsWith('.svg') ? MAX_BYTES : MAX_RASTER_BYTES), `${name} is too big`);
    assert.ok(freeLicence(e.licence) && e.credit, `${name}: ${e.licence}`);
    assert.match(e.source_url, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/, name);
    if (e.file.endsWith('.svg')) assert.ok(cleanSvg(readFileSync(join(DIR, e.file), 'utf8')), `${e.file} is not clean`);
  }
});

test('unsafe SVG and unfree licences are refused', () => {
  assert.ok(cleanSvg('<svg xmlns="http://www.w3.org/2000/svg"><use href="#a"/><path fill="url(#g)"/></svg>'));
  for (const bad of ['<script>x()</script>', '<svg:script/>', '<g onload="x()"/>', '<foreignObject/>', '<image href="https://a.example/x.png"/>',
    '<a xlink:href="javascript:x()"/>', '<style>@import "a.css";</style>', '<path style="fill:url(http://a.example)"/>']) {
    assert.ok(!cleanSvg(`<svg>${bad}</svg>`), bad);
  }
  for (const ok of ['Public domain', 'CC0', 'CC BY-SA 4.0', 'CC BY 3.0']) assert.ok(freeLicence(ok), ok);
  for (const no of ['CC BY-NC 2.0', 'CC BY-ND 4.0', 'Fair use', undefined]) assert.ok(!freeLicence(no), String(no));
});

test('the current logo is the preferred one that has not ended', () => {
  const claim = (value, rank = 'normal', qualifiers) => ({ rank, qualifiers, mainsnak: { datavalue: { value } } });
  assert.equal(currentLogo([claim('old', 'preferred', { P582: [] }), claim('plain'), claim('now', 'preferred'), claim('gone', 'deprecated')]), 'now');
  assert.equal(currentLogo(undefined), null);
});
