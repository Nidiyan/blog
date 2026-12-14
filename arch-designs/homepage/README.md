# Leaf-free homepage drafts

These are design previews, not changes to the live homepage. They reuse the
site's palette, system/Georgia fonts, and happy-face favicon. Signup controls
are intentionally disabled and no subscription scripts or external images load.
The soft cream card option has since been applied to `public/index.html`, with
the real signup integration retained; the original drafts remain here.

Serve the repository root (rather than `public/`) to view them:

```sh
python3 -m http.server 8080
```

- [Mockup 1: recent writing and signup](http://localhost:8080/arch-designs/homepage/recent-and-signup.html)
  centers the title over a latest-post card and a simple signup area; they stack
  on mobile. The email field and button share one row, with the note below.
  The all-posts link is larger.
- [Mockup 1, centered rendition](http://localhost:8080/arch-designs/homepage/centered-recent-and-signup.html)
  stacks everything vertically: a text-only latest post with no colored card
  or border, all posts below it, and the same one-line signup.
- [Mockup 2: all posts and signup](http://localhost:8080/arch-designs/homepage/all-posts-and-signup.html)
  centers the title, a small all-posts link, and a simple signup area with
  softer borders and rounded input and button corners.

Three additional stacked options give the latest post more separation while
keeping all posts beneath it and the same inline signup:

- [1: Soft cream card](http://localhost:8080/arch-designs/homepage/latest-soft-card.html):
  rounded corners, a quiet outline, and a faint shadow.
- [2: Fine dividers](http://localhost:8080/arch-designs/homepage/latest-dividers.html):
  horizontal rules and a terracotta label, without a filled box.
- [3: Accent note](http://localhost:8080/arch-designs/homepage/latest-accent-note.html):
  a pale sage background and a slim olive edge.

Signup has no surrounding card, background, or decorative stamp: just a short
label, an email field, a button, and a note below.

The recent-writing renditions use the current homepage's latest post as a static design sample. These
files live outside `public/`, so the existing deployment does not publish them.

## Why the leaves may appear slowly

At the start of this investigation, the homepage requested
`https://commons.wikimedia.org/wiki/Special:FilePath/Autumn_leaves_in_Bird_Park%2C_Mount_Lebanon.jpg`.

- **Original-file request:** there is no thumbnail size, `srcset`, or `sizes`.
  The HTML's 430-by-430 dimensions and CSS crop affect display, not download
  size. Wikimedia's `Special:FilePath` resolves to the file rather than serving
  a locally sized asset; its resolution/redirect path and separate image host
  can add connection work.
- **Third-party dependency:** the image does not come from the site's own
  Cloudflare Pages origin. A fast HTML response does not imply a fast response
  from Wikimedia on every reader's network.
- **Deferred loading:** `loading="lazy"` lets the browser defer requesting the
  image, despite it being in the desktop hero. `decoding="async"` can also allow
  text to paint before the image is ready; this does not establish a slow
  download by itself.
- **No responsive/modern-format alternative:** the markup offers only the JPEG,
  not a display-sized WebP/AVIF or multiple resolutions.
- **Different mobile layout:** the image's figure is hidden at widths of 760px
  or less. That changes its visibility and lazy-loading eligibility, so the
  experience is not identical across devices.

These are code-confirmed risk factors, not measured attribution. Attempts to
reach both the live site and Wikimedia failed DNS resolution in the investigation
environment, including a browser attempt. The original file's byte size,
dimensions, redirect count, cache headers, and real-device timings could not be
verified. A browser Network trace on an affected device would distinguish a late
request from a slow server or large transfer.

Removing the image, as all drafts do, removes this dependency entirely. If it is
kept instead, use a suitably licensed, locally hosted, resized/compressed asset
with responsive sources, and avoid lazy-loading an above-the-fold hero image.
