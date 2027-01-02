import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { golfHeadlines, golfNewsRoutes } from '../src/routes/golf-news.js';

const article = (name, day, href) => ({
  headline:name,published:`2026-12-${day}T12:00:00Z`,links:{web:{href}}
});

test('golf headlines are recent, limited and link to ESPN stories only', async () => {
  const feed = {articles:[
    article('Earlier','26','https://www.espn.com/golf/story/earlier'),
    article('Latest','29','https://www.espn.com/golf/story/latest?tracking=1'),
    article('Unrelated','30','https://example.com/golf/story/not-espn'),
    article('Next','28','https://www.espn.com/golf/story/next'),
    article('Older','25','https://www.espn.com/golf/story/older')
  ]};
  assert.deepEqual(golfHeadlines(feed).map(row=>row.headline),['Latest','Next','Earlier']);
  assert.equal(golfHeadlines(feed)[0].url,'https://www.espn.com/golf/story/latest');
  const app = Fastify();
  let loads = 0;
  try {
    await app.register(golfNewsRoutes,{fetchNews:async () => {
      loads++;
      return {ok:true,json:async () => feed};
    }});
    const responses = await Promise.all([app.inject('/golf/news'),app.inject('/golf/news')]);
    assert.equal(loads,1);
    assert.deepEqual(responses[0].json(),responses[1].json());
    assert.equal(responses[0].json().stale,false);
  } finally {
    await app.close();
  }
});

test('news feed downtime leaves the feature available for direct links', async () => {
  const app = Fastify();
  try {
    await app.register(golfNewsRoutes,{fetchNews:async () => ({ok:false})});
    const result = await app.inject('/golf/news');
    assert.equal(result.statusCode,200);
    assert.deepEqual(result.json(),{articles:[],updatedAt:null,stale:true});
  } finally {
    await app.close();
  }
});
