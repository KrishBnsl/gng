// Pictures, voice recording and voice playback.
import { h, icon } from "./ui.js";
import { clock, decodeWave, encodeWave } from "./format.js";

async function jpeg(bitmap, max, quality) {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = h("canvas", { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff"; // JPEG has no transparency
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't open that image"))), "image/jpeg", quality));
  return { blob, w: canvas.width, h: canvas.height };
}
/** Like the app: at most 2048 px, re-encoded (which drops location data), with a tiny blurred preview. */
export async function preparePhoto(file) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Couldn't open that image"); });
  const { blob, w, h: height } = await jpeg(bitmap, 2048, 0.82);
  const tiny = await jpeg(bitmap, 24, 0.5);
  const bytes = async (b) => new Uint8Array(await b.arrayBuffer());
  return { bytes: await bytes(blob), w, h: height, thumb: btoa(String.fromCharCode(...await bytes(tiny.blob))) };
}
/** What to ask for to get another camera than the one [track] is from. */
export async function otherCamera(track) {
  const { facingMode, deviceId } = track.getSettings();
  // "exact", or the browser may prefer the same one again for its resolution. Phones have several cameras on
  // the back, so there it's front or back; elsewhere it's the next one.
  if (matchMedia("(hover: none)").matches && facingMode) return { facingMode: { exact: facingMode === "environment" ? "user" : "environment" } };
  const ids = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput").map((d) => d.deviceId);
  return { deviceId: { exact: ids[(ids.indexOf(deviceId) + 1) % ids.length] } };
}
/** The camera, live in [video]. shoot() gives a photo; flip() changes to the other camera, if there is one. */
export async function camera(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't use the camera");
  let stream, want = { facingMode: "environment" }, closed = false;
  const stop = () => stream?.getTracks().forEach((t) => t.stop());
  const start = async () => {
    stop();
    const ask = () => navigator.mediaDevices.getUserMedia({ video: { ...want, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    stream = await ask().catch(async (e) => {
      // Another app may be just letting go of it: once more.
      if (!["NotAllowedError", "NotFoundError"].includes(e.name)) { await new Promise((r) => setTimeout(r, 700)); return ask(); }
      throw e;
    }).catch((e) => { throw new Error(e.name === "NotAllowedError" ? "Allow the camera for this site in your browser first" : e.name === "NotFoundError" ? "There's no camera on this computer" : "Couldn't start the camera. Is another app using it?"); });
    if (closed) return stop();
    video.srcObject = stream;
    // A selfie looks like a mirror while you pose, and comes out the right way round.
    video.classList.toggle("mirror", stream.getVideoTracks()[0].getSettings().facingMode !== "environment");
    await video.play().catch(() => {});
  };
  await start();
  const several = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput").length > 1;
  return {
    several, flip: async () => { want = await otherCamera(stream.getVideoTracks()[0]); return start(); }, close: () => { closed = true; stop(); },
    async shoot() {
      const canvas = h("canvas", { width: video.videoWidth, height: video.videoHeight });
      if (!canvas.width) throw new Error("The camera isn't ready yet");
      canvas.getContext("2d").drawImage(video, 0, 0);
      return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't take that photo"))), "image/jpeg", 0.92));
    },
  };
}
/** A video this browser can play, with a frame to show before it does. Null if it can't: then it's sent as a file. */
export async function prepareVideo(file) {
  const url = URL.createObjectURL(file), video = h("video", { muted: true, playsInline: true, preload: "auto" });
  const event = (name) => new Promise((ok, no) => { video.addEventListener(name, ok, { once: true }); video.addEventListener("error", no, { once: true }); setTimeout(no, 8000); });
  try {
    const ready = event("loadeddata");
    video.src = url;
    await ready;
    if (!video.videoWidth) return null;
    const ms = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0, poster = await jpeg(await createImageBitmap(video), 1280, 0.78), tiny = await jpeg(await createImageBitmap(video), 24, 0.5);
    return { ms, w: video.videoWidth, h: video.videoHeight, thumb: btoa(String.fromCharCode(...new Uint8Array(await tiny.blob.arrayBuffer()))), poster: { bytes: new Uint8Array(await poster.blob.arrayBuffer()), w: poster.w, h: poster.h } };
  } catch { return null; } finally { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); }
}
/** GIFs are sent as they are, or they'd stop moving. */
export async function prepareGif(blob) {
  const bitmap = await createImageBitmap(blob).catch(() => { throw new Error("Couldn't open that GIF"); });
  const tiny = new Uint8Array(await (await jpeg(bitmap, 24, 0.5)).blob.arrayBuffer());
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w: bitmap.width, h: bitmap.height, thumb: btoa(String.fromCharCode(...tiny)) };
}
/** Already the size and kind WhatsApp's are. */
export async function isSticker(file) {
  if (file.type !== "image/webp" || file.size > 1024 * 1024) return false;
  const b = await createImageBitmap(file).catch(() => null);
  return b?.width === 512 && b.height === 512;
}
/** A picture as a sticker: 512 px square like WhatsApp's, with its transparency. Ones that already are stickers stay as they are (they may move). */
export async function makeSticker(file) {
  if (await isSticker(file)) return file;
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Couldn't open that image"); });
  const canvas = h("canvas", { width: 512, height: 512 }), scale = Math.min(496 / bitmap.width, 496 / bitmap.height);
  const g = canvas.getContext("2d"), w = bitmap.width * scale, high = bitmap.height * scale, x = (512 - w) / 2, y = (512 - high) / 2;
  g.imageSmoothingQuality = "high";
  if (/jpe?g|heic|avif/.test(file.type)) { g.beginPath(); g.roundRect(x, y, w, high, 40); g.clip(); } // photos have no shape of their own
  g.drawImage(bitmap, x, y, w, high);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't make that sticker"))), "image/webp", 0.85));
}
export async function squareJpeg(file) {
  const b = await createImageBitmap(file);
  const side = Math.min(b.width, b.height);
  return (await jpeg(await createImageBitmap(b, (b.width - side) / 2, (b.height - side) / 2, side, side), 512, 0.85)).blob;
}

/** Records one voice note. [onTick] gets (ms, level 0 to 1). */
export async function record(onTick) {
  if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) throw new Error("This browser can't record");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => { throw new Error("Voice messages need the microphone"); });
  const mimeType = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 48_000 });
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  audio.createMediaStreamSource(stream).connect(analyser);
  const buffer = new Float32Array(analyser.fftSize);
  const chunks = [], levels = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.start();
  const started = performance.now();
  let ms = 0;
  const halt = () => {
    clearInterval(timer);
    ms = performance.now() - started;
    if (recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((t) => t.stop());
    audio.close();
  };
  const stopped = new Promise((r) => { recorder.onstop = r; });
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(buffer);
    const level = buffer.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    levels.push(level);
    const elapsed = performance.now() - started;
    onTick(elapsed, Math.sqrt(level));
    if (elapsed > 5 * 60_000) halt(); // the limit; what's there can still be sent
  }, 100);
  return {
    cancel: halt,
    async finish() {
      if (recorder.state !== "inactive") halt();
      await stopped;
      if (ms < 500) throw new Error("That was too short");
      const mime = (mimeType ?? "audio/webm").split(";")[0];
      return {
        bytes: new Uint8Array(await new Blob(chunks).arrayBuffer()), mime,
        name: "Voice message." + (mime === "audio/mp4" ? "m4a" : "webm"), voice: { ms: Math.round(ms), wave: encodeWave(levels) },
      };
    },
  };
}

