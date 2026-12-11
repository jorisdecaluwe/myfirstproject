'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var url = require('url');
var spawn = require('child_process').spawn;

var root = path.resolve(__dirname);
var port = Number(process.env.PORT) || 5173;

var types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
};

function contained(base, full) {
  var prefix = base.charAt(base.length - 1) === path.sep ? base : base + path.sep;
  return full === base || full.indexOf(prefix) === 0;
}

function candidate(base, rel) {
  var full = path.normalize(path.join(base, rel));
  if (!contained(path.normalize(base), full)) return null;
  return full;
}

function resolvePath(pathname) {
  var routes = [];
  if (pathname.indexOf('/vendor/three/') === 0) {
    routes.push(candidate(path.join(root, 'node_modules', 'three'), pathname.slice('/vendor/three/'.length)));
  } else if (pathname.indexOf('/vendor/satellite.js/') === 0) {
    routes.push(candidate(path.join(root, 'node_modules', 'satellite.js'), pathname.slice('/vendor/satellite.js/'.length)));
  } else {
    var rel = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '');
    routes.push(candidate(root, rel));
    routes.push(candidate(path.join(root, 'public'), rel));
  }
  for (var i = 0; i < routes.length; i += 1) {
    if (routes[i] && fs.existsSync(routes[i]) && fs.statSync(routes[i]).isFile()) return routes[i];
  }
  return null;
}

var cacheDir = path.join(root, '.cache');
if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir);

function cacheFileFor(targetPath) {
  var parsedTarget = url.parse(targetPath, true);
  var query = parsedTarget.query || {};
  var name = '';
  if (query.GROUP) name = 'gp-' + String(query.GROUP).replace(/[^a-zA-Z0-9_-]/g, '');
  else if (query.CATNR) name = 'satcat-' + String(query.CATNR).replace(/[^0-9]/g, '');
  else name = 'other';
  if (!name || name === 'gp-' || name === 'satcat-') return null;
  return path.join(cacheDir, name + '.json');
}

function sendJson(res, body) {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'public, max-age=300',
  });
  res.end(body);
}

function proxyCatalog(req, res, targetPath) {
  var route = targetPath.split('?')[0];
  if (route.indexOf('/NORAD/') !== 0 && route.indexOf('/satcat/') !== 0) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Unsupported catalog path');
    return;
  }

  var cachePath = cacheFileFor(targetPath);
  var headerPath = path.join(cacheDir, 'hdr-' + Date.now() + '-' + Math.floor(Math.random() * 10000) + '.txt');
  var bodyPath = headerPath + '.body';
  // curl uses the Windows certificate store. Node's bundled roots fail in this environment.
  var child = spawn('curl.exe', ['-sL', '--max-time', '90', '-D', headerPath, '-o', bodyPath, 'https://celestrak.org' + targetPath], {
    windowsHide: true,
  });
  child.on('error', function () {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Catalog unavailable');
    }
  });
  child.on('close', function () {
    if (res.headersSent) return;
    var status = 0;
    var body = Buffer.alloc(0);
    try {
      var header = fs.readFileSync(headerPath, 'utf8');
      var lines = header.split(/\r?\n/);
      for (var i = lines.length - 1; i >= 0; i -= 1) {
        var statusMatch = lines[i].match(/^HTTP\/\S+\s+(\d+)/);
        if (statusMatch) {
          status = parseInt(statusMatch[1], 10);
          break;
        }
      }
      if (fs.existsSync(bodyPath)) body = fs.readFileSync(bodyPath);
    } catch (err) {
      status = 0;
    }
    try { fs.unlinkSync(headerPath); } catch (err) {}
    try { fs.unlinkSync(bodyPath); } catch (err) {}

    var fresh = status === 200 && body.length > 2 && body[0] === 91;
    if (fresh && cachePath) {
      try { fs.writeFileSync(cachePath, body); } catch (err) {}
    }
    if (!fresh && cachePath && fs.existsSync(cachePath)) {
      try {
        sendJson(res, fs.readFileSync(cachePath));
        return;
      } catch (err) {}
    }
    if (fresh) {
      sendJson(res, body);
      return;
    }
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(body.length ? body : 'Catalog unavailable');
  });
}

var server = http.createServer(function (req, res) {
  var parsed = url.parse(req.url);
  var pathname = decodeURIComponent(parsed.pathname || '/');

  if (pathname.indexOf('/celestrak/') === 0) {
    proxyCatalog(req, res, pathname.replace(/^\/celestrak/, '') + (parsed.search || ''));
    return;
  }

  var filePath = resolvePath(pathname);
  if (!filePath) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  res.writeHead(200, {
    'Content-Type': types[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': pathname.indexOf('/vendor/') === 0 || pathname.indexOf('/textures/') === 0 ? 'public, max-age=86400' : 'no-cache',
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(port, function () {
  console.log('Orbita is live at http://localhost:' + port);
});
