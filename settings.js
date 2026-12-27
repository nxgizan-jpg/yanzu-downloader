/*
  SETTINGS — edit bagian ini saja untuk mengubah konfigurasi.
  Jangan taruh API KEY rahasia di file frontend karena dapat dilihat pengunjung.
  Isi key di server/.env, lalu jalankan server. URL API harus mengikuti dokumentasi REST RapidAPI,
  bukan konfigurasi MCP (mcpServers) secara langsung.
*/
window.APP_SETTINGS = {
  appName: "ByannZ Downloader",
  developer: "ByannZ",
  officialChannel: "https://whatsapp.com/channel/0029VbAX53w4NVigH0UJZt0q",
  ownerInstagram: "https://www.instagram.com/yanzftl?fqnt=MXl6d25uOWw5eG9s",
  // Server backend. Saat deploy, ganti dengan URL server milikmu.
  apiServer: "", // Kosong = gunakan domain website yang sama
  // Nama file gambar bisa diganti di folder media. Pertahankan nama ini atau ubah path di sini.
  loadingImage: "media/loading-cover.svg",
  heroImage: "media/hero-cover.svg",
  // true = minta konfirmasi follow secara manual; website tidak bisa memverifikasi follow otomatis.
  requireFollowConfirmation: true
};