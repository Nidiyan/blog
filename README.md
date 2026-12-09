# blog

A dependency-free personal blog with Home, Posts, About, and a custom 404 page.
The complete site lives in `public/`: plain HTML and CSS with no build step or
external fonts. The optional subscription form uses JavaScript and a Kit-hosted form on this
experimental branch.

The shared editorial styling uses a warm paper palette, plum accents, responsive
post cards, and latest-post and subscription cards on the home page. The home
introduction pairs the original autumn-leaves photo with the title on desktop
and uses centered typography without the image on mobile. Subtle entrance
animations respect the visitor's reduced-motion preference.

Every page links to `public/favicon.svg`, a tilted, stencil-style smiley in the
site's brown and cream palette. Include the same icon link when adding pages.

## Preview and test

From the repository root, serve the site with Python 3:

```sh
python3 -m http.server 8080 --directory public
```

Open `http://localhost:8080`. To run site and subscription tests, use Node.js 22
or later and install the backend test dependencies first:

```sh
npm ci --prefix infra/email/app
npm test
```

## Creating posts with Copilot

Use the [`create-post` skill](.github/skills/create-post/SKILL.md) by asking
Copilot to create a post and supplying its title and complete content. You can
also supply a publication date and slug.

The skill creates the static page and updates the post listings while preserving
the supplied wording and formatting. It then lists grammar and punctuation
suggestions in numbered order, without applying them. Approve specific numbers
to make only those changes. If formatting was lost during pasting, the skill
asks for clarification rather than guessing. Creating a page does not deploy it.

## Hosting and routing

The site is hosted on Cloudflare Pages and served at
[nidiyan.com](https://nidiyan.com). Cloudflare manages DNS and HTTPS.
Pages' GitHub integration automatically deploys `public/` when changes reach
`main`; no website build step or GitHub Actions deployment workflow is needed.
Configure the Pages project with framework preset None, build command `exit 0`,
and build output directory `public`.

## Email subscriptions: Kit experiment

This branch replaces the website's Azure signup integration with Kit's native
form embed. It stays disabled until the public embed settings are supplied.
See the [Kit preview setup guide](infra/kit/README.md) for account setup,
Cloudflare Pages preview testing, customization limitations, and rollback.

No API secrets or new backend are needed. Kit handles signup, confirmation,
unsubscribe, and newsletter delivery. The website remains on Cloudflare Pages.
Newsletter announcements are sent from Kit, not automatically on blog deployment.

Existing Azure resources are unchanged and are not deleted or paused by this
branch. The [Azure setup guide](infra/email/README.md) and
[architecture design](arch-designs/email/README.md) describe the previous
integration; do not run `setup.sh config` or `deploy` for the Kit experiment,
because they overwrite the public subscription configuration.
