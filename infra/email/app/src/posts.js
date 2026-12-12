const postPath = /^public\/posts\/[a-z0-9]+(?:-[a-z0-9]+)*\.html$/;
const failure = code => Object.assign(new Error(code), { code });

function decode(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (_entity, key) => {
    if (key.startsWith('#')) {
      const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      if (code > 0x10ffff || code === 0 || (code >= 0xd800 && code <= 0xdfff)) throw failure('InvalidPostEntity');
      return String.fromCodePoint(code);
    }
    return { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }[key.toLowerCase()];
  });
}

function readPost(path, html) {
  if (!postPath.test(path)) throw failure('InvalidPostPath');
  const title = decode(html.match(/<h1\b[^>]*>([^<]+)<\/h1>/i)?.[1] || '').trim();
  const description = decode(html.match(/<meta\s+name="description"\s+content="([^"]*)"\s*\/?>/i)?.[1] || '').trim();
  const url = `https://nidiyan.com/${path.slice('public/'.length)}`;
  if (!title || title.length > 200 || !description || description.length > 1000
    || /[\r\n\u0000-\u001f\u007f]/.test(title + description)
    || !html.includes(`<link rel="canonical" href="${url}">`)) throw failure('InvalidPostMetadata');
  return { title, description, url, html };
}

module.exports = { postPath, readPost };
