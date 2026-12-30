import 'dotenv/config';
import { database } from '../src/lib/database.js';
import { sync } from '../src/lib/schedule.js';

if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL');
const db = await database();
try {
  console.log('Events processed:', await sync(db));
} catch (error) {
  console.error('Schedule refresh failed', error.code || error.name);
  process.exitCode = 1;
} finally {
  await db.end();
}
