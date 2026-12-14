import { useEffect, useState } from 'react';
import { FileCode, FileText, X } from 'lucide-react';
import { loadAttachment } from '../../services/attachmentStore';

function getDocumentMeta(src: string): { isImage: boolean; isVideo: boolean; label: string; ext: string; isPdf: boolean } {
  if (src.startsWith('data:image/')) return { isImage: true, isVideo: false, label: 'Gambar', ext: 'png', isPdf: false };
  if (src.startsWith('data:video/') || /\.(mp4|webm)(?:[?#].*)?$/i.test(src)) {
    const ext = src.includes('webm') ? 'webm' : 'mp4';
    return { isImage: false, isVideo: true, label: 'Video', ext, isPdf: false };
  }
  if (src.startsWith('data:application/pdf') || /\.pdf(?:[?#].*)?$/i.test(src)) {
    return { isImage: false, isVideo: false, label: 'Dokumen PDF', ext: 'pdf', isPdf: true };
  }
  if (src.startsWith('data:text/csv') || /\.csv(?:[?#].*)?$/i.test(src)) {
    return { isImage: false, isVideo: false, label: 'Berkas CSV', ext: 'csv', isPdf: false };
  }
  if (src.startsWith('data:application/zip') || /\.zip(?:[?#].*)?$/i.test(src)) {
    return { isImage: false, isVideo: false, label: 'Arsip ZIP', ext: 'zip', isPdf: false };
  }
  if (src.startsWith('data:application/json') || /\.json(?:[?#].*)?$/i.test(src)) {
    return { isImage: false, isVideo: false, label: 'Berkas JSON', ext: 'json', isPdf: false };
  }
  if (src.startsWith('data:text/') || /\.(txt|log)(?:[?#].*)?$/i.test(src)) {
    return { isImage: false, isVideo: false, label: 'Berkas Log/Teks', ext: 'txt', isPdf: false };
  }
  if (src.startsWith('data:')) return { isImage: false, isVideo: false, label: 'Berkas Lampiran', ext: 'bin', isPdf: false };
  return { isImage: true, isVideo: false, label: 'Gambar', ext: 'png', isPdf: false };
}

/** Thumbnails that open a full-size view on click, plus download links for document attachments. */
export function AttachmentGrid({ urls, size = 'md' }: { urls: string[]; size?: 'sm' | 'md' }) {
  const [resolvedUrls, setResolvedUrls] = useState<string[]>(urls);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all(
      urls.map(async (u) => {
        if (typeof u === 'string' && u.startsWith('attachment:')) {
          const id = u.slice('attachment:'.length);
          const dataUrl = await loadAttachment(id);
          return dataUrl || u;
        }
        return u;
      }),
    ).then((res) => {
      if (active) setResolvedUrls(res);
    });
    return () => {
      active = false;
    };
  }, [urls]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (resolvedUrls.length === 0) return null;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {resolvedUrls.map((src, i) => {
          const meta = getDocumentMeta(src);
          return meta.isVideo ? (
            <video
              key={i}
              src={src}
              controls
              preload="metadata"
              className={size === 'sm' ? 'h-24 w-40 rounded-md border border-line bg-black object-contain' : 'h-32 w-56 rounded-md border border-line bg-black object-contain'}
            />
          ) : meta.isImage ? (
            <button
              key={i}
              type="button"
              onClick={() => setOpen(src)}
              className="overflow-hidden rounded-md border border-line hover:border-ink"
              aria-label={`Perbesar lampiran ${i + 1}`}
            >
              <img
                src={src}
                alt={`Lampiran ${i + 1}`}
                loading="lazy"
                decoding="async"
                className={size === 'sm' ? 'h-16 w-24 object-cover' : 'h-24 w-36 object-cover'}
              />
            </button>
          ) : (
            <a
              key={i}
              href={src}
              download={`lampiran-${i + 1}.${meta.ext}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-md border border-line bg-subtle px-3 py-2 text-[11px] font-medium text-ink hover:border-ink"
            >
              {meta.isPdf ? (
                <FileText className="h-4 w-4 text-rose-600 shrink-0" />
              ) : (
                <FileCode className="h-4 w-4 text-blue-600 shrink-0" />
              )}
              <span>{meta.label} #{i + 1}</span>
            </a>
          );
        })}
      </div>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Lampiran"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-xs"
          onClick={() => setOpen(null)}
        >
          <button type="button" className="absolute right-4 top-4 rounded-md p-2 text-white hover:bg-white/10" aria-label="Tutup">
            <X className="h-5 w-5" />
          </button>
          <img
            src={open}
            alt="Lampiran diperbesar"
            decoding="async"
            className="max-h-[88vh] max-w-full rounded-md object-contain shadow-xl"
          />
        </div>
      )}
    </>
  );
}
