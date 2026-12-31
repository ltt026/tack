// A stand-in for LM Studio, without CORS headers, for testing the Mac app.
import http from 'node:http';
http.createServer((q, r) => { let b = ''; q.on('data', d => b += d).on('end', () => { r.writeHead(200, { 'Content-Type': 'application/json' }); if (q.url === '/v1/models') return r.end(JSON.stringify({ data: ['text-embedding-x', 'qwen3.5-9b', 'qwen3.5-4b'].map(id => ({ id })) }));
  const k = Object.keys(JSON.parse(b).response_format.json_schema.schema.properties)[0]; r.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(k === 'steps' ? { steps: ['Open the deck', 'Fix the first slide', 'Send it'], minutes: 45 } : { next: [] }) } }] })); }); }).listen(1234);
