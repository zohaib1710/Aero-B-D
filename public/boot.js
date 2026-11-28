// Start-up: sign in, restore a session, handle navigation
(function () {
  const R = window.R;

  R.$('#loginForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = R.$('#loginError'); err.textContent = '';
    try {
      const r = await R.api('/auth/login', { method: 'POST', body: { email: R.$('#email').value.trim(), password: R.$('#password').value } });
      R.state.token = r.token; R.state.user = r.user;
      sessionStorage.setItem('rm_token', r.token); sessionStorage.setItem('rm_user', JSON.stringify(r.user));
      R.$('#password').value = '';
      R.start();
    } catch (e) { err.textContent = e.message; }
  });

  R.$('#logout').addEventListener('click', R.logout);
  R.$('#modal').addEventListener('mousedown', (ev) => { if (ev.target.id === 'modal') R.closeModal(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') R.closeModal(); });

  window.addEventListener('hashchange', () => {
    if (!R.state.user) return;
    const m = location.hash.match(/^#\/(\w+)/);
    R.go(m ? m[1] : 'dashboard');
  });

  const token = sessionStorage.getItem('rm_token'), user = sessionStorage.getItem('rm_user');
  if (token && user) { R.state.token = token; R.state.user = JSON.parse(user); R.start(); }
  else R.$('#login').classList.remove('hidden');
})();
