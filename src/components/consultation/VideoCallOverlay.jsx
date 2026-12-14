'use client';

import { useEffect, useRef, useState } from 'react';
import { Video, VideoOff, PhoneOff, Loader2, Clock, Minimize2, Lock, X, MessageSquare, MonitorUp } from 'lucide-react';
import CallControls from './CallControls';
import IncomingCallCard from './IncomingCallCard';
import ChatThread from './chat/ChatThread';

/** MM:SS (H:MM:SS past an hour) from milliseconds. */
function fmt(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${m}:${s}` : `${m}:${s}`;
}

/**
 * The call clock. Counts up from when the consultation connected — that is
 * what the minutes are billed on — and turns red once the client's wallet has
 * under a minute left. Without a start time it falls back to the countdown.
 */
function CallTimer({ endsAt, startedAt }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  if (!endsAt && !startedAt) return null;
  const remaining = endsAt ? new Date(endsAt).getTime() - now : Infinity;
  const shown = startedAt ? now - new Date(startedAt).getTime() : remaining;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold tabular-nums backdrop-blur-md ${
        remaining <= 60000 ? 'bg-red-500/80 text-white' : 'bg-white/15 text-white'
      }`}
      title={remaining <= 60000 ? 'Under a minute of balance left' : 'Call duration'}
    >
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
      {fmt(shown)}
    </span>
  );
}

function Initial({ name, size = 'h-28 w-28 text-5xl' }) {
  const letter = String(name || '?').replace(/^Adv\.?\s*/i, '').trim().charAt(0).toUpperCase() || '?';
  return (
    <span
      className={`grid place-items-center rounded-full bg-gradient-to-br from-primary-light to-primary-dark font-display font-semibold text-white ring-4 ring-white/10 ${size}`}
      aria-hidden="true"
    >
      {letter}
    </span>
  );
}

/**
 * VideoCallOverlay — the full-screen call surface that sits above the chat.
 * Shared by video and audio consultations alike — pass `video={false}` for an
 * audio-only call: no camera is captured, so there's no remote video or local
 * preview to show, and the camera controls disappear from the bar.
 *
 * It stays mounted while minimized (hidden with CSS rather than unmounted) so
 * the <video> elements keep their streams and the call carries on in the
 * background while the two of them go back to typing.
 *
 * @param {object} props.call        everything returned by useVideoCall
 * @param {string} props.otherName   the other party's name
 * @param {string} [props.endsAt]    the consultation's hard end time
 * @param {string} [props.startedAt] when the consultation connected
 * @param {boolean} props.minimized
 * @param {boolean} [props.video]    false for an audio-only call
 * @param {object} [props.chat]  { sessionId, messages, viewerRole, active, onSend? }
 *   When given, a Chat button opens the conversation beside the call — to send
 *   a document or a link without hanging up. Side panel on a wide screen,
 *   full screen on a phone; the call carries on underneath either way.
 * @param {string} [props.dismissLabel]  wording on the "call ended" button. In a
 *   chat consultation the call is one leg of a session that carries on, so it
 *   really is "Back to chat"; in a video/audio consultation the call IS the
 *   session and there is no chat behind it to go back to.
 */
