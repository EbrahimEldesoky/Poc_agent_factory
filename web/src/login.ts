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
