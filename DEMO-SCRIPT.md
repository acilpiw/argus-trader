# Demo video script — Argus Trader (60–90 detik)

Target: 75 detik. Satu layar terminal + satu jendela explorer. Tanpa musik
latar berlebihan; narasi Bahasa Indonesia singkat, teks Inggris di overlay.

## 0:00–0:08 — Hook (terminal)
Tampilkan: `npm start` lalu ketik `status`.
Narasi: "Ini Argus — agen trading AI yang jalan di HSKSwap, HSK Chain
testnet. Semua keputusannya bisa dijelaskan, semua tradenya dijaga vault
on-chain."
Yang terlihat: harga WHSK live, saldo vault, posisi flat, limit harian.

## 0:08–0:22 — Sinyal (terminal, `once`)
Ketik `once`.
Narasi: "Agen baca harga pool dari slot0, tarik 48 jam histori dari
subgraph, lalu hitung MA-5 lawan MA-20. Di sini downtrend — MA-5 di bawah
MA-20 — jadi agen HOLD. Dia tidak asal beli."
Yang terlihat: log `[signal] HOLD — no cross: MA5 75.17 vs MA20 76.90`.

## 0:22–0:45 — Eksekusi (terminal, `demo` + explorer)
Ketik `npm run demo` di terminal kedua.
Narasi: "Untuk bukti eksekusi, satu trade kecil dipaksa lewat vault.
Vault yang cek: cuma router HSKSwap, cuma pair WHSK/USDT, maksimal 50
per trade, maksimal 10 trade sehari. Kunci agen tidak bisa withdraw."
Yang terlihat: log BUY `0.0749 USDT -> 0.000999 WHSK`, lalu buka explorer
testnet-explorer.hskchain.net, tempel tx
`0x7dbf1e47594ef5c19dbf529d5d18e5e748cea664f1f4960b244ef6613556c1fc`,
tunjukkan status sukses + event TradeExecuted.

## 0:45–0:60 — Risk control (terminal, `set risk` + `jual`)
Ketik `set risk conservative`, lalu `jual semua` + konfirmasi `y`.
Narasi: "Profil risiko bisa diubah dari chat — ukuran posisi, stop-loss,
MA. Dan posisi bisa ditutup manual kapan saja, tetap lewat vault yang sama."
Yang terlihat: log SELL + tx hash, lalu `status` menunjukkan posisi flat
dan PnL tercatat.

## 0:60–0:75 — Penutup (terminal, `history` + vault di explorer)
Ketik `history`.
Narasi: "Dua trade, dua hash, satu vault yang membatasi semuanya. Argus:
agen AI yang trading beneran di HSKSwap — dengan rem yang juga beneran."
Yang terlihat: daftar trade + alamat vault di explorer + tagline:
"Argus Trader — HSK Chain Horizon Hackathon, Track 1: AI Agent Trading".

## Catatan pengambilan
- Rekam di fork lokal (Anvil) ATAU testnet asli bila faucet sudah diklaim —
  alurnya identik; sebutkan di deskripsi video mana yang dipakai.
- Siapkan terminal dengan font besar (minimal 16pt), zoom 150%.
- Jangan tampilkan isi `.env` / private key di layar mana pun.
- Sertakan link repo GitHub + tx hash di deskripsi video.
