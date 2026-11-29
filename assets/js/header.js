import { accountState } from './api.js';

const auth = document.querySelector('[data-header-auth]');
const login = document.querySelector('[data-header-login]');
const moderation = document.querySelector('[data-header-moderation]');

function accountLabel(account) {
  return account.application?.minecraft_nickname || 'account';
}

const textureHash = (value) => typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/.test(value) ? value : null;
const textureUrl = (hash) => `https://textures.minecraft.net/texture/${hash}`;

function headImage(src, size = 32) {
  const image = document.createElement('img');
  image.src = src;
  image.width = size;
  image.height = size;
  image.alt = '';
  image.setAttribute('aria-hidden', 'true');
  image.referrerPolicy = 'no-referrer';
  return image;
}

function defaultHead() {
  const image = headImage('/images/steve-head.svg');
  image.className = 'minecraft-head';
  image.addEventListener('error', () => image.remove(), { once: true });
  return image;
}

function snapshotHead(hash) {
  const wrapper = document.createElement('span');
  wrapper.className = 'minecraft-head minecraft-head--texture';
  let failed = false;
  const fallback = () => {
    if (failed) return;
    failed = true;
    wrapper.replaceWith(defaultHead());
  };
  for (const layer of ['base', 'hat']) {
    const image = headImage(textureUrl(hash), 64);
    image.className = `minecraft-head__${layer}`;
    image.addEventListener('error', fallback, { once: true });
    wrapper.append(image);
  }
  return wrapper;
}

function renderAuthenticatedHeader(account) {
  const showModeration = ['moderator', 'administrator'].includes(account.user.role);
  const link = document.createElement('a');
  link.className = 'header-account-link';
  link.href = '/account';
  link.textContent = accountLabel(account);

  const application = account.application;
  const hash = textureHash(application?.skin_texture_hash);
  if (hash) {
    link.prepend(snapshotHead(hash));
  } else if (application?.client_type === 'licensed' && application.minecraft_nickname) {
    const avatar = headImage(`https://mc-heads.net/avatar/${encodeURIComponent(application.minecraft_nickname)}/32`);
    avatar.className = 'minecraft-head';
    avatar.addEventListener('error', () => avatar.remove(), { once: true });
    link.prepend(avatar);
  } else if (application?.client_type === 'cracked') {
    link.prepend(defaultHead());
  }

  // Finish constructing the replacement before touching the guest controls.
  auth.replaceChildren(link);

  moderation.hidden = !showModeration;
}

async function initHeader() {
  if (!auth || !login || !moderation) return;
  try {
    const account = await accountState();
    if (!account || typeof account.user?.role !== 'string') return;
    renderAuthenticatedHeader(account);
  } catch {
    // Preserve the static guest controls on account lookup errors.
  }
}

initHeader();
