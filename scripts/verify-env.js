const required = ['DATABASE_URL', 'GEMINI_API_KEY', 'GEMINI_MODEL', 'JWT_SECRET', 'APP_BASE_URL'];
const storage = ['DBBYTE_API_KEY', 'DBBYTE_BUCKET', 'DBBYTE_API_BASE_URL'];
const present = name => typeof process.env[name] === 'string' && process.env[name].trim().length > 0;
const missing = required.filter(name => !present(name));
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}
console.log('Required environment variables are configured');
const missingStorage = storage.filter(name => !present(name));
console.log(missingStorage.length ? `Storage variables incomplete: ${missingStorage.join(', ')}` : 'Storage environment variables are configured');