export default function VideoCallOverlay({
  call, otherName, endsAt, startedAt, minimized = false, onMinimize, dismissLabel = 'Back to chat', video = true,
  chat,
}) {
  const [chatOpen, setChatOpen] = useState(false);
  const { unread, markSeen } = useUnread(chat?.messages, chat?.viewerRole, chatOpen);
  const {
    phase, endNote, busy, micOn, camOn, remoteLive, reconnecting,
    localVideoRef, remoteVideoRef,
    accept, reject, end, dismiss, toggleMic, toggleCam, flipCamera,
    sharing, sharingMonitor, remoteSharing, shareError, canShare, startShare, stopShare,
  } = call;

  if (phase === 'idle') return null;

  const showChat = Boolean(chat) && chatOpen && phase !== 'ended';
  const toggleChat = chat
    ? () => setChatOpen((open) => {
      if (!open) markSeen();
      return !open;
    })
    : undefined;

  const live = phase === 'connecting' || phase === 'connected';
  // While we present, what we present takes the stage and their face steps
  // aside. Left full-size, it is also what they would be sent back whenever the
  // entire screen is shared with this page in view.
  const presenting = sharing && !remoteSharing;
  const status =
    phase === 'calling' ? 'Ringing…'
      : phase === 'incoming' ? (video ? 'Incoming video call' : 'Incoming call')
        : phase === 'connecting' ? 'Connecting…'
          : phase === 'connected'
            ? (reconnecting ? 'Reconnecting…' : remoteSharing ? 'Sharing their screen' : !video ? 'Connected' : remoteLive ? 'Connected' : 'Waiting for video…')
            : 'Call ended';

  return (
    <div
      className={`fixed inset-0 z-[70] flex bg-[#070D18] ${minimized ? 'hidden' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${video ? 'Video' : 'Audio'} call with ${otherName}`}
    >
    <div className="relative flex min-w-0 flex-1 flex-col">
      {/* Ambient glow behind everything that is not live video. */}
      <span className="pointer-events-none absolute left-1/2 top-1/3 h-[28rem] w-[28rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/30 blur-[120px]" aria-hidden="true" />

      {/* Body */}
      <div className="relative min-h-0 flex-1">
        {/* Remote video — the call itself. Always mounted while live so the
            stream survives a minimize. Audio-only has no picture to show, so
            it stays on the avatar throughout instead. */}
        {live && video && (
          <>
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              // A face fills the frame. A shared screen is shown whole, held
              // clear of the header and the controls so neither covers text.
              className={`${
                remoteSharing
                  ? 'absolute inset-x-0 top-[4.5rem] h-[calc(100%-13.75rem)] w-full object-contain'
                  : presenting
                    ? 'absolute bottom-4 right-4 z-20 h-32 w-24 rounded-2xl bg-black object-cover shadow-2xl ring-2 ring-white/20 sm:right-6 sm:h-40 sm:w-28'
                    : 'h-full w-full bg-black object-cover'
              } ${remoteLive ? '' : 'opacity-0'}`}
            />
            {!remoteLive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 text-white/70">
                <span className="relative">
                  <span className="absolute inset-0 animate-ping rounded-full bg-primary-light/30" />
                  <Initial name={otherName} />
                </span>
                <p className="flex items-center gap-2 text-sm">
                  <Loader2 className="h-4 w-4 animate-spin" /> Connecting to {otherName}…
                </p>
              </div>
            )}
            {/* The peer went quiet — we hold the call open briefly for them. */}
            {reconnecting && remoteLive && (
              <div className="absolute left-1/2 top-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-amber-500/90 px-4 py-2 text-sm font-medium text-white shadow-card-hover">
                <Loader2 className="h-4 w-4 animate-spin" />
                Reconnecting…
              </div>
            )}
          </>
        )}

        {/* Audio-only: the avatar stays put for the whole call — there is no
            picture to switch to once connected, just the far side's voice. */}
        {live && !video && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 text-white/70">
            {/* remoteVideoRef still holds the <audio> element the far side's
                voice plays through — muted from view, not from sound. */}
            <audio ref={remoteVideoRef} autoPlay className="hidden" />
            <span className="relative">
              {(!remoteLive || reconnecting) && (
                <span className="absolute inset-0 animate-ping rounded-full bg-primary-light/30" />
              )}
              <Initial name={otherName} size="h-32 w-32 text-6xl" />
            </span>
            <p className="flex items-center gap-2 text-sm">
              {!remoteLive ? (
                <><Loader2 className="h-4 w-4 animate-spin" /> Connecting to {otherName}…</>
              ) : reconnecting ? (
                <><Loader2 className="h-4 w-4 animate-spin" /> Reconnecting…</>
              ) : (
                'On call'
              )}
            </p>
          </div>
        )}

        {/* Ringing (client side) */}
        {phase === 'calling' && (
          <div className="relative flex h-full flex-col items-center justify-center gap-6 px-6 text-center">
            <span className="relative">
              <span className="absolute -inset-4 animate-ping rounded-full bg-primary-light/20" />
              <Initial name={otherName} />
            </span>
            <div>
              <h4 className="font-display text-3xl font-semibold text-white">{otherName}</h4>
              <p className="mt-1.5 text-sm text-white/60">Ringing… waiting for them to accept</p>
            </div>
            <button type="button" onClick={end} className="mt-4 flex flex-col items-center gap-2">
              <span className="grid h-16 w-16 place-items-center rounded-full bg-red-600 text-white shadow-lg shadow-red-900/40 transition-colors hover:bg-red-700">
                <PhoneOff className="h-6 w-6" />
              </span>
              <span className="text-xs font-medium text-white/70">Cancel</span>
            </button>
          </div>
        )}

        {/* Ringing (lawyer side) */}
        {phase === 'incoming' && (
          <IncomingCallCard callerName={otherName} busy={busy} onAccept={accept} onReject={reject} video={video} />
        )}

        {/* Ended */}
        {phase === 'ended' && (
          <div className="relative flex h-full flex-col items-center justify-center gap-5 px-6 text-center">
            <span className="grid h-20 w-20 place-items-center rounded-full bg-white/10 text-white/70 ring-4 ring-white/5">
              <PhoneOff className="h-8 w-8" />
            </span>
            <div>
              <h4 className="font-display text-2xl font-semibold text-white">{video ? 'Video call ended' : 'Call ended'}</h4>
              <p className="mt-1 text-sm text-white/60">{endNote}</p>
            </div>
            <button
              type="button"
              onClick={dismiss}
              className="mt-2 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-white/90"
            >
              {dismissLabel}
            </button>
          </div>
        )}

        {/* Sharing the entire screen: a preview of it here would be a picture of
            itself, forever. Say what to do next instead. */}
        {live && presenting && sharingMonitor && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 pb-28 pt-24 text-center">
            <span className="grid h-20 w-20 place-items-center rounded-full bg-white/10 text-emerald-400 ring-4 ring-white/5">
              <MonitorUp className="h-9 w-9" aria-hidden="true" />
            </span>
            <div className="max-w-md">
              <h4 className="font-display text-2xl font-semibold text-white">Your entire screen is shared</h4>
              <p className="mt-1.5 text-sm text-white/60">
                Open the document you want to show. {otherName} sees everything on your screen,
                including notifications, until you press Stop.
              </p>
            </div>
          </div>
        )}

        {/* Local preview — a picture-in-picture tile above the control bar.
            Audio-only has no camera feed to show here. */}
        {video && (live || phase === 'calling') && (
          <div
            className={`absolute overflow-hidden rounded-2xl shadow-2xl ring-2 ring-white/20 ${
              sharing && sharingMonitor ? 'hidden'
                // What we are presenting takes the stage, between header and controls.
                : presenting ? 'inset-x-4 top-32 h-[calc(100%-17.75rem)] bg-black/40 sm:inset-x-40'
                  // Their screen is what matters — tuck ourselves beside the controls.
                  : remoteSharing ? 'bottom-4 right-4 hidden h-24 w-32 bg-black lg:block'
                  : 'bg-black bottom-28 right-4 h-36 w-24 sm:bottom-32 sm:right-6 sm:h-48 sm:w-36'
            }`}
          >
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              // Mirrored like a mirror for the camera; a screen must read normally.
              className={`h-full w-full ${
                sharing ? 'object-contain' : `-scale-x-100 object-cover ${camOn ? '' : 'opacity-0'}`
              }`}
            />
            {!camOn && !sharing && (
              <div className="absolute inset-0 grid place-items-center bg-[#0B1424] text-white/50">
                <VideoOff className="h-6 w-6" />
              </div>
            )}
            <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/50 px-1.5 py-0.5 text-[10px] font-medium text-white/80">
              {sharing ? 'Your screen' : 'You'}
            </span>
          </div>
        )}

        {/* The sharer always knows they are being watched, and how to stop. */}
        {live && (sharing || shareError) && (
          <div
            role="status"
            className="absolute left-1/2 top-[4.5rem] z-10 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full bg-[#0B1424]/90 py-1.5 pl-4 pr-1.5 text-sm font-medium text-white shadow-card-hover ring-1 ring-white/15"
          >
            {sharing ? (
              <>
                <MonitorUp className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                You&apos;re sharing your screen
                <button
                  type="button"
                  onClick={stopShare}
                  className="rounded-full bg-red-600 px-3 py-1 text-xs font-semibold transition-colors hover:bg-red-700"
                >
                  Stop
                </button>
              </>
            ) : (
              <span className="py-1 pr-2.5">{shareError}</span>
            )}
          </div>
        )}
      </div>

      {/* Header — floats over the video with a fade so names stay legible. */}
      <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 bg-gradient-to-b from-black/70 to-transparent px-4 pb-10 pt-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Initial name={otherName} size="h-10 w-10 text-base ring-2" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white sm:text-base">{otherName}</p>
            <p className="flex items-center gap-1.5 text-xs text-white/65">
              {phase === 'connected' && remoteLive && !reconnecting && (
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
              )}
              {status}
              <span className="hidden items-center gap-1 text-white/40 sm:inline-flex">
                · <Lock className="h-3 w-3" aria-hidden="true" /> Private · This call may be recorded
              </span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {live && <CallTimer endsAt={endsAt} startedAt={startedAt} />}
          {/* Also in the header, so the chat is one tap away while ringing too. */}
          {chat && phase !== 'ended' && (
            <button
              type="button"
              onClick={toggleChat}
              aria-label={showChat ? 'Hide chat' : 'Open chat'}
              title={showChat ? 'Hide chat' : 'Chat — send a document without hanging up'}
              className="relative grid h-9 w-9 place-items-center rounded-full bg-white/10 text-white/80 backdrop-blur-md transition-colors hover:bg-white/20 hover:text-white"
            >
              <MessageSquare className="h-4 w-4" />
              {unread > 0 && !showChat && <UnreadBadge n={unread} />}
            </button>
          )}
          {live && onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              aria-label={dismissLabel}
              title={dismissLabel}
              className="grid h-9 w-9 place-items-center rounded-full bg-white/10 text-white/80 backdrop-blur-md transition-colors hover:bg-white/20 hover:text-white"
            >
              <Minimize2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Controls — a floating pill, like every calling app. */}
      {live && (
        <div className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center px-3 pb-5 pt-12 sm:pb-7 [&>*]:pointer-events-auto ${remoteSharing || presenting ? '' : 'bg-gradient-to-t from-black/70 to-transparent'}`}>
          <CallControls
            micOn={micOn}
            camOn={camOn}
            onToggleMic={toggleMic}
            onToggleCam={toggleCam}
            onFlipCamera={flipCamera}
            onEnd={end}
            onMinimize={onMinimize}
            onToggleChat={toggleChat}
            chatOpen={showChat}
            unread={unread}
            video={video}
            sharing={sharing}
            onToggleShare={canShare || sharing ? (sharing ? stopShare : startShare) : undefined}
          />
        </div>
      )}
    </div>

      {/* The conversation, beside the call. Full screen on a phone (the call
          keeps running behind it), a 24rem column from `sm` up. */}
      {showChat && (
        <aside className="absolute inset-0 z-30 flex flex-col bg-surface sm:static sm:w-[24rem] sm:shrink-0 sm:border-l sm:border-white/10">
          <div className="flex shrink-0 items-center gap-3 border-b border-ink/8 px-3 py-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-primary/10 text-primary">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink">Chat with {otherName}</p>
              <p className="text-[11px] text-ink/45">Documents, photos and notes — the call stays on</p>
            </div>
            <button
              type="button"
              onClick={toggleChat}
              aria-label="Back to call"
              title="Back to call"
              className="grid h-9 w-9 place-items-center rounded-full text-ink/55 transition-colors hover:bg-ink/5 hover:text-ink"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <ChatThread
            compact
            sessionId={chat.sessionId}
            messages={chat.messages || []}
            viewerRole={chat.viewerRole}
            active={chat.active}
            onSend={chat.onSend}
            empty={(
              <p className="mt-8 px-6 text-center text-xs text-ink/45">
                Nothing here yet. Attach a PDF, photo or Word file and {otherName} sees it right away.
              </p>
            )}
            footer={(
              <p className="shrink-0 border-t border-ink/8 bg-muted/50 px-4 py-3 text-center text-xs text-ink/50">
                The consultation has ended.
              </p>
            )}
          />
        </aside>
      )}
    </div>
  );
}

function UnreadBadge({ n }) {
  return (
    <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-[#070D18]">
      {n > 9 ? '9+' : n}
    </span>
  );
}

/**
 * Messages from the other side that arrived while the chat was closed. The
 * history that was already there when the call opened does not count — only
 * what is new since.
 */
function useUnread(messages, viewerRole, open) {
  const theirs = (messages || []).filter((m) => m.from && m.from !== viewerRole).length;
  const seen = useRef(theirs);
  useEffect(() => {
    if (open) seen.current = theirs;
  }, [open, theirs]);
  return {
    unread: open ? 0 : Math.max(0, theirs - seen.current),
    markSeen: () => { seen.current = theirs; },
  };
}
