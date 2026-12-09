import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ModifierIndicator } from './ModifierIndicator.js';
import { resolveModifierAction } from '../interaction/modifierAction.js';

function fixture() {
  const listeners = new Map();
  const documentListeners = new Map();
  const classes = new Set();
  const element = {
    style: {},
    classList: {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
    },
    offsetWidth: 10,
  };
  const main = { getBoundingClientRect: () => ({ right: 1000, width: 800 }) };
  const details = {
    visible: false,
    getBoundingClientRect: () => ({ left: 640 }),
  };
  let timer;
  class Observer {
    constructor(callback) { this.callback = callback; }
    observe() {}
  }
  const win = {
    document: {
      hidden: false,
      addEventListener: (type, fn) => documentListeners.set(type, fn),
    },
    addEventListener: (type, fn) => listeners.set(type, fn),
    getComputedStyle: () => ({ display: details.visible ? 'block' : 'none' }),
    MutationObserver: Observer,
    ResizeObserver: Observer,
    setTimeout: fn => { timer = fn; return 1; },
    clearTimeout: () => { timer = null; },
  };
  const indicator = new ModifierIndicator(element, main, details, win);
  return { indicator, element, classes, details, listeners, documentListeners, win,
    finishFlash: () => timer?.() };
}

test('modifier resolution uses existing precedence and distinguishes Ctrl and Command labels', () => {
  assert.equal(resolveModifierAction({}), null);
  assert.equal(resolveModifierAction({ shiftKey: true }).action, 'shift');
  assert.equal(resolveModifierAction({ altKey: true }).action, 'alt');
  assert.equal(resolveModifierAction({ ctrlKey: true }).action, 'command');
  assert.match(resolveModifierAction({ metaKey: true }).label, /^Command/);
  assert.equal(resolveModifierAction({ metaKey: true, shiftKey: true }).action, 'command');
});

test('indicator follows the same resolver, flashes, clears on release and focus loss', () => {
  const f = fixture();
  f.listeners.get('keydown')({ shiftKey: true });
  assert.equal(f.element.textContent, resolveModifierAction({ shiftKey: true }).label);
  assert.ok(f.classes.has('is-visible'));
  f.indicator.flash({ ctrlKey: true });
  assert.equal(f.classes.has('is-flashing'), false);
  f.indicator.flash({ shiftKey: true });
  assert.ok(f.classes.has('is-flashing'));
  f.finishFlash();
  assert.equal(f.classes.has('is-flashing'), false);
  f.listeners.get('keyup')({});
  assert.equal(f.classes.has('is-visible'), false);
  f.listeners.get('keydown')({ altKey: true });
  f.listeners.get('blur')();
  assert.equal(f.classes.has('is-visible'), false);
  f.listeners.get('keydown')({ ctrlKey: true });
  f.win.document.hidden = true;
  f.documentListeners.get('visibilitychange')();
  assert.equal(f.classes.has('is-visible'), false);
  f.indicator.update({ metaKey: true });
  f.indicator.clear();
  assert.equal(f.classes.has('is-visible'), false);
});

test('indicator positioning tracks details visibility and width', () => {
  const f = fixture();
  assert.equal(f.element.style.right, '12px');
  f.details.visible = true;
  f.indicator.mutationObserver.callback();
  assert.equal(f.element.style.right, '372px');
  assert.equal(f.element.style.maxWidth, '416px');
  f.details.visible = false;
  f.indicator.resizeObserver.callback();
  assert.equal(f.element.style.right, '12px');
});

test('click feedback styles include synchronized outer box and text shadows', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const normal = html.match(/\.modifier-indicator\s*\{([^}]+)\}/)?.[1];
  const flash = html.match(/\.modifier-indicator\.is-flashing\s*\{([^}]+)\}/)?.[1];
  assert.match(flash, /text-shadow:\s*0 0 6px rgba\(255,\s*255,\s*255,/);
  assert.match(flash, /box-shadow:\s*0 0 10px 3px rgba\(0,\s*0,\s*0,/);
  assert.match(normal, /text-shadow 1s/);
  assert.match(normal, /box-shadow 1s/);
  assert.match(html, /prefers-reduced-motion:\s*reduce[\s\S]*?modifier-indicator\.is-flashing\s*\{\s*transition:\s*none/);
});
