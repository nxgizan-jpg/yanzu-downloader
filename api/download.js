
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

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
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
      domains: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
      endpoint: process.env.YOUTUBE_ENDPOINT,
      apiHost: process.env.YOUTUBE_API_HOST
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

  // YouTube boleh menggunakan key tersendiri.
  // TikTok dan Instagram tetap menggunakan RAPIDAPI_KEY.
  const apiKey = platform.name === "youtube"
    ? str(process.env.YOUTUBE_API_KEY) || str(process.env.RAPIDAPI_KEY)
    : str(process.env.RAPIDAPI_KEY);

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

  const validUrl = (value) => {
    if (typeof value !== "string") return false;

    try {
      const u = new URL(value);
      return ["http:", "https:"].includes(u.protocol);
    } catch {
      return false;
    }
  };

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
    const value =
      body?.thumbnail ||
      body?.thumbnailUrl ||
      body?.data?.thumbnail ||
      body?.data?.cover ||
      body?.video?.thumbnail ||
      body?.result?.thumbnail;

    if (typeof value === "string" && validUrl(value)) return value;

    if (Array.isArray(value)) {
      const item = value.find((v) => validUrl(v?.url));
      return item?.url || "";
    }

    return "";
  };

  // Mengumpulkan kandidat stream dari berbagai struktur JSON.
  // URL thumbnail tidak dipakai sebagai URL download.
  const collectStreams = (body) => {
    const found = [];
    const seen = new Set();
    const visited = new Set();

    const urlKeys = [
      "url", "u", "downloadUrl", "download_url",
      "videoUrl", "video_url", "audioUrl", "audio_url",
      "playUrl", "play_url", "streamUrl", "stream_url",
      "fileUrl", "file_url", "link"
    ];

    const mimeKeys = [
      "mime", "mimeType", "mime_type", "contentType",
      "content_type", "type", "format", "container"
    ];

    const qualityKeys = [
      "quality", "resolution", "label", "qualityLabel",
      "quality_label", "height"
    ];

    function walk(value, depth = 0) {
      if (!value || typeof value !== "object" || depth > 12) return;
      if (visited.has(value)) return;
      visited.add(value);

      if (Array.isArray(value)) {
        for (const item of value) walk(item, depth + 1);
        return;
      }

      let mediaUrl = "";

      for (const key of urlKeys) {
        if (validUrl(value[key])) {
          mediaUrl = value[key];
          break;
        }
      }

      if (mediaUrl) {
        const mime = mimeKeys
          .map((k) => value[k])
          .find((v) => typeof v === "string") || "";

        const rawQuality = qualityKeys
          .map((k) => value[k])
          .find((v) => typeof v === "string" || typeof v === "number");

        const mimeText = String(mime).toLowerCase();
        const kindText = [
          value.type, value.mime, value.mimeType,
          value.mime_type, value.format
        ].filter(Boolean).join(" ").toLowerCase();

        const u = mediaUrl.toLowerCase();
        const isAudio =
          mimeText.includes("audio/") ||
          /\b(audio|audio only|mp3|m4a|opus)\b/.test(kindText);

        const isVideo =
          mimeText.includes("video/") ||
          /\b(video|mp4|webm|mkv)\b/.test(kindText);

        const looksLikeImage =
          /\.(jpg|jpeg|png|gif|webp|avif)(?:$|[?#])/.test(u);

        if (!looksLikeImage && (isAudio || isVideo)) {
          const key = `${mediaUrl}|${isAudio ? "audio" : "video"}`;

          if (!seen.has(key)) {
            seen.add(key);

            found.push({
              url: mediaUrl,
              mime: mimeText,
              kind: isAudio ? "audio" : "video",
              quality: String(rawQuality ?? ""),
              hasAudio:
                value.hasAudio === true ||
                value.has_audio === true ||
                value.hasAudio === "true" ||
                value.has_audio === "true"
            });
          }
        }
      }

      for (const [key, child] of Object.entries(value)) {
        if (!urlKeys.includes(key)) walk(child, depth + 1);
      }
    }

    walk(body);
    return found;
  };

  try {
    const apiUrl = new URL(platform.endpoint);

    if (platform.name === "youtube") {
      const id = videoId(parsed);

      if (!id) {
        return res.status(400).json({
          ok: false,
          message: "Link atau ID video YouTube tidak valid."
        });
      }

      // Parameter sesuai dokumentasi YouTube Media Downloader.
      apiUrl.searchParams.set("videoId", id);
      apiUrl.searchParams.set("urlAccess", "normal");
      apiUrl.searchParams.set("videos", "auto");
      apiUrl.searchParams.set("audios", "auto");
    } else {
      // Alur TikTok dan Instagram dipertahankan.
      apiUrl.searchParams.set("url", inputUrl);

      if (platform.name === "tiktok") {
        apiUrl.searchParams.set("hd", "1");
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);

    let response;

    try {
      response = await fetch(apiUrl.toString(), {
        method: "GET",
        headers: {
          "x-rapidapi-key": apiKey,
          "x-rapidapi-host": platform.apiHost,
          "Accept": "application/json"
        },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }

    const raw = await response.text();

    let body;

    try {
      body = JSON.parse(raw);
    } catch {
      body = { message: raw.slice(0, 300) };
    }

    if (!response.ok) {
      console.error("Provider HTTP error:", {
        platform: platform.name,
        status: response.status,
        message: body?.message || body?.error || ""
      });

      const detail = response.status === 401 || response.status === 403
        ? "API key, subscription, atau izin akses provider perlu diperiksa."
        : response.status === 429
          ? "Kuota API habis atau batas permintaan tercapai."
          : response.status >= 500
            ? "Provider sedang mengalami gangguan."
            : body?.message || body?.error || "Periksa konfigurasi endpoint.";

      return res.status(502).json({
        ok: false,
        platform: platform.name,
        provider_status: response.status,
        message: `API ${platform.name} gagal (${response.status}).`,
        detail
      });
    }

    if (
      body?.status === "error" ||
      body?.ok === false ||
      body?.success === false ||
      (typeof body?.status_code === "number" && body.status_code >= 400) ||
      (typeof body?.code === "number" && body.code !== 0)
    ) {
      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: body?.message || body?.msg || "Provider gagal memproses link."
      });
    }

    let downloadUrl = null;
    let selectedQuality = null;
    let availableQualities = [];

    if (platform.name === "youtube") {
      const streams = collectStreams(body);

      const videos = streams.filter((s) => s.kind === "video");
      const audios = streams.filter((s) => s.kind === "audio");

      availableQualities = [
        ...new Set(
          videos
            .map((s) => {
              const q = s.quality.match(/\d{3,4}p/i);
              return q ? q[0].toLowerCase() : "";
            })
            .filter(Boolean)
        )
      ].sort((a, b) => qualityNumber(a) - qualityNumber(b));

      if (audioMode) {
        const audio = audios[0];

        if (audio) {
          downloadUrl = audio.url;
          selectedQuality = audio.quality || "audio";
        }
      } else if (videos.length) {
        let candidates = videos;

        if (quality !== "auto") {
          const requested = qualityNumber(quality);

          const exact = videos.filter(
            (s) => qualityNumber(s.quality) === requested
          );

          if (exact.length) {
            candidates = exact;
          } else {
            const lower = videos.filter(
              (s) => qualityNumber(s.quality) > 0 &&
                     qualityNumber(s.quality) < requested
            );

            if (lower.length) {
              const nearest = Math.max(
                ...lower.map((s) => qualityNumber(s.quality))
              );

              candidates = lower.filter(
                (s) => qualityNumber(s.quality) === nearest
              );
            } else {
              const numbered = videos.filter(
                (s) => qualityNumber(s.quality) > 0
              );

              if (numbered.length) {
                const lowest = Math.min(
                  ...numbered.map((s) => qualityNumber(s.quality))
                );

                candidates = numbered.filter(
                  (s) => qualityNumber(s.quality) === lowest
                );
              }
            }
          }
        } else {
          const numbered = videos.filter(
            (s) => qualityNumber(s.quality) > 0
          );

          if (numbered.length) {
            const highest = Math.max(
              ...numbered.map((s) => qualityNumber(s.quality)
              )
            );

            candidates = numbered.filter(
              (s) => qualityNumber(s.quality) === highest
            );
          }
        }

        const chosen =
          candidates.find((s) => s.hasAudio) || candidates[0];

        downloadUrl = chosen?.url || null;
        selectedQuality = chosen?.quality || quality;
      }
    } else {
      // Kandidat respons untuk TikTok dan Instagram.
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
      selectedQuality = quality;
    }

    if (!downloadUrl) {
      console.error("Media URL not found:", {
        platform: platform.name,
        topLevelKeys: Object.keys(body || {}),
        streamCount: platform.name === "youtube"
          ? collectStreams(body).length
          : undefined
      });

      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: "URL media tidak ditemukan.",
        available_qualities: availableQualities,
        detail: platform.name === "youtube"
          ? "Respons provider tidak berisi stream yang dikenali. Periksa struktur JSON asli di log server."
          : "Format respons provider tidak dikenali."
      });
    }

    return res.status(200).json({
      ok: true,
      platform: platform.name,
      type: audioMode ? "mp3" : "video",
      quality: selectedQuality || quality,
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

    const isTimeout =
      error?.name === "TimeoutError" ||
      error?.name === "AbortError";

    return res.status(502).json({
      ok: false,
      platform: platform.name,
      message: isTimeout
        ? "API timeout. Server terlalu lama merespons."
        : "Request ke API gagal.",
      error_name: error?.name || "UnknownError",
      detail: isTimeout
        ? "Provider tidak merespons dalam 25 detik."
        : error?.message || "Tidak ada detail error."
    });
  }
}
