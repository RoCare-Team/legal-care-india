'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { fitScreenForPhone } from '@/lib/fitScreenForPhone';

/**
 * useVideoCall — the WebRTC engine behind both video and audio calls inside a
 * live consultation. Pass `video: false` for an audio-only call (used by
 * AudioCallStage) — camera capture and its controls are skipped, everything
 * else (signalling, ICE, reconnect handling) is shared.
 *
 * The two browsers stream directly to each other; the server only relays the
 * handshake. Because the rest of the app is poll-based (no websockets), so is
 * the signalling: once a call is up we poll /api/consultations/[id]/call every
 * second for the other side's description and ICE candidates. While idle we
 * poll nothing — the ordinary 2s chat poll already carries `session.call`,
 * which is what makes the other side's ring show up.
 *
 * Direction matches the booking: the client rings, the lawyer accepts.
 *
 * Phases:
 *   idle       nothing happening
 *   calling    client rang, waiting for the lawyer  (client only)
 *   incoming   the lawyer is being rung             (lawyer only)
 *   connecting accepted; media still negotiating
 *   connected  both streams flowing
 *   ended      just finished — shows why, then falls back to idle
 */

const POLL_MS = 1000;

/**
 * Capture settings.
 *
 * Video is deliberately asked for at 640×360 / 24fps, not 720p. On a typical
 * Indian mobile uplink a 720p stream eats the whole pipe, audio packets start
 * queueing behind video frames, and the far end hears the hiss-and-stutter that
 * lossy Opus produces. Voice is what a legal consultation actually runs on, so
 * video gets the leftovers, not the other way round.
 *
 * Audio asks for mono at 48 kHz with the full browser cleanup chain on. Every
 * value is `ideal`, never exact — an unmet exact constraint throws
 * OverconstrainedError and the call would fail to start at all.
 */
const MEDIA = {
  video: {
    facingMode: 'user',
    width: { ideal: 640 },
    height: { ideal: 360 },
    frameRate: { ideal: 24, max: 30 },
  },
  audio: {
    echoCancellation: true,   // kills the far end's voice looping back through the speaker
    noiseSuppression: true,   // kills steady fan / traffic / line hiss
    autoGainControl: true,    // keeps a soft speaker audible without manual gain
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48000 },
  },
};

// Send-side caps. Audio is tiny and must never be starved; video takes what is
// left. 600 kbps is plenty for a talking head at 360p.
const VIDEO_MAX_BITRATE = 600_000;
const AUDIO_MAX_BITRATE = 40_000;

/**
 * Screen sharing is the opposite trade to a face: a page of text that is
 * slightly jerky is fine, one that is blurred is useless. So it gets more
 * bitrate and full resolution, and pays for it in frame rate.
 */
const SCREEN = {
  video: {
    width: { max: 1920 },
    height: { max: 1080 },
    frameRate: { ideal: 10, max: 15 },
    // Open the picker on "Window": sharing the entire screen also sends this
    // call page whenever it is in view, which is rarely what anyone means.
    displaySurface: 'window',
  },
  audio: false,
  selfBrowserSurface: 'exclude',  // the call tab itself is never worth sharing
  surfaceSwitching: 'include',    // "Share this tab instead", without stopping
};
const SCREEN_MAX_BITRATE = 1_500_000;
const SCREEN_MAX_FPS = 15;

