import { useEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize, Minimize2, Pause, Play } from "lucide-react";
import type { StudioPreview, VStreamTicket } from "@/services/studioApi";
import { t } from "@/i18n";
import { fmtTime } from "./time";
import { createPreviewRenewal, type PreviewRenewal } from "./previewRenewal";
import { useVstreamBar } from "./useVstreamBar";
import { vstreamPreview } from "./vstreamPreview";

export interface StudioControl { seek(to: number): void; play(): void; pause(): void }
export interface StudioTime { current: number; duration: number; playing: boolean }

interface YTPlayer {
  getCurrentTime(): number; getDuration(): number; getPlayerState(): number;
  seekTo(s: number, allow: boolean): void; playVideo(): void; pauseVideo(): void; destroy(): void;
}
type YTNamespace = { Player: new (el: HTMLElement, opts: object) => YTPlayer };
declare global { interface Window { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void } }

function loadYouTube(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  return new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT as YTNamespace); };
    if (!document.querySelector('script[data-studio-yt]')) {
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.dataset.studioYt = "1";
      document.head.appendChild(s);
    }
  });
}

/**
 * The studio's preview player: encrypted HLS (hls.js, loaded only in this chunk) or the uploaded file while it is
 * processing, a YouTube embed through the IFrame API, otherwise a plain embed. Reports time; takes seek/play/pause.
 */
