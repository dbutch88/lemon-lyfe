/* Loads the game's own rules (engine_src.js, copied from the game file) in a sandbox
   with a do-nothing browser, so the server runs exactly the same nights as the app. */
const fs = require('fs'), path = require('path'), vm = require('vm');
function noop() { return stub; }
const stub = new Proxy(noop, {
  get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : stub),
  set: () => true,
  apply: () => stub,
  construct: () => stub,
});
const store = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: () => null, length: 0 }; };
const ctx = {
  console, Math, Date, JSON, Promise, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  requestAnimationFrame: () => 0, cancelAnimationFrame() {}, queueMicrotask,
  document: stub, navigator: stub, location: { search: '', hash: '', href: '', reload() {} }, history: stub,
  localStorage: store(), sessionStorage: store(), matchMedia: () => ({ matches: false, addEventListener() {} }),
  ResizeObserver: function () { return { observe() {}, disconnect() {} }; }, IntersectionObserver: function () { return { observe() {}, disconnect() {} }; },
  addEventListener() {}, removeEventListener() {}, innerWidth: 400, innerHeight: 800, devicePixelRatio: 1,
  getComputedStyle: () => stub, performance: { now: () => Date.now() }, URLSearchParams, structuredClone,
};
ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, 'engine_src.js'), 'utf8'), ctx, { filename: 'engine_src.js' });
module.exports = ctx.__engine;
