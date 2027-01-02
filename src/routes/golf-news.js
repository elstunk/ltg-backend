const endpoint = 'https://site.api.espn.com/apis/site/v2/sports/golf/pga/news?limit=10';
const onionEndpoint = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=theonion.com&filter=posts_no_replies&limit=16';
const onionHosts = new Set(['theonion.com','www.theonion.com']);
const hosts = new Set(['espn.com','www.espn.com']);
const empty = {articles:[],updatedAt:null,stale:true};

export function golfHeadlines(payload) {
  const articles = new Map();
  for (const article of Array.isArray(payload?.articles) ? payload.articles : []) {
    const headline = typeof article?.headline === 'string' ? article.headline.trim() : '';
    const date = Date.parse(article?.published);
    if (!headline || !Number.isFinite(date)) continue;
    let url;
    try {
      url = new URL(article?.links?.web?.href);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || !hosts.has(url.hostname) || url.username || url.password ||
        !url.pathname.startsWith('/golf/story/')) continue;
    url.search = '';
    url.hash = '';
    articles.set(url.href,{headline:headline.slice(0,220),published:new Date(date).toISOString(),url:url.href});
  }
  return [...articles.values()].sort((a,b) => b.published.localeCompare(a.published)).slice(0,3);
}

export function onionHeadlines(payload) {
  const posts = Array.isArray(payload?.feed) ? payload.feed : [];
  const headlines = new Map();
  for (const {post} of posts.filter(Boolean)) {
    if (post?.author?.handle !== 'theonion.com') continue;
    const date = Date.parse(post.record?.createdAt);
    if (!Number.isFinite(date)) continue;
    const preview = post.embed?.external ?? post.record?.embed?.external;
    const links = (post.record?.facets ?? []).flatMap(facet => facet.features ?? [])
      .filter(feature => feature.$type==='app.bsky.richtext.facet#link').map(feature => feature.uri);
    for (const href of new Set([preview?.uri,...links])) {
      try {
        const url = new URL(href);
        if (url.protocol!=='https:' || !onionHosts.has(url.hostname) || url.port || url.username || url.password ||
            !/^\/[a-z0-9][a-z0-9-]+\/?$/i.test(url.pathname)) continue;
        const text = preview?.uri===href && preview.title ? preview.title :
          typeof post.record.text==='string' ? post.record.text.replace(href,'') : '';
        if (typeof text!=='string' || !text.trim() || /https?:\/\//i.test(text)) continue;
        url.hostname='theonion.com';
        url.pathname=url.pathname.replace(/\/$/,'')+'/';
        url.search='';
        url.hash='';
        headlines.set(url.href,{headline:text.trim().slice(0,220),published:new Date(date).toISOString(),url:url.href});
        break;
      } catch {
        continue;
      }
    }
  }
  return [...headlines.values()].sort((a,b) => b.published.localeCompare(a.published)).slice(0,2);
}

function cachedHeadlines(load) {
  let data = empty;
  let expires = 0;
  let pending;
  async function refresh() {
    try {
      const articles = await load();
      if (!articles.length) throw new Error('No headlines');
      data = {articles,updatedAt:new Date().toISOString(),stale:false};
      expires = Date.now() + 15*60_000;
    } catch {
      data = {...data,stale:true};
      expires = Date.now() + 2*60_000;
    }
  }
  return async () => {
    if (Date.now() < expires) return data;
    pending ??= refresh().finally(() => { pending = null; });
    await pending;
    return data;
  };
}

export async function golfNewsRoutes(app, {fetchNews = fetch} = {}) {
  async function source(url,accept) {
    const response = await fetchNews(url,{signal:AbortSignal.timeout(4500),redirect:'error',headers:{Accept:accept}});
    if (!response.ok) throw new Error('News unavailable');
    return response;
  }
  const golf = cachedHeadlines(async () => golfHeadlines(await (await source(endpoint,'application/json')).json()));
  const satire = cachedHeadlines(async () => onionHeadlines(await (await source(onionEndpoint,'application/json')).json()));
  app.get('/golf/news', async () => {
    const [sports,onion] = await Promise.all([golf(),satire()]);
    return {...sports,onion};
  });
}