/** Desktop browsers only — some phone browsers expose the API but always refuse. */
function screenShareSupported() {
  return typeof navigator !== 'undefined'
    && typeof navigator.mediaDevices?.getDisplayMedia === 'function'
    && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/**
 * Merge our Opus preferences into the SDP's fmtp line for the Opus payload.
 *
 * Chrome's default is `minptime=10;useinbandfec=1`, which leaves the codec free
 * to run in stereo at a low average bitrate — wasteful for one voice, and the
 * first thing to sound rough when packets drop. We pin it to mono, keep
 * in-band FEC on (lost packets get reconstructed instead of clicking), and hold
 * DTX off so the line never cuts to comfort noise mid-sentence.
 *
 * Parsed and re-emitted rather than string-appended, so nothing is duplicated
 * if the browser already set a key.
 */
function withOpusParams(sdp) {
  const rtpmap = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
  if (!rtpmap) return sdp;
  const pt = rtpmap[1];

  const wanted = {
    minptime: '10',
    useinbandfec: '1',
    usedtx: '0',
    stereo: '0',
    'sprop-stereo': '0',
    maxaveragebitrate: '32000',
    maxplaybackrate: '48000',
  };

  const fmtpLine = new RegExp(`^a=fmtp:${pt} (.*)$`, 'm');
  const existing = sdp.match(fmtpLine);

  const params = {};
  if (existing) {
    for (const pair of existing[1].split(';')) {
      const [k, v] = pair.split('=');
      if (k?.trim()) params[k.trim()] = (v ?? '').trim();
    }
  }
  Object.assign(params, wanted);

  const merged = Object.entries(params)
    .map(([k, v]) => (v === '' ? k : `${k}=${v}`))
    .join(';');

  if (existing) return sdp.replace(fmtpLine, `a=fmtp:${pt} ${merged}`);
  return sdp.replace(
    new RegExp(`^(a=rtpmap:${pt} opus/48000.*)$`, 'm'),
    `$1\r\na=fmtp:${pt} ${merged}`
  );
}

/**
 * Cap what we send, and tell the browser audio matters more than video.
 * Best-effort throughout — `setParameters` support varies by browser, and a
 * refused tweak should never take the call down with it.
 */
async function tuneSenders(pc, sharing = false) {
  for (const sender of pc.getSenders()) {
    if (!sender.track) continue;
    try {
      const params = sender.getParameters();
      if (!params.encodings?.length) params.encodings = [{}];

      if (sender.track.kind === 'video') {
        params.encodings[0].maxBitrate = sharing ? SCREEN_MAX_BITRATE : VIDEO_MAX_BITRATE;
        params.encodings[0].maxFramerate = sharing ? SCREEN_MAX_FPS : 24;
        // Under strain, drop frames rather than turn the picture to mush — and
        // for a screen, never give up resolution at all: it has to be readable.
        params.degradationPreference = sharing ? 'maintain-resolution' : 'balanced';
      } else {
        params.encodings[0].maxBitrate = AUDIO_MAX_BITRATE;
        params.encodings[0].networkPriority = 'high';
        params.encodings[0].priority = 'high';
      }

      await sender.setParameters(params);
    } catch {
      /* browser refused the tweak — the call still works, just untuned */
    }
  }
}

// How long a 'disconnected' peer gets to come back before we give up. Covers
// the other side closing their laptop or losing signal mid-call.
const RECONNECT_GRACE_MS = 15000;

// How long the handshake gets before we call it a failure.
//
// A browser will keep trying candidate pairs for the better part of a minute
// before it reports 'failed' on its own — and when there is no route between
// the two networks, every second of that is spent on a call that was never
// going to connect. Both sides sat on "Connecting…" with nothing to read.
// Twenty seconds is far longer than a working handshake needs and short
// enough to be an answer rather than a wait.
const CONNECT_TIMEOUT_MS = 20000;

// How often the recording so far is sent up while the call is running.
const FLUSH_MS = 8000;

/** Human wording for why a call stopped. */
function endMessage(reason, endedBy, viewerRole, hasTurn = true) {
  if (reason === 'rejected') return 'The lawyer declined the video call.';
  if (reason === 'unanswered') return 'No answer.';
  if (reason === 'session-ended') return 'The consultation time is over.';
  if (reason === 'failed') {
    // Without a TURN relay, mobile-data callers ring fine but can never
    // connect — worth saying so instead of a vague "connection dropped".
    return hasTurn
      ? 'The connection dropped. Please check your network and try again.'
      : 'Could not connect. This usually happens on mobile data — try Wi-Fi, or ask support to enable a TURN relay.';
  }
  if (reason === 'hangup') {
    return endedBy && endedBy !== viewerRole ? 'The other side ended the call.' : 'Call ended.';
  }
  return 'Call ended.';
}

/** Friendly text for a getUserMedia rejection. */
function mediaError(err, video = true) {
  const device = video ? 'Camera and microphone' : 'Microphone';
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return `${device} access was blocked. Allow it in your browser settings and try again.`;
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return video ? 'No camera or microphone was found on this device.' : 'No microphone was found on this device.';
  }
  if (name === 'NotReadableError') {
    return video ? 'Your camera is already in use by another app.' : 'Your microphone is already in use by another app.';
  }
  return video ? 'Could not start your camera. Please try again.' : 'Could not start your microphone. Please try again.';
}

