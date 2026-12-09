# Kit newsletter preview

This experiment uses Kit's native JavaScript form embed on Home, About, and
the standalone signup page. The embed owns submission, validation, bot checks,
and success/error messages. There is no custom subscriber API, API key, Worker,
or Azure call in the website signup flow.

## Configure a test form

Before creating an account, visit `/newsletter-preview.html` in the branch's
Cloudflare preview. It links to Home, About, and Subscribe with
`?newsletter-mock=1`, enabling a local-only pretend form. Submission only
navigates back to the gallery; addresses are not transmitted or stored.
The gallery shows proposed confirmation/newsletter emails, check-inbox and
confirmed screens, and an unsubscribe result concept. These are not Kit-rendered
screens or inbox-tested HTML, and do not establish which customization a Kit
plan permits. Normal URLs still require the real Kit configuration.

1. Register with Kit and create a separate inline form for this experiment.
   Keep confirmation/double opt-in enabled; do not enable auto-confirm.
2. Customize its labels, confirmation email, and success message. Keep the
   message clear that the reader must check their inbox to confirm. Native Kit
   styling is used initially; matching the blog's form design is a follow-up
   after inspecting a real embed.
3. In the form's Publish/Embed options, select the JavaScript embed. It contains
   a script with `data-uid` and `src` attributes.
4. Copy those two public values into `public/subscription-config.js`:

   ```js
   window.blogSubscription = Object.freeze({
     kitFormUid: "COPY_THE_DATA_UID_VALUE",
     kitFormScriptUrl: "COPY_THE_SCRIPT_SRC_VALUE"
   });
   ```

Use the exact HTTPS script URL provided by Kit, not the public form page URL or
an API endpoint. The loader accepts Kit/ConvertKit-owned hostnames and an
`/index.js` script path. If Kit supplies a different embed format, update and
test the loader rather than substituting a guessed URL. Both values are public;
do not supply account passwords, API keys, or DNS credentials.

Without configuration, existing controls stay disabled. Invalid configuration
or a failed script load displays an error. Once configured, each page replaces
its disabled placeholder with the same official Kit embed. Changes to the form
in Kit can therefore change the preview without a repository deployment.

## Cloudflare Pages preview

Push this branch and enable preview deployments for it in the existing Pages
project if necessary. Keep framework preset None, build command `exit 0`, and
output directory `public`. Use the deployment URL from Cloudflare's dashboard;
do not merge just to test. No Cloudflare environment secrets are required.

The test form is real: preview submissions can create contacts and send email.
Use only an address you control, do not send a broadcast to other people, and
do not promote the preview. A preview hostname is not an access-control boundary.
Use a separate Kit test form/account as appropriate and inspect the form's
recommendation, tracking, and branding settings before testing.

In the preview, verify all three forms on desktop and mobile, submission error
messages, keyboard access, receipt of the actual confirmation email, and that
the contact is not confirmed until the intended confirmation step. Then send
an operator-only newsletter and exercise unsubscribe. Confirm the browser makes
no subscription requests to Azure or our previous Turnstile widget.

Local checks use `node --test test/site.test.js`. They mock the embed loader;
they do not prove Kit delivery, account approval, or provider UI behavior.

## Sending domain and customization

Set the sender and verify the sending domain in Kit. Add Kit's exact records in
Cloudflare DNS (CNAMEs DNS-only). Do not overwrite unrelated records, duplicate
SPF/DMARC records, or delete Azure records until the old service is retired.
Use a monitored reply address; verifying a domain does not create an inbox.

Kit supports HTML email templates with required provider placeholders,
unsubscribe links, and a physical mailing address. Confirmation-email content
can be edited. A post-confirmation redirect can point to our own static page,
but that page is not responsible for activating the subscription. Full control
over provider confirmation/unsubscribe screens, plan-specific customization,
and our existing explicit-button flow must be evaluated before migration.

Do not create contacts through a general Kit subscriber API as a substitute
for the native form: its confirmation semantics can differ. Keep provider
validation and bot-protection behavior intact when changing embed styling.

## Azure and rollback

This branch does not change any Azure resources, keys, or signup flags. Existing
direct Azure endpoints remain in their current state, and resources may still
incur charges. Pause the old signup service separately if it should not accept
requests; this is not automatic and is not a complete infrastructure shutdown.

For rollback, redeploy the previous production website revision, preserving
its matching public configuration and JavaScript. Kit test contacts remain in
Kit. Do not mix the Azure configuration generator with the Kit loader.

After an approved cutover, inspect dependencies and charges before removing
unused Azure resources. Newsletter publication is manual in Kit for this
experiment; automatic post announcements are not implemented.

## Provider references

- [Form embedding](https://help.kit.com/en/articles/4009572-form-embedding-basics)
- [Double opt-in](https://help.kit.com/en/articles/2971364-the-all-important-double-opt-in)
- [Confirmation email](https://help.kit.com/en/articles/2502655-the-confirmation-email)
- [Form bot protection](https://help.kit.com/en/articles/2502481-captcha-faq)
