# blog

A dependency-free personal blog with Home, Posts, About, and a custom 404 page.
The complete site lives in `public/`: plain HTML and CSS with no build step or
external fonts. The optional subscription form uses JavaScript, Cloudflare
Turnstile, and an Azure Functions backend.

The shared editorial styling uses a warm paper palette, plum accents, responsive
post cards, and a centered, vertically stacked home page. The image-free
introduction leads to a soft cream latest-post card, an all-posts link, and a
joined email field and signup button with a short note beneath. Subtle entrance
animations respect the visitor's reduced-motion preference.
The posts-page first pass uses a centered archive heading and a narrower column
of muted sage cards with warm brown text and olive dates, without yellow
highlighting or decorative numbering.
Its design preview is `arch-designs/posts/soft-archive.html`; serve the repository
root to open that preview rather than serving only `public/`.
An alternative at `arch-designs/posts/horizontal-cards.html` arranges the cards
side by side on desktop, with two columns on tablets and one on mobile; it is
a mockup only and does not change the public posts layout.
`arch-designs/posts/title-only-archive.html` is a separate vertical cream
alternative showing only linked titles, without taglines, dates, or read links.

Every page links to `public/favicon.svg`, a tilted, stencil-style smiley in the
site's brown and cream palette. Include the same icon link when adding pages.
The letter stamps reuse this smiley on a soft yellow circle. `public/smiley.png`
is a 128px raster badge for email clients that do not support SVG or rounded
backgrounds; update it and the inline SVG in
`infra/email/app/src/presentation.js` if the favicon changes.
The logo stays a happy face everywhere, including the unsubscribe screens.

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
Supply an email announcement tagline as well; the skill asks if it is missing.
Emails use the post title and your tagline, not an automatically chosen excerpt.

The skill creates the static page, updates post listings, and archives HTML and
plain-text announcement previews in `infra/email/archive/`, without recipient
data or sending email. It preserves the supplied wording and formatting.
It then lists grammar and punctuation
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

## Email subscriptions

The [Azure email setup guide](infra/email/README.md) includes a two-stage setup
script and an on-site signup form backed by a Function with email confirmation
and unsubscribe.
Setup is manual and signup defaults to disabled; merging does not deploy email
resources. A [post-announcement workflow](.github/workflows/post-announcements.yml)
runs only for changes under `public/posts/` on `main`. It selects newly added
post pages, waits for their exact content to appear on Cloudflare Pages, and
sends individual emails to confirmed subscribers with a durable rerun ledger.
It defaults to a credential-free dry run; see the
[announcement configuration and recovery guide](infra/email/README.md#new-post-announcements)
before enabling it. Delivery monitoring remains follow-up work.
The subscription backend remains on Azure, independent of website hosting.

Reader-facing signup uses **From Nidiyan**, with "Keep me posted" and
"Stop emails" actions rather than subscription language. The signup,
confirmation, and leave-list pages share a warm stationery design with the
confirmation email (HTML and plain text). Opening the emailed confirmation link
activates signup immediately; cancellation/unsubscribe still requires a button
on the linked page. The copy follows the conversational tone of the About page
and posts. Signup, backend pages, and email use a slightly bold italic serif
"From Nidiyan" label instead of a separate closing signoff. Backend page copy lives in
`infra/email/app/src/index.js`; shared page and email templates live in
`infra/email/app/src/presentation.js`. Both require a separate backend deployment.

See the [email architecture and cost design](arch-designs/email/README.md) for
the current flow, announcement safeguards, cost estimates, and operational tradeoffs.
