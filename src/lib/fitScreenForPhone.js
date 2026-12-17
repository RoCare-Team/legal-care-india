/**
 * Fit a shared screen into a phone-shaped picture.
 *
 * The phone app fills its portrait call screen with whatever video it is sent,
 * cropping the sides. That suits a face; a 16:9 screen loses two thirds of its
 * width. So when the other side is on the app, the screen is drawn whole onto a
 * tall canvas and that is what gets sent: the app then has nothing to crop but
 * the empty bands above and below.
 *
 * Frames are read straight off the track, not drawn on a timer or animation
 * frame, because the call tab is usually in the background while its owner is
 * busy with the document, and browsers all but stop both there.
 */

// Narrower than any current phone's call area, so a phone filling its screen
// only ever trims top and bottom. Kept inside 1080p's pixel count.
const WIDTH = 960;
const HEIGHT = 2112;
// Tallest the content may be, so a narrow window stays clear of the app's name
// bar and buttons; and a nudge upwards, clear of its self-view tile.
const MAX_CONTENT_HEIGHT = HEIGHT * 0.6;
const LIFT = HEIGHT * 0.037;
const BACKGROUND = '#0B1424';

// A still page produces no new frames; repeat the last one so the far end can
// always recover from a lost packet.
const REPEAT_MS = 1000;

/**
 * @param {MediaStreamTrack} source  the captured screen (stays owned by the caller)
 * @returns {{ track: MediaStreamTrack, stop: () => void } | null}
 *   null where the browser has no frame access (Firefox, Safari) — the caller
 *   then sends the screen as it is.
 */
export function fitScreenForPhone(source) {
  if (
    typeof window === 'undefined'
    || !window.MediaStreamTrackProcessor
    || !window.MediaStreamTrackGenerator
    || !window.OffscreenCanvas
    || !window.VideoFrame
  ) return null;

  let reader;
  let writer;
  let track;
  let ctx;
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
  try {
    ctx = canvas.getContext('2d', { alpha: false });
    reader = new window.MediaStreamTrackProcessor({ track: source, maxBufferSize: 1 }).readable.getReader();
    track = new window.MediaStreamTrackGenerator({ kind: 'video' });
    writer = track.writable.getWriter();
  } catch {
    reader?.cancel().catch(() => {});
    track?.stop();
    return null;
  }

  let stopped = false;
  let drawn = false;
  let lastSent = 0;

  const send = async () => {
    lastSent = performance.now();
    const out = new VideoFrame(canvas, { timestamp: Math.round(lastSent * 1000) });
    try {
      await writer.write(out);
    } finally {
      out.close();
    }
  };

  const draw = (frame) => {
    const w = frame.displayWidth;
    const h = frame.displayHeight;
    const scale = Math.min(WIDTH / w, MAX_CONTENT_HEIGHT / h);
    ctx.fillStyle = BACKGROUND;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      frame,
      (WIDTH - w * scale) / 2,
      (HEIGHT - h * scale) / 2 - LIFT,
      w * scale,
      h * scale
    );
    drawn = true;
  };

  const repeat = setInterval(() => {
    if (!stopped && drawn && performance.now() - lastSent >= REPEAT_MS * 0.9) send().catch(() => {});
  }, REPEAT_MS);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(repeat);
    reader.cancel().catch(() => {});
    track.stop();
  };

  (async () => {
    while (!stopped) {
      const { value: frame, done } = await reader.read();
      if (done) break;
      try {
        if (!stopped) draw(frame);
      } finally {
        frame.close();
      }
      if (!stopped) await send();
    }
  })().catch(() => { /* the share ended underneath us */ }).finally(() => clearInterval(repeat));

  return { track, stop };
}
