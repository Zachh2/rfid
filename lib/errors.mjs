const failures = {
  CONFIG_DATABASE_URL: 'Set DATABASE_URL to the complete Supabase Transaction pooler PostgreSQL connection string, including the database password, then redeploy.',
  CONFIG_SETUP_TOKEN: 'SETUP_TOKEN must be a 64-character hexadecimal key from GENERATE-KEYS.bat. Save it in Vercel Production environment variables, then redeploy.',
  CONFIG_DEVICE_API_KEY: 'DEVICE_API_KEY must be a 64-character hexadecimal key from GENERATE-KEYS.bat. Save it in Vercel Production environment variables, then redeploy.',
  CONFIG_KEYS_MATCH: 'SETUP_TOKEN and DEVICE_API_KEY must be different keys. Update the values in Vercel, then redeploy.',
  CONFIG_DATABASE_CA_CERT: 'DATABASE_CA_CERT is not a valid PEM certificate. For hosted Supabase, remove this optional variable to use the bundled official certificate, then redeploy.',
  DATABASE_TLS_UNTRUSTED: 'The database certificate could not be verified. Deploy the latest PhoneKeep certificate update, or set DATABASE_CA_CERT to the certificate downloaded from your Supabase Database Settings.',
  DATABASE_AUTH_FAILED: 'Supabase rejected the database login. Check the database password and Transaction pooler username in DATABASE_URL, then redeploy.',
  DATABASE_SCHEMA_MISSING: 'The PhoneKeep database schema is missing or incomplete. Run the full supabase/schema.sql file in the same Supabase project used by DATABASE_URL.',
  DATABASE_PERMISSION_DENIED: 'The database connection cannot access the private PhoneKeep tables. Use the Supabase project database owner connection string.',
  DATABASE_OFFLINE: 'Supabase is not reachable right now. Check whether the project is paused and verify the Transaction pooler host and port in DATABASE_URL.',
  SERVER_ERROR: 'Server unavailable. No success was confirmed. Check the Vercel function logs.'
};

export function configError(code) {
  return Object.assign(new Error(failures[code]), { code });
}

export function describeFailure(error) {
  let code = error?.code;
  if (!Object.hasOwn(failures, code)) {
    if (['SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID'].includes(code)) code = 'DATABASE_TLS_UNTRUSTED';
    else if (['28P01','28000','SASL_SIGNATURE_MISMATCH'].includes(code)) code = 'DATABASE_AUTH_FAILED';
    else if (['42P01','3F000','42703'].includes(code)) code = 'DATABASE_SCHEMA_MISSING';
    else if (code === '42501') code = 'DATABASE_PERMISSION_DENIED';
    else if (['QUEUE_TIMEOUT','QUERY_TIMEOUT','57014','CONNECT_TIMEOUT','CONNECTION_CLOSED','CONNECTION_ENDED','ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ECONNRESET','ETIMEDOUT','57P03','53300'].includes(code)) code = 'DATABASE_OFFLINE';
    else code = 'SERVER_ERROR';
  }
  return { code, error: failures[code] };
}
