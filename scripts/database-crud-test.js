const { Pool } = require('@neondatabase/serverless');

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const stamp = Date.now();
    const user = await client.query(
      'INSERT INTO users(full_name,email,password_hash) VALUES($1,$2,$3) RETURNING id',
      ['Synthetic Test', `synthetic-${stamp}@example.invalid`, 'scrypt$test$test']
    );
    const complaint = await client.query(
      'INSERT INTO complaints(tracking_id,private_access_hash,user_id,incident_type,description) VALUES($1,$2,$3,$4,$5) RETURNING id,tracking_id',
      [`TEST-${stamp}`, 'test-hash', user.rows[0].id, 'Synthetic test', 'No real incident']
    );
    await client.query('SELECT id,tracking_id FROM complaints WHERE id=$1', [complaint.rows[0].id]);
    await client.query('ROLLBACK');
    console.log('Database CRUD transaction passed; synthetic rows were rolled back');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  console.error('Database CRUD test failed');
  process.exit(1);
});