export default function useVideoCall({ sessionId, viewerRole, call, sessionActive, video = true }) {
  const [phase, setPhase] = useState('idle');
  const [error, setError] = useState('');
  const [endNote, setEndNote] = useState('');
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [remoteLive, setRemoteLive] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  // The whole monitor is being shared, so this page may be in the picture too.
  const [sharingMonitor, setSharingMonitor] = useState(false);
  const [remoteSharing, setRemoteSharing] = useState(false);
  const [shareError, setShareError] = useState('');

  const localVideoRef = useRef(null);
  const remoteVideoRef = useRef(null);

  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const facingRef = useRef('user');
  // The captured screen while we are sharing it; null otherwise.
  const screenStreamRef = useRef(null);
  const sharePickerRef = useRef(false);
  const shareSignalRef = useRef(Promise.resolve());
  // The other side is on the phone app, which crops; and, while sharing to it,
  // the phone-shaped version of our screen that is being sent instead.
  const remoteCropsRef = useRef(false);
  const fittedRef = useRef(null);

  const callIdRef = useRef('');
  const cursorRef = useRef(0);
  const pendingIceRef = useRef([]);
  const remoteDescSetRef = useRef(false);
  const answeredRef = useRef(false);
  const phaseRef = useRef('idle');
  const hasTurnRef = useRef(true);
  const dropTimerRef = useRef(null);
  const connectTimerRef = useRef(null);

  // Recording: both sides' audio, mixed client-side via the Web Audio API into
  // one MediaStream a MediaRecorder can capture, and streamed up to the server
  // in parts while the call runs — see startRecording/finalizeRecording below.
  // `recRef` is the live recording: { id, chunks, sent }.
  const audioCtxRef = useRef(null);
  const mixDestRef = useRef(null);
  const recorderRef = useRef(null);
  const recRef = useRef(null);
  const flushTimerRef = useRef(null);
  const uploadChainRef = useRef(Promise.resolve());

  phaseRef.current = phase;
  const isClient = viewerRole === 'user';

  /* ── plumbing ─────────────────────────────────────────────────────────── */

  const post = useCallback(
    async (body) => {
      const res = await fetch(`/api/consultations/${sessionId}/call`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, ...data };
    },
    [sessionId]
  );

  /**
   * Send whatever chunks of `rec` the server has not got yet.
   *
   * Uploads run one at a time, in order (a chain of promises), because the
   * server appends each part to the file and parts landing out of order would
   * corrupt it. Best-effort throughout — a failed upload must never surface as
   * a failed call, and whatever did not go is retried on the next flush since
   * `sent` only moves forward on success. The server answers a mismatch with
   * how many chunks it holds (`expected`), which is how a lost response is
   * recovered from.
   */
  const flushRecording = useCallback(
    (rec) => {
      const run = async () => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const start = rec.sent;
          if (!rec.id || !sessionId || rec.chunks.length <= start) return;
          const batch = rec.chunks.slice(start);
          const form = new FormData();
          form.append('callId', rec.id);
          form.append('startIndex', String(start));
          form.append('chunkCount', String(batch.length));
          form.append('file', new Blob(batch, { type: 'audio/webm' }), `${rec.id}.webm`);
          try {
            const res = await fetch(`/api/consultations/${sessionId}/recording`, { method: 'POST', body: form });
            if (res.ok) {
              rec.sent = start + batch.length;
            } else if (res.status === 409) {
              const data = await res.json().catch(() => ({}));
              if (Number.isInteger(data.expected)) rec.sent = Math.min(data.expected, rec.chunks.length);
              else return;
            } else {
              return;
            }
          } catch {
            return;
          }
        }
      };
      uploadChainRef.current = uploadChainRef.current.then(run, run);
      return uploadChainRef.current;
    },
    [sessionId]
  );

  /**
   * End the recording: stop the recorder (which hands over its last chunk),
   * release the AudioContext, and send whatever is still unsent. Safe to call
   * more than once — everything is claimed synchronously up front, so a second
   * call finds nothing left to do rather than racing the first.
   */
  const finalizeRecording = useCallback(async () => {
    const recorder = recorderRef.current;
    const ctx = audioCtxRef.current;
    const rec = recRef.current;
    recorderRef.current = null;
    audioCtxRef.current = null;
    mixDestRef.current = null;
    recRef.current = null;
    if (flushTimerRef.current) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    if (recorder && recorder.state !== 'inactive') {
      await new Promise((resolve) => {
        recorder.onstop = resolve;
        try { recorder.stop(); } catch { resolve(); }
      });
    }
    if (ctx) ctx.close().catch(() => {});
    if (rec) await flushRecording(rec);
  }, [flushRecording]);

  /** Drop the peer connection and release the camera. Safe to call twice. */
  const teardown = useCallback(() => {
    finalizeRecording().catch(() => {});
    if (dropTimerRef.current) {
      clearTimeout(dropTimerRef.current);
      dropTimerRef.current = null;
    }
    if (connectTimerRef.current) {
      clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.oniceconnectionstatechange = null;
      try { pcRef.current.close(); } catch { /* already closed */ }
      pcRef.current = null;
    }
    fittedRef.current?.stop();
    fittedRef.current = null;
    remoteCropsRef.current = false;
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => { t.onended = null; t.stop(); });
      screenStreamRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((t) => t.stop());
      remoteStreamRef.current = null;
    }
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;

    cursorRef.current = 0;
    pendingIceRef.current = [];
    remoteDescSetRef.current = false;
    answeredRef.current = false;
    setRemoteLive(false);
    setReconnecting(false);
    setMicOn(true);
    setCamOn(true);
    setSharing(false);
    setRemoteSharing(false);
    setShareError('');
  }, [finalizeRecording]);

  /** Wind the call down locally and show why. `teardown` also finalises the
   * recording, so the last part goes up whichever way the call ended. */
  const finish = useCallback(
    (reason, endedBy = '') => {
      teardown();
      setEndNote(endMessage(reason, endedBy, viewerRole, hasTurnRef.current));
      setPhase('ended');
    },
    [teardown, viewerRole]
  );

  /**
   * Route one audio track into the recording mix, once. Called for the local
   * track (from attachLocalMedia) and for each remote track (from ontrack) —
   * whichever arrives, whenever it arrives, ends up in the same mixed output.
   * Best-effort: a browser without Web Audio support just doesn't get a
   * recording, the call itself is unaffected either way.
   */
  const feedRecording = useCallback((track) => {
    if (!track || track.kind !== 'audio' || !mixDestRef.current || !audioCtxRef.current) return;
    try {
      const src = audioCtxRef.current.createMediaStreamSource(new MediaStream([track]));
      src.connect(mixDestRef.current);
    } catch {
      /* one track failing to route in must not lose the rest of the mix */
    }
  }, []);

  /**
   * Start the mixed recording as soon as the two devices are connected. No-op
   * past the first call for a given call attempt.
   *
   * Every few seconds what has been recorded so far is sent up, so the server
   * already holds the call by the time it ends — a hang-up racing the final
   * upload, or a tab closed right after, costs seconds rather than everything.
   * Each browser's copy carries its own id (`-web-<role>` on the call id — the
   * call id itself is shared by both sides), so the two never append to one file.
   */
  const startRecording = useCallback(() => {
    if (recorderRef.current || !mixDestRef.current || !callIdRef.current) return;
    try {
      const mimeType = window.MediaRecorder?.isTypeSupported?.('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(mixDestRef.current.stream, { mimeType });
      const rec = { id: `${callIdRef.current}-web-${viewerRole}`, chunks: [], sent: 0 };
      recorder.ondataavailable = (e) => { if (e.data?.size) rec.chunks.push(e.data); };
      recorder.start(1000);
      recorderRef.current = recorder;
      recRef.current = rec;
      flushTimerRef.current = setInterval(() => flushRecording(rec), FLUSH_MS);
    } catch {
      /* MediaRecorder unavailable — the call still works, just unrecorded */
    }
  }, [flushRecording, viewerRole]);

  /** Build the peer connection, wired to trickle ICE through the API. */
  const createPeer = useCallback(async () => {
    const res = await fetch('/api/webrtc/ice', { cache: 'no-store' });
    const { iceServers = [], hasTurn = false } = await res.json().catch(() => ({}));
    hasTurnRef.current = hasTurn;

    const pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });
    const remote = new MediaStream();
    remoteStreamRef.current = remote;

    // Recording mixer for this call attempt — the local track is routed in by
    // attachLocalMedia, remote tracks as they arrive below.
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      audioCtxRef.current = new AudioCtx();
      mixDestRef.current = audioCtxRef.current.createMediaStreamDestination();
    } catch {
      /* Web Audio unavailable — the call still works, just unrecorded */
    }

    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      post({
        action: 'signal',
        callId: callIdRef.current,
        candidate: JSON.stringify(e.candidate.toJSON()),
      }).catch(() => { /* a lost candidate just costs one route */ });
    };

    pc.ontrack = (e) => {
      e.streams[0]?.getTracks().forEach((t) => {
        if (!remote.getTracks().includes(t)) remote.addTrack(t);
      });
      feedRecording(e.track);
      setRemoteLive(true);
    };

    const giveUp = () => {
      post({ action: 'end', reason: 'failed' }).catch(() => {});
      finish('failed');
    };

    // The handshake gets a bounded amount of time, whatever the browser thinks.
    connectTimerRef.current = setTimeout(() => {
      if (pc.connectionState !== 'connected') giveUp();
    }, CONNECT_TIMEOUT_MS);

    // ICE settles a few seconds before the connection reports 'connected'
    // (the DTLS handshake is still finishing); recording from here means a call
    // hung up in that window is not lost entirely.
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') startRecording();
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;

      // Recovered — cancel any pending give-up.
      if (state === 'connected') {
        if (dropTimerRef.current) {
          clearTimeout(dropTimerRef.current);
          dropTimerRef.current = null;
        }
        if (connectTimerRef.current) {
          clearTimeout(connectTimerRef.current);
          connectTimerRef.current = null;
        }
        setReconnecting(false);
        setPhase('connected');
        startRecording();
        return;
      }

      // The other side went quiet — their tab closed, or their signal dropped.
      // Give them a moment to come back before ending the call for both.
      if (state === 'disconnected') {
        setReconnecting(true);
        if (!dropTimerRef.current) {
          dropTimerRef.current = setTimeout(giveUp, RECONNECT_GRACE_MS);
        }
        return;
      }

      if (state === 'failed') giveUp();
    };

    pcRef.current = pc;
    return pc;
  }, [post, finish, feedRecording, startRecording]);

  /** Grab the mic (and camera, unless this is an audio-only call) and attach
   * them to the peer connection. */
  const attachLocalMedia = useCallback(async (pc) => {
    const constraints = video ? MEDIA : { audio: MEDIA.audio, video: false };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    localStreamRef.current = stream;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    stream.getAudioTracks().forEach(feedRecording);
    if (localVideoRef.current) localVideoRef.current.srcObject = stream;
    return stream;
  }, [video, feedRecording]);

  /* ── actions ──────────────────────────────────────────────────────────── */

  /** Client rings the lawyer. */
  const start = useCallback(async () => {
    if (!isClient || busy || phaseRef.current !== 'idle') return;
    setBusy(true);
    setError('');
    setEndNote('');
    try {
      const res = await post({ action: 'start' });
      if (!res.ok) {
        setError(res.error || 'Could not start the video call.');
        return;
      }
      callIdRef.current = res.call.id;
      cursorRef.current = 0;
      setPhase('calling');

      const pc = await createPeer();
      await attachLocalMedia(pc);
      const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: video });
      await pc.setLocalDescription({ type: offer.type, sdp: withOpusParams(offer.sdp) });
      await tuneSenders(pc);
      await post({
        action: 'signal',
        callId: callIdRef.current,
        offer: JSON.stringify(pc.localDescription),
      });
    } catch (err) {
      // Most often: the user denied the camera/mic prompt. Cancel the ring so
      // the other side isn't left ringing for a call we can't make.
      await post({ action: 'end' }).catch(() => {});
      teardown();
      setPhase('idle');
      setError(mediaError(err, video));
    } finally {
      setBusy(false);
    }
  }, [isClient, busy, post, createPeer, attachLocalMedia, teardown, video]);

  /** Lawyer accepts the ring — media starts, the poll finishes the handshake. */
  const accept = useCallback(async () => {
    if (isClient || busy || phaseRef.current !== 'incoming') return;
    setBusy(true);
    setError('');
    try {
      const pc = await createPeer();
      await attachLocalMedia(pc);
      const res = await post({ action: 'accept' });
      if (!res.ok) {
        teardown();
        setPhase('idle');
        setError(res.error || 'Could not join the call.');
        return;
      }
      setPhase('connecting');
    } catch (err) {
      await post({ action: 'reject' }).catch(() => {});
      teardown();
      setPhase('idle');
      setError(mediaError(err, video));
    } finally {
      setBusy(false);
    }
  }, [isClient, busy, createPeer, attachLocalMedia, post, teardown, video]);

  /** Lawyer declines the ring. */
  const reject = useCallback(async () => {
    if (isClient) return;
    setPhase('idle');
    teardown();
    await post({ action: 'reject' }).catch(() => {});
  }, [isClient, post, teardown]);

  /** Either side hangs up (also used by the caller to cancel a ring). */
  const end = useCallback(async () => {
    await post({ action: 'end' }).catch(() => {});
    finish('hangup', viewerRole);
  }, [post, finish, viewerRole]);

  /** Dismiss the "call ended" card and go back to the chat. */
  const dismiss = useCallback(() => {
    setEndNote('');
    setPhase('idle');
  }, []);

  const toggleMic = useCallback(() => {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMicOn(track.enabled);
  }, []);

  const toggleCam = useCallback(() => {
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setCamOn(track.enabled);
  }, []);

  /** Swap between the front and rear camera without renegotiating. No-op on
   * an audio-only call — there is no camera to flip. */
  const flipCamera = useCallback(async () => {
    if (!video || screenStreamRef.current) return;
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!pc || !stream) return;

    const next = facingRef.current === 'user' ? 'environment' : 'user';
    try {
      const fresh = await navigator.mediaDevices.getUserMedia({
        video: { ...MEDIA.video, facingMode: next },
        audio: false,
      });
      const newTrack = fresh.getVideoTracks()[0];
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      // Screen sharing may have taken the sender while the camera was opening.
      if (!sender || !newTrack || screenStreamRef.current) {
        fresh.getTracks().forEach((t) => t.stop());
        return;
      }
      await sender.replaceTrack(newTrack);

      const oldTrack = stream.getVideoTracks()[0];
      if (oldTrack) { stream.removeTrack(oldTrack); oldTrack.stop(); }
      stream.addTrack(newTrack);
      newTrack.enabled = camOn;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      facingRef.current = next;
      // A replaced track can come back at the browser's default bitrate.
      await tuneSenders(pc);
    } catch {
      /* no second camera — stay on the current one */
    }
  }, [camOn, video]);

  /* ── screen sharing ───────────────────────────────────────────────────── */

  /**
   * Tell the other side whether the picture is now a screen. Sent in order, one
   * at a time, so a quick stop can't be overtaken by the start before it, and
   * retried because losing one leaves them looking at a cropped screen.
   */
  const signalSharing = useCallback((on) => {
    const callId = callIdRef.current;
    const run = async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (callIdRef.current !== callId || !pcRef.current) return;
        const res = await post({ action: 'share', callId, sharing: on }).catch(() => null);
        if (res?.ok || res?.status === 409) return;
        await new Promise((resolve) => { setTimeout(resolve, 500); });
      }
    };
    shareSignalRef.current = shareSignalRef.current.then(run, run);
  }, [post]);

  /** Put the camera back where the screen was. Safe to call twice. */
  const stopShare = useCallback(async () => {
    const screen = screenStreamRef.current;
    if (!screen) return;
    screenStreamRef.current = null;
    const fitted = fittedRef.current;
    fittedRef.current = null;
    const sentTrack = fitted?.track || screen.getVideoTracks()[0];
    setSharing(false);
    signalSharing(false);

    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (localVideoRef.current) localVideoRef.current.srcObject = stream;
    try {
      const sender = pc?.getSenders().find((s) => s.track === sentTrack);
      // The camera track kept its own on/off state throughout, so a camera that
      // was off before sharing is still off now.
      if (sender) await sender.replaceTrack(stream?.getVideoTracks()[0] || null);
      if (pc) await tuneSenders(pc);
    } catch {
      /* the call went down underneath us — teardown has the rest */
    } finally {
      fitted?.stop();
      screen.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    }
  }, [signalSharing]);

  /**
   * Show our screen to the other side, in place of the camera. The track is
   * swapped on the existing connection, so nothing is renegotiated and the
   * voice never drops.
   */
  const startShare = useCallback(async () => {
    const pc = pcRef.current;
    if (!video || !pc || phaseRef.current !== 'connected') return;
    if (screenStreamRef.current || sharePickerRef.current) return;

    sharePickerRef.current = true;
    setShareError('');
    let screen = null;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia(SCREEN);
      const track = screen.getVideoTracks()[0];
      // The picker can sit open a long while; the call may be over by now.
      const sender = pcRef.current === pc && pc.getSenders().find((s) => s.track?.kind === 'video');
      if (!sender || !track || track.readyState === 'ended') {
        screen.getTracks().forEach((t) => t.stop());
        return;
      }
      track.contentHint = 'detail';
      // The browser's own "Stop sharing" bar, or the shared window closing.
      track.onended = () => { stopShare(); };
      screenStreamRef.current = screen;
      const fitted = remoteCropsRef.current ? fitScreenForPhone(track) : null;
      if (fitted) {
        fitted.track.contentHint = 'detail';
        fittedRef.current = fitted;
      }
      await sender.replaceTrack(fitted?.track || track);
      // Ended, or stopped, while the swap was in flight — already cleaned up.
      if (screenStreamRef.current !== screen) return;
      if (localVideoRef.current) localVideoRef.current.srcObject = screen;
      setSharingMonitor(track.getSettings?.().displaySurface === 'monitor');
      setSharing(true);
      signalSharing(true);
      await tuneSenders(pc, true);
    } catch (err) {
      if (screen) {
        screen.getTracks().forEach((t) => { t.onended = null; t.stop(); });
        if (screenStreamRef.current === screen) {
          screenStreamRef.current = null;
          fittedRef.current?.stop();
          fittedRef.current = null;
        }
      }
      // Closing the picker also lands here, and is not an error.
      if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError' && pcRef.current === pc) {
        setShareError('Could not share your screen. Please try again.');
      }
    } finally {
      sharePickerRef.current = false;
    }
  }, [video, stopShare, signalSharing]);

  useEffect(() => {
    if (!shareError) return undefined;
    const t = setTimeout(() => setShareError(''), 5000);
    return () => clearTimeout(t);
  }, [shareError]);

  /* ── incoming ring, from the ordinary chat poll ───────────────────────── */

  useEffect(() => {
    if (isClient || !call) return;
    if (call.status === 'ringing' && phaseRef.current === 'idle') {
      callIdRef.current = call.id;
      cursorRef.current = 0;
      setEndNote('');
      setPhase('incoming');
    } else if (call.status !== 'ringing' && phaseRef.current === 'incoming') {
      // The client hung up (or it rang out) before we picked up.
      setPhase('idle');
    }
  }, [isClient, call?.status, call?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── signalling poll (only while a call is actually up) ───────────────── */

  const signalling = phase === 'calling' || phase === 'connecting' || phase === 'connected';

  useEffect(() => {
    if (!signalling || !sessionId) return undefined;
    let alive = true;

    const tick = async () => {
      let state;
      try {
        const res = await fetch(
          `/api/consultations/${sessionId}/call?since=${cursorRef.current}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return;
        state = await res.json();
      } catch {
        return; // transient — the next tick retries
      }
      if (!alive) return;

      const remote = state.call || {};
      // A newer call started elsewhere (another tab) — this one is stale.
      if (remote.id && callIdRef.current && remote.id !== callIdRef.current) {
        finish('hangup');
        return;
      }
      if (remote.status === 'ended' || remote.status === 'idle') {
        finish(remote.endedReason || 'hangup', remote.endedBy);
        return;
      }

      setRemoteSharing(Boolean(remote.remoteSharing));
      remoteCropsRef.current = Boolean(remote.remoteCropsVideo);

      const pc = pcRef.current;
      if (!pc) return;

      try {
        // Lawyer: the client's offer arrived — answer it.
        if (!isClient && remote.offer && !answeredRef.current) {
          answeredRef.current = true;
          await pc.setRemoteDescription(JSON.parse(remote.offer));
          remoteDescSetRef.current = true;
          const answer = await pc.createAnswer();
          await pc.setLocalDescription({ type: answer.type, sdp: withOpusParams(answer.sdp) });
          await tuneSenders(pc);
          await post({
            action: 'signal',
            callId: callIdRef.current,
            answer: JSON.stringify(pc.localDescription),
          });
        }

        // Client: the lawyer's answer arrived — the handshake completes.
        if (isClient && remote.answer && !remoteDescSetRef.current) {
          await pc.setRemoteDescription(JSON.parse(remote.answer));
          remoteDescSetRef.current = true;
        }

        // ICE can arrive before the description; hold it until we can use it.
        for (const raw of state.candidates || []) {
          if (remoteDescSetRef.current) {
            await pc.addIceCandidate(JSON.parse(raw)).catch(() => {});
          } else {
            pendingIceRef.current.push(raw);
          }
        }
        if (remoteDescSetRef.current && pendingIceRef.current.length) {
          const queued = pendingIceRef.current;
          pendingIceRef.current = [];
          for (const raw of queued) {
            await pc.addIceCandidate(JSON.parse(raw)).catch(() => {});
          }
        }
        cursorRef.current = state.nextSince ?? cursorRef.current;
      } catch (err) {
        console.error('call signalling failed', err);
      }
    };

    tick();
    const t = setInterval(tick, POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [signalling, sessionId, isClient, post, finish]);

  /* ── the call can never outlive the consultation ──────────────────────── */

  useEffect(() => {
    if (sessionActive) return;
    if (phaseRef.current !== 'idle' && phaseRef.current !== 'ended') {
      finish('session-ended');
    }
  }, [sessionActive, finish]);

  // Attach streams whenever the video elements mount into a new phase.
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = screenStreamRef.current || localStreamRef.current;
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
  }, [phase, remoteLive]);

  // Release the camera if the component unmounts mid-call.
  useEffect(() => teardown, [teardown]);

  return {
    phase,
    error,
    endNote,
    busy,
    micOn,
    camOn,
    remoteLive,
    reconnecting,
    localVideoRef,
    remoteVideoRef,
    // Only the client rings, and only inside a live consultation.
    canStart: isClient && sessionActive && phase === 'idle',
    start,
    accept,
    reject,
    end,
    dismiss,
    toggleMic,
    toggleCam,
    flipCamera,
    sharing,
    sharingMonitor,
    remoteSharing,
    shareError,
    canShare: video && phase === 'connected' && screenShareSupported(),
    startShare,
    stopShare,
    clearError: () => setError(''),
  };
}
