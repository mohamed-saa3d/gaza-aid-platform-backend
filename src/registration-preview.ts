import type { Express } from 'express';

// Manual acceptance check for the authenticated branch preview. These two
// static resources have no privileged access to credentials or database state.
export function mountRegistrationPreview(app: Express, prefix: string) {
  if (!/^\/[a-zA-Z0-9/_-]+$/.test(prefix)) return;
  app.get('/_preview/signup', (_req, res) => {
    res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex').type('html').send(`<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Gaza Aid · Signup check</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:17px/1.6 system-ui;max-width:36rem;margin:5vh auto;padding:1rem;color:#183832}
input,button{font:inherit;padding:.4rem;margin:.25rem 0}input{display:block;width:95%}
button:enabled{background:#126650;color:white;border:1px solid #126650;cursor:pointer}
output{display:block;white-space:pre-line;padding:1rem 0}</style>
<main data-prefix="${prefix}"><h1>Gaza Aid · Signup check</h1>
<p>Preview only. Use a new test address you own. This creates a real donor account.
The random password stays in memory until you leave. Use password recovery for later access.</p>
<label>Test email<input id="address" type="email" autocomplete="off" required></label>
<button id="register">Send verification email</button>
<label>Verification code<input id="code" inputmode="numeric" autocomplete="off" maxlength="6"></label>
<button id="verify" disabled>Verify email</button>
<button id="session" disabled>Check login, profile and logout</button>
<output aria-live="polite"></output></main>
<script src="/_preview/signup.js"></script></html>`);
  });
  app.get('/_preview/signup.js', (_req, res) => {
    res.set('Cache-Control', 'no-store').type('js').send(`
(() => {
  const byId = id => document.getElementById(id);
  const prefix = document.querySelector('main').dataset.prefix;
  const address = byId('address'), code = byId('code');
  const password = crypto.randomUUID();
  const print = message => { document.querySelector('output').textContent += message + '\\n'; };
  async function request(path, body) {
    const res = await fetch(prefix + path, {
      method: body ? 'POST' : 'GET', cache: 'no-store', mode: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    print(path + ' HTTP ' + res.status);
    if (!res.ok) throw new Error();
    const result = await res.json();
    if (!result.success) throw new Error();
    return result.data;
  }
  function bind(id, action) {
    const button = byId(id);
    button.onclick = async () => {
      button.disabled = true;
      try { await action(); }
      catch { print('Check failed'); button.disabled = false; }
    };
  }
  bind('register', async () => {
    if (!address.reportValidity()) throw new Error();
    address.readOnly = true;
    await request('/auth/register', { name: 'Gaza Aid Test', email: address.value, password });
    byId('verify').disabled = false;
  });
  bind('verify', async () => {
    const otp = code.value.trim();
    code.value = '';
    if (!/^[0-9]{6}$/.test(otp)) throw new Error();
    const result = await request('/auth/verify-email', { email: address.value, otp });
    if (result.user.email !== address.value.toLowerCase()) throw new Error();
    print('Verified matching address');
    byId('session').disabled = false;
  });
  bind('session', async () => {
    await request('/auth/login', { email: address.value, password });
    try {
      const profile = await request('/users/profile');
      if (profile.email !== address.value.toLowerCase()) throw new Error();
      print('Profile matched');
    } finally {
      await request('/auth/user/logout', {});
    }
    print('Session closed');
  });
})();`);
  });
}
