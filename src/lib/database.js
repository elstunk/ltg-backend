import pg from 'pg';

export async function database() {
  const connectionString = process.env.DATABASE_URL;
  if (process.env.NEON_HTTP !== '1') return new pg.Pool({ connectionString });
  const url = new URL(connectionString);
  if (!url.hostname.endsWith('.neon.tech') || !['postgres:', 'postgresql:'].includes(url.protocol))
    throw new Error('Expected a Neon PostgreSQL URL');
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(connectionString, { fullResults: true });
  return {
    query: (text, params = []) => sql.query(text, params),
    end: async () => {}
  };
}
