
export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({
      ok: false,
      message: "Method tidak didukung."
    });
  }

  const getValue = (value) =>
    typeof value === "string" ? value.trim() : "";

  const params = req.method === "POST"
    ? (req.body || {})
    : req.query;

  const inputUrl = getValue(params.url);
  const type = getValue(params.type || "video").toLowerCase();

  if (!inputUrl) {
    return res.status(400).json({
      ok: false,
      message: "Masukkan link video terlebih dahulu."
    });
  }

  if (!["video", "mp3", "audio"].includes(type)) {
    return res.status(400).json({
      ok: false,
      message: "Tipe harus video atau mp3."
    });
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(inputUrl);
  } catch {
    return res.status(400).json({
      ok: false,
      message: "Format link tidak valid."
    });
  }

  if (
    parsedUrl.protocol !== "https:" &&
    parsedUrl.protocol !== "http:"
  ) {
    return res.status(400).json({
      ok: false,
      message: "Protokol link tidak didukung."
    });
  }

  const hostname = parsedUrl.hostname.toLowerCase();

  const platforms = [
    {
      name: "tiktok",
      domains: ["tiktok.com", "tiktokv.com", "musical.ly"],
      endpoint: process.env.TIKTOK_ENDPOINT,
      apiHost: process.env.TIKTOK_API_HOST
    },
    {
      name: "instagram",
      domains: ["instagram.com", "instagr.am"],
      endpoint: process.env.INSTAGRAM_ENDPOINT,
      apiHost: process.env.INSTAGRAM_API_HOST
    },
    {
      name: "youtube",
      domains: [
        "youtube.com",
        "youtu.be",
        "youtube-nocookie.com"
      ],
      endpoint: process.env.YOUTUBE_ENDPOINT,
      apiHost: process.env.YOUTUBE_API_HOST
    }
  ];

  const platform = platforms.find((item) =>
    item.domains.some(
      (domain) =>
        hostname === domain ||
        hostname.endsWith("." + domain)
    )
  );

  if (!platform) {
    return res.status(400).json({
      ok: false,
      message: "Link hanya mendukung TikTok, Instagram, dan YouTube."
    });
  }

  const apiKey = process.env.RAPIDAPI_KEY;

  if (!apiKey || !platform.endpoint || !platform.apiHost) {
    return res.status(500).json({
      ok: false,
      message: `Konfigurasi API ${platform.name} belum lengkap.`
    });
  }

  try {
    const apiUrl = new URL(platform.endpoint);

    // Parameter umum. Sesuaikan jika API berlangganan
    // menggunakan nama parameter yang berbeda.
    apiUrl.searchParams.set("url", inputUrl);

    if (platform.name === "tiktok") {
      apiUrl.searchParams.set("hd", "1");
    }

    const response = await fetch(apiUrl.toString(), {
      method: "GET",
      headers: {
        "x-rapidapi-key": apiKey,
        "x-rapidapi-host": platform.apiHost,
        "Accept": "application/json"
      },
      signal: AbortSignal.timeout(25000)
    });

    const raw = await response.text();
    let body;

    try {
      body = JSON.parse(raw);
    } catch {
      body = { message: raw.slice(0, 300) };
    }

    if (!response.ok) {
      return res.status(502).json({
        ok: false,
        message: `API ${platform.name} gagal (${response.status}).`,
        detail: body.message || body.error || "Periksa endpoint dan API key."
      });
    }

    // Membaca beberapa format respons API yang umum.
    const candidates = [
      body?.data?.hdplay,
      body?.data?.play,
      body?.data?.download_url,
      body?.data?.downloadUrl,
      body?.data?.url,
      body?.hdplay,
      body?.play,
      body?.download_url,
      body?.downloadUrl,
      body?.video_url,
      body?.videoUrl,
      body?.url,
      body?.result?.download_url,
      body?.result?.downloadUrl,
      body?.result?.url,
      body?.result?.video_url,
      body?.result?.videoUrl
    ];

    const audioCandidates = [
      body?.data?.music,
      body?.data?.audio,
      body?.data?.audio_url,
      body?.data?.audioUrl,
      body?.music,
      body?.audio,
      body?.audio_url,
      body?.audioUrl,
      body?.result?.music,
      body?.result?.audio,
      body?.result?.audio_url,
      body?.result?.audioUrl
    ];

    const isValidHttpUrl = (value) => {
      if (typeof value !== "string") return false;

      try {
        const url = new URL(value);
        return url.protocol === "https:" || url.protocol === "http:";
      } catch {
        return false;
      }
    };

    const pickUrl = (list) =>
      list.find(isValidHttpUrl) || null;

    const downloadUrl = pickUrl(
      type === "mp3" || type === "audio"
        ? audioCandidates
        : candidates
    );

    if (
      body?.ok === false ||
      body?.success === false ||
      (typeof body?.code === "number" && body.code !== 0)
    ) {
      return res.status(502).json({
        ok: false,
        message: body.message || body.msg || "API gagal memproses link."
      });
    }

    if (!downloadUrl) {
      return res.status(502).json({
        ok: false,
        message: "URL hasil download tidak ditemukan pada respons API.",
        platform: platform.name,
        detail: "Format respons API mungkin berbeda. Periksa struktur JSON dari provider."
      });
    }

    return res.status(200).json({
      ok: true,
      platform: platform.name,
      type: type === "audio" ? "mp3" : type,
      download_url: downloadUrl,
      downloadUrl: downloadUrl,
      title: body?.data?.title || body?.title || body?.result?.title || "",
      thumbnail: body?.data?.cover || body?.data?.thumbnail || body?.thumbnail || ""
    });
  } catch (error) {
    console.error("Download API error:", error);

    return res.status(502).json({
      ok: false,
      message:
        error.name === "TimeoutError"
          ? "API terlalu lama merespons. Coba lagi."
          : "Gagal menghubungi API. Periksa endpoint dan konfigurasi."
    });
  }
}
