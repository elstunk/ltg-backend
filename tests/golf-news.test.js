import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { golfHeadlines, onionHeadlines, golfNewsRoutes } from '../src/routes/golf-news.js';

const article = (name, day, href) => ({
  headline:name,published:`2026-12-${day}T12:00:00Z`,links:{web:{href}}
});

const satirePost = (handle,text,uri) => ({
  post: { author:{handle},record:{text,createdAt:'2026-12-30T12:00:00Z',
    facets:[{features:[{$type:'app.bsky.richtext.facet#link',uri}]}]} }
});
const officialStory = 'https://theonion.com/example-satire/?test=1';
const satireFixture = {feed:[
  satirePost('theonion.com','Satire & golf '+officialStory,officialStory),
  satirePost('theonion.com','Offsite https://example.com/bogus-satire/','https://example.com/bogus-satire/'),
  satirePost('other.example','Impostor https://theonion.com/impostor/','https://theonion.com/impostor/')
]};

test('Onion headlines require the verified publisher handle and direct article links', () => {
  assert.equal(onionHeadlines(satireFixture)[0].url,'https://theonion.com/example-satire/');
  assert.equal(onionHeadlines(satireFixture).length,1);
  assert.deepEqual(onionHeadlines({feed:[]}),[]);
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
    await app.register(golfNewsRoutes,{fetchNews:async url => {
      loads++;
      return url.includes('theonion.com') ? {ok:true,json:async () => satireFixture} :
        {ok:true,json:async () => feed};
    }});
    const responses = await Promise.all([app.inject('/golf/news'),app.inject('/golf/news')]);
    assert.equal(loads,2);
    assert.deepEqual(responses[0].json(),responses[1].json());
    assert.equal(responses[0].json().stale,false);
    assert.equal(responses[0].json().onion.articles[0].headline,"Satire & golf");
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
    assert.deepEqual(result.json(),{articles:[],updatedAt:null,stale:true,onion:{articles:[],updatedAt:null,stale:true}});
  } finally {
    await app.close();
  }
});
