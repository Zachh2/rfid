import { createApp } from '../server.mjs';
import { describeFailure } from '../lib/errors.mjs';

let app;
export default async function handler(req, res) {
  try {
    app ||= createApp();
    return await app.handler(req, res);
  } catch (error) {
    const diagnostic = describeFailure(error);
    console.error('PhoneKeep configuration error:', diagnostic.code);
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, ...diagnostic }));
  }
}
