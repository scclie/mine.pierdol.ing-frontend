import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { createAccountMock, decorateAccountHtml } from '../scripts/dev-mock.mjs';

const source = (await readFile(new URL('../assets/js/header.js', import.meta.url), 'utf8')).replace(/^import .*\n/, '');
const hash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const fixedUrl = 'https://textures.minecraft.net/texture/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

class Element {
  constructor(tagName = 'div') { this.tagName = tagName; }
  children = [];
  attributes = {};
  listeners = {};
  textContent = '';
  hidden = false;
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(type, handler, options) {
    (this.listeners[type] ||= []).push({ handler, once: options?.once });
  }
  fire(type) {
    for (const entry of [...(this.listeners[type] || [])]) {
      if (entry.once) this.listeners[type] = this.listeners[type].filter((item) => item !== entry);
      entry.handler({ currentTarget: this });
    }
  }
  append(child) { child.parent = this; this.children.push(child); }
  prepend(child) { child.parent = this; this.children.unshift(child); }
  replaceChildren(...children) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    for (const child of children) this.append(child);
  }
  replaceWith(child) {
    if (!this.parent) return;
    const parent = this.parent;
    parent.children.splice(parent.children.indexOf(this), 1, child);
    child.parent = parent;
    this.parent = null;
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
}

const account = (skin_texture_hash, client_type = 'cracked', role = 'player') => ({
  user: { role },
  application: { minecraft_nickname: 'CrackedPlayer', client_type, skin_texture_hash },
});

async function setup(payload, { reject = false } = {}) {
  const auth = new Element();
  const login = new Element('a');
  auth.append(login);
  const moderation = new Element('a');
  moderation.hidden = true;
  const created = [];
  let calls = 0;
  await runInNewContext(`(async () => { ${source}\nawait initHeaderResult; })()`.replace('initHeader();', 'const initHeaderResult = initHeader();'), {
    document: {
      querySelector: (selector) => ({ '[data-header-auth]': auth, '[data-header-login]': login, '[data-header-moderation]': moderation })[selector],
      createElement: (tag) => { const element = new Element(tag); created.push(element); return element; },
    },
    accountState: async () => { calls++; if (reject) throw new Error('offline'); return payload; },
  });
  return { auth, login, moderation, created, calls, link: auth.children[0] };
}

function decorative(image, src, size) {
  assert.equal(image.tagName, 'img');
  assert.equal(image.src, src);
  assert.equal(image.width, size);
  assert.equal(image.height, size);
  assert.equal(image.alt, '');
  assert.equal(image.attributes['aria-hidden'], 'true');
  assert.equal(image.referrerPolicy, 'no-referrer');
}

for (const type of ['cracked', 'licensed', 'unknown']) {
  test(`valid ${type} snapshot uses exactly two fixed-host decorative crop layers`, async () => {
    const { link, created, calls } = await setup(account(hash, type));
    assert.equal(calls, 1);
    assert.equal(link.href, '/account');
    assert.equal(link.textContent, 'CrackedPlayer');
    assert.equal(link.children.length, 1);
    const wrapper = link.children[0];
    assert.equal(wrapper.tagName, 'span');
    assert.equal(wrapper.className, 'minecraft-head minecraft-head--texture');
    assert.equal(wrapper.children.length, 2);
    assert.equal(wrapper.children[0].className, 'minecraft-head__base');
    assert.equal(wrapper.children[1].className, 'minecraft-head__hat');
    for (const image of wrapper.children) decorative(image, fixedUrl, 64);
    assert.equal(created.filter((node) => node.tagName === 'img').length, 2);
  });
}

const invalid = [undefined, null, '', hash.toUpperCase(), hash.slice(1), `${hash}0`, 'g'.repeat(64), 123, {}, [hash], new String(hash), ` ${hash}`, `${hash}\n`, `https://textures.minecraft.net/texture/${hash}`, 'eyJ0ZXh0dXJlcyI6e319', `${hash}?x=1`];
for (const [index, value] of invalid.entries()) {
  test(`invalid/missing hash ${index} stays local for cracked and preserves licensed fallback`, async () => {
    const cracked = await setup(account(value));
    assert.equal(cracked.link.children.length, 1);
    decorative(cracked.link.children[0], '/images/steve-head.svg', 32);
    assert.equal(cracked.link.children[0].className, 'minecraft-head');
    assert.deepEqual(cracked.created.filter((node) => node.src).map((node) => node.src), ['/images/steve-head.svg']);
    const payload = account(value, 'licensed');
    payload.application.minecraft_nickname = 'Name /?#';
    const licensed = await setup(payload);
    assert.equal(licensed.link.children.length, 1);
    decorative(licensed.link.children[0], 'https://mc-heads.net/avatar/Name%20%2F%3F%23/32', 32);
  });
}

