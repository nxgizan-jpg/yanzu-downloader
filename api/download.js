
export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (!["GET", "POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({
      ok: false,
      message: "Method tidak didukung."
    });
  }

  const str = (v) => typeof v === "string" ? v.trim() : "";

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
          message: "Format JSON tidak valid."
        });
      }
    }
  }

  const inputUrl = str(params.url);
  const type = str(params.type || params.format || "video").toLowerCase();
  const quality = str(params.quality || "auto").toLowerCase();
  const audioMode = ["mp3", "audio"].includes(type);

  const qualities = [
    "auto", "144p", "240p", "360p", "480p",
    "720p", "1080p", "1440p", "2160p"
  ];

  if (!inputUrl) {
    return res.status(400).json({
      ok: false,
      message: "Masukkan link video terlebih dahulu."
    });
  }

  if (!["video", "mp4", "mp3", "audio"].includes(type)) {
    return res.status(400).json({
      ok: false,
      message: "Tipe harus video, mp4, atau mp3."
    });
  }

  if (!qualities.includes(quality)) {
    return res.status(400).json({
      ok: false,
      message: "Kualitas tidak valid.",
      available_qualities: qualities
    });
  }

  let parsed;

  try {
    parsed = new URL(inputUrl);
  } catch {
    return res.status(400).json({
      ok: false,
      message: "Link tidak valid."
    });
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    return res.status(400).json({
      ok: false,
      message: "Protokol URL tidak didukung."
    });
  }

  const host = parsed.hostname.toLowerCase();
  const isDomain = (h, d) => h === d || h.endsWith("." + d);

  const platforms = [
    {
      name: "tiktok",
      domains: ["tiktok.com", "tiktokv.com", "musical.ly"],
      endpoint: process.env.TIKTOK_ENDPOINT,
      apiHost: process.env.TIKTOK_API_HOST,
      apiKey: process.env.RAPIDAPI_KEY
    },
    {
      name: "instagram",
      domains: ["instagram.com", "instagr.am"],
      endpoint: process.env.INSTAGRAM_ENDPOINT,
      apiHost: process.env.INSTAGRAM_API_HOST,
      apiKey: process.env.RAPIDAPI_KEY
    },
    {
      name: "youtube",
      domains: [
        "youtube.com",
        "youtu.be",
        "youtube-nocookie.com"
      ],
      endpoint: process.env.YOUTUBE_ENDPOINT ||
        "https://instagram-downloader-download-instagram-videos-stories1.p.rapidapi.com/youtube/download",
      apiHost: process.env.YOUTUBE_API_HOST ||
        "instagram-downloader-download-instagram-videos-stories1.p.rapidapi.com",
      apiKey: process.env.YOUTUBE_API_KEY || process.env.RAPIDAPI_KEY
    }
  ];

  const platform = platforms.find((p) =>
    p.domains.some((d) => isDomain(host, d))
  );

  if (!platform) {
    return res.status(400).json({
      ok: false,
      message: "Link hanya mendukung TikTok, Instagram, dan YouTube."
    });
  }

  const apiKey = str(platform.apiKey);
  const missing = [];

  if (!apiKey) {
    missing.push(
      platform.name === "youtube"
        ? "YOUTUBE_API_KEY atau RAPIDAPI_KEY"
        : "RAPIDAPI_KEY"
    );
  }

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

  const videoId = (url) => {
    const h = url.hostname.toLowerCase();
    let id = null;

    if (isDomain(h, "youtu.be")) {
      id = url.pathname.split("/").filter(Boolean)[0];
    } else {
      id = url.searchParams.get("v");

      if (!id) {
        const parts = url.pathname.split("/").filter(Boolean);

        if (["shorts", "embed", "live"].includes(parts[0])) {
          id = parts[1];
        }
      }
    }

    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  };

  const validUrl = (value) => {
    if (typeof value !== "string") return false;

    try {
      const u = new URL(value);
      return ["http:", "https:"].includes(u.protocol);
    } catch {
      return false;
    }
  };

  const qualityNumber = (value) => {
    const match = String(value || "").match(/(\d{3,4})p/i);
    return match ? Number(match[1]) : 0;
  };

  const getTitle = (body) =>
    body?.title ||
    body?.data?.title ||
    body?.video?.title ||
    body?.result?.title ||
    "";

  const getThumbnail = (body) => {
    const candidates = [
      body?.thumbnail,
      body?.thumbnail_url,
      body?.thumbnailUrl,
      body?.data?.thumbnail,
      body?.data?.cover,
      body?.result?.thumbnail
    ];

    return candidates.find(validUrl) || "";
  };

  // Mencari URL media dari beberapa bentuk respons JSON.
  const collectMedia = (body) => {
    const results = [];
    const visited = new Set();
    const seen = new Set();

    const urlKeys = [
      "download_url", "downloadUrl", "download",
      "video_url", "videoUrl", "video",
      "audio_url", "audioUrl", "audio",
      "play_url", "playUrl", "play",
      "url", "link"
    ];

    function walk(value, depth = 0) {
      if (!value || typeof value !== "object" || depth > 10) return;
      if (visited.has(value)) return;
      visited.add(value);

      if (Array.isArray(value)) {
        for (const item of value) walk(item, depth + 1);
        return;
      }

      const mime = String(
        value.mime_type ||
        value.mimeType ||
        value.mime ||
        value.content_type ||
        value.contentType ||
        ""
      ).toLowerCase();

      const kind = String(
        value.type || value.format || value.kind || ""
      ).toLowerCase();

      const qualityValue = String(
        value.quality ||
        value.qualityLabel ||
        value.quality_label ||
        value.resolution ||
        (typeof value.height === "number" ? `${value.height}p` : "")
      );

      for (const key of urlKeys) {
        const candidate = value[key];

        if (!validUrl(candidate)) continue;

        const lower = candidate.toLowerCase();

        if (/\.(jpg|jpeg|png|gif|webp|avif)(?:$|[?#])/.test(lower)) {
          continue;
        }

        const audio =
          mime.startsWith("audio/") ||
          /\b(audio|mp3|m4a|opus)\b/.test(kind) ||
          /audio/i.test(key);

        const video =
          mime.startsWith("video/") ||
          /\b(video|mp4|webm)\b/.test(kind) ||
          /video/i.test(key);

        const category = audio && !video
          ? "audio"
          : video
            ? "video"
            : "unknown";

        const identity = `${candidate}|${category}`;

        if (!seen.has(identity)) {
          seen.add(identity);
          results.push({
            url: candidate,
            kind: category,
            quality: qualityValue,
            hasAudio:
              value.has_audio === true ||
              value.hasAudio === true ||
              value.has_audio === "true" ||
              value.hasAudio === "true"
          });
        }
      }

      for (const [key, child] of Object.entries(value)) {
        if (!urlKeys.includes(key)) walk(child, depth + 1);
      }
    }

    walk(body);
    return results;
  };

  try {
    let response;

    if (platform.name === "youtube") {
      const id = videoId(parsed);

      if (!id) {
        return res.status(400).json({
          ok: false,
          message: "Link atau ID video YouTube tidak valid."
        });
      }

      // API YouTube baru: POST JSON.
      const format = audioMode
        ? "mp3"
        : quality === "auto"
          ? "1080p"
          : quality;

      response = await fetch(platform.endpoint, {
        method: "POST",
        headers: {
          "x-rapidapi-key": apiKey,
          "x-rapidapi-host": platform.apiHost,
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          url: inputUrl,
          format
        }),
        signal: AbortSignal.timeout(25000)
      });
    } else {
      // Request TikTok dan Instagram tetap menggunakan alur lama.
      const apiUrl = new URL(platform.endpoint);
      apiUrl.searchParams.set("url", inputUrl);

      if (platform.name === "tiktok") {
        apiUrl.searchParams.set("hd", "1");
      }

      response = await fetch(apiUrl.toString(), {
        method: "GET",
        headers: {
          "x-rapidapi-key": apiKey,
          "x-rapidapi-host": platform.apiHost,
          "Accept": "application/json"
        },
        signal: AbortSignal.timeout(25000)
      });
    }

    const raw = await response.text();

    let body;

    try {
      body = JSON.parse(raw);
    } catch {
      body = { message: raw.slice(0, 500) };
    }

    if (!response.ok) {
      console.error("Provider HTTP error:", {
        platform: platform.name,
        status: response.status,
        detail: body?.message || body?.error || ""
      });

      return res.status(502).json({
        ok: false,
        platform: platform.name,
        provider_status: response.status,
        message: `API ${platform.name} gagal (${response.status}).`,
        detail: response.status === 401 || response.status === 403
          ? "Periksa API key dan status subscription RapidAPI."
          : response.status === 429
            ? "Kuota atau batas request API tercapai."
            : body?.message || body?.error || "Provider gagal memproses permintaan."
      });
    }

    if (
      body?.ok === false ||
      body?.success === false ||
      body?.status === "error" ||
      (typeof body?.status_code === "number" && body.status_code >= 400)
    ) {
      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: body?.message || body?.msg || "Provider gagal memproses link."
      });
    }

    let downloadUrl = null;
    let selectedQuality = quality;
    let availableQualities = [];

    if (platform.name === "youtube") {
      const media = collectMedia(body);

      const videos = media.filter((item) => item.kind === "video");
      const audios = media.filter((item) => item.kind === "audio");

      availableQualities = [
        ...new Set(
          videos
            .map((item) => {
              const match = item.quality.match(/\d{3,4}p/i);
              return match ? match[0].toLowerCase() : "";
            })
            .filter(Boolean)
        )
      ].sort((a, b) => qualityNumber(a) - qualityNumber(b));

      if (audioMode) {
        const audio = audios[0];

        if (audio) {
          downloadUrl = audio.url;
          selectedQuality = audio.quality || "mp3";
        }
      } else if (videos.length) {
        let candidates = videos;

        if (quality !== "auto") {
          const requested = qualityNumber(quality);

          const exact = videos.filter(
            (item) => qualityNumber(item.quality) === requested
          );

          if (exact.length) {
            candidates = exact;
          } else {
            const lower = videos.filter(
              (item) => qualityNumber(item.quality) > 0 &&
                qualityNumber(item.quality) < requested
            );

            if (lower.length) {
              const nearest = Math.max(
                ...lower.map((item) => qualityNumber(item.quality))
              );

              candidates = lower.filter(
                (item) => qualityNumber(item.quality) === nearest
              );
            }
          }
        } else {
          const numbered = videos.filter(
            (item) => qualityNumber(item.quality) > 0
          );

          if (numbered.length) {
            const highest = Math.max(
              ...numbered.map((item) => qualityNumber(item.quality))
            );

            candidates = numbered.filter(
              (item) => qualityNumber(item.quality) === highest
            );
          }
        }

        const chosen =
          candidates.find((item) => item.hasAudio) || candidates[0];

        downloadUrl = chosen?.url || null;
        selectedQuality = chosen?.quality || quality;
      }

      // Fallback untuk API yang mengembalikan satu URL langsung.
      if (!downloadUrl) {
        const directCandidates = [
          body?.download_url,
          body?.downloadUrl,
          body?.url,
          body?.data?.download_url,
          body?.data?.downloadUrl,
          body?.data?.url,
          body?.result?.download_url,
          body?.result?.downloadUrl,
          body?.result?.url
        ];

        downloadUrl = directCandidates.find(validUrl) || null;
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

      const candidates = audioMode ? audioCandidates : videoCandidates;
      downloadUrl = candidates.find(validUrl) || null;
    }

    if (!downloadUrl) {
      console.error("Media URL not found:", {
        platform: platform.name,
        keys: Object.keys(body || {}),
        mediaCount: platform.name === "youtube"
          ? collectMedia(body).length
          : undefined
      });

      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: "URL media tidak ditemukan.",
        available_qualities: availableQualities,
        detail: "Provider merespons, tetapi format URL media belum dikenali. Periksa Response Body API di RapidAPI."
      });
    }

    return res.status(200).json({
      ok: true,
      platform: platform.name,
      type: audioMode ? "mp3" : "video",
      quality: selectedQuality,
      available_qualities: availableQualities,
      download_url: downloadUrl,
      downloadUrl,
      title: getTitle(body),
      thumbnail: getThumbnail(body)
    });
  } catch (error) {
    console.error("Download API error:", {
      platform: platform.name,
      name: error?.name,
      message: error?.message
    });

    const timedOut =
      error?.name === "TimeoutError" ||
      error?.name === "AbortError";

    return res.status(502).json({
      ok: false,
      platform: platform.name,
      message: timedOut
        ? "API timeout. Server terlalu lama merespons."
        : "Request ke API gagal.",
      error_name: error?.name || "UnknownError",
      detail: timedOut
        ? "Provider tidak merespons dalam 25 detik."
        : error?.message || "Tidak ada detail error."
    });
  }
}
