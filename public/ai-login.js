(() => {
  const loginForm = document.getElementById('login-form');
  const usernameEl = document.getElementById('login-username');
  const passwordEl = document.getElementById('login-password');
  const togglePwdBtn = document.getElementById('toggle-password');
  const loginError = document.getElementById('login-error');
  const loginSubmit = document.getElementById('login-submit');

  const mfaForm = document.getElementById('mfa-form');
  const mfaCodeEl = document.getElementById('mfa-code');
  const mfaError = document.getElementById('mfa-error');
  const mfaSubmit = document.getElementById('mfa-submit');
  const mfaBack = document.getElementById('mfa-back');

  let mfaChallenge = null;

  function destinationAfterLogin() {
    // Dedicated chat domain (ii.*) lands at "/"; main panel lands at "/ai-chat/"
    return window.location.pathname.startsWith('/ai-login') ? '/ai-chat/' : '/';
  }

  function showError(node, message) {
    node.textContent = message;
    node.classList.remove('hidden');
    node.closest('form')?.querySelectorAll('input').forEach(i => i.setAttribute('aria-invalid', 'true'));
  }

  function clearError(node) {
    node.textContent = '';
    node.classList.add('hidden');
    node.closest('form')?.querySelectorAll('input').forEach(i => i.removeAttribute('aria-invalid'));
  }

  const eyeIcon = document.getElementById('eye-icon');
  togglePwdBtn.addEventListener('click', () => {
    const showing = passwordEl.type === 'text';
    passwordEl.type = showing ? 'password' : 'text';
    togglePwdBtn.setAttribute('aria-pressed', String(!showing));
    togglePwdBtn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    if (eyeIcon) {
      eyeIcon.innerHTML = showing
        ? '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>'
        : '<path d="M17.94 17.94A10.94 10.94 0 0112 19c-6.4 0-10-7-10-7a18.4 18.4 0 014.43-5.22"/><path d="M9.9 4.24A10.5 10.5 0 0112 5c6.4 0 10 7 10 7a18.5 18.5 0 01-2.16 3.19"/><line x1="2" y1="2" x2="22" y2="22"/>';
    }
  });

  loginForm.addEventListener('submit', async ev => {
    ev.preventDefault();
    clearError(loginError);
    const username = usernameEl.value.trim();
    const password = passwordEl.value;
    if (!username || !password) {
      showError(loginError, 'Enter both your username and password.');
      return;
    }
    loginSubmit.disabled = true;
    try {
      const resp = await fetch('/api/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        credentials: 'same-origin',
        body: JSON.stringify({username, password})
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || (resp.status === 429 ? 'Too many sign-in attempts. Wait a minute and retry.' : 'Invalid username or password.'));
      }
      passwordEl.value = '';
      if (data.mfaRequired && data.challenge) {
        mfaChallenge = data.challenge;
        loginForm.classList.add('hidden');
        mfaForm.classList.remove('hidden');
        clearError(mfaError);
        mfaCodeEl.value = '';
        mfaCodeEl.focus();
        return;
      }
      window.location.replace(destinationAfterLogin());
    } catch (err) {
      showError(loginError, err.message || 'Sign in failed.');
      passwordEl.focus();
    } finally {
      loginSubmit.disabled = false;
    }
  });

  mfaForm.addEventListener('submit', async ev => {
    ev.preventDefault();
    clearError(mfaError);
    const code = mfaCodeEl.value.replace(/\s+/g, '');
    if (!code) {
      showError(mfaError, 'Enter your verification code.');
      return;
    }
    mfaSubmit.disabled = true;
    try {
      const resp = await fetch('/api/login/mfa', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        credentials: 'same-origin',
        body: JSON.stringify({challenge: mfaChallenge, code})
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || 'Verification code was not accepted.');
      }
      mfaChallenge = null;
      window.location.replace(destinationAfterLogin());
    } catch (err) {
      showError(mfaError, err.message || 'Verification failed.');
      mfaCodeEl.select();
    } finally {
      mfaSubmit.disabled = false;
    }
  });

  mfaBack.addEventListener('click', () => {
    mfaChallenge = null;
    clearError(mfaError);
    mfaForm.classList.add('hidden');
    loginForm.classList.remove('hidden');
    passwordEl.focus();
  });
})();
