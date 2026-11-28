import { createApp } from '../server.mjs';

let app;
export default async function handler(req, res) {
  try {
    app ||= createApp();
    return await app.handler(req, res);
  } catch (error) {
    console.error('PhoneKeep configuration error:', error.code || error.name);
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, error: 'Cloud setup is incomplete. Check Vercel environment variables and run supabase/schema.sql.' }));
  }
}
