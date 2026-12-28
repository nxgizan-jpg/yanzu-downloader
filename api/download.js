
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

  let params = req.query || {};

  if (req.method === "POST") {
    if (req.body && typeof req.body === "object") {
      params = req.body;
    } else if (typeof req.body === "string") {
      try {
        params = JSON.parse(req.body);
      } catch {
        return res.status(400).json({
          ok: false,
          message: "Format request JSON tidak valid."
        });
      }
    }
  }

  const inputUrl = getValue(params.url);
  const type = getValue(params.type || "video").toLowerCase();
  const audioMode = type === "mp3" || type === "audio";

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

  if (!["https:", "http:"].includes(parsedUrl.protocol)) {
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
    item.domains.some((domain) => isDomain(hostname, domain))
  );

  if (!platform) {
    return res.status(400).json({
      ok: false,
      message: "Link hanya mendukung TikTok, Instagram, dan YouTube."
    });
  }

  const apiKey = process.env.RAPIDAPI_KEY;

  const missing = [];

  if (!apiKey) missing.push("RAPIDAPI_KEY");
  if (!platform.endpoint) {
    missing.push(`${platform.name.toUpperCase()}_ENDPOINT`);
  }
  if (!platform.apiHost) {
    missing.push(`${platform.name.toUpperCase()}_API_HOST`);
  }

  if (missing.length) {
    return res.status(500).json({
      ok: false,
      message: `Konfigurasi API ${platform.name} belum lengkap.`,
      missing
    });
  }

  const isValidHttpUrl = (value) => {
    if (typeof value !== "string") return false;

    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:";
    } catch {
      return false;
    }
  };

  const getVideoId = (url) => {
    const host = url.hostname.toLowerCase();
    let id = null;

    if (isDomain(host, "youtu.be")) {
      id = url.pathname.split("/").filter(Boolean)[0] || null;
    } else {
      id = url.searchParams.get("v");

      if (!id) {
        const parts = url.pathname.split("/").filter(Boolean);

        if (["shorts", "embed", "live"].includes(parts[0])) {
          id = parts[1] || null;
        }
      }
    }

    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  };

  const collectMediaUrls = (
    node,
    output = [],
    seen = new Set()
  ) => {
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

    for (const key of ["url", "downloadUrl", "download_url"]) {
      if (isValidHttpUrl(node[key])) {
        output.push({
          url: node[key],
          mime: String(
            node.mimeType ||
            node.mime ||
            node.type ||
            node.format ||
            node.mime_type ||
            ""
          ).toLowerCase()
        });
      }
    }

    for (const [key, value] of Object.entries(node)) {
      if (
        !["url", "downloadUrl", "download_url"].includes(key) &&
        value &&
        typeof value === "object"
      ) {
        collectMediaUrls(value, output, seen);
      }
    }

    return output;
  };

  try {
    const apiUrl = new URL(platform.endpoint);

    if (platform.name === "youtube") {
      const videoId = getVideoId(parsedUrl);

      if (!videoId) {
        return res.status(400).json({
          ok: false,
          message: "Link atau ID video YouTube tidak valid."
        });
      }

      // Endpoint YouTube menggunakan parameter id.
      apiUrl.searchParams.set("id", videoId);
    } else {
      // Request TikTok dan Instagram tetap menggunakan URL asli.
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
      body = { message: raw.slice(0, 500) };
    }

    if (!response.ok) {
      console.error(`${platform.name} API HTTP error:`, {
        status: response.status,
        body
      });

      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: `API ${platform.name} gagal (${response.status}).`,
        detail:
          body.message ||
          body.error ||
          body.msg ||
          "Periksa endpoint, parameter, API key, host, dan kuota RapidAPI."
      });
    }

    if (
      body?.ok === false ||
      body?.success === false ||
      (
        typeof body?.code === "number" &&
        body.code !== 0
      )
    ) {
      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message:
          body.message ||
          body.msg ||
          "API gagal memproses link."
      });
    }

    let downloadUrl = null;

    if (platform.name === "youtube") {
      const roots = audioMode
        ? [
            body?.audios,
            body?.data?.audios,
            body?.result?.audios,
            body?.data?.audio,
            body?.result?.audio
          ]
        : [
            body?.videos,
            body?.data?.videos,
            body?.result?.videos,
            body?.data?.video,
            body?.result?.video
          ];

      let mediaUrls = [];

      for (const root of roots) {
        if (root && typeof root === "object") {
          mediaUrls = collectMediaUrls(root);

          if (mediaUrls.length) break;
        }
      }

      const preferred = audioMode
        ? mediaUrls.filter((item) =>
            /audio|mp3|m4a|aac|opus/.test(item.mime)
          )
        : mediaUrls.filter((item) =>
            /video|mp4|webm/.test(item.mime)
          );

      downloadUrl = (
        preferred[0] ||
        mediaUrls[0]
      )?.url || null;

      // Fallback untuk respons yang mengembalikan satu URL langsung.
      if (!downloadUrl) {
        const directCandidates = audioMode
          ? [
              body?.audio_url,
              body?.audioUrl,
              body?.download_url,
              body?.downloadUrl,
              body?.data?.audio_url,
              body?.data?.audioUrl,
              body?.data?.download_url,
              body?.data?.downloadUrl,
              body?.result?.audio_url,
              body?.result?.download_url
            ]
          : [
              body?.download_url,
              body?.downloadUrl,
              body?.video_url,
              body?.videoUrl,
              body?.url,
              body?.data?.download_url,
              body?.data?.downloadUrl,
              body?.data?.video_url,
              body?.data?.videoUrl,
              body?.data?.url,
              body?.result?.download_url,
              body?.result?.downloadUrl,
              body?.result?.url
            ];

        downloadUrl =
          directCandidates.find(isValidHttpUrl) || null;
      }
    } else {
      const videoCandidates = [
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

      const candidates = audioMode
        ? audioCandidates
        : videoCandidates;

      downloadUrl =
        candidates.find(isValidHttpUrl) || null;
    }

    if (!downloadUrl) {
      console.error(`${platform.name} API: URL media tidak ditemukan`, {
        keys: body && typeof body === "object"
          ? Object.keys(body)
          : []
      });

      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: "URL hasil download tidak ditemukan.",
        detail:
          platform.name === "youtube"
            ? "Format respons provider belum cocok dengan parser backend. Periksa struktur respons endpoint di RapidAPI."
            : "Format respons API tidak dikenali."
      });
    }

    const title =
      body?.title ||
      body?.data?.title ||
      body?.result?.title ||
      "";

    const thumbnail =
      body?.thumbnail ||
      body?.data?.cover ||
      body?.data?.thumbnail ||
      body?.result?.thumbnail ||
      "";

    return res.status(200).json({
      ok: true,
      platform: platform.name,
      type: audioMode ? "mp3" : "video",
      download_url: downloadUrl,
      downloadUrl,
      title,
      thumbnail
    });
  } catch (error) {
    console.error("Download API error:", {
      platform: platform.name,
      name: error?.name,
      message: error?.message
    });

    return res.status(502).json({
      ok: false,
      platform: platform.name,
      message:
        error?.name === "TimeoutError"
          ? "API timeout. Server terlalu lama merespons."
          : "Request ke API gagal.",
      error_name: error?.name || "UnknownError",
      detail: error?.message || "Tidak ada detail error."
    });
  }
}
