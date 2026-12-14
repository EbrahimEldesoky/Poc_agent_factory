// Sign in, or create an account (company profile + login).
const form = document.getElementById('login') as HTMLFormElement;
const err = document.getElementById('err') as HTMLParagraphElement;
const signup = document.getElementById('signup') as HTMLFormElement;
const signupErr = document.getElementById('signup-err') as HTMLParagraphElement;

async function post(path: string, body: unknown): Promise<Response> {
  return fetch(path, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
}

async function failure(r: Response, fallback: string): Promise<string> {
  const data = (await r.json().catch(() => ({}))) as {detail?: string};
  return data.detail ?? fallback;
}

form.addEventListener('submit', async (e: SubmitEvent) => {
  e.preventDefault();
  const f = new FormData(form);
  err.hidden = true;
  const r = await post('/api/login', {email: f.get('email'), password: f.get('password')});
  if (r.ok) {
    location.href = '/#agent-father';
  } else {
    err.textContent = await failure(r, 'Sign in failed');
    err.hidden = false;
  }
});

signup.addEventListener('submit', async (e: SubmitEvent) => {
  e.preventDefault();
  const f = new FormData(signup);
  const btn = document.getElementById('signup-btn') as HTMLButtonElement;
  signupErr.hidden = true;
  btn.disabled = true;
  const r = await post('/api/signup', {
    email: f.get('email'), password: f.get('password'),
    company: {name: f.get('company_name'), domain: f.get('company_domain'), description: f.get('company_description')},
  });
  btn.disabled = false;
  if (r.ok) {
    location.href = '/#agent-father';
  } else {
    signupErr.textContent = await failure(r, 'Account creation failed');
    signupErr.hidden = false;
  }
});

// The "Create an account" option only shows when the platform accepts new accounts.
void (async () => {
  const st = (await fetch('/api/signup').then((r) => r.json()).catch(() => ({open: false}))) as {open?: boolean};
  (document.getElementById('to-signup') as HTMLElement).hidden = !st.open;
  if (st.open && location.pathname === '/signup') {
    form.hidden = true;
    signup.hidden = false;
    document.title = 'Create account · Agent Factory';
    (signup.elements.namedItem('company_name') as HTMLInputElement).focus();
  }
})();

// ---------------------------------------------------------------- invitation link (/login#invite=<token>)
// The token stays in the URL fragment, so it never reaches server logs or other sites.
const invite = document.getElementById('invite') as HTMLFormElement;
const inviteErr = document.getElementById('invite-err') as HTMLParagraphElement;
const inviteToken = /^#invite=([0-9a-f]{48})$/.exec(location.hash)?.[1] ?? null;

if (inviteToken) {
  form.hidden = true;
  signup.hidden = true;
  invite.hidden = false;
  document.title = 'Join your team · Agent Factory';
  void (async () => {
    const r = await fetch(`/api/invite/${inviteToken}`);
    if (!r.ok) {
      inviteErr.textContent = await failure(r, 'This invitation link is not valid any more.');
      inviteErr.hidden = false;
      (document.getElementById('invite-btn') as HTMLButtonElement).disabled = true;
      return;
    }
    const info = (await r.json()) as {email: string; name: string; company: string | null};
    (invite.elements.namedItem('email') as HTMLInputElement).value = info.email;
    if (info.company) {
      (document.getElementById('invite-title') as HTMLElement).textContent = `Join ${info.company}`;
    }
    (document.getElementById('invite-sub') as HTMLElement).textContent =
      `${info.name ? `Welcome ${info.name}! ` : ''}Choose your password to finish setting up your account.`;
    (invite.elements.namedItem('password') as HTMLInputElement).focus();
  })();
}

invite.addEventListener('submit', async (e: SubmitEvent) => {
  e.preventDefault();
  if (!inviteToken) return;
  const f = new FormData(invite);
  inviteErr.hidden = true;
  if (f.get('password') !== f.get('password2')) {
    inviteErr.textContent = 'The two passwords are different.';
    inviteErr.hidden = false;
    return;
  }
  const btn = document.getElementById('invite-btn') as HTMLButtonElement;
  btn.disabled = true;
  const r = await post(`/api/invite/${inviteToken}`, {password: f.get('password')});
  btn.disabled = false;
  if (r.ok) {
    history.replaceState(null, '', '/login');
    location.href = '/#agents';
  } else {
    inviteErr.textContent = await failure(r, 'Could not finish the invitation.');
    inviteErr.hidden = false;
  }
});
