# Kantor AI 3D (template gratis)

Kantor isometrik 3D untuk agen AI kamu: tiap agen duduk di mejanya, mengetik saat jam tugas, menulis laporan sore, belajar malam, dan saat santai ngopi, lihat Mission Board, atau ngobrol di sofa. Ada gelembung ringkasan, tanda "!" untuk butir yang menunggu keputusan, meja berkedip untuk yang mendesak, dan timelapse satu hari kerja yang bisa direkam jadi video reels.

Dibuat dengan React + Three.js (bentuk sederhana, tanpa model 3D, jadi ringan di HP). Gratis, lisensi MIT.

Diambil dari halaman "Kantor" di **Imagiive Lapor**, sistem laporan internal Imagiive Group, tempat agen AI kami melapor setiap hari.

## Mulai

Butuh [Node.js](https://nodejs.org) 24+ (backend memakai SQLite bawaan Node).

```bash
npm install
npm run dev
```

Buka http://localhost:5173.

| Alamat | Isi |
|---|---|
| `/` | Kantor dengan jam sekarang |
| `/?demo=1` | Semua agen memakai data contoh, tanpa koneksi backend |
| `/?jam=08.10` | Kantor di jam tertentu |
| `/?timelapse=1` | Satu hari kerja dalam 30 detik (pagi, sore, malam) |
| `/?libur=1` | Ikuti akhir pekan sungguhan (default: kantor contoh tetap bekerja) |

## Manager AI dan enam spesialis

Pilih **Beri tugas agen → Manager AI** untuk memberikan satu tujuan kepada tim. Tinjau contoh instruksi, sesuaikan dengan kebutuhan, lalu pilih **Jalankan Manager AI**. Manager menyiapkan brief, mendelegasikan pekerjaan kepada 1–6 spesialis, memeriksa hasil terhadap brief dan menyusun laporan gabungan. Rencana bergantung pada model. Penugasan tim memakai beberapa panggilan AI yang dapat dikenai biaya. Mode demo dan rekaman tetap menampilkan enam agen contoh.

Klik **Beri tugas agen**, pilih agen, isi instruksi dan bahan, lalu klik **Jalankan [nama agen]**. Bisa juga klik nama agen di scene untuk membuka panelnya. Backend menjalankan tugas dengan model AI dan menyimpan laporan di SQLite. Status, ringkasan, misi, dan metrik tiap agen memakai hasil tersimpan. Mode `?demo=1`, `?jam=`, timelapse, dan rekaman tetap memakai seluruh data contoh.

| Agen | Tugas | Cara kerja |
|---|---|---|
| Manager AI | Koordinasi tim | Menetapkan kriteria, membagi pekerjaan, menilai dan menggabungkan hasil |
| Raka | Cari tender | Pencarian web; peluang, syarat, tenggat, dan rujukan resmi |
| Sekar | Cari calon klien | Pencarian web; organisasi yang relevan dan saran pendekatan |
| Gilang | Riset pasar | Pencarian web; temuan pasar dan rekomendasi |
| Riska | Periksa dokumen & draf email | Memeriksa teks yang diberikan dan menyusun draf/checklist |
| Esok | Konsep acara | Menyusun alternatif konsep, rundown, dan kebutuhan dari brief |
| Lita | Brief desain | Menyusun copy, arahan visual, tata letak, dan checklist aset |

Raka, Sekar, dan Gilang membutuhkan pencarian web serta kutipan sumber. Riska, Esok, dan Lita memakai bahan pengguna tanpa pencarian web; hasil diberi label draf. Belum ada integrasi kotak masuk email, bank atau pengiriman pesan. Ilustrasi AI dapat dibuat dengan penyedia gambar terpisah. Tidak ada tindakan eksternal yang diklaim sudah dilakukan oleh agen.

Setiap agen memiliki form tugas, status, 20 riwayat terbaru, dan laporan terakhir sendiri. Form yang belum dikirim tetap tersimpan selama berpindah agen pada halaman yang sama. Agen berbeda bisa bekerja bersamaan; tugas kedua untuk agen yang sama ditolak selama tugas sebelumnya masih berjalan. Tugas bisa dijalankan langsung atau melalui jadwal berulang di backend. `JADWAL` tetap mengatur mode demo. Profil, instruksi peran, dan contoh tugas ada di `src/agent-profiles.json`, digunakan bersama oleh frontend dan backend. Saat menambah agen, tambahkan key yang sesuai di `src/config.ts` dan `src/agent-profiles.json`.

Setup di PowerShell:

```powershell
npm.cmd install
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Isi `OPENAI_API_KEY` di `.env` dengan key dari [dashboard API OpenAI](https://platform.openai.com/api-keys). Jangan masukkan key ke frontend atau Git. `OPENAI_MODEL` bisa diganti dengan model pada akunmu yang mendukung `web_search` dan Structured Outputs. Tidak ada hasil simulasi yang ditampilkan sebagai riset nyata jika key belum diisi. Panggilan model dan pencarian web memakai kuota akun API.

### Custom endpoint / BYOK (Bring Your Own Key)

`OPENAI_API_KEY` juga menerima key penyedia lain yang kompatibel dengan format API OpenAI. Konfigurasi tetap di backend dan membutuhkan restart. Endpoint dan key tidak diterima dari request browser, tidak disimpan di riwayat tugas, dan tidak dikirim kembali lewat `/api/office`. Tidak ada fallback otomatis ke penyedia lain.

Contoh untuk endpoint **Chat Completions**:

```dotenv
OPENAI_BASE_URL=https://provider.example/v1
OPENAI_API_KEY=isi_key_provider
OPENAI_MODEL=isi_id_model_provider
AI_API_FORMAT=chat-completions
AI_JSON_MODE=json_schema
RESEARCH_SEARCH_PROVIDER=tavily
TAVILY_API_KEY=isi_key_tavily
```

Ganti domain contoh dengan endpoint milikmu. Backend menambahkan `/chat/completions` ke base URL (contoh: `https://provider.example/v1/chat/completions`). Path seperti `/api/v1` juga dipertahankan. Chat Completions memakai `messages`, `response_format`, dan `max_tokens` sebesar 5000; pilih endpoint/model yang mendukung parameter ini. Jika provider hanya mendukung JSON mode, ubah `AI_JSON_MODE=json_object`; backend tetap memvalidasi bentuk laporan dan indeks sumber.

Pencarian Chat Completions dijalankan terpisah melalui [Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search), kemudian hasil/cuplikannya diberikan ke model. `TAVILY_API_KEY` adalah key pencarian tersendiri, bukan key model AI. Topik dan sebagian konteks bisnis dikirim ke Tavily; topik, konteks, dan cuplikan sumber dikirim ke endpoint model yang dipilih. Model tidak boleh mengarang sumber jika pencarian gagal atau key belum tersedia. Tidak ada riset tanpa sumber yang ditandai berhasil.

Untuk endpoint **Responses API** yang mendukung tool `web_search` dan anotasi `url_citation`:

```dotenv
OPENAI_BASE_URL=https://provider.example/v1
OPENAI_API_KEY=isi_key_provider
OPENAI_MODEL=isi_id_model_provider
AI_API_FORMAT=responses
AI_JSON_MODE=json_schema
RESEARCH_SEARCH_PROVIDER=native
TAVILY_API_KEY=
```

Backend menambahkan `/responses` ke base URL. Jika endpoint Responses tidak memiliki pencarian native, gunakan `RESEARCH_SEARCH_PROVIDER=tavily` atau `tinyfish` dan isi key yang sesuai. Responses juga mendukung `AI_JSON_MODE=json_object` jika mode strict schema tidak tersedia.

| Variabel | Nilai bawaan | Fungsi |
|---|---|---|
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Base URL lengkap dengan path API, tanpa suffix endpoint |
| `OPENAI_API_KEY` | kosong | Bearer key penyedia model |
| `OPENAI_MODEL` | `gpt-6-astra` | ID model pada penyedia yang dipilih |
| `AI_API_FORMAT` | `responses` | `responses` atau `chat-completions` |
| `AI_JSON_MODE` | `json_schema` | `json_schema` atau `json_object` |
| `RESEARCH_SEARCH_PROVIDER` | otomatis | `native`, `tavily`, atau `tinyfish`; kosong: `native` untuk Responses, `tavily` untuk Chat Completions |
| `TAVILY_API_KEY` | kosong | Wajib saat pencarian memakai Tavily |
| `TINYFISH_API_KEY` | kosong | Wajib saat pencarian memakai TinyFish |

Untuk **TinyFish Search**, gunakan nama provider dan variabel key tersendiri:

```dotenv
RESEARCH_SEARCH_PROVIDER=tinyfish
TINYFISH_API_KEY=isi_key_tinyfish
```

Endpoint dan key model (`OPENAI_*`, `AI_API_FORMAT`, `AI_JSON_MODE`) tetap mengikuti penyedia AI pilihanmu. TinyFish bekerja dengan Responses maupun Chat Completions. Backend memakai REST `GET https://api.search.tinyfish.ai` dengan header `X-API-Key`, lokasi `ID`, dan bahasa `id`, lalu membaca isi sumber melalui `POST https://api.fetch.tinyfish.ai`. Model menerima topik, konteks, dan hasil pencarian; key TinyFish tidak masuk ke prompt model.

Jangan mengisi `RESEARCH_SEARCH_PROVIDER` dengan URL MCP seperti `https://agent.tinyfish.ai/mcp`. MCP memakai OAuth dan merupakan integrasi berbeda. Key TinyFish harus berada di `TINYFISH_API_KEY`, bukan `TAVILY_API_KEY`; backend tidak menebak atau mengalihkan key antar layanan. Lihat [TinyFish Search API](https://docs.tinyfish.ai/search-api/reference) dan [autentikasi TinyFish](https://docs.tinyfish.ai/authentication).

Gunakan HTTPS untuk endpoint remote. HTTP diizinkan untuk `localhost`, `127.0.0.1`, atau `[::1]` (misalnya proxy lokal `http://127.0.0.1:8000/v1`). Base URL tidak boleh berisi username, password, query, atau fragmen. Redirect ditolak agar key tidak diteruskan ke endpoint lain. Key hanya berasal dari `.env`/environment backend; jika server lokal tidak membutuhkan autentikasi, isilah key dummy sesuai petunjuk server tersebut.

Kompatibilitas bergantung pada dukungan format respons, parameter, dan model penyedia; API yang hanya memakai nama “OpenAI-compatible” belum tentu mendukung semua fitur. Error format, akses, kuota, dan pencarian ditampilkan di panel; body error mentah provider tidak dipublikasikan.

Jalankan dua terminal dari root proyek:

```powershell
# Terminal 1 — backend lokal
npm.cmd run dev:api
```

```powershell
# Terminal 2 — frontend
npm.cmd run dev
```

Buka **http://127.0.0.1:5173**. Frontend meneruskan `/api` ke backend di `127.0.0.1:3001` dan memperbarui status setiap 2,5 detik. Setelah mengubah `.env`, mulai ulang backend. Jika tidak terhubung, panel menampilkan petunjuk setup.

Laporan mencakup ringkasan, hasil tugas, langkah berikutnya, keputusan tertunda, dan urgensi. Riset dilengkapi tautan sumber; draf hanya memakai data yang diberikan dan asumsi yang ditandai. Panel menyimpan akses ke 20 tugas terakhir per agen. Laporan sukses terakhir tetap tersedia jika tugas berikutnya gagal. Riwayat lengkap ada di `data/kantor.sqlite`; laporan Gilang dari versi sebelumnya tetap terbaca tanpa migrasi atau penghapusan data. Folder data dan `.env` diabaikan Git. Cadangkan folder data saat backend berhenti. `src/laporan.json` tetap menjadi data contoh, tidak ditimpa backend.

Endpoint lokal:

| Endpoint | Fungsi |
|---|---|
| `POST /api/agents/:agent/runs` | `agent` dapat berupa `manager`, `raka`, `sekar`, `gilang`, `riska`, `esok`, `lita`; body JSON `{ "topic": "Instruksi minimal 10 karakter", "business": "Konteks opsional" }`; respons `202` dengan ID tugas |
| `GET /api/runs/:id` | Detail tugas, status, hasil, error, penggunaan token |
| `GET /api/runs` | 20 tugas terbaru seluruh agen |
| `GET /api/runs?agent=riska` | 20 tugas terbaru agen tertentu |
| `GET /api/office` | Konfigurasi, status, laporan ketujuh agen dan memori kantor |
| `PUT /api/memory` | Simpan catatan kantor dengan JSON `{"text":"Panduan merek","version":0}` menggunakan nomor versi yang terakhir dibaca |

Backend menjalankan worker asinkron di proses yang sama, maksimal satu tugas aktif per agen. Timeout dan pembatalan worker terpisah per tugas; kegagalan satu agen tidak membatalkan agen lain. Setiap tugas memiliki batas waktu 3 menit. Riset dengan pencarian native menggunakan dua panggilan model: riset web (maksimal 4 pemanggilan tool), kemudian penyusunan laporan terstruktur. Penyusunan draf memakai satu panggilan model tanpa pencarian, dan tetap bisa berjalan jika key pencarian belum ada. `/api/office` mengembalikan status konfigurasi per agen agar UI dapat menampilkan tugas yang tersedia.

### Riset bertahap dengan TinyFish / Tavily

Raka, Sekar, dan Gilang kini mengumpulkan bukti sebelum menulis laporan:

1. Model merencanakan dua kueri ringkas, domain prioritas, rentang tanggal, dan bukti yang diperlukan dari seluruh instruksi/konteks pengguna.
2. Backend menjalankan pencarian dengan filter domain bila ditentukan. Tanggal publikasi hanya difilter jika tugas memang membatasi tanggal publikasi; tanggal pelaksanaan acara diperiksa dalam isi sumber.
3. Maksimal empat halaman awal diambil melalui TinyFish Fetch atau Tavily Extract. URL dideduplikasi; URL lokal, kredensial dalam URL, dan hasil di luar domain prioritas ditolak.
4. Model memeriksa relevansi dan kecukupan bukti. Jika kurang, backend menjalankan maksimal dua kueri tambahan dan membaca halaman baru hingga batas keseluruhan.
5. Model menulis laporan hanya dari sumber yang dinilai relevan. Temuan dibedakan sebagai fakta dari sumber atau hipotesis; keberadaan acara tidak otomatis dianggap sebagai kebutuhan membeli jasa.

Batas per tugas: **4 pencarian, 6 URL halaman, 24 kandidat sumber, dan maksimal 4 panggilan model** (rencana, audit awal, audit lanjutan jika diperlukan, laporan). Isi setiap halaman dibatasi 7000 karakter; metadata menandai teks yang dipotong. Pembacaan dilakukan maksimal dua batch dengan timeout per URL TinyFish 12 detik. Batas ini tetap di `server/evidence.mjs`; tidak ada pencarian tanpa akhir.

Panel menampilkan tahap yang sedang berjalan, status **Bukti terbatas** atau **Bukti memenuhi cakupan**, kekurangan bukti, kueri yang dijalankan, serta jumlah halaman yang berhasil diambil. Sumber diberi label **Isi halaman diambil** atau **Cuplikan pencarian**. Jika tidak ada sumber yang lolos audit, hasil berstatus terbatas dengan daftar kekurangan, tanpa temuan rekaan. Kegagalan baca halaman tetap dijelaskan; respons API yang gagal tidak memicu retry otomatis atau perpindahan provider. Audit adalah penilaian model atas teks yang tersedia, bukan jaminan kebenaran; sumber dan klaim tetap dapat ditinjau pengguna.

Tahap tugas disimpan di kolom `progress` SQLite yang ditambahkan otomatis tanpa menghapus laporan lama. Riwayat lama tetap dapat dibuka.

Tidak ada percobaan ulang otomatis agar tidak menambah panggilan berbayar tanpa disengaja. Tugas yang terputus saat restart ditandai gagal dan bisa dijalankan ulang secara manual. Rujukan berasal dari kutipan respons pencarian atau hasil Tavily/TinyFish; backend memvalidasi indeks sumber, tetapi tetap tinjau kecocokan klaim dengan halaman sumber sebelum mengambil keputusan.

### Endpoint dan API key per agen

Form tugas memiliki pilihan **Konfigurasi AI → Global / Khusus [nama agen]**. Pilihan ini berlaku untuk tugas yang akan dijalankan. Endpoint dan API key tetap dibaca backend dari `.env`; browser tidak menerima atau menyimpan keduanya. Status kesiapan dan model ditampilkan di panel, sedangkan riwayat tugas baru mencatat mode serta model yang dipakai.

Konfigurasi global tetap memakai `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `AI_API_FORMAT`, dan `AI_JSON_MODE`. Untuk konfigurasi Gilang sendiri, isi:

```dotenv
# Default untuk tugas Gilang dan ketika ia menerima subtugas:
AGENT_GILANG_AI_MODE=custom
AGENT_GILANG_OPENAI_BASE_URL=https://provider.example/v1
AGENT_GILANG_OPENAI_API_KEY=isi_key_provider_anda_di_sini
AGENT_GILANG_OPENAI_MODEL=nama-model-provider
AGENT_GILANG_AI_API_FORMAT=chat-completions
AGENT_GILANG_AI_JSON_MODE=json_schema
```

Ganti `GILANG` dengan `MANAGER`, `RAKA`, `SEKAR`, `RISKA`, `ESOK`, atau `LITA` untuk agen lain. Slot semua agen tersedia di `.env.example`. Mulai ulang backend setelah mengubah `.env`.

- `AGENT_<NAMA>_AI_MODE=global` adalah default jika tidak diisi; `custom` membuat konfigurasi khusus menjadi pilihan awal dan dipakai saat agen menerima subtugas.
- Dalam mode khusus, **endpoint dan API key keduanya wajib**. Konfigurasi tidak lengkap ditolak; tidak ada peminjaman key global atau perpindahan ke provider lain secara otomatis.
- Model, format API, dan mode JSON khusus boleh kosong untuk mengikuti nilai global. Sesuaikan bila provider menggunakan model/format berbeda. `OPENAI_BASE_URL` harus berupa base API, tanpa `/responses` atau `/chat/completions`.
- TinyFish/Tavily, pemilihan provider pencarian, dan key pencarian tetap global. Provider model custom dengan Chat Completions memerlukan pencarian eksternal untuk agen riset; `native` hanya untuk Responses API yang mendukung web search.
- Memilih **Global** di form mengabaikan seluruh konfigurasi khusus untuk tugas tersebut. Pilihan form tidak mengubah `.env` dan tidak mengubah default subtugas. Saat berkolaborasi, perencanaan, pekerjaan utama, dan penggabungan memakai pilihan pemimpin; setiap subtugas memakai default agen pelaksananya.

API tugas menerima `"providerMode": "global"` atau `"providerMode": "custom"`. Jika field tidak dikirim, backend memakai default agen. Field endpoint/key dari browser diabaikan. Metadata pilihan yang aman tersedia pada `agents.<key>.ai` di `GET /api/office`; endpoint dan key tidak disertakan. Riwayat lama tetap tersimpan, dengan metadata mode/model kosong jika belum pernah dicatat.

### Ruang proyek

Klik **Proyek → Proyek baru** di kantor utama. Isi nama, tujuan, tenggat dan pilih anggota. Tenggat menjadi informasi untuk tim. Gunakan **Jadwal agen** jika ada pekerjaan yang perlu dimulai otomatis.

- **Tugas** menampilkan progres tugas utama, hingga 100 aktivitas terbaru termasuk subtugas, ringkasan dan unduhan laporan. Pilih pelaksana lalu **Tugas baru**, atau gunakan **Lanjutkan** pada pekerjaan sebelumnya. Formulir tugas juga menyediakan pilihan proyek. Manager memerlukan minimal satu spesialis dalam proyek. Delegasi hanya dapat diberikan kepada anggota proyek.
- **Dokumen** menyimpan file asli dan teks hasil ekstraksi di SQLite lokal. Unggah PDF berisi teks, DOCX, XLSX, TXT, Markdown atau CSV UTF-8. Batas tiap file 5 MB, 200.000 karakter teks dan 150 halaman untuk PDF. Gunakan pencarian berdasarkan nama atau isi, lihat teks yang terbaca, atau unduh file asli. PDF hasil pindai perlu OCR lebih dulu. Pembaca dokumen mengambil teks dan nilai sel tersimpan tanpa menjalankan rumus, makro atau mengambil tautan. Tata letak, grafik, gambar dan sejumlah format sel tidak dipertahankan dalam teks.
- **Chat** mendukung satu agen atau beberapa anggota sekaligus. Setiap kombinasi peserta memiliki riwayat sendiri di proyek tersebut. Gunakan **Riwayat diskusi** untuk melanjutkannya. Panel menampilkan 100 pesan terakhir. Setiap peserta memakai konfigurasi AI bawaannya dan menerima hingga 12 pesan terbaru, maksimal 1200 karakter per pesan. Balasan masuk bergiliran sehingga tiap peserta bisa menanggapi jawaban sebelumnya. Pengiriman dapat memakai satu panggilan model per peserta. Chat tidak menjalankan riset web atau tindakan eksternal. Pilih **Jadikan tugas** pada jawaban untuk memuat pertanyaan dan jawaban ke formulir, lalu tinjau sebelum menjalankan.

Proyek menyertakan tujuan, tenggat dan tiga ringkasan tugas utama terbaru dalam konteks AI. Pilih maksimal enam file melalui **Dokumen untuk AI** bila diperlukan. Backend memilih hingga enam cuplikan teks secara lokal berdasarkan kecocokan kata, masing-masing hingga 1050 karakter. Tinjau kembali rujukan dari model dengan file asli. Untuk tugas tim, konteks yang sama digunakan pemimpin dan pelaksana. Cuplikan maupun ringkasan dapat diproses oleh penyedia AI dan memengaruhi kueri pencarian. Hindari data rahasia. Penghapusan dokumen tidak menghapus informasi yang sudah tercantum dalam laporan atau chat.

**Pengaturan** dapat mengubah anggota atau mengarsipkan proyek. Arsip tetap bisa dibaca. Tugas terjadwal memakai konteks terbaru proyek dan ID file yang dipilih saat menyimpan jadwal. Jika proyek diarsipkan, pelaksana dikeluarkan, atau file dihapus, pelaksanaan terkait terhalang. Jadwal yang masih aktif bisa berjalan lagi setelah syaratnya terpenuhi. Tugas aktif tetap menyelesaikan pekerjaan dengan konteks saat mulai. Aplikasi ini untuk satu pengguna lokal. Pemilihan anggota mengatur konteks dan delegasi AI, tanpa pembatasan akses antar pengguna.

### Unduh laporan dan gambar

Buka laporan terbaru atau pilih tugas selesai di riwayat. Unduh **Word** (.docx), **Excel** (.xlsx), **PDF** atau **PNG ringkasan**. Backend membuat file dari laporan tersimpan saat tombol diklik tanpa panggilan AI tambahan. Word dan PDF berisi hasil, rekomendasi, keputusan, urgensi, kekurangan bukti dan sumber bila tersedia. Excel memisahkan ringkasan, hasil, sumber dan metrik ke lembar kerja. PNG berukuran 1080 × 1350 dan memuat ringkasan serta maksimal tiga poin. Teks yang panjang dipotong untuk tampilan gambar. Gunakan dokumen lengkap untuk membaca semua rincian.

Untuk membuat ilustrasi dari instruksi dan hasil tugas, isi konfigurasi terpisah ini di `.env`, lalu mulai ulang backend.

```dotenv
IMAGE_BASE_URL=https://provider.example/v1
IMAGE_API_KEY=isi_key_gambar
IMAGE_MODEL=isi_model_gambar
```

Ganti domain contoh dengan endpoint penyedia. Backend mengirim POST ke `/images/generations` di bawah base URL dengan autentikasi Bearer, `model`, `prompt`, `n: 1` dan `size: "1024x1024"`. Penyedia perlu mengembalikan PNG base64 di `data[0].b64_json`. URL gambar tidak diambil. Konfigurasi ini terpisah dari kunci model teks. Centang **Buat ilustrasi AI** sebelum menjalankan atau menjadwalkan tugas. Instruksi dan cuplikan laporan akan dikirim ke penyedia gambar sehingga dapat dikenai biaya. Hasil disimpan dalam SQLite dan bisa diunduh melalui **PNG ilustrasi**.

### Revisi otomatis

Centang **Revisi otomatis** untuk meminta satu pemeriksaan dan perbaikan laporan akhir oleh model agen atau pemimpin. Langkah ini dapat menambah satu panggilan AI. Panel menampilkan catatan perbaikan dan versi awal bila ada revisi. Laporan yang tidak memiliki bahan cukup dilewati. Revisi yang gagal atau tidak lolos validasi mempertahankan laporan awal. Periksa kembali kebenaran temuan dan sumber sebelum memakai hasil.

### Jadwal agen

1. Pilih agen, isi instruksi dan bahan lalu tentukan pengaturan tugas. Untuk tugas tim, pilih Manager AI atau izinkan kolaborasi pada spesialis.
2. Buka **Jadwal agen**, pilih jam WIB dan satu atau beberapa hari. Klik **Aktifkan jadwal berulang**. Tombol **Jalankan** menjalankan tugas satu kali saat itu juga.
3. Jadwal aktif tersimpan di SQLite dan berulang setiap minggu. Gunakan **Jeda**, **Aktifkan**, **Ubah** atau **Hapus** pada agen terkait. **Ubah** memuat pengaturan ke formulir atas. Simpan perubahan di bagian jadwal. Menghapus jadwal mempertahankan riwayat tugas.

Backend memeriksa jadwal setiap 15 detik, termasuk saat browser ditutup. Komputer dan backend harus aktif. Pelaksanaan dimulai paling cepat pada menit berikutnya setelah jadwal dibuat, diubah atau diaktifkan kembali. Jam yang terlewat saat backend mati tidak dikejar. Agen sibuk, perubahan versi memori atau kegagalan konfigurasi dicatat pada jadwal tanpa percobaan ulang di menit itu. Setelah mengubah memori, perbarui jadwal dan pilih ulang memori yang disetujui. Setiap pelaksanaan dapat memakai kuota AI, pencarian dan gambar sesuai pengaturan. Tidak ada jadwal yang dibuat secara bawaan.

API tugas mendukung opsi boolean `autoRevise` dan `image`. Untuk jadwal, kirim body tugas ke `POST /api/schedules` dengan tambahan `agent`, `time` seperti `"08:00"` dan `days` berupa array hari ISO 1–7. Daftar tersedia di `GET /api/office` pada `schedules`. Gunakan `PUT /api/schedules/:id` untuk memperbarui, `PATCH` dengan `{"enabled":false}` untuk menjeda, atau `DELETE` untuk menghapus. Unduhan memakai `GET /api/runs/:id/files/:format` dengan format `docx`, `xlsx`, `pdf`, `png` atau `illustration`.

### Memori kantor

Buka **Memori kantor** di panel agen untuk menyimpan satu catatan bersama di SQLite, maksimal 4000 karakter. Isi dengan profil usaha, gaya bahasa atau batasan proyek. Untuk menghapusnya, kosongkan catatan dan simpan. Jika versi berubah saat mengedit, salin perubahan sebelum memuat versi terbaru.

Centang **Sertakan memori kantor untuk tugas ini** saat diperlukan. Setiap agen yang terlibat memakai versi yang dipilih saat tugas dimulai, meskipun catatan diperbarui selama pekerjaan. Tugas berikutnya memerlukan pilihan baru. Agen tidak mengubah catatan secara otomatis. Hindari data rahasia karena konteks dapat diproses penyedia AI dan digunakan dalam kueri pencarian. Menghapus catatan tidak menghapus laporan atau riwayat yang sudah dihasilkan.

API menerima `memoryVersion` pada permintaan tugas. Ambil nilai dari `memory.version` di `GET /api/office`. Abaikan kolom itu untuk bekerja tanpa memori. Versi yang sudah berubah ditolak dengan HTTP 409.

### Kerja sama antaragen

Untuk memilih spesialis sebagai pemimpin, pilih namanya di panel tugas, isi instruksi, lalu centang **Izinkan kerja sama antaragen** sebelum menjalankan. Contoh untuk Esok:

> Susun konsep workshop AI untuk mahasiswa. Kerjakan konsep dan rundown, minta Lita menyusun brief poster berdasarkan konsep tersebut, lalu minta Riska membuat draf undangan berdasarkan konsep dan brief poster. Gunakan placeholder untuk tanggal, lokasi, dan kontak yang belum tersedia. Gabungkan hasil tim.

Agen pemimpin membuat rencana sesuai peran agen yang tersedia, mengerjakan bagiannya, menjalankan subtugas, lalu menyusun laporan gabungan. Setiap subtugas menerima tujuan dan bahan asli pengguna, hasil pemimpin, serta hasil subtugas yang menjadi prasyaratnya. Panel menampilkan agen tujuan, alasan penugasan, dependensi, status, dan tombol untuk membuka hasil masing-masing. Subtugas juga muncul pada riwayat agen pelaksana, dengan tautan kembali ke tugas pemimpin. Laporan gabungan mempertahankan sumber dan keterbatasan bukti dari hasil tim.

Manager AI selalu membagi pekerjaan kepada 1–6 spesialis. Pemimpin lain dapat memilih bekerja sendiri atau melibatkan hingga 3 spesialis jika kerja sama diaktifkan. Delegasi hanya satu tingkat. Setiap spesialis menerima paling banyak satu subtugas. Setelah bagian pemimpin selesai, subtugas independen berjalan paralel. Subtugas yang membutuhkan hasil lain segera mulai setelah semua prasyaratnya selesai.

Agen yang sedang sibuk atau belum dikonfigurasi membuat subtugas terkait beserta pekerjaan yang bergantung padanya terhalang. Subtugas independen tetap berjalan. Panel menandai hasil yang tidak lengkap sebagai **Selesai sebagian**. Batas waktu keseluruhan 10 menit dan batas tiap pekerjaan agen 3 menit. Mematikan backend membatalkan pekerjaan aktif. Riwayat dan relasi yang tersimpan tetap ada setelah restart.

Pada enam spesialis, kerja sama awalnya **nonaktif**. Mengaktifkannya menambah panggilan AI untuk perencanaan, pekerjaan agen pembantu, serta penggabungan. Riset pembantu memakai provider pencarian yang dikonfigurasi di `.env`; tugas draf tidak memerlukan pencarian. Pemakaian token root mencakup pekerjaan pemimpin dan koordinasi; `team.usageTotal` menambahkan pemakaian subtugas yang berhasil agar tidak dihitung ganda. Pemakaian tugas gagal bisa belum tersedia. Fitur ini menghasilkan laporan dan draf; pengiriman pesan atau tindakan eksternal tetap memerlukan kemampuan aplikasi yang sesuai.

Untuk `POST /api/agents/manager/runs`, kerja sama selalu aktif dan `collaborate: false` ditolak. Untuk spesialis, tambahkan `"collaborate": true` ke body `POST /api/agents/:agent/runs`. `GET /api/runs/:id` mengembalikan `run` dan `children`; run memuat `parentId`, `rootId`, `collaborate`, serta rencana/status `team`. Kolom SQLite dimigrasikan otomatis tanpa menghapus riwayat lama.

### Kontrol kamera

Tombol **Zoom otomatis: On/Off** berada di bawah layar. Default kantor biasa adalah **Off**, sehingga kamera tidak berpindah atau mengubah zoom sendiri. Pilihan diingat di browser. Scroll mouse di scene tetap mengatur zoom manual pada kedua mode; scroll di panel digunakan untuk membaca panel. Timelapse mulai dengan kamera otomatis aktif, dan rekaman per frame mempertahankan kamera otomatis tanpa kontrol pengguna.

- **Drag kiri:** geser tampilan ke kiri, kanan, atas, atau bawah.
- **Drag kanan** atau **Shift + drag kiri:** putar sudut pandang dan kemiringan kamera. Kemiringan dibatasi agar kamera tidak terbalik.
- **Scroll mouse:** perbesar atau perkecil tampilan.
- **Reset kamera:** kembali ke posisi, sudut, dan zoom awal.

Memulai drag mengalihkan zoom otomatis ke Off sehingga posisi manual tetap bertahan. Kontrol hanya bekerja pada scene; klik nama agen dan interaksi panel tetap berfungsi. Mengaktifkan kembali zoom otomatis mengembalikan pusat dan sudut kamera ke alur otomatis. Kontrol drag dan scroll dinonaktifkan dalam mode rekam per frame.

Versi ini untuk **pemakaian lokal satu pengguna**: API terikat ke loopback dan membatasi Host/Origin. Belum ada login, pengiriman email, atau deployment backend publik. Jangan mengekspos port ini ke internet; penggunaan bersama memerlukan autentikasi dan kontrol akses. Backend ditulis sebagai modul Node `.mjs` agar bisa langsung dijalankan tanpa build tambahan.

`npm test` mencakup logika kantor serta integrasi HTTP, database, kegagalan, timeout, dan validasi sumber. Respons AI pada tes adalah fixture eksplisit; tes tidak memanggil API berbayar.

Referensi integrasi: [OpenAI web search](https://developers.openai.com/api/docs/guides/tools-web-search), [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs).

## Ubah jadi kantormu

Semua ada di **`src/config.ts`**:

- `KANTOR`: nama dan subjudul di pojok kiri atas.
- `RUANGAN`: tiga ruangan, label, warna lantai dan karpet.
- `AGEN`: nama, tugas, ruangan, warna baju, posisi meja.
- `JADWAL`: jam tugas tiap agen (WIB) dan labelnya ("radar tender…").
- `LAPORAN`: ringkasan, butir menunggu, butir mendesak, dan angka hari ini.
- `BABAK`: tiga babak timelapse.

Tips: biar cepat, buka folder ini di Claude Code dan minta, misalnya, "ganti agennya jadi 4: Admin, Sales, Desainer, Penulis, jadwalnya …".

## Ganti gaya 3D

Ada 16 gaya selain gaya asli. Gaya *menyeluruh* mengubah bentuk dan bahan semua objek (agen, meja, kursi, monitor, dinding, jendela, tanaman, pohon, tanah, Mission Board). Gaya *paduan* menambah dunia di sekitar kantor; posisi agen dan meja tetap ikut `config.ts`.

| Id | Jenis | Isi |
|---|---|---|
| `asli` | bawaan | Bentuk sederhana, warna hangat, paling ringan (default) |
| `clay` | menyeluruh | Plastisin: sudut membulat, bekas jari, pastel |
| `felt` | menyeluruh | Kain flanel/wol: serat, warna lembut, jahitan |
| `voxel` | menyeluruh | Semua objek jadi balok piksel |
| `vinyl` | menyeluruh | Mainan vinyl mengilap, agen chibi kepala besar |
| `diorama` | menyeluruh | Miniatur meja: kayu, kain, rumput, alas kayu, tilt-shift |
| `kayu` | menyeluruh | Balok kayu mainan, agen boneka pasak |
| `stickman` | menyeluruh | Dunia putih bergaris tinta, agen batang tipis |
| `pulau` | paduan | Clay + pulau melayang, laut pastel, awan |
| `toko` | paduan | Lukisan tangan + toko di trotoar, papan nama, lampu jalan |
| `menara` | paduan | Neon + bangunan bertumpuk, tangga zigzag |
| `taman` | paduan | Low-poly + paviliun taman, kolam, pergola |
| `gedung30` | paduan | Voxel + gedung 30 lantai, kantor di lantai cutaway |
| `hologram` | paduan | Blueprint malam: grid cyan, dinding kaca, tepi garis cahaya, Mission Board hologram, partikel data |
| `angkringan` | paduan | Angkringan malam: tikar lesehan, gerobak terpal, tungku arang & ceret, bohlam kuning, motor |
| `pecellele` | paduan | Warung tenda pecel lele: spanduk lukis, meja panjang, bangku plastik, penggorengan, neon, kabel semrawut |
| `bakso` | paduan | Siang depan sekolah: gerobak bakso berkaca, gerobak es, payung pelangi, pohon peneduh, pagar sekolah |

Cara pilih:
- Default: `GAYA` di `src/config.ts`.
- Sekali buka: `/?gaya=clay` (bisa digabung, mis. `/?gaya=menara&timelapse=1`).
- Di layar: tombol **Gaya** di pojok kanan bawah (ganti tanpa muat ulang; pilihan terakhir diingat). Sembunyikan dengan `TAMPIL_PEMILIH_GAYA = false`.
- Rekam: `npm run rekam -- out.mp4 --gaya toko`.

Tiap gaya satu file di `src/gaya/<id>.ts`; daftar namanya di `src/gaya/daftar.ts`. Tekstur dibuat dengan kanvas, tanpa unduhan.

## Sambungkan agen asli

Laporan agen dibaca dari **`src/laporan.json`** (sekarang data contoh). Kuncinya sama dengan `key` di `AGEN`, isinya `ringkasan`, `menunggu`, `mendesak`, dan `angka`. Suruh agenmu (Antigravity, Claude Code, dll.) menulis laporannya ke file ini setiap sore; kantornya langsung berubah. Jangan tampilkan nominal uang atau data rahasia kalau videonya mau dibagikan.

## Rekam jadi video

Butuh Google Chrome dan [ffmpeg](https://ffmpeg.org) (`brew install ffmpeg` di Mac). Biarkan `npm run dev` jalan, lalu di terminal lain:

```bash
npm run rekam -- kantor-ai.mp4
```

Hasilnya MP4 vertikal 1080×1920, 30 fps, 30 detik, direkam frame demi frame (bukan rekam layar), jadi mulus. Opsi: `--w 1920 --h 1080` untuk landscape, `--detik 15`, `--fps 60`. Lokasi Chrome/ffmpeg lain: `CHROME=/path FFMPEG=/path npm run rekam -- out.mp4`.

## Perintah lain

- `npm test`: tes logika jadwal, timelapse, dan agen santai.
- `npm run build`: versi siap unggah di folder `dist/` (bisa ditaruh di Netlify, Vercel, atau GitHub Pages).

## Lisensi

MIT. Bebas dipakai, diubah, dan dibagikan.

## Skill: kantor 3 agen
Unduh `skill/kantor-ai-3-agen.zip`, taruh foldernya di `~/.claude/skills/` (Claude Code) atau minta Codex/Antigravity membaca `SKILL.md`, lalu ketik: "buat kantor AI 3 agen untuk bisnisku".


---
<!-- kredit-maliki -->
**Kredit:** Template oleh Maliki Saputra (@malikisaputra) — https://malikisaputra.biz.id.
**Lisensi Nonkomersial Maliki Studio:** gratis untuk belajar & usaha/organisasi sendiri. Dilarang dijual, dijual ulang, atau dipakai untuk jasa berbayar. Kredit wajib dipertahankan. Lihat `LICENSE`.
