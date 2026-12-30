// Run only against a freshly migrated test database. Fixtures are rolled back.
import assert from "node:assert/strict";
import Fastify from "fastify";
import pg from "pg";
import { buildPlayerRoutes } from "../src/routes/player.js";
import { buildTournamentRoutes } from "../src/routes/tournament.js";
import { buildLeaderboardRoutes } from "../src/routes/leaderboard.js";

assert(process.env.TEST_DATABASE_URL, "Set TEST_DATABASE_URL for an isolated database");
const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
const app = Fastify();
await client.connect();
try {
  await client.query("BEGIN");
  app.decorate("pg", { pool: client });
  for (const plugin of [buildTournamentRoutes, buildPlayerRoutes, buildLeaderboardRoutes]) {
    await app.register(plugin, { prefix: "/api" });
  }
  async function get(path) {
    const res = await app.inject({ url: "/api/" + path });
    assert.equal(res.statusCode, 200, path);
    return res.json();
  }
  assert.deepEqual(await get("tournaments"), []);
  assert.deepEqual(await get("players"), []);
  await client.query("INSERT INTO tournaments (id, name) VALUES (1, 'Test')");
  await client.query("INSERT INTO players (player_id, name) VALUES ('p1', 'Test')");
  assert.deepEqual((await get("tournament/1/research")).player_form, []);
  await client.query("INSERT INTO tournament_players VALUES (1, 'p1', 'https://example.com')");
  const field = await get("tournament/1/research");
  assert.equal(field.field_only, true);
  assert.deepEqual(field.player_form, [{ player_id: "p1", name: "Test", country: null, rounds: [], tier: null, tee_time: null, withdrawn: false }]);
  assert.equal((await get("tournaments"))[0].id, 1);
  assert.equal((await get("tournaments/1")).name, "Test");
  assert.equal((await get("players/p1")).player_id, "p1");
  assert.deepEqual((await get("leaderboard/1")).leaderboard, []);
  console.log("Fresh database checks passed");
} finally {
  await client.query("ROLLBACK");
  await client.end();
  await app.close();
}
