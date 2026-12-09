(() => {
  const config = window.blogSubscription;
  const form = document.getElementById('subscription-form');
  const status = document.getElementById('subscription-status');
  if (!form || !status) return;
  if (new URLSearchParams(window.location?.search).get('newsletter-mock') === '1') {
    const note = document.createElement('p');
    note.textContent = 'Design mock only: no email is sent or saved. Kit appearance and behavior may differ.';
    form.before(note);
    form.querySelector('input').disabled = false;
    form.querySelector('button').disabled = false;
    status.textContent = 'Preview signup. Use a made-up email address.';
    form.addEventListener('submit', event => {
      event.preventDefault();
      window.location.assign('/newsletter-preview.html#check-inbox');
    });
    return;
  }
  if (!config?.kitFormUid && !config?.kitFormScriptUrl) return;

  let url;
  try {
    url = new URL(config.kitFormScriptUrl);
  } catch {
    status.textContent = 'Signup configuration is invalid. Please try again later.';
    return;
  }
  const allowedHosts = ['kit.com', 'convertkit.com', 'ck.page', 'kit.page'];
  if (url.protocol !== 'https:' || url.username || url.password || url.port
    || url.search || url.hash || !url.pathname.endsWith('/index.js')
    || !allowedHosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))
    || typeof config.kitFormUid !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(config.kitFormUid)) {
    status.textContent = 'Signup configuration is invalid. Please try again later.';
    return;
  }

  const container = document.createElement('div');
  container.className = 'kit-signup';
  const script = document.createElement('script');
  script.async = true;
  script.dataset.uid = config.kitFormUid;
  script.src = url.href;
  script.onload = () => {
    status.textContent = '';
  };
  script.onerror = () => {
    status.textContent = 'The signup form could not load. Please reload to try again.';
  };
  status.textContent = 'Loading signup form...';
  form.replaceWith(container);
  container.appendChild(script);
})();
