// Netflix stops with an error when its video is moved directly, so ask its own player. Runs among the page's scripts.
(() => {
  if (window.gngSeek) return;
  window.gngSeek = true;
  document.addEventListener("gng-seek", (e) => {
    try {
      const { videoPlayer } = netflix.appContext.state.playerApp.getAPI();
      const session = videoPlayer.getAllPlayerSessionIds().find((id) => id.startsWith("watch"));
      if (session && Number.isFinite(e.detail)) videoPlayer.getVideoPlayerBySessionId(session).seek(Math.round(e.detail * 1000));
    } catch (x) { console.warn("gng:", x.message); }
  });
})();
