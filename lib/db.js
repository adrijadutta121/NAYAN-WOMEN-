const { neon } = require('@neondatabase/serverless');

function hasDatabase() {
  return Boolean(process.env.DATABASE_URL);
}

function sql(strings, ...values) {
  if (!hasDatabase()) throw new Error('DATABASE_URL is not configured');
  return neon(process.env.DATABASE_URL)(strings, ...values);
}

module.exports = { hasDatabase, sql };
