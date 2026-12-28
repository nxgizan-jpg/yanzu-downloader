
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

  if (!apiKey || !platform.endpoint || !platform.apiHost) {
    return res.status(500).json({
      ok: false,
      message: `Konfigurasi API ${platform.name} belum lengkap.`,
      missing: [
        !apiKey ? "RAPIDAPI_KEY" : null,
        !platform.endpoint ? `${platform.name.toUpperCase()}_ENDPOINT` : null,
        !platform.apiHost ? `${platform.name.toUpperCase()}_API_HOST` : null
      ].filter(Boolean)
    });
  }

  const isValidHttpUrl = (value) => {
    if (typeof value !== "string") return false;

    try {
      const u = new URL(value);
      return u.protocol === "https:" || u.protocol === "http:";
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

  // Mengumpulkan URL media dari objek respons.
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

    for (const key of ["url", "downloadUrl", "download_url"]) {
      if (isValidHttpUrl(node[key])) {
        output.push({
          url: node[key],
          mime: String(
            node.mimeType || node.mime || node.type || node.format || ""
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

      apiUrl.searchParams.set("videoId", videoId);
      apiUrl.searchParams.set("urlAccess", "normal");
      apiUrl.searchParams.set("videos", "auto");
      apiUrl.searchParams.set("audios", "auto");
    } else {
      // Alur request TikTok dan Instagram dipertahankan.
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
      console.error(`${platform.name} API HTTP error:`, response.status);

      return res.status(502).json({
        ok: false,
        message: `API ${platform.name} gagal (${response.status}).`,
        detail: body.message || body.error ||
          "Periksa API key, host, endpoint, dan kuota RapidAPI."
      });
    }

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

    let downloadUrl = null;

    if (platform.name === "youtube") {
      const audioMode = type === "mp3" || type === "audio";

      const roots = audioMode
        ? [body?.audios, body?.data?.audios, body?.result?.audios]
        : [body?.videos, body?.data?.videos, body?.result?.videos];

      let mediaUrls = [];

      for (const root of roots) {
        if (root && typeof root === "object") {
          mediaUrls = collectMediaUrls(root);
          if (mediaUrls.length) break;
        }
      }

      const preferred = audioMode
        ? mediaUrls.filter((item) =>
            item.mime.includes("audio") || item.mime.includes("mp3")
          )
        : mediaUrls.filter((item) =>
            item.mime.includes("video") || item.mime.includes("mp4")
          );

      downloadUrl = (preferred[0] || mediaUrls[0])?.url || null;
    } else {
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
          ? "Provider tidak mengembalikan URL media dalam format yang dikenali. Periksa respons API di RapidAPI."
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
      type: type === "audio" ? "mp3" : type,
      download_url: downloadUrl,
      downloadUrl,
      title,
      thumbnail
    });
  } catch (error) {
    console.error("Download API error:", {
      platform: platform.name,
      name: error?.name,
      message: error?.message,
      cause: error?.cause?.message
    });

    return res.status(502).json({
      ok: false,
      message: error?.name === "TimeoutError"
        ? "API timeout. Server terlalu lama merespons."
        : "Request ke API gagal.",
      error_name: error?.name || "UnknownError",
      detail: error?.message || "Tidak ada detail error."
    });
  }
}
