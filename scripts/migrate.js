const fs = require('fs');
const path = require('path');
const { Pool } = require('@neondatabase/serverless');

async function main() {
  const databaseUrl = process.env.DATABASE_URL || process.env.DIRECT_DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL or DIRECT_DATABASE_URL must be configured');
  }
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
  const migrationsDir = path.join(process.cwd(), 'migrations');
  const files = fs.readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort();
  let applied = 0;
  for (const file of files) {
    const existing = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
    if (existing.rows.length) continue;
    const migration = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(migration);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      applied++;
      console.log(`Applied ${file}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(`Migration failed for ${file}: ${error.message}`);
    }
  }
  client.release();
  await pool.end();
  console.log(`Migration complete. Applied ${applied} pending migration(s).`);
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
