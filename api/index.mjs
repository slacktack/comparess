import { server } from '../server.mjs';

// Vercel sends every /api/ request here; the app's own server answers it.
export default (req, res) => server.emit('request', req, res);
