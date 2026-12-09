(() => {
  const config = window.blogSubscription;
  const form = document.getElementById('subscription-form');
  const status = document.getElementById('subscription-status');
  const button = form.querySelector('button');
  const email = form.querySelector('input');
  if (!config?.endpoint || !config.turnstileSiteKey) return;
  const script = document.createElement('script');
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  script.onerror = () => { status.textContent = 'Bot protection could not load. Please reload to try again.'; };
  let widget;
  let submitting = false;
  const verificationFailed = message => {
    submitting = false;
    button.disabled = false;
    status.textContent = message;
  };
  script.onload = () => {
    widget = window.turnstile.render('#bot-check', {
      sitekey: config.turnstileSiteKey,
      execution: 'execute',
      appearance: 'execute',
      callback: token => { if (submitting) sendSubscription(token); },
      'expired-callback': () => verificationFailed('Bot check expired. Please submit again.'),
      'timeout-callback': () => verificationFailed('Bot check timed out. Please submit again.'),
      'error-callback': () => verificationFailed('Bot check failed. Please try again or reload.')
    });
    email.disabled = false;
    button.disabled = false;
    status.textContent = '';
  };
  document.head.appendChild(script);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (submitting || widget === undefined) return;
    submitting = true;
    button.disabled = true;
    status.textContent = 'Checking bot protection...';
    window.turnstile.reset(widget);
    window.turnstile.execute(widget);
  });
  async function sendSubscription(token) {
    status.textContent = 'Submitting...';
    try {
      const body = new URLSearchParams(new FormData(form));
      body.set('cf-turnstile-response', token);
      const response = await fetch(config.endpoint, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) {
        status.textContent = response.status === 429
          ? 'Signup is temporarily busy. Please try again tomorrow.'
          : 'Unable to subscribe right now. Please try again later.';
      } else {
        status.textContent = 'If confirmation is needed, an email will arrive shortly. Check your spam folder too.';
        form.reset();
      }
    } catch {
      status.textContent = 'Could not reach the subscription service. Please try again later.';
    } finally {
      submitting = false;
      window.turnstile.reset(widget);
      button.disabled = false;
    }
  }
})();