// --- playback: one voice note at a time ---------------------------------------------------------------

let playing = null;
let speed = 1;

export function voicePlayer(ref, voice, load) {
  const audio = new Audio();
  audio.preload = "none";
  const bars = decodeWave(voice.wave).map((v) => h("i", { style: { height: Math.max(10, v * 100) + "%" } }));
  const button = h("button.play", { type: "button", ariaLabel: "Play voice message" }, icon("play_arrow"));
  const label = h("span", clock(voice.ms));
  const rate = h("button.rate", { type: "button", hidden: true, ariaLabel: "Playback speed" });
  const wave = h("div.wave", bars);
  const length = () => (Number.isFinite(audio.duration) ? audio.duration : voice.ms / 1000);
  const draw = () => {
    const at = audio.currentTime / length();
    bars.forEach((b, i) => b.classList.toggle("on", (i + 0.5) / bars.length <= at));
    label.textContent = clock(audio.currentTime ? audio.currentTime * 1000 : voice.ms);
    button.replaceChildren(icon(audio.paused ? "play_arrow" : "pause"));
    button.ariaLabel = audio.paused ? "Play voice message" : "Pause";
    rate.hidden = audio.paused && !audio.currentTime;
    rate.textContent = speed + "×";
  };
  button.onclick = async () => {
    if (!audio.paused) return audio.pause();
    button.disabled = true;
    try {
      if (!audio.src) audio.src = await load(ref);
      if (playing !== audio) playing?.pause();
      playing = audio;
      audio.playbackRate = speed;
      await audio.play();
    } catch (e) {
      if (e.name === "AbortError") return; // paused, or another one started, before this one had
      console.error(e);
      label.textContent = "Couldn't play it, try again";
    } finally {
      button.disabled = false;
    }
  };
  wave.onclick = (e) => {
    if (!audio.src) return button.click();
    const box = wave.getBoundingClientRect();
    audio.currentTime = ((e.clientX - box.left) / box.width) * length();
  };
  rate.onclick = () => { speed = { 1: 1.5, 1.5: 2, 2: 1 }[speed]; audio.playbackRate = speed; draw(); };
  for (const type of ["play", "pause", "timeupdate", "seeked"]) audio.addEventListener(type, draw);
  audio.addEventListener("ended", () => { audio.currentTime = 0; draw(); });
  return h("div.voice", button, h("div.voice-main", wave, label), rate);
}
export const stopPlayback = () => playing?.pause();
