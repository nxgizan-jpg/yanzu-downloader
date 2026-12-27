module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Gunakan metode POST.' });
  const { platform, format, url } = req.body || {};
  if (!['youtube', 'tiktok', 'instagram'].includes(platform)) return res.status(400).json({ error: 'Platform tidak didukung.' });
  if (!['mp4', 'mp3'].includes(format)) return res.status(400).json({ error: 'Format tidak didukung.' });
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return res.status(400).json({ error: 'URL tidak valid.' });
  const hostEnv = { youtube: 'YOUTUBE_API_HOST', tiktok: 'TIKTOK_API_HOST', instagram: 'INSTAGRAM_API_HOST' }[platform];
  const endpointEnv = { youtube: 'YOUTUBE_ENDPOINT', tiktok: 'TIKTOK_ENDPOINT', instagram: 'INSTAGRAM_ENDPOINT' }[platform];
  const endpoint = process.env[endpointEnv];
  if (!process.env.RAPIDAPI_KEY) return res.status(503).json({ error: 'Environment variable RAPIDAPI_KEY belum diatur di Vercel.' });
  if (!endpoint) return res.status(501).json({ error: `Endpoint REST belum diatur. Isi ${endpointEnv} di Vercel berdasarkan dokumentasi API provider.` });
  try {
    const apiUrl = new URL(endpoint);
    apiUrl.searchParams.set('url', url);
    if (format === 'mp3') apiUrl.searchParams.set('format', 'mp3');
    const response = await fetch(apiUrl, { headers: { 'x-rapidapi-host': process.env[hostEnv] || '', 'x-rapidapi-key': process.env.RAPIDAPI_KEY } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(502).json({ error: body.message || `Provider API merespons HTTP ${response.status}.` });
    const downloadUrl = body.downloadUrl || body.download_url || body.url || body.data?.downloadUrl || body.data?.download_url || body.data?.url;
    if (!downloadUrl) return res.status(502).json({ error: 'Respons API belum cocok dengan parser contoh. Sesuaikan api/download.js dengan dokumentasi provider.' });
    return res.status(200).json({ message: 'Tautan siap diproses.', downloadUrl });
  } catch (e) {
    return res.status(502).json({ error: 'Gagal menghubungi provider API. Periksa endpoint REST dan konfigurasi host.' });
  }
};
