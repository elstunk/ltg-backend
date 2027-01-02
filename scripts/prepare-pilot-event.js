import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { assertPilotField, preparePilotEvent } from '../src/lib/pilot-intake.js';

const [path, mode, ...extra] = process.argv.slice(2);
if (!path || extra.length || (mode !== undefined && mode !== '--apply'))
  throw new Error('Usage: node scripts/prepare-pilot-event.js path/to/pilot.json [--apply]');

const input = JSON.parse(await readFile(path, 'utf8'));
if (input.rounds?.length || input.finishes?.length)
  throw new Error('Use pre-tournament intake only. Results must be entered separately.');
const {tiers} = assertPilotField(input);
if (Date.parse(input.event.opens) <= Date.now()) throw new Error('The first tee must be in the future.');
console.log('Field ready:', ['A','B','C'].map(tier =>
  `${tier} ${Object.values(tiers).filter(value => value === tier).length}`).join(' | '));

if (mode !== '--apply') {
  console.log('Preview only. No database connection made.');
} else {
  if (process.env.LTG_PILOT_MODE !== '1' || !process.env.DATABASE_URL)
    throw new Error('Set pilot mode and the dedicated staging connection.');
  const destination = new URL(process.env.DATABASE_URL);
  if (!['postgresql:', 'postgres:'].includes(destination.protocol) || destination.pathname !== '/ltg_pilot')
    throw new Error('The connection must target the dedicated ltg_pilot database.');
  const db = new pg.Client({connectionString:process.env.DATABASE_URL});
  await db.connect();
  try {
    const {rows:[{name}]} = await db.query('SELECT current_database() AS name');
    if (name !== 'ltg_pilot') throw new Error('Wrong pilot database.');
    await db.query('BEGIN');
    const result = await preparePilotEvent(db, input);
    await db.query('COMMIT');
    console.log(`Prepared ${result.count} golfers. Lineup path: /lineup/${result.id}`);
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    await db.end();
  }
}
