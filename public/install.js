(() => {
  const form = document.getElementById('install-form');
  if (!form) return;
  const steps = ['site', 'key', 'database', 'admins'];
  const ports = { mysql: '3306', postgres: '5432', mongo: '27017' };
  const fields = form.elements;
  const find = (selector) => form.querySelector(selector);
  const next = find('[data-next]');
  const error = find('[data-error]');
  const adminList = find('[data-admins]');
  const code = form.dataset.code;
  const minPassword = Number(form.dataset.minPassword);
  const maxAdmins = Number(form.dataset.maxAdmins);
  let current = 0;
  document.getElementById('needs-script').remove();
  form.hidden = false;

  // The code is in the address bar only to get here; drop it from the history.
  history.replaceState(null, '', '/install');

  /* ---------- Generators ---------- */
  function pick(alphabet) {
    // Reject the uneven tail so every character is equally likely.
    const limit = 256 - (256 % alphabet.length);
    const byte = new Uint8Array(1);
    do crypto.getRandomValues(byte); while (byte[0] >= limit);
    return alphabet[byte[0] % alphabet.length];
  }
  // Look-alike characters (0/O, 1/l/I) are left out so passwords can be typed.
  const sets = ['abcdefghijkmnpqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#%*-_=+?'];
  function generatePassword() {
    const length = Number(fields.passwordLength.value);
    for (;;) {
      const password = Array.from({ length }, () => pick(sets.join(''))).join('');
      if (sets.every((set) => [...password].some((character) => set.includes(character)))) return password;
    }
  }
  function generateKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }

  /* ---------- Helpers ---------- */
  function showInput(input, button, visible, noun = '') {
    input.type = visible ? 'text' : 'password';
    button.textContent = `${visible ? 'Hide' : 'Show'}${noun}`;
  }
  async function copy(value, button) {
    if (!value) return;
    let copied = true;
    try { await navigator.clipboard.writeText(value); }
    catch {
      // The clipboard API is unavailable on plain http.
      const area = Object.assign(document.createElement('textarea'), { value });
      document.body.append(area);
      area.select();
      copied = document.execCommand('copy');
      area.remove();
    }
    const label = button.dataset.label ??= button.textContent;
    button.textContent = copied ? 'Copied' : 'Copy failed';
    setTimeout(() => { button.textContent = label; }, 1500);
  }
  function showError(message = '') { error.textContent = message; error.hidden = !message; }
  function go(index, message = '') {
    current = index;
    for (const [position, name] of steps.entries()) {
      find(`[data-step="${name}"]`).hidden = position !== index;
      const tab = find(`[data-go="${name}"]`);
      tab.classList.toggle('done', position < index);
      if (position === index) tab.setAttribute('aria-current', 'step'); else tab.removeAttribute('aria-current');
    }
    find('[data-back]').hidden = index === 0;
    next.textContent = index === steps.length - 1 ? 'Install' : 'Continue';
    showError(message);
    if (!message) find(`[data-step="${steps[index]}"] h2`).focus();
  }
  async function send(url, payload) {
    let response;
    try {
      response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ code, ...payload }) });
    } catch { return { error: 'The server did not answer. Check that it is running, then try again.' }; }
    return response.json().catch(() => ({ error: `The server answered with an error (${response.status}).` }));
  }

  /* ---------- Database ---------- */
  const dbResult = find('[data-db-result]');
  function database() {
    return {
      type: fields.dbType.value, url: fields.dbUrl.value, host: fields.dbHost.value, port: fields.dbPort.value,
      name: fields.dbName.value, user: fields.dbUser.value, password: fields.dbPassword.value, skipTest: fields.dbSkipTest.checked
    };
  }
  function showDatabase() {
    const type = fields.dbType.value;
    find('[data-db-fields]').hidden = type === 'none';
    find('[data-db-url]').hidden = !['postgres', 'mongo'].includes(type);
    if (ports[type] && (!fields.dbPort.value || Object.values(ports).includes(fields.dbPort.value))) fields.dbPort.value = ports[type];
    dbResult.hidden = true;
  }
  fields.dbType.addEventListener('change', showDatabase);
  find('[data-test-db]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    dbResult.hidden = false;
    dbResult.classList.remove('error');
    dbResult.textContent = 'Connecting…';
    const result = await send('/install/test-database', { database: database() });
    dbResult.classList.toggle('error', Boolean(result.error));
    dbResult.textContent = result.error ?? 'Connected.';
    button.disabled = false;
  });

  /* ---------- Administrators ---------- */
  const rows = () => [...adminList.querySelectorAll('[data-admin]')];
  const cell = (row, name) => row.querySelector(`[data-field="${name}"]`);
  function numberRows() {
    const all = rows();
    for (const [index, row] of all.entries()) {
      row.querySelector('h3').textContent = `Administrator ${index + 1}`;
      row.setAttribute('aria-label', `Administrator ${index + 1}`);
      row.querySelector('[data-admin-action="remove"]').hidden = all.length === 1;
    }
    find('[data-add-admin]').disabled = all.length >= maxAdmins;
  }
  function fillPassword(row) {
    cell(row, 'password').value = generatePassword();
    showInput(cell(row, 'password'), row.querySelector('[data-admin-action="show"]'), true);
  }
  find('[data-generate-all]').addEventListener('click', () => rows().forEach(fillPassword));
  find('[data-add-admin]').addEventListener('click', () => {
    const row = rows()[0].cloneNode(true);
    for (const input of row.querySelectorAll('input')) input.value = '';
    showInput(cell(row, 'password'), row.querySelector('[data-admin-action="show"]'), false);
    adminList.append(row);
    numberRows();
    cell(row, 'name').focus();
  });
  adminList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-admin-action]');
    if (!button) return;
    const row = button.closest('[data-admin]');
    const input = cell(row, 'password');
    const action = button.dataset.adminAction;
    if (action === 'generate') fillPassword(row);
    if (action === 'show') showInput(input, button, input.type === 'password');
    if (action === 'copy') copy(input.value, button);
    if (action === 'remove') { row.remove(); numberRows(); }
  });
  const admins = () => rows().map((row) => ({ name: cell(row, 'name').value.trim(), email: cell(row, 'email').value.trim(), password: cell(row, 'password').value }));

  /* ---------- Security key ---------- */
  const keyToggle = find('[data-show="appKey"]');
  find('[data-generate-key]').addEventListener('click', () => { fields.appKey.value = generateKey(); showInput(fields.appKey, keyToggle, true); });
  keyToggle.addEventListener('click', () => showInput(fields.appKey, keyToggle, fields.appKey.type === 'password'));
  find('[data-copy="appKey"]').addEventListener('click', (event) => copy(fields.appKey.value, event.currentTarget));
  find('[data-show="dbPassword"]').addEventListener('click', (event) => showInput(fields.dbPassword, event.currentTarget, fields.dbPassword.type === 'password', ' password'));

  /* ---------- Steps ---------- */
  // Quick checks only; the server validates everything again.
  function problem(step) {
    if (step === 'site') {
      if (!fields.siteName.value.trim()) return 'Enter a site name.';
      if (!/^https?:\/\/\S+$/.test(fields.siteUrl.value.trim())) return 'Enter the full site address, starting with http:// or https://.';
    }
    if (step === 'key' && fields.appKey.value && fields.appKey.value.trim().length < 32) return 'The application key needs at least 32 characters.';
    if (step === 'admins') {
      for (const [index, admin] of admins().entries()) {
        if (!admin.name || !admin.email) return `Administrator ${index + 1}: enter a name and email.`;
        if (admin.password.length < minPassword) return `Administrator ${index + 1}: use a password of at least ${minPassword} characters.`;
      }
    }
    return '';
  }
  function advanceTo(target) {
    for (let index = current; index < target; index += 1) {
      const message = problem(steps[index]);
      if (message) return go(index, message);
    }
    return go(target);
  }
  find('[data-back]').addEventListener('click', () => go(current - 1));
  for (const tab of form.querySelectorAll('[data-go]')) tab.addEventListener('click', () => advanceTo(steps.indexOf(tab.dataset.go)));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (next.disabled) return;
    if (current < steps.length - 1) { advanceTo(current + 1); return; }
    for (const [index, step] of steps.entries()) {
      const message = problem(step);
      if (message) { go(index, message); return; }
    }
    showError();
    next.disabled = true;
    next.textContent = 'Installing…';
    const accounts = admins();
    const result = await send('/install', {
      siteName: fields.siteName.value, tagline: fields.tagline.value, siteUrl: fields.siteUrl.value, loginSlug: fields.loginSlug.value,
      appKey: fields.appKey.value, database: database(), admins: accounts
    });
    next.disabled = false;
    next.textContent = 'Install';
    if (result.error) { go(steps.includes(result.step) ? steps.indexOf(result.step) : current, result.error); return; }
    finish(result, accounts);
  });

  /* ---------- Done ---------- */
  async function finish({ loginPath }, accounts) {
    const done = document.getElementById('install-done');
    const loginUrl = new URL(loginPath, location.origin).href;
    const report = [`Sign in: ${loginUrl}`, ...accounts.map((admin) => `\n${admin.name}\nEmail: ${admin.email}\nPassword: ${admin.password}`)].join('\n');
    const list = done.querySelector('[data-logins]');
    for (const admin of accounts) {
      const item = document.createElement('li');
      const password = document.createElement('code');
      password.textContent = admin.password;
      item.append(`${admin.name} — ${admin.email}`, document.createElement('br'), password);
      list.append(item);
    }
    done.querySelector('[data-copy-logins]').addEventListener('click', (event) => copy(report, event.currentTarget));
    done.querySelector('[data-download-logins]').addEventListener('click', () => {
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([report])), download: 'cms-logins.txt' });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
    form.hidden = true;
    done.hidden = false;
    done.querySelector('h2').focus();

    // The development server restarts when .env changes, so wait for the site itself.
    const status = done.querySelector('[data-start-status]');
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const health = await fetch('/health', { headers: { accept: 'application/json' }, cache: 'no-store' }).then((response) => response.json()).catch(() => null);
      if (health?.status === 'ok') {
        const link = done.querySelector('[data-login-link]');
        link.href = loginUrl;
        link.hidden = false;
        status.hidden = true;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    status.textContent = `The site is installed but has not started. Restart the application, then sign in at ${loginUrl}`;
  }

  showDatabase();
  numberRows();
  go(0);
})();
