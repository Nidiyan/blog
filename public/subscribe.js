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
  script.onload = () => {
    widget = window.turnstile.render('#bot-check', {
      sitekey: config.turnstileSiteKey,
      callback: () => { button.disabled = false; status.textContent = ''; },
      'expired-callback': () => { button.disabled = true; status.textContent = 'Please complete the bot check again.'; },
      'error-callback': () => { button.disabled = true; status.textContent = 'Bot check failed. Please reload to try again.'; }
    });
    email.disabled = false;
    status.textContent = 'Complete the bot check to subscribe.';
  };
  document.head.appendChild(script);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    button.disabled = true;
    status.textContent = 'Submitting...';
    try {
      const response = await fetch(config.endpoint, {
        method: 'POST',
        body: new URLSearchParams(new FormData(form)),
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
      window.turnstile.reset(widget);
    }
  });
})();
