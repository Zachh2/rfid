import http from 'node:http';
import { createApp } from './server.mjs';
const app = createApp({ secureCookies: false });
const server = http.createServer(app.handler);
server.listen(Number(process.env.PORT || 3000), '127.0.0.1', () => console.log(`PhoneKeep preview: http://localhost:${server.address().port}`));
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => server.close(() => app.close().then(() => process.exit())));
