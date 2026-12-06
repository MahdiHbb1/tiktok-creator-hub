'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  getCachedJson,
  invalidateClientCache,
  setCachedJson,
} from '@/lib/ui/client-cache';
import {
  apiFetch,
  ApiUnauthorizedError,
  ASSET_TYPE_OPTIONS,
  ASSIST_CHANGED_EVENT,
  formatShortDateTimeId,
  getAssetTypeLabel,
  resolveBrowserFileMime,
  type AssetTypeValue,
  type CreatorAssetDto,
} from '@/lib/ui/creator-labels';

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

export default function AssetsPage() {
  const router = useRouter();
  const cachedAssets = getCachedJson<{ assets: CreatorAssetDto[] }>(
    '/api/creator/assets',
  );
  const [loading, setLoading] = useState(!cachedAssets);
  const [assets, setAssets] = useState<CreatorAssetDto[]>(
    cachedAssets?.assets ?? [],
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<'all' | AssetTypeValue>('all');

  // Upload form state
  const [assetType, setAssetType] = useState<AssetTypeValue>('product_photo');
  const [label, setLabel] = useState('');
  const [price, setPrice] = useState('');
  const [sellingPoints, setSellingPoints] = useState('');
  const [keranjangNote, setKeranjangNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [uploading, setUploading] = useState(false);

  // Two-step delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadAssets = useCallback(async () => {
    try {
      const res = await apiFetch<{ assets: CreatorAssetDto[] }>(
        '/api/creator/assets',
      );
      setCachedJson('/api/creator/assets', res);
      setAssets(res.assets ?? []);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal memuat galeri aset.',
      );
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  useEffect(() => {
    const onAssistChanged = () => {
      setErrorMsg(null);
      setSuccessMsg(null);
      setConfirmDeleteId(null);
      void loadAssets();
    };
    window.addEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    return () => {
      window.removeEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    };
  }, [loadAssets]);

  const filteredAssets = useMemo(() => {
    if (filterType === 'all') return assets;
    return assets.filter((a) => a.asset_type === filterType);
  }, [assets, filterType]);

  const handleUpload = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (uploading) return;

    setErrorMsg(null);
    setSuccessMsg(null);

    if (!file) {
      setErrorMsg('Pilih file gambar (JPG, PNG, atau WebP) terlebih dahulu.');
      return;
    }
    const resolvedMime = resolveBrowserFileMime(file, 'image');
    if (!ALLOWED_MIME.has(resolvedMime)) {
      setErrorMsg('Format gambar harus JPG, PNG, atau WebP.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setErrorMsg('Ukuran gambar maksimal 5 MB.');
      return;
    }
    if (!label.trim()) {
      setErrorMsg('Nama atau label aset wajib diisi.');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      const uploadFile =
        file.type === resolvedMime
          ? file
          : new File([file], file.name || 'asset-image', { type: resolvedMime });
      formData.append('file', uploadFile);
      formData.append('assetType', assetType);
      formData.append('label', label.trim());
      if (assetType === 'product_photo') {
        if (price.trim()) formData.append('price', price.trim());
        if (sellingPoints.trim()) {
          formData.append('selling_points', sellingPoints.trim());
        }
        if (keranjangNote.trim()) {
          formData.append('keranjang_note', keranjangNote.trim());
        }
      }

      const data = await apiFetch<{ asset: CreatorAssetDto }>(
        '/api/creator/assets',
        {
          method: 'POST',
          body: formData,
        },
      );

      setAssets((prev) => {
        const next = [data.asset, ...prev];
        setCachedJson('/api/creator/assets', { assets: next });
        return next;
      });
      invalidateClientCache('/api/creator/assets');
      setCachedJson('/api/creator/assets', { assets: [data.asset, ...assets] });
      setLabel('');
      setPrice('');
      setSellingPoints('');
      setKeranjangNote('');
      setFile(null);
      setFileInputKey((k) => k + 1);
      setSuccessMsg(`Aset "${data.asset.label}" berhasil disimpan.`);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mengunggah aset.',
      );
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      await apiFetch(`/api/creator/assets?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setAssets((prev) => {
        const next = prev.filter((item) => item.id !== id);
        setCachedJson('/api/creator/assets', { assets: next });
        return next;
      });
      invalidateClientCache('/api/creator/assets');
      setConfirmDeleteId(null);
      setSuccessMsg('Aset berhasil dihapus.');
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus aset.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-[#18181B]">
          Galeri Aset & Referensi
        </h1>
        <p className="text-sm leading-relaxed text-[#57534E]">
          Simpan foto produk asli, logo merek, atau referensi karakter agar siap dipakai ulang kapan saja.
        </p>
      </header>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          {errorMsg}
        </div>
      ) : null}

      {successMsg ? (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
        >
          {successMsg}
        </div>
      ) : null}

      <form
        onSubmit={handleUpload}
        className="surface-card space-y-4 rounded-[20px] p-5"
      >
        <h2 className="text-base font-bold text-[#18181B]">
          Tambah Aset Baru
        </h2>

        <div className="space-y-1.5">
          <label
            htmlFor="asset-type"
            className="block text-sm font-medium text-[#18181B]"
          >
            Jenis Aset
          </label>
          <select
            id="asset-type"
            value={assetType}
            onChange={(e) => setAssetType(e.target.value as AssetTypeValue)}
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2 text-sm"
          >
            {ASSET_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <p className="text-xs text-[#78716C]">
            {ASSET_TYPE_OPTIONS.find((o) => o.value === assetType)?.hint}
          </p>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="asset-label"
            className="block text-sm font-medium text-[#18181B]"
          >
            Nama / Label Aset
          </label>
          <input
            id="asset-label"
            type="text"
            required
            maxLength={120}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Contoh: Serum Vitamin C Botol 30ml"
            className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="asset-file"
            className="block text-sm font-medium text-[#18181B]"
          >
            Pilih File Gambar (JPG, PNG, WebP — maks. 5 MB)
          </label>
          <input
            key={fileInputKey}
            id="asset-file"
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-[#18181B] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
          />
        </div>

        {assetType === 'product_photo' ? (
          <div className="space-y-3 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3.5">
            <p className="text-xs font-semibold text-[#18181B]">
              Detail Produk (opsional — membantu penulisan naskah)
            </p>
            <div className="space-y-1.5">
              <label
                htmlFor="asset-price"
                className="block text-xs font-medium text-[#57534E]"
              >
                Harga / Promo
              </label>
              <input
                id="asset-price"
                type="text"
                maxLength={120}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Contoh: Rp49.000 (diskon 30%)"
                className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="asset-selling-points"
                className="block text-xs font-medium text-[#57534E]"
              >
                Keunggulan Utama
              </label>
              <input
                id="asset-selling-points"
                type="text"
                maxLength={500}
                value={sellingPoints}
                onChange={(e) => setSellingPoints(e.target.value)}
                placeholder="Contoh: Tidak lengket, cepat meresap, aman kulit sensitif"
                className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="asset-keranjang"
                className="block text-xs font-medium text-[#57534E]"
              >
                Catatan Keranjang / Tautan
              </label>
              <input
                id="asset-keranjang"
                type="text"
                maxLength={250}
                value={keranjangNote}
                onChange={(e) => setKeranjangNote(e.target.value)}
                placeholder="Contoh: Cek keranjang kuning no. 2"
                className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>
        ) : null}

        <p className="text-[11px] leading-relaxed text-[#78716C]">
          Catatan privasi: hanya unggah materi konten TikTok publik (hindari foto KTP, dokumen pribadi, atau info rekening).
        </p>

        <button
          type="submit"
          disabled={uploading}
          className="pressable min-h-[48px] w-full rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-semibold text-white hover:bg-[#BE123C] disabled:opacity-60"
        >
          {uploading ? 'Mengunggah aset...' : 'Simpan Aset ke Galeri'}
        </button>
      </form>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="tabular-nums text-base font-bold text-[#18181B]">
            Koleksi Anda ({filteredAssets.length})
          </h2>
        </div>

        <div className="flex gap-1.5 overflow-x-auto overscroll-x-contain pb-1">
          <button
            type="button"
            onClick={() => setFilterType('all')}
            className={`pressable min-h-[44px] shrink-0 rounded-xl border px-3.5 py-2 text-xs font-semibold ${
              filterType === 'all'
                ? 'border-[#18181B] bg-[#18181B] text-white'
                : 'border-[#E7E5E4] bg-white text-[#57534E]'
            }`}
          >
            Semua
          </button>
          {ASSET_TYPE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setFilterType(opt.value)}
              className={`pressable min-h-[44px] shrink-0 rounded-xl border px-3.5 py-2 text-xs font-semibold ${
                filterType === opt.value
                  ? 'border-[#18181B] bg-[#18181B] text-white'
                  : 'border-[#E7E5E4] bg-white text-[#57534E]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="h-36 animate-pulse rounded-[20px] bg-white" />
        ) : filteredAssets.length === 0 ? (
          <div className="rounded-[20px] border border-dashed border-[#D6D3D1] bg-white p-6 text-center text-xs text-[#57534E]">
            Belum ada aset di kategori ini. Unggah foto produk atau referensi pertama Anda di atas.
          </div>
        ) : (
          <ul className="space-y-3">
            {filteredAssets.map((asset) => {
              const metaPrice =
                typeof asset.metadata?.price === 'string'
                  ? asset.metadata.price
                  : null;
              const metaPoints =
                typeof asset.metadata?.selling_points === 'string'
                  ? asset.metadata.selling_points
                  : null;
              const metaDescriptor =
                typeof asset.metadata?.visual_descriptor === 'string'
                  ? asset.metadata.visual_descriptor
                  : null;
              const confirming = confirmDeleteId === asset.id;

              return (
                <li
                  key={asset.id}
                  className="surface-card overflow-hidden rounded-[20px] p-4"
                >
                  <div className="flex gap-3.5">
                    <div className="media-frame h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-[#FAF9F6]">
                      {asset.signedUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={asset.signedUrl}
                          alt={asset.label}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[11px] text-[#78716C]">
                          Foto
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex rounded-lg border border-[#E7E5E4] bg-[#FAF9F6] px-2 py-0.5 text-[11px] font-semibold text-[#57534E]">
                          {getAssetTypeLabel(asset.asset_type)}
                        </span>
                        <span className="tabular-nums text-[11px] text-[#78716C]">
                          {formatShortDateTimeId(asset.created_at)}
                        </span>
                      </div>
                      <h3 className="truncate text-sm font-bold text-[#18181B]">
                        {asset.label}
                      </h3>
                      {metaPrice ? (
                        <p className="tabular-nums text-xs font-semibold text-[#18181B]">
                          {metaPrice}
                        </p>
                      ) : null}
                      {metaPoints ? (
                        <p className="line-clamp-2 text-xs text-[#57534E]">
                          {metaPoints}
                        </p>
                      ) : null}
                      {metaDescriptor ? (
                        <p className="line-clamp-2 text-[11px] text-[#78716C]">
                          Ciri visual: {metaDescriptor}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-end gap-2 border-t border-[#F5F5F4] pt-3">
                    {confirming ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={deletingId === asset.id}
                          className="pressable min-h-[44px] rounded-xl border border-[#D6D3D1] px-3 py-2 text-xs font-semibold text-[#57534E]"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(asset.id)}
                          disabled={deletingId === asset.id}
                          className="pressable min-h-[44px] rounded-xl bg-rose-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                        >
                          {deletingId === asset.id
                            ? 'Menghapus...'
                            : 'Ya, Hapus Permanen'}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(asset.id)}
                        className="pressable min-h-[44px] rounded-xl border border-[#E7E5E4] px-3.5 py-2 text-xs font-semibold text-[#57534E] hover:border-rose-300 hover:text-rose-700"
                      >
                        Hapus Aset
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
