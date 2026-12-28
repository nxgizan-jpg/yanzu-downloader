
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

  if (parsedUrl.protocol !== "https:" &&
      parsedUrl.protocol !== "http:") {
    return res.status(400).json({
      ok: false,
      message: "Protokol link tidak didukung."
    });
  }

  const hostname = parsedUrl.hostname.toLowerCase();

  const isDomain = (host, domain) =>
    host === domain || host.endsWith("." + domain);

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
    item.domains.some((domain) =>
      isDomain(hostname, domain)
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

  const isValidHttpUrl = (value) => {
    if (typeof value !== "string") return false;

    try {
      const url = new URL(value);
      return url.protocol === "https:" ||
        url.protocol === "http:";
    } catch {
      return false;
    }
  };

  // Membaca URL media dari berbagai bentuk respons API.
  // Pemindaian YouTube dibatasi pada objek videos/audios.
  const collectMediaUrls = (node, output = [], seen = new Set()) => {
    if (!node || typeof node !== "object" || seen.has(node)) {
      return output;
    }

    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        collectMediaUrls(item, output, seen);
      }
      return output;
    }

    const urlKeys = [
      "url",
      "downloadUrl",
      "download_url"
    ];

    for (const key of urlKeys) {
      if (isValidHttpUrl(node[key])) {
        output.push({
          url: node[key],
          mime: String(
            node.mimeType ||
            node.mime ||
            node.type ||
            node.format ||
            ""
          ).toLowerCase()
        });
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (!urlKeys.includes(key) &&
          value &&
          typeof value === "object") {
        collectMediaUrls(value, output, seen);
      }
    }

    return output;
  };

  try {
    const apiUrl = new URL(platform.endpoint);

    if (platform.name === "youtube") {
      // Mendukung youtube.com/watch, youtu.be,
      // youtube.com/shorts, /embed, dan /live.
      let videoId = null;

      if (isDomain(hostname, "youtu.be")) {
        videoId = parsedUrl.pathname
          .split("/")
          .filter(Boolean)[0] || null;
      } else {
        videoId = parsedUrl.searchParams.get("v");

        if (!videoId) {
          const parts = parsedUrl.pathname
            .split("/")
            .filter(Boolean);

          if (
            ["shorts", "embed", "live"].includes(parts[0])
          ) {
            videoId = parts[1] || null;
          }
        }
      }

      if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
        return res.status(400).json({
          ok: false,
          message: "ID video YouTube tidak valid."
        });
      }

      apiUrl.searchParams.set("videoId", videoId);
      apiUrl.searchParams.set("urlAccess", "normal");
      apiUrl.searchParams.set("videos", "auto");
      apiUrl.searchParams.set("audios", "auto");
    } else {
      // TikTok dan Instagram tetap menggunakan
      // parameter URL seperti kode sebelumnya.
      apiUrl.searchParams.set("url", inputUrl);

      if (platform.name === "tiktok") {
        apiUrl.searchParams.set("hd", "1");
      }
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
      console.error(
        `${platform.name} API status:`,
        response.status,
        body
      );

      return res.status(502).json({
        ok: false,
        message: `API ${platform.name} gagal (${response.status}).`,
        detail: body.message ||
          body.error ||
          "Periksa API key, endpoint, dan akses berlangganan."
      });
    }

    if (
      body?.ok === false ||
      body?.success === false ||
      (typeof body?.code === "number" && body.code !== 0)
    ) {
      return res.status(502).json({
        ok: false,
        message: body.message ||
          body.msg ||
          "API gagal memproses link."
      });
    }

    let downloadUrl = null;

    if (platform.name === "youtube") {
      const audioMode = type === "mp3" || type === "audio";

      // API detail video dapat menempatkan media di
      // videos.items / audios.items atau bentuk objek lain.
      const roots = audioMode
        ? [
            body?.audios,
            body?.data?.audios,
            body?.result?.audios
          ]
        : [
            body?.videos,
            body?.data?.videos,
            body?.result?.videos
          ];

      let mediaUrls = [];

      for (const root of roots) {
        if (root && typeof root === "object") {
          mediaUrls = collectMediaUrls(root);

          if (mediaUrls.length) break;
        }
      }

      if (audioMode) {
        const audioOnly = mediaUrls.filter((item) =>
          item.mime.includes("audio") ||
          item.mime.includes("mp3")
        );

        downloadUrl = (audioOnly[0] || mediaUrls[0])?.url || null;
      } else {
        const videoOnly = mediaUrls.filter((item) =>
          item.mime.includes("video") ||
          item.mime.includes("mp4")
        );

        downloadUrl = (videoOnly[0] || mediaUrls[0])?.url || null;
      }
    } else {
      // Ekstraksi hasil TikTok dan Instagram
      // tetap memakai format respons sebelumnya.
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

      const list = type === "mp3" || type === "audio"
        ? audioCandidates
        : candidates;

      downloadUrl = list.find(isValidHttpUrl) || null;
    }

    if (!downloadUrl) {
      return res.status(502).json({
        ok: false,
        message: "URL hasil download tidak ditemukan.",
        platform: platform.name,
        detail: platform.name === "youtube"
          ? "API belum mengembalikan URL media yang cocok. Periksa respons endpoint dan format audios/videos."
          : "Format respons API mungkin berbeda dari yang didukung."
      });
    }

    const title =
      body?.title ||
      body?.data?.title ||
      body?.result?.title ||
      "";

    const thumbnail =
      body?.thumbnail ||
      body?.thumbnails?.[0]?.url ||
      body?.data?.cover ||
      body?.data?.thumbnail ||
      body?.result?.thumbnail ||
      "";

    return res.status(200).json({
      ok: true,
      platform: platform.name,
      type: type === "audio" ? "mp3" : type,
      download_url: downloadUrl,
      downloadUrl,
      title,
      thumbnail
    });
  } catch (error) {
    console.error("Download API error:", error);

    return res.status(502).json({
      ok: false,
      message: error.name === "TimeoutError"
        ? "API terlalu lama merespons. Coba lagi."
        : "Gagal menghubungi API. Periksa endpoint dan konfigurasi."
    });
  }
}
