// Runs before the first paint: your theme, and whether to wait for your chats instead of flashing the landing page.
try {
  const { theme, accent, side } = JSON.parse(localStorage.getItem("gng:settings") ?? "{}");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  if (side > 0) document.documentElement.style.setProperty("--side", side + "px"); // how wide the chat list was dragged
  if (accent && accent !== "blue") document.documentElement.dataset.accent = accent;
  const signedIn = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
  if (signedIn || new URLSearchParams(location.search).has("demo")) document.documentElement.classList.add("returning");
} catch { /* no storage: the landing page is fine */ }
