require('dotenv').config();
const express = require('express');
const cors = require('cors');
const https = require('https');
const http = require('http');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── HTTP GET helper with redirect follow ──────────────────────────────────
function fetchUrl(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120', ...opts.headers },
      timeout: opts.timeout || 20000
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        return fetchUrl(res.headers.location, opts).then(resolve).catch(reject);
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks), headers: res.headers }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

// ── YouTube Search ────────────────────────────────────────────────────────
const YoutubeSearchApi = require('youtube-search-api');

app.get('/api/search', async (req, res) => {
  const query = req.query.q;
  if (!query || !query.trim()) return res.status(400).json({ error: 'Query required' });
  try {
    const data = await YoutubeSearchApi.GetListByKeyword(query.trim(), false, 15, [{ type: 'video' }]);
    const items = (data.items || []).filter(i => i.type === 'video' && i.id);
    const results = items.slice(0, 12).map(item => ({
      id: item.id,
      title: (item.title?.runs?.[0]?.text) || item.title || 'Unknown',
      artist: item.channelTitle || item.shortBylineText?.runs?.[0]?.text || 'Unknown',
      duration: item.length?.simpleText || '0:00',
      thumbnail: item.thumbnail?.thumbnails?.slice(-1)[0]?.url || `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`,
      url: `https://www.youtube.com/watch?v=${item.id}`
    }));
    if (!results.length) return res.status(404).json({ error: 'No results', results: [] });
    res.json({ results });
  } catch (e) {
    console.error('Search error:', e.message);
    res.status(500).json({ error: 'Search failed' });
  }
});

// ── Get MP3 download URL via loader.to ───────────────────────────────────
app.get('/api/get-download-url', async (req, res) => {
  const { id } = req.query;
  if (!id) return res.status(400).json({ error: 'Video ID required' });
  const ytUrl = `https://www.youtube.com/watch?v=${id}`;
  try {
    // Step 1: Start conversion
    const initResp = await fetchUrl(
      `https://loader.to/ajax/download.php?start=1&end=1&format=mp3&url=${encodeURIComponent(ytUrl)}`
    );
    const initData = JSON.parse(initResp.body.toString());
    if (!initData.success || !initData.id) {
      return res.status(500).json({ error: 'Conversion start failed' });
    }
    const dlId = initData.id;

    // Step 2: Poll until done (max 90 seconds)
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, i === 0 ? 2000 : 3000));
      const progResp = await fetchUrl(`https://loader.to/ajax/progress.php?id=${dlId}`);
      const prog = JSON.parse(progResp.body.toString());
      if (prog.success === 1 && prog.progress === 1000 && prog.download_url) {
        return res.json({
          downloadUrl: prog.download_url,
          alternativeUrls: (prog.alternative_download_urls || []).map(a => a.url)
        });
      }
    }
    res.status(504).json({ error: 'Conversion timeout, try again' });
  } catch (e) {
    console.error('Get download URL error:', e.message);
    res.status(500).json({ error: 'Failed to get download URL' });
  }
});

// ── Proxy Download: fetch file from loader.to URL and stream to client ────
app.get('/api/proxy-download', async (req, res) => {
  const { url, title } = req.query;
  if (!url) return res.status(400).json({ error: 'URL required' });

  try {
    const safeTitle = (title || 'music').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').substring(0, 80);

    // Fetch the file via server-side request
    const fileResp = await fetchUrl(decodeURIComponent(url), { timeout: 60000 });

    const contentType = fileResp.headers['content-type'] || 'audio/mpeg';
    const body = fileResp.body;

    if (!body || body.length < 10000) {
      return res.status(502).json({ error: 'Invalid file received' });
    }

    res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}.mp3"`);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', body.length);
    res.send(body);
  } catch (e) {
    console.error('Proxy download error:', e.message);
    res.status(500).json({ error: 'Proxy download failed' });
  }
});

// ── Health check ──────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ── Frontend fallback ─────────────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🎵 MusicDown running on port ${PORT}`);
});

module.exports = app;
