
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

  if (!["https:", "http:"].includes(parsed.protocol)) {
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
      domains: [
        "youtube.com",
        "youtu.be",
        "youtube-nocookie.com"
      ],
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

  const validUrl = (value) => {
    if (typeof value !== "string") return false;

    try {
      return ["http:", "https:"].includes(new URL(value).protocol);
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
    const match = String(value || "").match(/^(\d+)p$/i);
    return match ? Number(match[1]) : 0;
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

      // Sesuai format endpoint yang menggunakan parameter id.
      apiUrl.searchParams.set("id", id);
    } else {
      // Mempertahankan alur TikTok dan Instagram.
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
      console.error("Provider HTTP error:", {
        platform: platform.name,
        status: response.status
      });

      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: `API ${platform.name} gagal (${response.status}).`,
        detail: body?.message || body?.error || "Periksa endpoint, API key, dan kuota."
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
      const results = Array.isArray(body?.results) ? body.results : [];

      const streams = results.map((item) => ({
        url: item?.u || item?.url || item?.downloadUrl || item?.download_url || "",
        mime: String(
          item?.mime || item?.mimeType || item?.mime_type || ""
        ).toLowerCase(),
        quality: String(item?.quality || ""),
        hasAudio:
          item?.has_audio === true ||
          item?.has_audio === "true"
      })).filter((item) => validUrl(item.url));

      const videos = streams.filter((s) => s.mime.startsWith("video/"));
      const audios = streams.filter((s) => s.mime.startsWith("audio/"));

      availableQualities = [
        ...new Set(
          videos
            .map((s) => s.quality)
            .filter((q) => /^\d+p$/i.test(q))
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
              ...numbered.map((s) => qualityNumber(s.quality))
            );

            candidates = numbered.filter(
              (s) => qualityNumber(s.quality) === highest
            );
          }
        }

        const chosen =
          candidates.find((s) => s.hasAudio) || candidates[0];

        downloadUrl = chosen?.url || null;
        selectedQuality = chosen?.quality || null;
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
      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: "URL media tidak ditemukan.",
        available_qualities: availableQualities,
        detail: platform.name === "youtube"
          ? "Struktur respons provider berbeda atau stream yang diminta tidak tersedia. Periksa respons asli API."
          : "Format respons provider tidak dikenali."
      });
    }

    const title =
      body?.title ||
      body?.data?.title ||
      body?.result?.title ||
      "";

    const thumbnail =
      body?.thumbnail ||
      body?.thumbnaill ||
      body?.data?.cover ||
      body?.data?.thumbnail ||
      body?.result?.thumbnail ||
      "";

    return res.status(200).json({
      ok: true,
      platform: platform.name,
      type: audioMode ? "mp3" : "video",
      quality: selectedQuality || quality,
      available_qualities: availableQualities,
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
      message: error?.name === "TimeoutError"
        ? "API timeout. Server terlalu lama merespons."
        : "Request ke API gagal.",
      error_name: error?.name || "UnknownError",
      detail: error?.message || "Tidak ada detail error."
    });
  }
}
