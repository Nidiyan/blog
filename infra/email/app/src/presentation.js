const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

const smiley = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="40" height="40" aria-hidden="true">
<circle cx="32" cy="32" r="31" fill="#f7efe1"/>
<g transform="rotate(-23 32 32)" fill="none" stroke="#38291f" stroke-linecap="round" stroke-linejoin="round">
<path d="M9 19C13 10 22 5 31 5C38 5 44 7 49 12M54 18C58 25 59 34 56 41M52 48C46 56 37 60 27 58C15 56 7 48 5 37M5 30C5 28 6 25 6 24" stroke-width="4"/>
<path d="M23 20L24 32M39 19L40 30" stroke-width="5"/>
<path d="M17 40C20 48 26 51 33 51C40 51 46 47 48 39M15 42L19 39M46 38L50 40" stroke-width="4"/>
</g></svg>`;

const page = (body, status = 200) => ({
  status,
  headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  },
  body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Letters - Nidiyan</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#f7efe1;color:#38291f;font:16px/1.7 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.wrap{width:min(100% - 40px,600px);margin:0 auto}header{padding:24px 0;border-bottom:1px solid #d8c8b3}
a{color:inherit;text-underline-offset:4px}.brand{font:bold 28px Georgia,serif;letter-spacing:-1px;text-decoration:none}.brand span{color:#98402d}
main{padding:48px 0}.letter-card{padding:clamp(24px,6vw,44px);background:#fffaf1;border:1px solid #d8c8b3;border-top:4px solid #98402d;border-radius:2px;box-shadow:7px 7px 0 #f7efe1,8px 8px 0 #d8c8b3}
.eyebrow{margin:0;color:#756457;font-size:10px;font-weight:600;letter-spacing:2px;text-transform:uppercase}
.letter-meta{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:32px}
.stamp{display:grid;place-items:center;flex-shrink:0;width:56px;height:56px;border-radius:50%;background:#f4d9a7}
h1{margin:0 0 20px;font:normal clamp(32px,7vw,46px)/1.12 Georgia,serif;letter-spacing:-1.5px;overflow-wrap:anywhere}
.letter-card p{margin:0 0 20px}.letter-card .eyebrow{margin:0}.copy{color:#756457}form{margin:28px 0 0}
button{width:100%;padding:14px 20px;border:1px solid #98402d;border-radius:2px;background:#98402d;color:#fffaf1;font:600 16px/1.4 system-ui,sans-serif;cursor:pointer}
button:hover{background:#7f3425}a:focus-visible,button:focus-visible{outline:3px solid #98402d;outline-offset:4px}
.letter-card .signoff{margin:32px 0 0;padding-top:24px;border-top:1px dashed #d8c8b3;color:#756457;font-size:13px}.signoff span{display:inline-block;margin-top:4px;color:#38291f;font:italic 24px Georgia,serif}
.back{display:inline-block;margin-top:28px;font-size:14px;color:#756457}footer{padding-bottom:32px;font-size:12px;color:#756457}
.skip{position:absolute;top:-100px;left:20px;padding:8px;background:#fffaf1}.skip:focus{top:8px}
</style></head><body><header class="wrap"><a class="brand" href="https://nidiyan.com">nidiyan<span>.</span></a></header>
<a class="skip" href="#main">Skip to content</a>
<main id="main" class="wrap"><section class="letter-card" aria-label="Letters from Nidiyan"><div class="letter-meta"><p class="eyebrow">Letters from Nidiyan</p><span class="stamp" aria-hidden="true">${smiley}</span></div>${body}<p class="signoff">Thanks for reading,<br><span>Nidiyan</span></p></section><a class="back" href="https://nidiyan.com">Back to the blog</a></main>
<footer class="wrap">Written with care. Hosted simply.</footer></body></html>`
});

function confirmationEmail(confirm, unsubscribe) {
  return {
    subject: 'One quick step to get new posts',
    plainText: `Letters from Nidiyan\n\nHey, glad you're here :)\n\nI write to process what I'm feeling, talk through my struggles, and share my faith. Thanks for wanting to read along.\nClick "Yes, keep me posted" below to confirm your email. Opening this link adds you to the list for new posts. That's all you need to do:\n${confirm}\n\nThis link expires in 24 hours. If you didn't ask for this email, you can ignore it. You won't be added unless you open the confirmation link.\n\nThanks for reading,\nNidiyan\n\nCancel this request or stop emails: ${unsubscribe}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>One quick step to get new posts</title></head>
<body style="margin:0;padding:0;background-color:#f7efe1;color:#38291f;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Confirm your email and I'll send you new posts when I write them.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f7efe1;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;">
<tr><td style="padding:0 0 24px;font:bold 28px Georgia,serif;letter-spacing:-1px;"><a href="https://nidiyan.com" style="color:#38291f;text-decoration:none;">nidiyan<span style="color:#98402d;">.</span></a></td></tr>
<tr><td style="padding:32px 24px;background-color:#fffaf1;border:1px solid #d8c8b3;border-top:4px solid #98402d;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:32px;"><tr><td style="color:#756457;font:600 10px/1.6 Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;">Letters from Nidiyan</td><td width="56" height="56" align="center"><img src="https://nidiyan.com/smiley.png" width="56" height="56" alt="" style="display:block;border:0;"></td></tr></table>
<h1 style="margin:0 0 24px;color:#38291f;font:normal 40px/1.12 Georgia,serif;letter-spacing:-1px;">Hey, glad you're here :)</h1>
<p style="margin:0 0 16px;color:#38291f;font:18px/1.7 Georgia,serif;">I write to process what I'm feeling, talk through my struggles, and share my faith. Thanks for wanting to read along.</p>
<p style="margin:0 0 24px;color:#756457;font:16px/1.7 Arial,sans-serif;">Click below to confirm your email. Opening this link adds you to the list for new posts. That's all you need to do.</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#98402d"><a href="${escape(confirm)}" style="display:inline-block;padding:14px 24px;border:1px solid #98402d;color:#fffaf1;font:bold 16px/1.4 Arial,sans-serif;text-decoration:none;">Yes, keep me posted</a></td></tr></table>
<p style="margin:24px 0 0;color:#756457;font:13px/1.7 Arial,sans-serif;">This link expires in 24 hours. If you didn't ask for this email, you can ignore it. You won't be added unless you open the confirmation link.</p>
<p style="margin:20px 0 0;color:#756457;font:14px/1.7 Arial,sans-serif;">Button not working? <a href="${escape(confirm)}" style="color:#98402d;text-decoration:underline;">Confirm my email and join the list</a>.</p>
<p style="margin:32px 0 0;padding-top:24px;border-top:1px dashed #d8c8b3;color:#756457;font:13px/1.7 Arial,sans-serif;">Thanks for reading,<br><span style="color:#38291f;font:italic 24px/1.7 Georgia,serif;">Nidiyan</span></p>
</td></tr>
<tr><td style="padding:24px 0;color:#756457;font:13px/1.7 Arial,sans-serif;">Changed your mind? <a href="${escape(unsubscribe)}" style="color:#98402d;text-decoration:underline;">Cancel this request or stop emails</a>.<br>You can still <a href="https://nidiyan.com" style="color:#756457;">read the blog</a> any time.</td></tr>
</table></td></tr></table></body></html>`
  };
}

module.exports = { page, confirmationEmail };
