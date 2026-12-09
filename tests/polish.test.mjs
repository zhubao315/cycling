import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(root, 'src/styles/polish.css'), 'utf8');
const entry = fs.readFileSync(path.join(root, 'src/main.tsx'), 'utf8');

test('B2 · polish layer is linked after canonical tokens', () => {
  assert.match(entry, /brand-tokens\.css';\s*\nimport '@\/styles\/polish\.css'/);
});

test('B2 · polish layer is token-driven and low-specificity', () => {
  for (const token of ['--active-font-display', '--active-font-mono', '--active-radius-xs', '--active-radius-pill', '--active-fast', '--active-ease', '--active-canvas', '--active-surface-hover', '--accent', '--active-accent-cycling']) {
    assert.ok(css.includes(token), `missing ${token}`);
  }
  assert.match(css, /:where\(/);
  assert.ok(!/#[0-9a-f]{6}/i.test(css), 'no hard-coded hex in the polish layer');
});

test('B2 · focus / touch / reduced-motion / numerics contracts', () => {
  assert.match(css, /:focus-visible/);
  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /scroll-margin-top/);
});

test('B3 · surface elevation is shared and token-driven', () => {
  assert.match(css, /B3 · surface elevation/);
  assert.match(css, /\[class\*='card'\]/);
  assert.match(css, /box-shadow/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /:where\(/);
});

test('B4 · navigation and heading rhythm is shared', () => {
  assert.match(css, /B4 · navigation/);
  assert.match(css, /navActive/);
  assert.match(css, /--active-wordmark-tracking/);
  assert.match(css, /aria-current='page'/);
});

test('B5 · controls share one chip/ARIA state vocabulary', () => {
  assert.match(css, /B5 · controls/);
  assert.match(css, /\[aria-pressed='true'\]/);
  assert.match(css, /color-scheme: dark/);
  assert.match(css, /var\(--active-radius-pill\)/);
});

test('B6 · tables have sticky headers and aligned numerals', () => {
  assert.match(css, /B6 · tables/);
  assert.match(css, /:where\(th\) \{[\s\S]*?position: sticky/);
  assert.match(css, /font-variant-numeric: tabular-nums/);
  assert.match(css, /max-width: 700px/);
});

test('B7 · chart states and skeletons are unified', () => {
  assert.match(css, /B7 · charts/);
  assert.match(css, /@keyframes active-shimmer/);
  assert.match(css, /font-variant-numeric: tabular-nums/);
  assert.match(css, /border: 1px dashed var\(--border\)/);
});

test('B8 · map and 3D chrome use brand tokens', () => {
  assert.match(css, /B8 · map/);
  assert.match(css, /\.mapboxgl-ctrl-group/);
  assert.match(css, /\.mapboxgl-ctrl-attrib/);
  assert.match(css, /backdrop-filter: blur/);
});

test('B9 · narrow-screen and motion guardrails are present', () => {
  assert.match(css, /B9 · final accessibility guard/);
  assert.match(css, /text-size-adjust: 100%/);
  assert.match(css, /max-width: 767px/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion/);
});
