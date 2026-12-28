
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
          message: "Format JSON tidak valid."
        });
      }
    }
  }

  const inputUrl = getValue(params.url);
  const type = getValue(params.type || "video").toLowerCase();
  const requestedQuality =
    getValue(params.quality || "auto").toLowerCase();

  const audioMode = ["mp3", "audio"].includes(type);

  const allowedQualities = [
    "auto", "144p", "240p", "360p",
    "480p", "720p", "1080p", "1440p", "2160p"
  ];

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

  if (!allowedQualities.includes(requestedQuality)) {
    return res.status(400).json({
      ok: false,
      message: "Kualitas tidak valid.",
      available_qualities: allowedQualities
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

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    return res.status(400).json({
      ok: false,
      message: "Protokol URL tidak didukung."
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
      return ["http:", "https:"].includes(url.protocol);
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

    return id && /^[a-zA-Z0-9_-]{11}$/.test(id)
      ? id
      : null;
  };

  const getQualityNumber = (quality) => {
    const match = String(quality || "").match(/^(\d+)p$/i);
    return match ? Number(match[1]) : 0;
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

      // Endpoint resmi dari snippet RapidAPI yang lu kirim.
      apiUrl.searchParams.set("id", videoId);
    } else {
      // Alur TikTok dan Instagram tetap dipertahankan.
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
        status: response.status
      });

      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: `API ${platform.name} gagal (${response.status}).`,
        detail:
          body?.message ||
          body?.error ||
          body?.msg ||
          "Periksa endpoint, parameter, API key, dan kuota."
      });
    }

    if (
      body?.status === "error" ||
      body?.ok === false ||
      body?.success === false ||
      (
        typeof body?.status_code === "number" &&
        body.status_code >= 400
      ) ||
      (
        typeof body?.code === "number" &&
        body.code !== 0
      )
    ) {
      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message:
          body?.message ||
          body?.msg ||
          "Provider gagal memproses link.",
        provider_status: body?.status_code || body?.code || null
      });
    }

    let downloadUrl = null;
    let selectedQuality = null;
    let availableQualities = [];

    if (platform.name === "youtube") {
      // Respons asli RapidAPI menggunakan body.results
      // dan URL stream berada pada properti item.u.
      const results = Array.isArray(body?.results)
        ? body.results
        : [];

      const streams = results
        .map((item) => ({
          url:
            item?.u ||
            item?.url ||
            item?.downloadUrl ||
            item?.download_url ||
            "",
          mime: String(
            item?.mime ||
            item?.mimeType ||
            item?.mime_type ||
            ""
          ).toLowerCase(),
          quality: String(item?.quality || ""),
          hasAudio:
            item?.has_audio === true ||
            item?.has_audio === "true"
        }))
        .filter((item) => isValidHttpUrl(item.url));

      const videoStreams = streams.filter((item) =>
        item.mime.startsWith("video/")
      );

      const audioStreams = streams.filter((item) =>
        item.mime.startsWith("audio/")
      );

      availableQualities = [
        ...new Set(
          videoStreams
            .map((item) => item.quality)
            .filter((quality) =>
              /^(\d+)p$/i.test(quality)
            )
        )
      ].sort(
        (a, b) =>
          getQualityNumber(a) - getQualityNumber(b)
      );

      if (audioMode) {
        // MP3 memerlukan stream audio dari provider.
        downloadUrl = audioStreams[0]?.url || null;
        selectedQuality = audioStreams[0]?.quality || "audio";
      } else if (videoStreams.length) {
        let candidates = videoStreams;

        if (requestedQuality !== "auto") {
          const requestedNumber =
            getQualityNumber(requestedQuality);

          const exact = videoStreams.filter(
            (item) =>
              getQualityNumber(item.quality) === requestedNumber
          );

          if (exact.length) {
            candidates = exact;
          } else {
            // Jika kualitas yang diminta tidak tersedia,
            // pilih kualitas terdekat yang lebih rendah.
            const lower = videoStreams.filter(
              (item) =>
                getQualityNumber(item.quality) > 0 &&
                getQualityNumber(item.quality) < requestedNumber
            );

            if (lower.length) {
              const nearestLower = Math.max(
                ...lower.map((item) =>
                  getQualityNumber(item.quality)
                )
              );

              candidates = lower.filter(
                (item) =>
                  getQualityNumber(item.quality) === nearestLower
              );
            } else {
              // Tidak ada kualitas lebih rendah:
              // gunakan kualitas terendah yang tersedia.
              const numbered = videoStreams.filter(
                (item) => getQualityNumber(item.quality) > 0
              );

              if (numbered.length) {
                const lowest = Math.min(
                  ...numbered.map((item) =>
                    getQualityNumber(item.quality)
                  )
                );

                candidates = numbered.filter(
                  (item) =>
                    getQualityNumber(item.quality) === lowest
                );
              }
            }
          }
        } else {
          // Auto: prioritaskan kualitas tertinggi yang tersedia.
          const numbered = videoStreams.filter(
            (item) => getQualityNumber(item.quality) > 0
          );

          if (numbered.length) {
            const highest = Math.max(
              ...numbered.map((item) =>
                getQualityNumber(item.quality)
              )
            );

            candidates = numbered.filter(
              (item) =>
                getQualityNumber(item.quality) === highest
            );
          }
        }

        // Jika ada beberapa stream dengan kualitas sama,
        // prioritaskan stream yang memiliki audio.
        const chosen =
          candidates.find((item) => item.hasAudio) ||
          candidates[0];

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

      const candidates = audioMode
        ? audioCandidates
        : videoCandidates;

      downloadUrl =
        candidates.find(isValidHttpUrl) || null;
    }

    if (!downloadUrl) {
      return res.status(502).json({
        ok: false,
        platform: platform.name,
        message: "URL media tidak ditemukan.",
        available_qualities: availableQualities,
        detail:
          platform.name === "youtube"
            ? audioMode
              ? "Provider tidak mengembalikan stream audio terpisah untuk permintaan ini."
              : "Tidak ditemukan stream video yang valid pada respons provider."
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
      quality: selectedQuality || requestedQuality,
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
      message:
        error?.name === "TimeoutError"
          ? "API timeout. Server terlalu lama merespons."
          : "Request ke API gagal.",
      error_name: error?.name || "UnknownError",
      detail: error?.message || "Tidak ada detail error."
    });
  }
}
