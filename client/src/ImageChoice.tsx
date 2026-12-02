import { formatBytes, type ImageVersion, type PreparedImage } from './image.ts';

/**
 * Before a big photo goes into the document: keep it as it is, or make it light.
 * Plain words, with the real sizes, so the trade-off is obvious.
 */
export function ImageChoice({ image, onPick, onCancel }: { image: PreparedImage; onPick(v: ImageVersion): void; onCancel(): void }) {
  const { original, light } = image;
  const saved = light ? Math.round((1 - light.bytes / original.bytes) * 100) : 0;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="image-choice" role="dialog" aria-modal="true" aria-label="How should this picture go in?" onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
        <header>
          <img src={(light ?? original).dataUrl} alt="" className="thumb" />
          <div>
            <strong>How should this picture go in?</strong>
            <p className="muted">The picture is saved inside the document, so it travels with the file. Big pictures make the file big.</p>
          </div>
        </header>
        <div className="choices">
          {light && (
            <button type="button" className="choice recommended" autoFocus onClick={() => onPick(light)}>
              <span className="badge">Recommended</span>
              <strong>Make it light</strong>
              <span>Looks the same on screen. The document stays small, quick to open, send and share, and quick for AI assistants to read.</span>
              <span className="size">{formatBytes(light.bytes)} · {light.width} × {light.height} · {saved}% smaller</span>
            </button>
          )}
          <button type="button" className="choice" autoFocus={!light} onClick={() => onPick(original)}>
            <strong>Keep the original</strong>
            <span>Every pixel as it is. Best if people will print it or zoom in close, but the document gets heavier.</span>
            <span className="size">{formatBytes(original.bytes)}{original.width ? ` · ${original.width} × ${original.height}` : ''}</span>
          </button>
        </div>
        <footer>
          <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
        </footer>
      </div>
    </div>
  );
}
