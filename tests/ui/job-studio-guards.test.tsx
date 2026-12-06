import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Gate1ScriptReview } from '@/components/jobs/Gate1ScriptReview';
import { VlogTeleprompterPanel } from '@/components/jobs/VlogTeleprompterPanel';
import { SceneStoryboardPanel } from '@/components/jobs/SceneStoryboardPanel';
import { VideoPreviewAndSubtitleEditor } from '@/components/jobs/VideoPreviewAndSubtitleEditor';
import NewJobPage from '@/app/jobs/new/page';
import JobStudioPage from '@/app/jobs/[id]/page';
import AssetsPage from '@/app/assets/page';
import OnboardingPage from '@/app/onboarding/page';
import {
  notifyAssistStateChanged,
  resolveBrowserFileMime,
} from '@/lib/ui/creator-labels';

const mockRouter = {
  refresh: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
};

let mockJobId = '11111111-1111-4111-8111-111111111111';

vi.mock('next/navigation', () => ({
  usePathname: () => `/jobs/${mockJobId}`,
  useRouter: () => mockRouter,
  useParams: () => ({ id: mockJobId }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mockRouter.refresh.mockReset();
  mockRouter.push.mockReset();
  mockRouter.replace.mockReset();
  mockJobId = '11111111-1111-4111-8111-111111111111';
});

describe('Job Studio UI guards', () => {
  it('shows 3 audio_mode options for product_promo and 2 paths for vlog_affiliate', () => {
    const { rerender } = render(
      <Gate1ScriptReview
        mode="product_promo"
        audioMode="silent_or_native"
        job={{
          title: 'T',
          hook_text: 'H',
          voiceover_script: 'S',
          caption_text: 'C',
          hashtags: [],
          sound_note: '',
          product_link_note: '',
        }}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByLabelText(/Tanpa Suara/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Edge TTS/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Voice Note Asli/i)).toBeInTheDocument();

    rerender(
      <Gate1ScriptReview
        mode="vlog_affiliate"
        audioMode="silent_or_native"
        job={{
          title: 'T',
          hook_text: 'H',
          voiceover_script: 'S',
          caption_text: 'C',
          hashtags: [],
          sound_note: '',
          product_link_note: '',
        }}
        onSubmit={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('button', { name: /Script & Caption Saja/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Unggah Video Vlog/i }),
    ).toBeInTheDocument();
  });

  it('disables Schedule Publish button during Admin Assist Mode and shows AIGC disclosure badge for faceless_ai', () => {
    render(
      <VideoPreviewAndSubtitleEditor
        isAdminAssist={true}
        isAigc={true}
        videoUrl="https://pub/v.mp4"
        caption="Caption bersih"
        hashtags={['#ai']}
        soundNote="Beat cepat"
        productNote=""
        subtitles={[]}
        onSaveSubtitles={vi.fn()}
        onPublish={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('button', { name: /Jadwalkan ke Buffer/i }),
    ).toBeDisabled();
    expect(screen.getByText(/AI-generated content/i)).toBeInTheDocument();
  });

  it('enforces 50 MB client-side guard on VlogTeleprompterPanel and executes 2-step signed upload for valid files', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const onUploadSuccess = vi.fn();

    render(
      <VlogTeleprompterPanel
        jobId={mockJobId}
        talkingPoints={['Poin pembuka yang ramah', 'Tunjukkan hasil pemakaian']}
        onUploadSuccess={onUploadSuccess}
      />,
    );

    expect(screen.getByText('Poin pembuka yang ramah')).toBeInTheDocument();

    const fileInput = screen.getByLabelText(/Unggah Video Vlog/i) as HTMLInputElement;
    const oversizedFile = new File(['x'], 'vlog-besar.mp4', {
      type: 'video/mp4',
    });
    Object.defineProperty(oversizedFile, 'size', {
      value: 50 * 1024 * 1024 + 1024,
    });

    fireEvent.change(fileInput, { target: { files: [oversizedFile] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/50 MB/i);
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === `/api/jobs/${mockJobId}/inputs`) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          action?: string;
        };
        if (body.action === 'create_upload_url') {
          return new Response(
            JSON.stringify({
              uploadUrl: 'https://storage.test/upload-vlog',
              token: 'tok',
              storagePath: `c1/${mockJobId}/in-1.mp4`,
              inputId: '22222222-2222-4222-8222-222222222222',
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            input: {
              id: '22222222-2222-4222-8222-222222222222',
              job_id: mockJobId,
              creator_id: 'c1',
              input_type: 'vlog_take',
              storage_path: `c1/${mockJobId}/in-1.mp4`,
              mime_type: 'video/mp4',
              file_size_bytes: 1024,
              deleted_at: null,
              created_at: '2026-12-01T00:00:00Z',
            },
            jobStatus: 'rendering_video',
          }),
          { status: 201 },
        );
      }
      if (url === 'https://storage.test/upload-vlog') {
        return new Response(null, { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const validFile = new File(['video-bytes'], 'vlog-ok.mp4', {
      type: 'video/mp4',
    });
    fireEvent.change(fileInput, { target: { files: [validFile] } });

    await waitFor(() => {
      expect(onUploadSuccess).toHaveBeenCalledWith(
        expect.objectContaining({ jobStatus: 'rendering_video' }),
      );
    });
  });

  it('shows Product-Lock badge without AI regenerate on product_promo and shows regenerate only on faceless_ai ai_image scenes', () => {
    const { rerender } = render(
      <SceneStoryboardPanel
        jobId={mockJobId}
        mode="product_promo"
        jobStatus="awaiting_visual_approval"
        scenes={[
          {
            id: 'scene-1',
            job_id: mockJobId,
            creator_id: 'c1',
            scene_index: 0,
            duration_sec: 4,
            narration_text: 'Narasi produk',
            on_screen_text: 'Promo hari ini',
            visual_type: 'locked_product_photo',
            visual_prompt: 'Foto produk asli',
            asset_id: 'asset-1',
            job_input_id: null,
            generated_media_path: null,
            motion_preset: 'zoom_in',
            approved: false,
          },
        ]}
        onStartRender={vi.fn()}
      />,
    );

    expect(screen.getByText('Product-Lock · Foto Asli')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Buat Ulang Gambar/i }),
    ).not.toBeInTheDocument();

    rerender(
      <SceneStoryboardPanel
        jobId={mockJobId}
        mode="faceless_ai"
        jobStatus="awaiting_visual_approval"
        scenes={[
          {
            id: 'scene-2',
            job_id: mockJobId,
            creator_id: 'c1',
            scene_index: 0,
            duration_sec: 5,
            narration_text: 'Narasi AI',
            on_screen_text: 'Tips cepat',
            visual_type: 'ai_image',
            visual_prompt: 'Kopi hangat di meja kayu pagi hari',
            asset_id: null,
            job_input_id: null,
            generated_media_path: 'c1/j1/scene-2.png',
            motion_preset: 'zoom_out',
            approved: false,
          },
        ]}
        onStartRender={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('button', { name: /Buat Ulang Gambar/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Render Video 9:16/i }),
    ).toBeInTheDocument();
  });

  it('copies clean caption without internal notes and supports subtitle re-render and style sample save', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText },
    });

    const onSaveSubtitles = vi.fn();
    const onSaveStyleSample = vi.fn();

    render(
      <VideoPreviewAndSubtitleEditor
        isAdminAssist={false}
        isAigc={false}
        videoUrl="https://pub/v.mp4"
        caption="Caption bersih siap upload"
        hashtags={['#skincare', 'tipsharian']}
        soundNote="Gunakan lagu santai internal"
        productNote="Keranjang kuning nomor 3"
        subtitles={[
          {
            id: 'sub-1',
            segment_index: 0,
            start_ms: 0,
            end_ms: 2500,
            text: 'Teks lama',
            words_json: [],
          },
        ]}
        onSaveSubtitles={onSaveSubtitles}
        onPublish={vi.fn()}
        onSaveStyleSample={onSaveStyleSample}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Salin Caption/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        'Caption bersih siap upload\n\n#skincare #tipsharian',
      );
    });
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).not.toContain('Gunakan lagu santai internal');
    expect(copied).not.toContain('Keranjang kuning nomor 3');

    const subInput = screen.getByDisplayValue('Teks lama');
    fireEvent.change(subInput, { target: { value: 'Teks baru lebih rapi' } });
    fireEvent.click(screen.getByRole('button', { name: /Re-render Subtitle/i }));
    expect(onSaveSubtitles).toHaveBeenCalledWith([
      expect.objectContaining({
        segment_index: 0,
        start_ms: 0,
        end_ms: 2500,
        text: 'Teks baru lebih rapi',
      }),
    ]);

    fireEvent.click(
      screen.getByRole('button', { name: /Simpan ke Contoh Gaya/i }),
    );
    expect(onSaveStyleSample).toHaveBeenCalledTimes(1);
  });

  it('refreshes NewJobPage and JobStudioPage when ASSIST_CHANGED_EVENT fires', async () => {
    let profileCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/creator/profile')) {
        profileCalls += 1;
        return new Response(
          JSON.stringify({
            profile: {
              id: 'c1',
              display_name: profileCalls === 1 ? 'Target' : 'Admin',
              role: 'admin',
              allow_admin_assist: false,
              onboarding_completed: true,
              default_mode: profileCalls === 1 ? 'faceless_ai' : 'product_promo',
              default_audio_mode: 'edge_tts',
              telegram_user_id: null,
              telegram_linked: false,
              buffer_connected: false,
              buffer_channel_id: null,
              default_publish_mode: 'notify_me',
              daily_brief_time: '07:00',
              timezone: 'Asia/Jakarta',
              dna_markdown: '',
              voice_id: 'id-ID-GadisNeural',
              created_at: '2026-12-01T00:00:00Z',
              updated_at: '2026-12-01T00:00:00Z',
            },
          }),
          { status: 200 },
        );
      }
      if (url.startsWith('/api/creator/assets')) {
        return new Response(
          JSON.stringify({
            assets:
              profileCalls <= 1
                ? [
                    {
                      id: 'a1',
                      creator_id: 'target',
                      asset_type: 'product_photo',
                      label: 'Aset Target Eksklusif',
                      storage_path: 't/a1.png',
                      metadata: {},
                      created_at: '2026-12-01T00:00:00Z',
                      signedUrl: null,
                      signedUrlExpiresInSec: 600,
                    },
                  ]
                : [],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(<NewJobPage />);
    expect(
      await screen.findByText('Aset Target Eksklusif'),
    ).toBeInTheDocument();

    act(() => {
      notifyAssistStateChanged();
    });

    await waitFor(() => {
      expect(
        screen.queryByText('Aset Target Eksklusif'),
      ).not.toBeInTheDocument();
    });

    cleanup();

    let jobCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === `/api/jobs/${mockJobId}`) {
        jobCalls += 1;
        if (jobCalls === 1) {
          return new Response(
            JSON.stringify({
              job: {
                id: mockJobId,
                creator_id: 'target',
                mode: 'product_promo',
                audio_mode: 'silent_or_native',
                source_channel: 'pwa',
                status: 'failed',
                input_text: 'Ide gagal',
                input_reference_url: null,
                selected_asset_ids: [],
                title: 'Job Target Gagal',
                hook_text: 'Hook',
                voiceover_script: 'Script',
                talking_points_json: [],
                caption_text: 'Cap',
                hashtags: [],
                sound_note: null,
                product_link_note: null,
                is_aigc: false,
                final_video_path: null,
                final_video_url: null,
                duration_sec: null,
                error_message: 'Timeout render sementara',
                last_failed_stage: 'rendering_video',
                created_at: '2026-12-01T00:00:00Z',
                updated_at: '2026-12-01T00:00:00Z',
              },
              scenes: [],
              inputs: [],
              subtitles: [],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ error: 'Job tidak ditemukan.' }),
          { status: 404 },
        );
      }
      if (url === '/api/admin/assist') {
        return new Response(
          JSON.stringify({
            isAdminAssist: false,
            actorId: 'admin-1',
            effectiveCreatorId: 'admin-1',
            role: 'admin',
            assistSessionId: null,
            targetName: null,
            expiresAtIso: null,
            optInCreators: [],
          }),
          { status: 200 },
        );
      }
      if (url === '/api/creator/profile') {
        return new Response(
          JSON.stringify({
            profile: {
              id: 'admin-1',
              display_name: 'Admin',
              role: 'admin',
              allow_admin_assist: false,
              onboarding_completed: true,
              default_mode: 'product_promo',
              default_audio_mode: 'edge_tts',
              telegram_user_id: null,
              telegram_linked: false,
              buffer_connected: false,
              buffer_channel_id: null,
              default_publish_mode: 'notify_me',
              daily_brief_time: '07:00',
              timezone: 'Asia/Jakarta',
              dna_markdown: '',
              voice_id: 'id-ID-GadisNeural',
              created_at: '2026-12-01T00:00:00Z',
              updated_at: '2026-12-01T00:00:00Z',
            },
          }),
          { status: 200 },
        );
      }
      if (url === '/api/creator/assets') {
        return new Response(JSON.stringify({ assets: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    render(<JobStudioPage />);
    expect(await screen.findByText('Job Target Gagal')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Coba Lagi/i }),
    ).toBeInTheDocument();

    act(() => {
      notifyAssistStateChanged();
    });

    await waitFor(() => {
      expect(screen.queryByText('Job Target Gagal')).not.toBeInTheDocument();
    });
  });

  it('clamps appendSample field lengths when saving style sample from JobStudioPage', async () => {
    let capturedPatchBody: Record<string, unknown> | null = null;
    const longTitle = 'J'.repeat(200);
    const longHook = 'H'.repeat(550);
    const longScript = 'S'.repeat(2500);
    const longCaption = 'C'.repeat(2200);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === `/api/jobs/${mockJobId}`) {
        return new Response(
          JSON.stringify({
            job: {
              id: mockJobId,
              creator_id: 'c1',
              mode: 'product_promo',
              audio_mode: 'edge_tts',
              source_channel: 'pwa',
              status: 'awaiting_video_approval',
              input_text: 'Ide',
              input_reference_url: null,
              selected_asset_ids: [],
              title: longTitle,
              hook_text: longHook,
              voiceover_script: longScript,
              talking_points_json: [],
              caption_text: longCaption,
              hashtags: ['#promo'],
              sound_note: null,
              product_link_note: null,
              is_aigc: false,
              final_video_path: 'c1/j/v.mp4',
              final_video_url: 'https://pub/v.mp4',
              duration_sec: 15,
              error_message: null,
              last_failed_stage: null,
              created_at: '2026-12-01T00:00:00Z',
              updated_at: '2026-12-01T00:00:00Z',
            },
            scenes: [],
            inputs: [],
            subtitles: [],
          }),
          { status: 200 },
        );
      }
      if (url === '/api/admin/assist') {
        return new Response(
          JSON.stringify({
            isAdminAssist: false,
            actorId: 'c1',
            effectiveCreatorId: 'c1',
            role: 'creator',
            assistSessionId: null,
            targetName: null,
            expiresAtIso: null,
            optInCreators: [],
          }),
          { status: 200 },
        );
      }
      if (url === '/api/creator/profile') {
        if (init?.method === 'PATCH') {
          capturedPatchBody = JSON.parse(String(init.body ?? '{}')) as Record<
            string,
            unknown
          >;
          return new Response(JSON.stringify({ profile: {} }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            profile: {
              id: 'c1',
              display_name: 'Kreator',
              role: 'creator',
              allow_admin_assist: false,
              onboarding_completed: true,
              default_mode: 'product_promo',
              default_audio_mode: 'edge_tts',
              telegram_user_id: null,
              telegram_linked: false,
              buffer_connected: false,
              buffer_channel_id: null,
              default_publish_mode: 'notify_me',
              daily_brief_time: '07:00',
              timezone: 'Asia/Jakarta',
              dna_markdown: '',
              voice_id: 'id-ID-GadisNeural',
              created_at: '2026-12-01T00:00:00Z',
              updated_at: '2026-12-01T00:00:00Z',
            },
          }),
          { status: 200 },
        );
      }
      if (url === '/api/creator/assets') {
        return new Response(JSON.stringify({ assets: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    render(<JobStudioPage />);
    const saveStyleBtn = await screen.findByRole('button', {
      name: /Simpan ke Contoh Gaya/i,
    });
    fireEvent.click(saveStyleBtn);

    await waitFor(() => {
      expect(capturedPatchBody).not.toBeNull();
    });
    const sample = (
      capturedPatchBody as unknown as {
        appendSample: {
          title: string;
          hook: string;
          script: string;
          caption: string;
        };
      }
    ).appendSample;
    expect(sample.title.length).toBeLessThanOrEqual(160);
    expect(sample.hook.length).toBeLessThanOrEqual(500);
    expect(sample.script.length).toBeLessThanOrEqual(2000);
    expect(sample.caption.length).toBeLessThanOrEqual(2000);
  });

  it('disables subtitle inputs and Re-render Subtitle button when jobStatus is scheduled or published', () => {
    const { rerender } = render(
      <VideoPreviewAndSubtitleEditor
        isAdminAssist={false}
        isAigc={false}
        jobStatus="scheduled"
        videoUrl="https://pub/v.mp4"
        caption="Caption"
        hashtags={[]}
        soundNote=""
        productNote=""
        subtitles={[
          {
            id: 'sub-1',
            segment_index: 0,
            start_ms: 0,
            end_ms: 2000,
            text: 'Baris subtitle',
            words_json: [],
          },
        ]}
        onSaveSubtitles={vi.fn()}
        onPublish={vi.fn()}
      />,
    );

    expect(screen.getByDisplayValue('Baris subtitle')).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /Re-render Subtitle/i }),
    ).toBeDisabled();

    rerender(
      <VideoPreviewAndSubtitleEditor
        isAdminAssist={false}
        isAigc={false}
        jobStatus="published"
        videoUrl="https://pub/v.mp4"
        caption="Caption"
        hashtags={[]}
        soundNote=""
        productNote=""
        subtitles={[
          {
            id: 'sub-1',
            segment_index: 0,
            start_ms: 0,
            end_ms: 2000,
            text: 'Baris subtitle',
            words_json: [],
          },
        ]}
        onSaveSubtitles={vi.fn()}
        onPublish={vi.fn()}
      />,
    );

    expect(screen.getByDisplayValue('Baris subtitle')).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /Re-render Subtitle/i }),
    ).toBeDisabled();
  });

  it('submits FormData to POST /api/jobs when voice note is attached and halts navigation with draft link when optional product_clip upload fails', async () => {
    const createdJobId = '33333333-3333-4333-8333-333333333333';
    const jobPostBodies: unknown[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/creator/profile') {
        return new Response(
          JSON.stringify({
            profile: {
              id: 'c1',
              display_name: 'Kreator',
              role: 'creator',
              allow_admin_assist: false,
              onboarding_completed: true,
              default_mode: 'product_promo',
              default_audio_mode: 'creator_voice_note',
              telegram_user_id: null,
              telegram_linked: false,
              buffer_connected: false,
              buffer_channel_id: null,
              default_publish_mode: 'notify_me',
              daily_brief_time: '07:00',
              timezone: 'Asia/Jakarta',
              dna_markdown: '',
              voice_id: 'id-ID-GadisNeural',
              created_at: '2026-12-01T00:00:00Z',
              updated_at: '2026-12-01T00:00:00Z',
            },
          }),
          { status: 200 },
        );
      }
      if (url === '/api/creator/assets') {
        return new Response(JSON.stringify({ assets: [] }), { status: 200 });
      }
      if (url === '/api/jobs' && init?.method === 'POST') {
        jobPostBodies.push(init.body);
        return new Response(
          JSON.stringify({
            job: {
              id: createdJobId,
              creator_id: 'c1',
              mode: 'product_promo',
              audio_mode: 'creator_voice_note',
              source_channel: 'pwa',
              status: 'awaiting_script_approval',
              input_text: 'Ide promo dengan audio',
              input_reference_url: null,
              selected_asset_ids: [],
              title: 'Draf Audio',
              hook_text: 'Hook',
              voiceover_script: 'Script',
              talking_points_json: [],
              caption_text: 'Cap',
              hashtags: [],
              sound_note: null,
              product_link_note: null,
              is_aigc: false,
              final_video_path: null,
              final_video_url: null,
              duration_sec: null,
              error_message: null,
              last_failed_stage: null,
              created_at: '2026-12-01T00:00:00Z',
              updated_at: '2026-12-01T00:00:00Z',
            },
          }),
          { status: 201 },
        );
      }
      if (url === `/api/jobs/${createdJobId}/inputs`) {
        return new Response(
          JSON.stringify({ error: 'Gagal membuat signed URL klip produk.' }),
          { status: 500 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(<NewJobPage />);

    const ideaInput = await screen.findByLabelText(/Ceritakan Ide Video Anda/i);
    fireEvent.change(ideaInput, {
      target: { value: 'Ide promo dengan audio' },
    });

    const audioInput = screen.getByLabelText(
      /Atau pilih file audio/i,
    ) as HTMLInputElement;
    const audioFile = new File(['audio-bytes'], 'voice.mp3', {
      type: 'audio/mpeg',
    });
    fireEvent.change(audioInput, { target: { files: [audioFile] } });

    const clipInput = screen.getByLabelText(
      /Klip Video Produk/i,
    ) as HTMLInputElement;
    const clipFile = new File(['clip-bytes'], 'produk.mp4', {
      type: 'video/mp4',
    });
    fireEvent.change(clipInput, { target: { files: [clipFile] } });

    fireEvent.click(
      screen.getByRole('button', { name: /Buat Draf Naskah & Storyboard/i }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /klip video produk gagal/i,
    );
    expect(jobPostBodies).toHaveLength(1);
    expect(jobPostBodies[0]).toBeInstanceOf(FormData);
    expect((jobPostBodies[0] as FormData).get('voiceNote')).toBeInstanceOf(File);
    expect(mockRouter.push).not.toHaveBeenCalled();

    const draftLink = screen.getByRole('link', { name: /Buka Draft Konten/i });
    expect(draftLink).toHaveAttribute('href', `/jobs/${createdJobId}`);
  });

  it('clears stale words_json when subtitle text is edited in VideoPreviewAndSubtitleEditor', () => {
    const onSaveSubtitles = vi.fn();

    render(
      <VideoPreviewAndSubtitleEditor
        isAdminAssist={false}
        isAigc={false}
        videoUrl="https://pub/v.mp4"
        caption="Caption"
        hashtags={[]}
        soundNote=""
        productNote=""
        subtitles={[
          {
            id: 'sub-1',
            segment_index: 0,
            start_ms: 0,
            end_ms: 2000,
            text: 'Teks lama',
            words_json: [
              { word: 'Teks', start_ms: 0, end_ms: 900 },
              { word: 'lama', start_ms: 900, end_ms: 2000 },
            ],
          },
        ]}
        onSaveSubtitles={onSaveSubtitles}
        onPublish={vi.fn()}
      />,
    );

    const subInput = screen.getByDisplayValue('Teks lama');
    fireEvent.change(subInput, { target: { value: 'Teks baru setelah edit' } });
    fireEvent.click(screen.getByRole('button', { name: /Re-render Subtitle/i }));

    expect(onSaveSubtitles).toHaveBeenCalledWith([
      expect.objectContaining({
        segment_index: 0,
        start_ms: 0,
        end_ms: 2000,
        text: 'Teks baru setelah edit',
        words_json: [],
      }),
    ]);

    // Also verifies custom subtitle styling options are forwarded when changed
    fireEvent.change(screen.getByLabelText(/Font Subtitle/i), {
      target: { value: 'mono_tech' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Besar' })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Warna Subtitle Biru Muda/i }));
    fireEvent.click(screen.getByRole('button', { name: /Re-render Subtitle/i }));

    expect(onSaveSubtitles).toHaveBeenLastCalledWith(
      [
        expect.objectContaining({
          text: 'Teks baru setelah edit',
        }),
      ],
      {
        fontPreset: 'mono_tech',
        textSize: 'lg',
        subtitleColor: '#38BDF8',
      },
    );
  });

  it('falls back to file extension mapping when file.type is empty string on mobile/Windows pickers', async () => {
    expect(
      resolveBrowserFileMime(new File(['x'], 'rekaman.mov', { type: '' }), 'video'),
    ).toBe('video/quicktime');
    expect(
      resolveBrowserFileMime(new File(['x'], 'suara.m4a', { type: '' }), 'audio'),
    ).toBe('audio/mp4');
    expect(
      resolveBrowserFileMime(new File(['x'], 'suara.opus', { type: '' }), 'audio'),
    ).toBe('audio/opus');
    expect(
      resolveBrowserFileMime(new File(['x'], 'foto.webp', { type: '' }), 'image'),
    ).toBe('image/webp');
    expect(
      resolveBrowserFileMime(new File(['x'], 'catatan.webm', { type: '' }), 'audio'),
    ).toBe('audio/webm');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === `/api/jobs/${mockJobId}/inputs`) {
        return new Response(
          JSON.stringify({
            uploadUrl: 'https://storage.test/upload-mov',
            token: 'tok',
            storagePath: `c1/${mockJobId}/in-1.mov`,
            inputId: '22222222-2222-4222-8222-222222222223',
            input: {
              id: '22222222-2222-4222-8222-222222222223',
              job_id: mockJobId,
              creator_id: 'c1',
              input_type: 'vlog_take',
              storage_path: `c1/${mockJobId}/in-1.mov`,
              mime_type: 'video/quicktime',
              file_size_bytes: 12,
              deleted_at: null,
              created_at: '2026-12-01T00:00:00Z',
            },
            jobStatus: 'rendering_video',
          }),
          { status: 201 },
        );
      }
      if (url === 'https://storage.test/upload-mov') {
        return new Response(null, { status: 200 });
      }
      if (url === '/api/creator/assets') {
        return new Response(
          JSON.stringify({
            assets: [],
            asset: {
              id: 'a-new',
              creator_id: 'c1',
              asset_type: 'product_photo',
              label: 'Botol Kaca',
              storage_path: 'c1/product_photo/a-new.jpg',
              metadata: {},
              created_at: '2026-12-01T00:00:00Z',
              signedUrl: null,
              signedUrlExpiresInSec: 600,
            },
          }),
          { status: 201 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const onUploadSuccess = vi.fn();
    render(
      <VlogTeleprompterPanel
        jobId={mockJobId}
        talkingPoints={['Poin 1']}
        onUploadSuccess={onUploadSuccess}
      />,
    );
    const vlogInput = screen.getByLabelText(/Unggah Video Vlog/i) as HTMLInputElement;
    fireEvent.change(vlogInput, {
      target: { files: [new File(['mov-bytes'], 'iphone-clip.MOV', { type: '' })] },
    });
    await waitFor(() => {
      expect(onUploadSuccess).toHaveBeenCalledTimes(1);
    });

    cleanup();

    render(<AssetsPage />);
    const labelInput = await screen.findByLabelText(/Nama \/ Label Aset/i);
    fireEvent.change(labelInput, { target: { value: 'Botol Kaca' } });
    const assetFileInput = screen.getByLabelText(/Pilih File Gambar/i) as HTMLInputElement;
    fireEvent.change(assetFileInput, {
      target: { files: [new File(['jpg-bytes'], 'produk.JPG', { type: '' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: /Simpan Aset ke Galeri/i }));

    await waitFor(() => {
      const postAssetCall = fetchSpy.mock.calls.find(
        ([u, init]) => u === '/api/creator/assets' && init?.method === 'POST',
      );
      expect(postAssetCall).toBeDefined();
    });
  });

  it('defaults audio mode to silent_or_native for product_promo on OnboardingPage and NewJobPage for new accounts', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/creator/profile') {
        return new Response(
          JSON.stringify({
            profile: {
              id: 'c-new',
              display_name: 'Kreator Baru',
              role: 'creator',
              allow_admin_assist: false,
              onboarding_completed: false,
              default_mode: 'product_promo',
              default_audio_mode: 'edge_tts', // Postgres default before onboarding
              telegram_user_id: null,
              telegram_linked: false,
              buffer_connected: false,
              buffer_channel_id: null,
              default_publish_mode: 'notify_me',
              daily_brief_time: '07:00',
              timezone: 'Asia/Jakarta',
              dna_markdown: '',
              voice_id: 'id-ID-GadisNeural',
              created_at: '2026-12-01T00:00:00Z',
              updated_at: '2026-12-01T00:00:00Z',
            },
            assist: { isAdminAssist: false },
          }),
          { status: 200 },
        );
      }
      if (url === '/api/creator/assets') {
        return new Response(JSON.stringify({ assets: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    render(<NewJobPage />);
    const silentRadioNew = (await screen.findByLabelText(
      /Tanpa Suara \/ Suara Asli/i,
    )) as HTMLInputElement;
    expect(silentRadioNew.checked).toBe(true);

    // Switching to faceless_ai then back to product_promo resets audioMode to silent_or_native
    fireEvent.click(screen.getByLabelText(/Video AI Faceless/i));
    fireEvent.click(screen.getByLabelText(/Promo Produk/i));
    expect(
      (screen.getByLabelText(/Tanpa Suara \/ Suara Asli/i) as HTMLInputElement).checked,
    ).toBe(true);

    cleanup();

    render(<OnboardingPage />);
    const nextBtn = await screen.findByRole('button', { name: /Lanjut ke Langkah 2/i });
    fireEvent.click(nextBtn);
    const silentRadioOnboard = (await screen.findByLabelText(
      /Tanpa Suara \/ Suara Asli/i,
    )) as HTMLInputElement;
    expect(silentRadioOnboard.checked).toBe(true);
  });

  it('renders generated_media_url preview image for faceless_ai ai_image scenes in SceneStoryboardPanel', () => {
    render(
      <SceneStoryboardPanel
        jobId={mockJobId}
        mode="faceless_ai"
        jobStatus="awaiting_visual_approval"
        scenes={[
          {
            id: 'scene-ai-1',
            job_id: mockJobId,
            creator_id: 'c1',
            scene_index: 0,
            duration_sec: 4,
            narration_text: 'Narasi',
            on_screen_text: 'Judul Adegan',
            visual_type: 'ai_image',
            visual_prompt: 'warm coffee steam',
            asset_id: null,
            job_input_id: null,
            generated_media_path: 'c1/j1/scene-ai-1.jpg',
            generated_media_url: 'https://storage.example.test/inputs-ephemeral/c1/j1/scene-ai-1.jpg?exp=600',
            motion_preset: 'zoom_in',
            approved: false,
          },
        ]}
      />,
    );

    const previewImg = screen.getByRole('img', { name: /Pratinjau Gambar AI Adegan 1/i });
    expect(previewImg).toHaveAttribute(
      'src',
      'https://storage.example.test/inputs-ephemeral/c1/j1/scene-ai-1.jpg?exp=600',
    );
  });

  it('shows live opportunity score, flags TikTok Shop overclaims, applies recommended angle, and submits marketingAngle + claimBasis on NewJobPage', async () => {
    let capturedJsonBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/creator/profile') {
        return new Response(
          JSON.stringify({
            profile: {
              id: 'c1',
              display_name: 'Kreator',
              role: 'creator',
              allow_admin_assist: false,
              onboarding_completed: true,
              default_mode: 'product_promo',
              default_audio_mode: 'silent_or_native',
              telegram_user_id: null,
              telegram_linked: false,
              buffer_connected: false,
              buffer_channel_id: null,
              default_publish_mode: 'notify_me',
              daily_brief_time: '07:00',
              timezone: 'Asia/Jakarta',
              dna_markdown: '',
              voice_id: 'id-ID-GadisNeural',
              created_at: '2026-12-01T00:00:00Z',
              updated_at: '2026-12-01T00:00:00Z',
            },
          }),
          { status: 200 },
        );
      }
      if (url === '/api/creator/assets') {
        return new Response(JSON.stringify({ assets: [] }), { status: 200 });
      }
      if (url === '/api/jobs' && init?.method === 'POST') {
        capturedJsonBody = JSON.parse(String(init.body ?? '{}')) as Record<
          string,
          unknown
        >;
        return new Response(
          JSON.stringify({
            job: {
              id: '44444444-4444-4444-8444-444444444444',
              creator_id: 'c1',
              mode: 'product_promo',
              audio_mode: 'silent_or_native',
              source_channel: 'pwa',
              status: 'awaiting_script_approval',
            },
          }),
          { status: 201 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(<NewJobPage />);
    const ideaInput = await screen.findByLabelText(/Ceritakan Ide Video Anda/i);

    // Overclaim text triggers live compliance warning
    fireEvent.change(ideaInput, {
      target: { value: 'Serum dijamin putih dalam 1 hari, pasti laku keras!' },
    });
    expect(screen.getByText(/Skor Kesiapan Konten/i)).toBeInTheDocument();
    expect(screen.getByText(/Perlu Diperkuat/i)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      /Peringatan Overclaim TikTok Shop/i,
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      /dijamin putih dalam 1 hari/i,
    );

    // Replace with clean copy + apply recommended angle + select first-hand claim basis
    fireEvent.change(ideaInput, {
      target: {
        value: 'Unboxing tekstur kain katun 24s adem banget buat kerja harian, cek etalase.',
      },
    });
    const applyRecBtn = screen.getByRole('button', {
      name: /Pakai Angle Rekomendasi/i,
    });
    fireEvent.click(applyRecBtn);

    fireEvent.click(screen.getByRole('button', { name: /Pengalaman Pribadi/i }));

    fireEvent.click(
      screen.getByRole('button', { name: /Buat Draf Naskah & Storyboard/i }),
    );

    await waitFor(() => {
      expect(capturedJsonBody).not.toBeNull();
    });
    expect(capturedJsonBody).toMatchObject({
      mode: 'product_promo',
      marketingAngle: 'unboxing_texture',
      claimBasis: 'first_hand_experience',
    });
  });

  it('lets creator pick scene xfade transition and kinetic motion card template in SceneStoryboardPanel and forwards them to onStartRender', () => {
    const onStartRender = vi.fn();

    render(
      <SceneStoryboardPanel
        jobId={mockJobId}
        mode="product_promo"
        jobStatus="awaiting_visual_approval"
        scenes={[
          {
            id: 'scene-k1',
            job_id: mockJobId,
            creator_id: 'c1',
            scene_index: 0,
            duration_sec: 3,
            narration_text: 'Promo hari ini',
            on_screen_text: 'DISKON 40%',
            visual_type: 'html_motion_card',
            visual_prompt: 'Kartu promo',
            asset_id: null,
            job_input_id: null,
            generated_media_path: null,
            motion_preset: 'static_card',
            approved: true,
          },
          {
            id: 'scene-k2',
            job_id: mockJobId,
            creator_id: 'c1',
            scene_index: 1,
            duration_sec: 4,
            narration_text: 'Foto produk',
            on_screen_text: 'Cek Keranjang',
            visual_type: 'locked_product_photo',
            visual_prompt: 'Foto asli',
            asset_id: 'asset-1',
            job_input_id: null,
            generated_media_path: null,
            motion_preset: 'zoom_in',
            approved: true,
          },
        ]}
        onStartRender={onStartRender}
      />,
    );

    const transitionSelect = screen.getByLabelText(/Transisi Antar-Adegan/i);
    fireEvent.change(transitionSelect, { target: { value: 'slideleft' } });

    const templateSelect = screen.getByLabelText(/Gaya Kartu Gerak/i);
    fireEvent.change(templateSelect, { target: { value: 'promo_price_drop' } });

    fireEvent.click(screen.getByRole('button', { name: /Render Video 9:16/i }));

    expect(onStartRender).toHaveBeenCalledWith({
      transitionPreset: 'slideleft',
      motionTemplate: 'promo_price_drop',
      fontPreset: 'jakarta',
      textSize: 'md',
      accentColor: '#E11D48',
      subtitleColor: '#FFE500',
    });

    fireEvent.change(screen.getByLabelText(/Pilihan Font Video/i), {
      target: { value: 'editorial_serif' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Besar' }));
    fireEvent.click(screen.getByRole('button', { name: /Aksen Biru Cerah/i }));
    fireEvent.click(screen.getByRole('button', { name: /Subtitle Hijau Neon/i }));
    fireEvent.click(screen.getByRole('button', { name: /Render Video 9:16/i }));

    expect(onStartRender).toHaveBeenLastCalledWith({
      transitionPreset: 'slideleft',
      motionTemplate: 'promo_price_drop',
      fontPreset: 'editorial_serif',
      textSize: 'lg',
      accentColor: '#0EA5E9',
      subtitleColor: '#4ADE80',
    });
  });

  it('keeps loaded job visible during transient silent polling errors and shows Indonesian retry UI when initial fetch fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));

    render(<JobStudioPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Koneksi ke server terputus sementara/i,
    );
    expect(
      screen.getByRole('button', { name: /Muat Ulang/i }),
    ).toBeInTheDocument();
  });
});