for (const failingLayer of [0, 1]) {
  test(`texture layer ${failingLayer} error replaces once; local failure removes only avatar`, async () => {
    const { link, created } = await setup(account(hash));
    const layers = [...link.children[0].children];
    layers[failingLayer].fire('error');
    assert.equal(link.children.length, 1);
    const fallback = link.children[0];
    decorative(fallback, '/images/steve-head.svg', 32);
    assert.equal(fallback.className, 'minecraft-head');
    layers[1 - failingLayer].fire('error');
    layers[failingLayer].fire('error');
    assert.equal(link.children[0], fallback);
    assert.equal(created.filter((node) => node.src === '/images/steve-head.svg').length, 1);
    fallback.fire('error');
    fallback.fire('error');
    layers[0].fire('error');
    assert.equal(link.children.length, 0);
    assert.equal(link.textContent, 'CrackedPlayer');
    assert.equal(link.href, '/account');
  });
}

test('direct local and existing licensed fallback errors retain account text', async () => {
  for (const type of ['cracked', 'licensed']) {
    const { link } = await setup(account(null, type));
    link.children[0].fire('error');
    assert.equal(link.children.length, 0);
    assert.equal(link.textContent, 'CrackedPlayer');
  }
});

test('no application gives account text without any avatar', async () => {
  const { link, created } = await setup({ user: { role: 'player' }, application: null });
  assert.equal(link.textContent, 'account');
  assert.equal(link.children.length, 0);
  assert.equal(created.filter((node) => node.tagName === 'img').length, 0);
});

test('moderation remains restricted to moderator and administrator roles', async () => {
  for (const role of ['player', 'moderator', 'administrator']) {
    const { moderation } = await setup(account(null, 'cracked', role));
    assert.equal(moderation.hidden, role === 'player');
  }
});

test('guest and failed account lookup preserve static controls', async () => {
  for (const [payload, options] of [[null, {}], [{ user: {} }, {}], [null, { reject: true }]]) {
    const { auth, login, moderation, calls } = await setup(payload, options);
    assert.equal(auth.children[0], login);
    assert.equal(moderation.hidden, true);
    assert.equal(calls, 1);
  }
});

test('crop CSS exposes only the 8x8 face and hat at 4x scale', async () => {
  const css = await readFile(new URL('../assets/css/layout.css', import.meta.url), 'utf8');
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]+)\\}`))?.[1] || '';
  const wrapper = rule('.minecraft-head--texture');
  for (const declaration of ['position: relative', 'width: 32px', 'height: 32px', 'overflow: hidden']) assert.ok(wrapper.includes(declaration), declaration);
  const layers = rule('.minecraft-head--texture img');
  for (const declaration of ['position: absolute', 'width: 256px', 'height: 256px', 'max-width: none', 'top: -32px', 'image-rendering: pixelated']) assert.ok(layers.includes(declaration), declaration);
  assert.ok(rule('.minecraft-head__base').includes('left: -32px'));
  assert.ok(rule('.minecraft-head__hat').includes('left: -160px'));
});

test('packaged Steve is self-contained crisp 32x32 SVG', async () => {
  const svg = await readFile(new URL('../assets/images/steve-head.svg', import.meta.url), 'utf8');
  assert.match(svg, /viewBox="0 0 32 32"/);
  assert.match(svg, /shape-rendering="crispEdges"/);
  assert.doesNotMatch(svg.replace('xmlns="http://www.w3.org/2000/svg"', ''), /<script|<foreignObject|<image|href\s*=|url\s*\(|font|https?:/i);
});

test('Zine publishes the local fallback used by the dynamic header', async () => {
  const config = await readFile(new URL('../zine.ziggy', import.meta.url), 'utf8');
  assert.equal(config.split('"images/steve-head.svg"').length - 1, 1);
});

test('mock offers cracked snapshot and explicit null fallback without a server', async () => {
  const handle = createAccountMock();
  let cookie;
  async function request(url) {
    const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; }, writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers); }, end(body) { this.body = body; } };
    assert.equal(await handle({ url, method: 'GET', headers: { cookie } }, response), true);
    if (response.headers['Set-Cookie']) cookie = response.headers['Set-Cookie'].split(';')[0];
    return response;
  }
  assert.equal(JSON.parse((await request('/api/v1/account')).body).application.skin_texture_hash, hash);
  assert.equal((await request('/__mock/account?scenario=cracked-default')).status, 303);
  const fallback = JSON.parse((await request('/api/v1/account')).body);
  assert.equal(fallback.application.skin_texture_hash, null);
  assert.equal(fallback.application.client_type, 'cracked');
  assert.equal(fallback.actions.can_change_password, true);
  assert.match(decorateAccountHtml('<main></main>'), /scenario=cracked-default/);
});
