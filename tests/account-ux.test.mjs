import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = (await readFile(new URL('../assets/js/account.js', import.meta.url), 'utf8')).replace(/^import .*\n/, '');

class Element {
  hidden = false;
  disabled = false;
  value = '';
  textContent = '';
  dataset = {};
  attributes = {};
  listeners = {};
  children = [];
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  async fire(type) { await (this.listeners[type] || this[`on${type}`])?.({ preventDefault() {}, currentTarget: this }); }
  append(child) { this.children.push(child); }
  replaceChildren() { this.children = []; }
  focus() { this.focused = true; }
}

async function setup({ required = false, allowed = true, save = async () => {} } = {}) {
  const nodes = new Map();
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, new Element());
    return nodes.get(selector);
  };
  const forms = [];
  node('[data-password-form]').content = { firstElementChild: { cloneNode() {
    const form = new Element();
    form.hidden = true;
    const submit = new Element();
    const cancel = new Element();
    form.elements = { password: new Element() };
    form.querySelector = (selector) => selector === '[data-password-cancel]' ? cancel : submit;
    form.submit = submit;
    form.cancel = cancel;
    forms.push(form);
    return form;
  } } };
  const payload = {
    active_minutes: 61,
    user: { discord_username: 'player', discord_id: '123' },
    application: { status: 'approved', minecraft_nickname: 'Player', client_type: 'cracked' },
    password_setup_required: required,
    actions: { can_submit: false, can_resubmit: false, can_change_password: allowed },
    csrf_token: 'initial-token',
  };
  const requests = [];
  await runInNewContext(`(async () => { ${source} })()`, {
    document: { querySelector: node },
    accountState: async () => payload,
    refreshAccountState: async () => ({ ...payload, password_setup_required: false, csrf_token: 'fresh-token' }),
    api: async (url, options) => { requests.push({ url, ...options }); await save(); },
    prepareForm() {},
    clearErrors(form, alert) { alert.textContent = ''; },
    showError(error, alert) { alert.textContent = error.message; },
  });
  return { node, forms, requests, toggle: node('[data-password-toggle]') };
}

test('existing password stays collapsed until requested, then focuses input', async () => {
  const { forms, toggle } = await setup();
  assert.equal(forms[0].hidden, true);
  assert.equal(toggle.attributes['aria-expanded'], 'false');
  await toggle.fire('click');
  assert.equal(forms[0].hidden, false);
  assert.equal(toggle.hidden, true);
  assert.equal(forms[0].elements.password.focused, true);
});

test('cancel clears password and errors, collapses editor and restores focus', async () => {
  const { forms, toggle, node } = await setup();
  await toggle.fire('click');
  forms[0].elements.password.value = 'secret';
  node('[data-error]').textContent = 'old error';
  await forms[0].cancel.fire('click');
  assert.equal(forms[0].elements.password.value, '');
  assert.equal(forms[0].hidden, true);
  assert.equal(node('[data-error]').textContent, '');
  assert.equal(toggle.hidden, false);
  assert.equal(toggle.attributes['aria-expanded'], 'false');
  assert.equal(toggle.focused, true);
});

test('required initial password setup opens without stealing focus', async () => {
  const { forms, toggle } = await setup({ required: true });
  assert.equal(forms[0].hidden, false);
  assert.equal(toggle.hidden, true);
  assert.equal(toggle.attributes['aria-expanded'], 'true');
  assert.notEqual(forms[0].elements.password.focused, true);
});

test('successful save clears the secret, refreshes and collapses the editor', async () => {
  const { forms, toggle, requests, node } = await setup();
  await toggle.fire('click');
  forms[0].elements.password.value = 'a-long-new-password';
  await forms[0].fire('submit');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/v1/account/password');
  assert.equal(requests[0].body.password, 'a-long-new-password');
  assert.equal(requests[0].token, 'initial-token');
  assert.equal(forms[0].elements.password.value, '');
  assert.equal(forms[1].hidden, true);
  assert.equal(toggle.focused, true);
  assert.ok(node('[data-notice]').textContent);
});

test('failed save leaves editor open with error and without secret', async () => {
  const { forms, toggle, node } = await setup({ save: async () => { throw new Error('save failed'); } });
  await toggle.fire('click');
  forms[0].elements.password.value = 'a-long-new-password';
  await forms[0].fire('submit');
  assert.equal(forms[0].hidden, false);
  assert.equal(forms[0].elements.password.value, '');
  assert.equal(node('[data-error]').textContent, 'save failed');
  assert.equal(forms[0].cancel.disabled, false);
});

test('saving prevents cancellation and duplicate requests', async () => {
  let finish;
  const { forms, toggle, requests } = await setup({ save: () => new Promise((resolve) => { finish = resolve; }) });
  await toggle.fire('click');
  const saving = forms[0].fire('submit');
  assert.equal(forms[0].cancel.disabled, true);
  await forms[0].cancel.fire('click');
  assert.equal(forms[0].hidden, false);
  await forms[0].fire('submit');
  assert.equal(requests.length, 1);
  finish();
  await saving;
});

test('password action is absent when account cannot change password', async () => {
  const { forms, toggle } = await setup({ allowed: false });
  assert.equal(forms.length, 0);
  assert.equal(toggle.hidden, true);
});
