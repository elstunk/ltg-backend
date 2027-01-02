const endpoint = 'https://site.api.espn.com/apis/site/v2/sports/golf/pga/news?limit=10';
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

export async function golfNewsRoutes(app, {fetchNews = fetch} = {}) {
  let data = empty;
  let expires = 0;
  let pending;
  async function refresh() {
    try {
      const response = await fetchNews(endpoint,{signal:AbortSignal.timeout(4500),redirect:'error'});
      if (!response.ok) throw new Error('News unavailable');
      const articles = golfHeadlines(await response.json());
      if (!articles.length) throw new Error('No headlines');
      data = {articles,updatedAt:new Date().toISOString(),stale:false};
      expires = Date.now() + 15*60_000;
    } catch {
      data = {...data,stale:true};
      expires = Date.now() + 2*60_000;
    }
  }
  app.get('/golf/news', async () => {
    if (Date.now() < expires) return data;
    pending ??= refresh().finally(() => { pending = null; });
    await pending;
    return data;
  });
}
