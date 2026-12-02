const { Pool } = require('@neondatabase/serverless');

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `DELETE FROM complaints
       WHERE incident_type = 'Synthetic test'
          OR tracking_id LIKE 'TEST-%'
          OR tracking_id LIKE 'NS-%'
         AND description = 'No real incident'`
    );
    await client.query(
      `DELETE FROM users
       WHERE email LIKE 'synthetic-%@example.invalid'`
    );
    await client.query('COMMIT');
    console.log('Synthetic database records removed');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    await pool.end();
  }
}

main().catch(() => {
  console.error('Synthetic data cleanup failed');
  process.exit(1);
});