export function StudioPlayer({ preview, onTime, onControl, overlay, guard, renew, vstreamTicket, controls = true }: {
  preview: StudioPreview;
  onTime: (time: StudioTime) => void;
  onControl: (control: StudioControl) => void;
  /** a question on screen (preview as student): playback held, controls hidden */
  overlay?: ReactNode;
  /** where a seek from the progress bar may land (preview as student) */
  guard?: (from: number, to: number) => number;
  /**
   * A fresh preview (the studio lecture, uncached). With it the signed HLS / file URL, valid for an hour, is renewed
   * in the same <video> before it expires and once when a media request is refused, keeping position and play state.
   */
  renew?: () => Promise<StudioPreview>;
  /** the address of a VStream preview (kind "vstream"), asked again before it expires */
  vstreamTicket?: () => Promise<VStreamTicket>;
  /** false: no built-in controls bar (the redesigned studio draws one under the video, with the same guard) */
  controls?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState<StudioTime>({ current: 0, duration: 0, playing: false });
  const [error, setError] = useState(false);
  const controlRef = useRef<StudioControl | null>(null);
  // the latest callbacks (the player is set up once per source; the page's callbacks change with its state)
  const callbacks = useRef({ onTime, onControl });
  useEffect(() => { callbacks.current = { onTime, onControl }; }, [onTime, onControl]);
  const renewRef = useRef(renew);
  useEffect(() => { renewRef.current = renew; }, [renew]);
  const ticketRef = useRef(vstreamTicket);
  useEffect(() => { ticketRef.current = vstreamTicket; }, [vstreamTicket]);
  const kind = preview?.kind ?? null;
  const src = preview?.src ?? "";

  useEffect(() => {
    let destroy = () => {};
    let cancelled = false;
    const report = (next: StudioTime) => { setTime(next); callbacks.current.onTime(next); };
    if ((kind === "hls" || kind === "file" || kind === "url") && videoRef.current) {
      const v = videoRef.current;
      // a renewed URL being swapped in: where to come back to (the swap's own events are not reported)
      let swapping: { at: number; play: boolean; timer: ReturnType<typeof setTimeout> } | null = null;
      let hlsInstance: { config: { startPosition: number }; loadSource(src: string): void } | null = null;
      const update = () => { if (!swapping) report({ current: v.currentTime, duration: Number.isFinite(v.duration) ? v.duration : 0, playing: !v.paused }); };
      ["timeupdate", "durationchange", "play", "pause", "seeked", "loadedmetadata"].forEach((e) => v.addEventListener(e, update));
      const renewal: PreviewRenewal | null = renewRef.current && (kind === "hls" || kind === "file") ? createPreviewRenewal({
        fetchSrc: async () => { const next = await renewRef.current?.(); return next && next.kind === kind ? next.src : null; },
        apply: (next) => {
          const at = swapping ? swapping.at : v.currentTime;
          const play = swapping ? swapping.play : !v.paused;
          if (swapping) clearTimeout(swapping.timer);
          swapping = { at, play, timer: setTimeout(safety, 15000) };
          if (hlsInstance) { hlsInstance.config.startPosition = at; hlsInstance.loadSource(next); } else v.src = next;
          return true;
        },
      }) : null;
      // never stay silent for long, but keep the position until the new source has its metadata (slow network)
      const safety = () => {
        if (!swapping) return;
        if (v.readyState < 1) swapping.timer = setTimeout(safety, 15000);
        else if (Math.abs(v.currentTime - swapping.at) > 1 && !hlsInstance) {
          v.currentTime = swapping.at;
          swapping.timer = setTimeout(finishSwap, 15000);
        } else finishSwap();
      };
      const finishSwap = () => {
        if (!swapping) return;
        const { play, timer } = swapping;
        clearTimeout(timer);
        swapping = null;
        if (hlsInstance) hlsInstance.config.startPosition = -1; // back to the default for any later reload
        if (play && v.paused) void v.play().catch(() => {});
        update();
      };
      const settle = () => {
        if (!swapping) return;
        if (Math.abs(v.currentTime - swapping.at) > 1) {
          if (!hlsInstance && v.readyState >= 1) v.currentTime = swapping.at; // the file: back to the position
          return;
        }
        if (v.readyState >= (swapping.play ? 2 : 1)) finishSwap();
      };
      ["loadedmetadata", "seeked", "canplay"].forEach((e) => v.addEventListener(e, settle));
      const onPlaying = () => { if (!swapping) renewal?.recovered(); };
      v.addEventListener("playing", onPlaying);
      const fail = () => {
        if (!renewal) { setError(true); return; }
        if (swapping) { clearTimeout(swapping.timer); swapping = null; }
        void renewal.onFailure().then((renewed) => { if (!renewed) setError(true); });
      };
      const onErr = () => fail();
      v.addEventListener("error", onErr);
      if (kind === "hls") {
        // hls.js first, like the student player (its requests carry the browser's CORS fetch metadata that the
        // HLS endpoints check); the native player only where hls.js cannot run (iOS Safari).
        import("hls.js").then(({ default: Hls }) => {
          if (cancelled) return;
          if (!Hls.isSupported()) {
            if (v.canPlayType("application/vnd.apple.mpegurl")) v.src = src; else setError(true);
            return;
          }
          const hls = new Hls();
          hls.on(Hls.Events.ERROR, (_e, data) => {
            if (!data.fatal) return;
            // a fatal network error may be the expired signed URL (hls.js does not always pass the status on)
            if (renewal && data.type === Hls.ErrorTypes.NETWORK_ERROR) fail();
            else setError(true);
          });
          hls.loadSource(src);
          hls.attachMedia(v);
          hlsInstance = hls;
          destroy = () => hls.destroy();
        });
      } else {
        v.src = src;
      }
      renewal?.start();
      controlRef.current = { seek: (s) => { v.currentTime = s; }, play: () => { void v.play().catch(() => {}); }, pause: () => v.pause() };
      callbacks.current.onControl(controlRef.current);
      return () => {
        cancelled = true;
        renewal?.stop();
        if (swapping) clearTimeout(swapping.timer);
        ["timeupdate", "durationchange", "play", "pause", "seeked", "loadedmetadata"].forEach((e) => v.removeEventListener(e, update));
        ["loadedmetadata", "seeked", "canplay"].forEach((e) => v.removeEventListener(e, settle));
        v.removeEventListener("playing", onPlaying);
        v.removeEventListener("error", onErr);
        destroy();
        v.removeAttribute("src"); v.load();
      };
    }
    if (kind === "vstream" && hostRef.current) {
      const player = vstreamPreview(hostRef.current, t("studio.preview"),
        () => ticketRef.current?.() ?? Promise.reject(new Error("no ticket")), report, () => setError(true));
      controlRef.current = player;
      callbacks.current.onControl(player);
      return () => { cancelled = true; player.destroy(); };
    }
    if (kind === "youtube" && hostRef.current) {
      const el = document.createElement("div");
      hostRef.current.replaceChildren(el);
      let player: YTPlayer | null = null;
      let timer = 0;
      loadYouTube().then((YT) => {
        if (cancelled) return;
        player = new YT.Player(el, {
          videoId: src, width: "100%", height: "100%",
          playerVars: { controls: 0, disablekb: 1, modestbranding: 1, rel: 0, fs: 0, playsinline: 1 },
          events: { onError: () => setError(true) },
        });
        timer = window.setInterval(() => {
          if (!player?.getCurrentTime) return;
          report({ current: player.getCurrentTime(), duration: player.getDuration() || 0, playing: player.getPlayerState() === 1 });
        }, 250);
      });
      controlRef.current = {
        seek: (s) => player?.seekTo(s, true), play: () => player?.playVideo(), pause: () => player?.pauseVideo(),
      };
      callbacks.current.onControl(controlRef.current);
      return () => { cancelled = true; window.clearInterval(timer); player?.destroy(); };
    }
    return () => { cancelled = true; };
  }, [kind, src]);

  const blocked = overlay != null;
  const barCovered = blocked || error;   // a question or a message lies over VStream's bar
  const bar = useVstreamBar(kind === "vstream" && time.playing && !barCovered);
  useEffect(() => { if (blocked && time.playing) controlRef.current?.pause(); }, [blocked, time.playing]);
  // VStream: the whole box goes full screen (their frame alone would hide the question); where a browser does that for
  // videos only (iPhone), the box fills the page
  const boxRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState<"no" | "screen" | "page">("no");
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement && document.fullscreenElement === boxRef.current ? "screen" : "no");
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  useEffect(() => {   // the page behind does not scroll under the finger
    if (full !== "page") return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = before; };
  }, [full]);
  const toggleFull = () => {
    if (full === "screen") void document.exitFullscreen().catch(() => {});
    else if (full === "page") setFull("no");
    else if (boxRef.current?.requestFullscreen) boxRef.current.requestFullscreen().catch(() => setFull("page"));
    else setFull("page");
  };

  if (!preview) return null;
  // the way out of full screen is always seen: also when their bar is covered, or not there yet
  const showExit = full !== "no" && (barCovered || !time.duration);
  const pct = time.duration ? (time.current / time.duration) * 100 : 0;
  const seek = (to: number) => controlRef.current?.seek(guard ? guard(time.current, to) : to);

  return (
    <div ref={boxRef} dir="ltr" {...(kind === "vstream" ? bar.box : {})} onKeyDown={(e) => { if (full === "page" && e.key === "Escape") setFull("no"); }}
      style={{
        position: "relative", width: "100%", aspectRatio: "16 / 9", background: "#000", borderRadius: 12, overflow: "hidden",
        ...(full === "no" ? {} : { aspectRatio: "auto", borderRadius: 0, height: "100%" }),
        ...(full === "page" ? { position: "fixed", inset: 0, width: "100vw", height: "100dvh", zIndex: 100 } : {}),
      }}>
      {kind === "youtube" || kind === "vstream" ? (
        <div ref={hostRef} style={{ position: "absolute", inset: 0 }} className="studio-embed" />
      ) : kind === "vimeo" ? (
        <iframe title={t("studio.preview")} src={`https://player.vimeo.com/video/${encodeURIComponent(src)}`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }} allow="autoplay; fullscreen" />
      ) : (
        <video ref={videoRef} playsInline preload="metadata" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
          onClick={() => !blocked && (time.playing ? controlRef.current?.pause() : controlRef.current?.play())} />
      )}
      {kind === "youtube" && <div style={{ position: "absolute", inset: 0 }} onClick={() => !blocked && (time.playing ? controlRef.current?.pause() : controlRef.current?.play())} />}

      {error && (
        <div role="alert" style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.75)", color: "var(--text-100)", fontSize: 13, padding: 16, textAlign: "center" }}>
          {t("studio.previewError")}
        </div>
      )}

      {/* One bar, VStream's own, as for students (frontend ProtectedPlayer; places measured, docs/VSTREAM_VIDEO.md): our
          full screen lies without a picture over their button that does nothing (up to 860 px), or takes the place of
          their "fill the screen" button beside the settings (wider); between 621 and 860 px a blurred spot covers that one */}
      {kind === "vstream" && !barCovered && bar.watch && (
        <div data-testid="bar-watch" className="absolute inset-0 z-[1] [clip-path:polygon(0_0,100%_0,100%_calc(100%_-_340px),calc(100%_-_360px)_calc(100%_-_340px),calc(100%_-_360px)_calc(100%_-_72px),0_calc(100%_-_72px))]"
          onMouseOver={bar.watch.onMouseOver} onMouseMove={bar.watch.onMouseMove}
          onClick={() => (time.playing ? controlRef.current?.pause() : controlRef.current?.play())} />
      )}
      {kind === "vstream" && !barCovered && bar.edge && (
        <div data-testid="bar-edge" className="absolute inset-0 z-[1] [clip-path:polygon(0_calc(100%_-_72px),calc(100%_-_360px)_calc(100%_-_72px),calc(100%_-_360px)_calc(100%_-_340px),100%_calc(100%_-_340px),100%_calc(100%_-_380px),calc(100%_-_400px)_calc(100%_-_380px),calc(100%_-_400px)_calc(100%_-_112px),0_calc(100%_-_112px))]"
          onMouseMove={bar.edge.onMouseMove} onClick={() => (time.playing ? controlRef.current?.pause() : controlRef.current?.play())} />
      )}
      {kind === "vstream" && !barCovered && (
        <div className="@container pointer-events-none absolute inset-0 z-[1]">
          <div data-testid="fill-cover" className={`pointer-events-auto absolute bottom-3 right-[68px] hidden h-[34px] w-[34px] backdrop-blur-md backdrop-brightness-95 transition-opacity duration-300 [mask-image:radial-gradient(closest-side,#000_75%,transparent)] @min-[621px]:block @min-[861px]:hidden ${bar.shown ? "" : "opacity-0"}`} />
        </div>
      )}
      {kind === "vstream" && (full !== "no" || !barCovered) && (
        <div className="@container pointer-events-none absolute inset-0 z-[4]">
          <button type="button" {...bar.button} onClick={toggleFull} title={full === "no" ? t("studio.fullscreen") : t("studio.exitFullscreen")}
            aria-label={full === "no" ? t("studio.fullscreen") : t("studio.exitFullscreen")}
            className={`group/full pointer-events-auto absolute grid h-11 cursor-pointer place-items-center text-white focus-visible:outline-2 focus-visible:outline-white ${
              showExit ? "right-2 top-2 w-11 rounded-full bg-black/85 hover:bg-black" : "bottom-[3px] right-2 w-6 before:absolute before:-right-2 before:inset-y-0 before:left-0 @min-[381px]:bottom-[7px] @min-[381px]:right-3 @min-[381px]:w-7 @min-[381px]:before:-right-3 @min-[861px]:right-10 @min-[861px]:before:right-0 @min-[1280px]:bottom-2.5 @min-[1280px]:right-[46px] @min-[1280px]:w-8"}`}>
            {showExit
              ? <Minimize size={20} />
              : <>
                  {/* hides their button; without an edge, so that ours stands on the bar as the settings do */}
                  <span aria-hidden="true" className={`pointer-events-none absolute -inset-x-[3px] top-[5px] hidden h-[34px] backdrop-blur-md backdrop-brightness-95 transition-opacity duration-300 [mask-image:radial-gradient(closest-side,#000_55%,transparent)] @min-[861px]:block ${bar.shown ? "" : "opacity-0"}`} />
                  <span data-testid="full-icon" className={`relative grid h-6 w-6 place-items-center rounded opacity-0 transition-opacity duration-300 group-hover/full:bg-[var(--ui-primary-ink,var(--brand-primary))] group-hover/full:opacity-100 group-focus-visible/full:bg-[var(--ui-primary-ink,var(--brand-primary))] group-focus-visible/full:opacity-100 @min-[381px]:h-7 @min-[381px]:w-7 @min-[1280px]:h-8 @min-[1280px]:w-8 ${bar.shown ? "@min-[861px]:opacity-100" : ""}`}>
                    {full === "no" ? <Maximize2 size={16} strokeWidth={2.75} /> : <Minimize2 size={16} strokeWidth={2.75} />}
                  </span>
                </>}
          </button>
        </div>
      )}

      {blocked && (
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.7)", padding: 16, overflowY: "auto", zIndex: 3 }}>
          {overlay}
        </div>
      )}

      {controls && kind !== "vimeo" && kind !== "vstream" && !blocked && (   // VStream shows its own controls, and only those
        <div style={{ position: "absolute", insetInline: 0, bottom: 0, padding: "18px 12px 8px", background: "linear-gradient(to top, rgba(0,0,0,0.8), transparent)", display: "flex", alignItems: "center", gap: 10, zIndex: 2 }}>
          <button type="button" className="btn-secondary" style={{ padding: "4px 8px" }}
            aria-label={time.playing ? t("studio.pause") : t("studio.play")}
            onClick={() => (time.playing ? controlRef.current?.pause() : controlRef.current?.play())}>
            {time.playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <div style={{ position: "relative", flex: 1, height: 6, borderRadius: 3, background: "rgba(255,255,255,0.2)" }}>
            <div style={{ position: "absolute", insetBlock: 0, left: 0, width: `${pct}%`, borderRadius: 3, background: "var(--gold-500)" }} />
            <input type="range" min={0} max={time.duration || 0} step={0.1} value={Math.min(time.current, time.duration || 0)}
              onChange={(e) => seek(Number(e.target.value))} aria-label={t("studio.seek")}
              style={{ position: "absolute", inset: "-6px 0", width: "100%", opacity: 0, cursor: "pointer" }} />
          </div>
          <span style={{ fontSize: 12, color: "var(--text-100)", fontVariantNumeric: "tabular-nums" }}>{fmtTime(time.current)} / {fmtTime(time.duration)}</span>
        </div>
      )}
    </div>
  );
}
