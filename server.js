// Tiny deploy dashboard. Run: node server.js  ->  http://localhost:4000
// Uses your own ssh (keys / ~/.ssh/config). No dependencies.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { sshArgs } = require('./ssh');

const DB = path.join(__dirname, 'projects.json');
const load = () => JSON.parse(fs.readFileSync(DB, 'utf8'));
const save = (d) => fs.writeFileSync(DB, JSON.stringify(d, null, 2));
if (!fs.existsSync(DB)) save({
  machines: {},
  projects: [],
});

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`; // shell single-quote
const body = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b ? JSON.parse(b) : {})); });

// Exposed beyond localhost? Then a password is mandatory (browser login prompt, user: admin).
const HOST = process.env.HOST || '127.0.0.1', PORT = +process.env.PORT || 4000, PASS = process.env.DASH_PASSWORD;
if (HOST !== '127.0.0.1' && !PASS) { console.error('Set DASH_PASSWORD when HOST is not 127.0.0.1'); process.exit(1); }
const BASE = (process.env.BASE || '').replace(/\/+$/, '');
const crypto = require('crypto');
const authed = (req) => {
  if (!PASS) return true;
  const got = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
  const a = crypto.createHash('sha256').update(got).digest(), b = crypto.createHash('sha256').update('admin:' + PASS).digest();
  return crypto.timingSafeEqual(a, b);
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  // BASE=/portal lets a proxy pass the prefix through unchanged
  if (BASE && url.pathname === BASE) { res.writeHead(301, { Location: BASE + '/' }); return res.end(); }
  if (BASE && url.pathname.startsWith(BASE + '/')) url.pathname = url.pathname.slice(BASE.length);
  if (!authed(req)) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="deploy-dash"' }); return res.end('login required'); }
  try {
    if (url.pathname === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(fs.readFileSync(path.join(__dirname, 'index.html')));
    if (url.pathname === '/api/data' && req.method === 'GET') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(load()));
    if (url.pathname === '/api/data' && req.method === 'PUT') {
      const data = await body(req);
      try { for (const machine of Object.values(data.machines)) sshArgs(machine); }
      catch (e) { res.writeHead(400); return res.end(e.message); }
      save(data); return res.end('ok');
    }

    if (url.pathname === '/api/test-ssh' && req.method === 'POST') {
      if (req.headers['content-type'] !== 'application/json') { res.writeHead(415); return res.end(); }
      let args;
      try { args = sshArgs(await body(req), { checkFile: true }); }
      catch (e) { res.writeHead(400); return res.end(e.message); }
      if (!args) { res.writeHead(400); return res.end('Local machines do not use SSH.'); }
      execFile('ssh', [...args, 'true'], {timeout: 15000}, (err, stdout, stderr) => {
        res.setHeader('Content-Type', 'text/plain');
        if (!err) return res.end('SSH connection successful.');
        res.statusCode = 502;
        res.end(err.killed ? 'SSH connection timed out.' : stderr.trim() || 'SSH failed. Check the SSH client and settings.');
      });
      return;
    }

    if (url.pathname === '/api/run' && req.method === 'POST') {
      const { name, branch } = await body(req);
      const d = load();
      const p = d.projects.find((x) => x.name === name);
      const target = p && d.machines[p.machine];
      if (!target) { res.writeHead(400); return res.end('unknown project/machine'); }
      let args;
      try { args = sshArgs(target, { checkFile: true }); }
      catch (e) { res.writeHead(400); return res.end(e.message); }
      const b = (branch ?? p.branch ?? '').trim();
      if (b && !/^[\w.\/-]+$/.test(b)) { res.writeHead(400); return res.end('bad branch name'); }
      if (b !== (p.branch || '')) { p.branch = b; save(d); } // remember last branch

      // Local bash inherits the dashboard's cwd. Expand ~ on the execution host.
      const dir = p.path.trim();
      if (!dir) { res.writeHead(400); return res.end('missing project folder'); }
      const cd = dir === '~' ? '~' : dir.startsWith('/') ? q(dir) : '~/' + q(dir.replace(/^~\//, ''));
      const remote = `cd ${cd} && ` +
        (b ? `git fetch --all && git checkout ${q(b)} && ` : '') + p.command;
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.write(`$ ${args ? 'ssh ' + args[args.length - 1] + ' ' : ''}${remote}\n`);
      const ssh = args ? spawn('ssh', [...args, remote]) : spawn('bash', ['-lc', remote]);
      ssh.stdout.on('data', (c) => res.write(c));
      ssh.stderr.on('data', (c) => res.write(c));
      ssh.on('error', (e) => res.end(`\n[error] ${e.message}\n`));
      ssh.on('close', (code) => res.end(`\n[exit ${code}]\n`));
      return;
    }
    res.writeHead(404); res.end();
  } catch (e) { res.writeHead(500); res.end(String(e)); }
}).listen(PORT, HOST, () => console.log(`http://${HOST}:${PORT}`));
