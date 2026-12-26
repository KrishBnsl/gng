// Taking a picture without leaving the chat: the camera, one shot, then send it or take another.
import { friendly, h, iconButton, sheet, toast } from "./ui.js";

const PROBLEMS = {
  NotAllowedError: "gng isn't allowed to use the camera. Allow it in your browser's settings, then try again.",
  NotFoundError: "No camera found.",
  NotReadableError: "The camera is busy. Close whatever else is using it, then try again.",
};

/**
 * Opens the camera. [send] gets the picture; if that fails the picture stays, as there's no other copy.
 * Returns a function that closes it.
 */
export function openCamera(send, onclose) {
  let stream = null, turn = 0, closed = false, photo = null;
  const video = h("video", { muted: true, playsInline: true, autoplay: true, ariaLabel: "What the camera sees" });
  const stage = h("div.camera-view", video);
  const shutter = iconButton("photo_camera", "Take photo", () => shoot(), "shutter");
  const flip = iconButton("cameraswitch", "Switch camera", () => switchCamera());
  const controls = h("div.camera-controls");

  const stop = () => { turn++; stream?.getTracks().forEach((t) => t.stop()); stream = null; video.srcObject = null; };
  const problem = (message) => {
    stop();
    stage.replaceChildren(h("p", { role: "alert" }, message));
    controls.replaceChildren(h("button.tonal", { type: "button", onclick: () => start() }, "Try again"));
  };

  // On a phone the camera on the back; a laptop only has the one facing you.
  const phone = matchMedia("(hover: none)").matches;
  let want = { facingMode: { ideal: phone ? "environment" : "user" } };
  async function start() {
    stop();
    const mine = turn;
    if (photo) URL.revokeObjectURL(photo.url);
    photo = null;
    shutter.disabled = true;
    flip.hidden = true;
    stage.replaceChildren(video);
    controls.replaceChildren(shutter, flip);
    if (!navigator.mediaDevices?.getUserMedia) return problem("This browser can't use the camera.");
    try {
      const got = await navigator.mediaDevices.getUserMedia({ video: { ...want, width: { ideal: 1920 }, height: { ideal: 1440 } } });
      // Closed or switched while the browser was asking: don't leave the camera on.
      if (mine !== turn) return got.getTracks().forEach((t) => t.stop());
      stream = got;
      const [track] = got.getVideoTracks();
      track.onended = () => { if (mine === turn) problem("The camera stopped."); };
      // Facing you it works like a mirror. The picture itself is never flipped.
      video.classList.toggle("mirror", track.getSettings().facingMode !== "environment");
      video.srcObject = got;
      await video.play();
      const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
      if (mine !== turn) return;
      flip.hidden = cameras.length < 2;
      shutter.disabled = false;
      shutter.focus();
    } catch (e) {
      if (mine === turn) problem(PROBLEMS[e.name] ?? "Couldn't start the camera.");
    }
  }
  async function switchCamera() {
    want = await otherCamera(stream.getVideoTracks()[0]);
    if (!closed) await start();
  }

  async function shoot() {
    shutter.disabled = flip.disabled = true;
    const canvas = h("canvas", { width: video.videoWidth, height: video.videoHeight });
    canvas.getContext("2d").drawImage(video, 0, 0);
    stop();
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.95));
    flip.disabled = false;
    if (closed) return;
    if (!blob) return problem("Couldn't take the photo.");
    photo = { blob, url: URL.createObjectURL(blob) };
    const again = h("button.text", { type: "button", onclick: () => start() }, "Retake");
    const go = h("button.primary", { type: "button", onclick: async () => {
      again.disabled = go.disabled = true;
      go.textContent = "Sending…";
      try {
        // Chrome only reports closing a frame later, so ask the window itself.
        await send(blob, () => closed || !stage.closest("dialog")?.open);
        close();
      } catch (e) {
        if (closed) return;
        console.error(e);
        toast(friendly(e));
        again.disabled = go.disabled = false;
        go.textContent = "Send";
      }
    } }, "Send");
    stage.replaceChildren(h("img", { src: photo.url, alt: "The photo you took" }));
    controls.replaceChildren(again, go);
    go.focus();
  }

  const end = () => { closed = true; stop(); if (photo) URL.revokeObjectURL(photo.url); photo = null; };
  const shut = sheet("Take a photo", () => [stage, controls], { cls: "camera", onclose: () => { end(); onclose?.(); } });
  const close = () => { end(); shut(); };
  start();
  return close;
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
