const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

const page = (body, status = 200) => ({
  status,
  headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  },
  body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Blog subscriptions - Nidiyan</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#f7efe1;color:#38291f;font:16px/1.7 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.wrap{width:min(100% - 40px,560px);margin:0 auto}header{padding:32px 0;border-bottom:1px solid #d8c8b3}
a{color:inherit;text-underline-offset:4px}.brand{font:bold 28px Georgia,serif;letter-spacing:-1px;text-decoration:none}.brand span{color:#98402d}
main{padding:56px 0}.subscription-card{padding:clamp(24px,6vw,40px);background:#fffaf1;border:1px solid #d8c8b3;border-radius:16px;box-shadow:0 12px 32px #38291f08}
.eyebrow{margin:0 0 20px;color:#756457;font-size:11px;font-weight:600;letter-spacing:2px;text-transform:uppercase}
h1{margin:0 0 20px;font:normal clamp(30px,6vw,40px)/1.15 Georgia,serif;letter-spacing:-1px}
.subscription-card>p{margin:0 0 20px}.subscription-card>p:first-child{font:normal 28px/1.3 Georgia,serif}form{margin:28px 0 0}
button{width:100%;padding:14px 20px;border:1px solid #98402d;border-radius:8px;background:#98402d;color:#fffaf1;font:600 16px/1.4 system-ui,sans-serif;cursor:pointer}
button:hover{background:#7f3425}a:focus-visible,button:focus-visible{outline:3px solid #98402d;outline-offset:4px}
.back{display:inline-block;margin-top:28px;font-size:14px;color:#756457}footer{padding-bottom:32px;font-size:12px;color:#756457}
</style></head><body><header class="wrap"><a class="brand" href="https://nidiyan.com">nidiyan<span>.</span></a></header>
<main class="wrap"><p class="eyebrow">A note from the blog</p><section class="subscription-card" aria-label="Subscription">${body}</section><a class="back" href="https://nidiyan.com">Back to the blog</a></main>
<footer class="wrap">Written with care. Read at your own pace.</footer></body></html>`
});

function confirmationEmail(confirm, unsubscribe) {
  return {
    subject: 'Confirm your blog subscription',
    plainText: `Confirm your subscription to new posts at nidiyan.com:\n${confirm}\n\nThis link expires in 24 hours. If you did not request this, ignore this email.\nCancel this request: ${unsubscribe}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Confirm your blog subscription</title></head>
<body style="margin:0;padding:0;background-color:#f7efe1;color:#38291f;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f7efe1;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;">
<tr><td style="padding:0 0 24px;font:bold 28px Georgia,serif;letter-spacing:-1px;"><a href="https://nidiyan.com" style="color:#38291f;text-decoration:none;">nidiyan<span style="color:#98402d;">.</span></a></td></tr>
<tr><td style="padding:32px 24px;background-color:#fffaf1;border:1px solid #d8c8b3;border-radius:12px;">
<p style="margin:0 0 16px;color:#756457;font:600 11px/1.6 Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;">One small step</p>
<h1 style="margin:0 0 20px;color:#38291f;font:normal 36px/1.15 Georgia,serif;letter-spacing:-1px;">A little more reading.<br>A little less scrolling.</h1>
<p style="margin:0 0 24px;color:#38291f;font:16px/1.7 Arial,sans-serif;">Confirm your subscription to new posts from Nidiyan's blog. The link opens a page where you can confirm your choice.</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#98402d" style="border-radius:6px;"><a href="${escape(confirm)}" style="display:inline-block;padding:14px 24px;border:1px solid #98402d;border-radius:6px;color:#fffaf1;font:bold 16px/1.4 Arial,sans-serif;text-decoration:none;">Confirm subscription</a></td></tr></table>
<p style="margin:24px 0 0;color:#756457;font:14px/1.7 Arial,sans-serif;">This link expires in 24 hours. If you didn't request this, you can safely ignore this email.</p>
<p style="margin:20px 0 0;color:#756457;font:14px/1.7 Arial,sans-serif;">Button not working? <a href="${escape(confirm)}" style="color:#98402d;text-decoration:underline;">Open the confirmation page</a>.</p>
</td></tr>
<tr><td style="padding:24px 0;color:#756457;font:13px/1.7 Arial,sans-serif;">Changed your mind? <a href="${escape(unsubscribe)}" style="color:#98402d;text-decoration:underline;">Cancel this request or unsubscribe</a>.<br>Written with care. Read at your own pace.</td></tr>
</table></td></tr></table></body></html>`
  };
}

module.exports = { page, confirmationEmail };
