import { randomUUID } from 'node:crypto';

const scenarios = {
  cracked: 'пиратка',
  'cracked-default': 'пиратка без скина',
  setup: 'первая установка пароля',
  licensed: 'лицензия',
  pending: 'на рассмотрении',
  rejected: 'отклонена с повторной подачей',
  new: 'без заявки',
};

function accountFor(scenario) {
  const status = scenario === 'pending' ? 'pending' : scenario === 'rejected' ? 'rejected_retryable' : 'approved';
  return {
    user: { id: 'local-preview', discord_id: '123456789012345678', discord_username: 'local_preview', role: 'player' },
    application: scenario === 'new' ? null : {
      minecraft_nickname: 'LocalPlayer',
      client_type: scenario === 'licensed' ? 'licensed' : 'cracked',
      skin_texture_hash: scenario === 'cracked' ? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' : null,
      status,
      about_me: 'соси жопу',
      discovery_source: 'бляд',
      decision_reason: scenario === 'rejected' ? 'хуйня переделывай' : null,
    },
    active_minutes: 754,
    password_setup_required: scenario === 'setup',
    actions: {
      can_submit: scenario === 'new',
      can_resubmit: scenario === 'rejected',
      can_change_password: scenario === 'cracked' || scenario === 'cracked-default' || scenario === 'setup',
    },
    csrf_token: randomUUID(),
  };
}

export function decorateAccountHtml(html) {
  const links = Object.entries(scenarios).map(([value, label]) =>
    `<a href="/__mock/account?scenario=${value}">${label}</a>`,
  ).join(' · ');
  const panel = `<aside aria-label="Локальный preview"><p><strong>DEV MOCK</strong></p><p>${links}</p><hr></aside>`;
  return html.replace(/(<main\b[^>]*>)/, `$1${panel}`);
}

export function createAccountMock() {
  const sessions = new Map();
  return async function handleMock(request, response) {
    const url = new URL(request.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/') && url.pathname !== '/__mock/account') return false;

    const cookieId = /(?:^|;\s*)mine_dev_mock=([^;]+)/.exec(request.headers.cookie || '')?.[1];
    let session = sessions.get(cookieId);
    if (!session) {
      const id = randomUUID();
      session = { account: accountFor('cracked') };
      sessions.set(id, session);
      response.setHeader('Set-Cookie', `mine_dev_mock=${id}; Path=/; HttpOnly; SameSite=Strict`);
    }
    const json = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(status === 204 ? undefined : JSON.stringify(body));
      return true;
    };
    const error = (status, code) => json(status, { error: { code } });

    if (url.pathname === '/__mock/account') {
      if (request.method !== 'GET') return error(405, 'method_not_allowed');
      const scenario = url.searchParams.get('scenario');
      if (!Object.hasOwn(scenarios, scenario)) return error(400, 'unknown_mock_scenario');
      session.account = accountFor(scenario);
      response.writeHead(303, { Location: '/account', 'Cache-Control': 'no-store' });
      response.end();
      return true;
    }
    const path = url.pathname;
    const methods = {
      '/api/v1/account': ['GET'],
      '/api/v1/account/password': ['POST'],
      '/api/v1/account/application': ['POST', 'PATCH'],
      '/api/v1/auth/logout': ['POST'],
    }[path];
    if (!methods) return error(404, 'not_available_in_local_mock');
    if (!methods.includes(request.method)) return error(405, 'method_not_allowed');
    const account = session.account;
    if (!account) return error(401, 'unauthenticated');
    if (request.method === 'GET') return json(200, account);
    if (request.headers['x-csrf-token'] !== account.csrf_token) return error(403, 'csrf_token_invalid');
    if (path === '/api/v1/auth/logout') {
      session.account = null;
      return json(204);
    }

    let body;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 16384) return error(413, 'request_too_large');
        chunks.push(chunk);
      }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!body || typeof body !== 'object' || Array.isArray(body)) return error(400, 'invalid_json');
    } catch {
      return error(400, 'invalid_json');
    }
    if (path === '/api/v1/account/password') {
      if (!account.actions.can_change_password) return error(403, 'password_change_not_allowed');
      if (typeof body.password !== 'string' || body.password.length < 12) return error(422, 'password_too_short');
      // Never store passwords, even in this mock.
      account.password_setup_required = false;
    } else {
      const allowed = request.method === 'POST' ? account.actions.can_submit : account.actions.can_resubmit;
      if (!allowed) return error(403, 'application_not_allowed');
      if (typeof body.minecraft_nickname !== 'string' || !/^[A-Za-z0-9_]{3,16}$/.test(body.minecraft_nickname)) return error(422, 'minecraft_nickname_invalid');
      if (!['licensed', 'cracked'].includes(body.client_type)) return error(422, 'client_type_invalid');
      if (typeof body.about_me !== 'string' || !body.about_me.trim() || body.about_me.length > 2000) return error(422, 'about_me_invalid');
      if (typeof body.discovery_source !== 'string' || !body.discovery_source.trim() || body.discovery_source.length > 300) return error(422, 'discovery_source_invalid');
      if (body.client_type === 'cracked' && (typeof body.password !== 'string' || body.password.length < 12)) return error(422, 'password_too_short');
      account.application = {
        minecraft_nickname: account.application?.minecraft_nickname || body.minecraft_nickname,
        client_type: body.client_type,
        about_me: body.about_me,
        discovery_source: body.discovery_source,
        status: 'pending',
        decision_reason: null,
      };
      account.password_setup_required = false;
      account.actions = { can_submit: false, can_resubmit: false, can_change_password: false };
    }
    account.csrf_token = randomUUID();
    return json(204);
  };
}
