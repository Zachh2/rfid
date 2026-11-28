import { randomBytes } from 'node:crypto';
console.log('SETUP_TOKEN=' + randomBytes(32).toString('hex'));
console.log('DEVICE_API_KEY=' + randomBytes(32).toString('hex'));
