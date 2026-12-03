'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PrivacyNotice } from '@/components/PrivacyNotice';
import {
  apiFetch,
  ApiUnauthorizedError,
  ASSIST_CHANGED_EVENT,
  AUDIO_MODE_OPTIONS,
  CREATOR_MODE_OPTIONS,
  getModeLabel,
  TIMEZONE_OPTIONS,
  type AudioModeValue,
  type CreatorModeValue,
  type CreatorProfileDto,
} from '@/lib/ui/creator-labels';

const TONE_PRESETS = [
  'Santai & akrab seperti teman',
  'Edukatif, jelas & to the point',
  'Antusias & persuasif untuk jualan',
  'Tenang, rapi & estetik',
];

interface ProfileApiResponse {
  profile: CreatorProfileDto;
  assist: {
    isAdminAssist: boolean;
  };
}

export default function OnboardingPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [isAdminAssist, setIsAdminAssist] = useState(false);
  const [alreadyCompleted, setAlreadyCompleted] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [niche, setNiche] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [tone, setTone] = useState(TONE_PRESETS[0]);
  const [sampleText, setSampleText] = useState('');
  const [rawNotes, setRawNotes] = useState('');

  const [defaultMode, setDefaultMode] =
    useState<CreatorModeValue>('product_promo');
  const [defaultAudioMode, setDefaultAudioMode] =
    useState<AudioModeValue>('silent_or_native');
  const [dailyBriefTime, setDailyBriefTime] = useState('07:00');
  const [timezone, setTimezone] = useState('Asia/Jakarta');
  const [allowAdminAssist, setAllowAdminAssist] = useState(false);

  const loadProfile = useCallback(
    async (resetDraftFields = false) => {
      setErrorMsg(null);
      if (resetDraftFields) {
        setStep(1);
        setNiche('');
        setTargetAudience('');
        setTone(TONE_PRESETS[0]);
        setSampleText('');
        setRawNotes('');
      }
      try {
        const data = await apiFetch<ProfileApiResponse>('/api/creator/profile');
        const p = data.profile;
        setDisplayName(p.display_name || '');
        setDefaultMode(p.default_mode);
        setDefaultAudioMode(
          !p.onboarding_completed && p.default_mode === 'product_promo'
            ? 'silent_or_native'
            : p.default_audio_mode,
        );
        setDailyBriefTime((p.daily_brief_time || '07:00').slice(0, 5));
        setTimezone(p.timezone || 'Asia/Jakarta');
        setAllowAdminAssist(p.allow_admin_assist);
        setAlreadyCompleted(p.onboarding_completed);
        setIsAdminAssist(Boolean(data.assist?.isAdminAssist));
      } catch (err) {
        if (err instanceof ApiUnauthorizedError) {
          router.replace('/login');
          return;
        }
        setErrorMsg(
          err instanceof Error ? err.message : 'Gagal memuat profil kreator.',
        );
      } finally {
        setLoading(false);
      }
    },
    [router],
  );

  useEffect(() => {
    void loadProfile(false);
  }, [loadProfile]);

  useEffect(() => {
    const onAssistChanged = () => {
      void loadProfile(true);
    };
    window.addEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    return () => {
      window.removeEventListener(ASSIST_CHANGED_EVENT, onAssistChanged);
    };
  }, [loadProfile]);

  const handleNextFromStep1 = () => {
    if (!displayName.trim()) {
      setErrorMsg('Nama tampilan kreator wajib diisi.');
      return;
    }
    setErrorMsg(null);
    setStep(2);
  };

  const handleFinish = async () => {
    if (saving) return;
    if (!displayName.trim()) {
      setErrorMsg('Nama tampilan kreator wajib diisi.');
      setStep(1);
      return;
    }

    setSaving(true);
    setErrorMsg(null);

    const sampleCaptions = sampleText
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 5);

    try {
      await apiFetch('/api/creator/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          display_name: displayName.trim(),
          onboarding_completed: true,
          default_mode: defaultMode,
          default_audio_mode: defaultAudioMode,
          daily_brief_time: dailyBriefTime,
          timezone,
          ...(isAdminAssist ? {} : { allow_admin_assist: allowAdminAssist }),
          onboarding: {
            niche: niche.trim() || undefined,
            targetAudience: targetAudience.trim() || undefined,
            tone: tone.trim() || undefined,
            sampleCaptions: sampleCaptions.length > 0 ? sampleCaptions : undefined,
            rawNotes: rawNotes.trim() || undefined,
          },
        }),
      });
      router.push('/');
      router.refresh();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        router.replace('/login');
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan pengaturan onboarding.',
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 py-8">
        <div className="h-6 w-40 animate-pulse rounded-lg bg-[#E7E5E4]" />
        <div className="h-40 animate-pulse rounded-2xl bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-5 py-2">
      <header className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="tabular-nums text-xs font-semibold text-[#57534E]">
            Langkah {step} dari 3
          </span>
          {alreadyCompleted ? (
            <Link
              href="/"
              className="pressable inline-flex min-h-[44px] items-center rounded-lg px-2 text-xs font-semibold text-[#57534E] hover:text-[#18181B]"
            >
              Kembali ke Beranda
            </Link>
          ) : null}
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-[#18181B]">
          Kenali Gaya Konten Anda
        </h1>
        <p className="text-sm leading-relaxed text-[#57534E]">
          Isi panduan singkat ini sekali saja agar ide naskah dan suara video selalu cocok dengan ciri khas akun Anda.
        </p>
        <div className="grid grid-cols-3 gap-2 pt-1" aria-hidden="true">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className={`h-1.5 rounded-full transition-colors duration-200 ${
                idx <= step ? 'bg-[#18181B]' : 'bg-[#E7E5E4]'
              }`}
            />
          ))}
        </div>
      </header>

      {errorMsg ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          {errorMsg}
        </div>
      ) : null}

      {step === 1 ? (
        <section className="surface-card space-y-4 rounded-[20px] p-5">
          <h2 className="text-base font-bold text-[#18181B]">
            1. Profil & Gaya Bahasa
          </h2>

          <PrivacyNotice compact />

          <div className="space-y-1.5">
            <label
              htmlFor="ob-display-name"
              className="block text-sm font-medium text-[#18181B]"
            >
              Nama Tampilan Kreator
            </label>
            <input
              id="ob-display-name"
              type="text"
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Contoh: Studio Kreatif Rasa"
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="ob-niche"
              className="block text-sm font-medium text-[#18181B]"
            >
              Topik / Bidang Konten Utama
            </label>
            <input
              id="ob-niche"
              type="text"
              maxLength={160}
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
              placeholder="Contoh: Kuliner rumahan, skincare harian, alat rumah tangga"
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="ob-audience"
              className="block text-sm font-medium text-[#18181B]"
            >
              Penonton Utama yang Dituju
            </label>
            <input
              id="ob-audience"
              type="text"
              maxLength={240}
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              placeholder="Contoh: Ibu muda, anak kos, atau pekerja kantoran"
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor="ob-tone"
              className="block text-sm font-medium text-[#18181B]"
            >
              Gaya Bicara di Video
            </label>
            <div className="flex flex-wrap gap-2">
              {TONE_PRESETS.map((preset) => {
                const selected = tone === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTone(preset)}
                    className={`pressable min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs font-medium ${
                      selected
                        ? 'border-[#18181B] bg-[#18181B] text-white'
                        : 'border-[#E7E5E4] bg-[#FAF9F6] text-[#57534E] hover:border-[#D6D3D1]'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
            <input
              id="ob-tone"
              type="text"
              maxLength={160}
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              placeholder="Atau tulis gaya bicara Anda sendiri"
              className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="ob-samples"
              className="block text-sm font-medium text-[#18181B]"
            >
              Contoh Caption atau Kalimat Pembuka Favorit (opsional)
            </label>
            <textarea
              id="ob-samples"
              rows={3}
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              placeholder="Tulis 1-3 contoh kalimat pembuka atau caption yang biasa Anda pakai (satu per baris)"
              className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="ob-notes"
              className="block text-sm font-medium text-[#18181B]"
            >
              Catatan Khusus atau Pantangan Kata (opsional)
            </label>
            <textarea
              id="ob-notes"
              rows={2}
              maxLength={2000}
              value={rawNotes}
              onChange={(e) => setRawNotes(e.target.value)}
              placeholder="Contoh: Selalu tutup dengan ajakan cek keranjang kiri bawah, hindari bahasa terlalu kaku."
              className="w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3.5 py-2.5 text-sm"
            />
          </div>

          <button
            type="button"
            onClick={handleNextFromStep1}
            className="pressable min-h-[48px] w-full rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-semibold text-white hover:bg-[#BE123C]"
          >
            Lanjut ke Langkah 2
          </button>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="surface-card space-y-5 rounded-[20px] p-5">
          <h2 className="text-base font-bold text-[#18181B]">
            2. Mode Video & Jadwal Ringkasan
          </h2>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-[#18181B]">
              Jenis Konten Utama
            </legend>
            <div className="space-y-2">
              {CREATOR_MODE_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`pressable flex min-h-[56px] cursor-pointer items-start gap-3 rounded-xl border p-3.5 ${
                    defaultMode === opt.value
                      ? 'border-[#18181B] bg-[#FAF9F6] ring-1 ring-[#18181B]/10'
                      : 'border-[#E7E5E4] bg-white hover:border-[#D6D3D1]'
                  }`}
                >
                  <input
                    type="radio"
                    name="defaultMode"
                    value={opt.value}
                    checked={defaultMode === opt.value}
                    onChange={() => {
                      setDefaultMode(opt.value);
                      if (opt.value === 'faceless_ai') {
                        setDefaultAudioMode('edge_tts');
                      } else {
                        setDefaultAudioMode('silent_or_native');
                      }
                    }}
                    className="mt-1 h-4 w-4 accent-[#E11D48]"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-semibold text-[#18181B]">
                      {opt.label}
                    </span>
                    <span className="block text-xs text-[#57534E]">
                      {opt.description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-[#18181B]">
              Pilihan Suara Default
            </legend>
            <div className="space-y-2">
              {AUDIO_MODE_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`pressable flex min-h-[52px] cursor-pointer items-start gap-3 rounded-xl border p-3.5 ${
                    defaultAudioMode === opt.value
                      ? 'border-[#18181B] bg-[#FAF9F6] ring-1 ring-[#18181B]/10'
                      : 'border-[#E7E5E4] bg-white hover:border-[#D6D3D1]'
                  }`}
                >
                  <input
                    type="radio"
                    name="defaultAudioMode"
                    value={opt.value}
                    checked={defaultAudioMode === opt.value}
                    onChange={() => setDefaultAudioMode(opt.value)}
                    className="mt-1 h-4 w-4 accent-[#E11D48]"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-semibold text-[#18181B]">
                      {opt.label}
                    </span>
                    <span className="block text-xs text-[#57534E]">
                      {opt.description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="ob-brief-time"
                className="block text-sm font-medium text-[#18181B]"
              >
                Jam Ide Harian
              </label>
              <input
                id="ob-brief-time"
                type="time"
                value={dailyBriefTime}
                onChange={(e) => setDailyBriefTime(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ob-timezone"
                className="block text-sm font-medium text-[#18181B]"
              >
                Zona Waktu
              </label>
              <select
                id="ob-timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-[#D6D3D1] bg-[#FAF9F6] px-3 py-2 text-sm"
              >
                {TIMEZONE_OPTIONS.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setStep(1);
              }}
              className="pressable min-h-[48px] flex-1 rounded-xl border border-[#D6D3D1] bg-white px-4 py-3 text-sm font-semibold text-[#18181B] hover:bg-[#FAF9F6]"
            >
              Kembali
            </button>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setStep(3);
              }}
              className="pressable min-h-[48px] flex-1 rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-semibold text-white hover:bg-[#BE123C]"
            >
              Lanjut ke Langkah 3
            </button>
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="surface-card space-y-4 rounded-[20px] p-5">
          <h2 className="text-base font-bold text-[#18181B]">
            3. Privasi & Konfirmasi Akhir
          </h2>

          <PrivacyNotice />

          <div className="rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3.5 text-xs space-y-1.5 text-[#57534E]">
            <p className="font-semibold text-[#18181B]">Ringkasan Pilihan Anda</p>
            <p>
              Nama: <strong className="text-[#18181B]">{displayName}</strong>
            </p>
            {niche ? (
              <p>
                Topik: <strong className="text-[#18181B]">{niche}</strong>
              </p>
            ) : null}
            <p>
              Mode utama:{' '}
              <strong className="text-[#18181B]">
                {getModeLabel(defaultMode)}
              </strong>
            </p>
            <p>
              Jadwal ide harian:{' '}
              <strong className="text-[#18181B]">
                {dailyBriefTime} ({timezone})
              </strong>
            </p>
          </div>

          <label className="flex min-h-[52px] cursor-pointer items-start gap-3 rounded-xl border border-[#E7E5E4] bg-[#FAF9F6] p-3.5">
            <input
              type="checkbox"
              checked={allowAdminAssist}
              disabled={isAdminAssist}
              onChange={(e) => setAllowAdminAssist(e.target.checked)}
              className="mt-1 h-4 w-4 accent-[#E11D48]"
            />
            <span className="space-y-0.5 text-xs">
              <span className="block font-semibold text-[#18181B]">
                Izinkan Bantuan Admin (opsional)
              </span>
              <span className="block text-[#57534E]">
                {isAdminAssist
                  ? 'Hanya pemilik akun yang dapat mengubah izin ini.'
                  : 'Admin dapat membantu merapikan draf & aset atas izin Anda, namun tombol publish tetap terkunci untuk Anda sendiri.'}
              </span>
            </span>
          </label>

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={() => setStep(2)}
              disabled={saving}
              className="pressable min-h-[48px] flex-1 rounded-xl border border-[#D6D3D1] bg-white px-4 py-3 text-sm font-semibold text-[#18181B] hover:bg-[#FAF9F6] disabled:opacity-60"
            >
              Kembali
            </button>
            <button
              type="button"
              onClick={handleFinish}
              disabled={saving}
              className="pressable min-h-[48px] flex-1 rounded-xl bg-[#E11D48] px-4 py-3 text-sm font-semibold text-white hover:bg-[#BE123C] disabled:opacity-60"
            >
              {saving ? 'Menyimpan...' : 'Simpan & Masuk Beranda'}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
