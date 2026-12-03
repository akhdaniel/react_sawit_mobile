-- Kolom master baru untuk permintaan material (gudang afdeling, stok gudang estate/afdeling per produk): tarik
-- snapshot master penuh sekali agar produk dan afdeling yang tidak berubah di server ikut terisi.
DELETE FROM `sync_cursor`;
