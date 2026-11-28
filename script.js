const $ = id => document.getElementById(id);

const promptInput = $("prompt-input");
const modelSelect = $("model-select");
const aspectRatio = $("aspect-ratio");
const styleSelect = $("style-select");
const negativePrompt = $("negative-prompt");
const seedInput = $("seed-input");
const generateBtn = $("generate-btn");
const btnText = $("btn-text");
const spinner = $("btn-spinner");
const generatedImage = $("generated-image");
const placeholder = $("placeholder");
const actionButtons = $("action-buttons");
const message = $("message");
const toast = $("toast");

const STORAGE_KEY = "aiImageStudioStateV2";
const HISTORY_KEY = "aiImageStudioHistoryV2";
let accessToken = sessionStorage.getItem("pollinations_access_token") || "";
let directKey = sessionStorage.getItem("pollinations_direct_key") || "";
let lastImageUrl = "";
let lastObjectUrl = "";
let pkceVerifier = "";
let oauthState = "";

const samples = [
  "A futuristic cyberpunk city with neon lights, flying cars, cinematic night photography",
  "An ancient temple hidden inside a lush tropical rainforest, volumetric light, ultra detailed",
  "A majestic lion wearing a golden crown, premium studio portrait, realistic fur",
  "An astronaut playing guitar on Mars, dramatic sunset, cinematic composition",
  "A mystical dragon soaring over floating fantasy islands, epic fantasy concept art"
];

function notify(text, type="") {
  toast.textContent = text;
  toast.className = "toast show";
  setTimeout(() => toast.className = "toast", 3000);
  message.textContent = type === "error" ? text : "";
  message.className = "message " + type;
}

function setLoading(on) {
  generateBtn.disabled = on;
  btnText.textContent = on ? "Generating..." : "Generate Image";
  spinner.classList.toggle("hidden", !on);
}

function setAuthStatus() {
  const pill = $("auth-status");
  const connect = $("connect-btn");
  if (accessToken) {
    pill.textContent = "Pollinations connected";
    pill.className = "status-pill connected";
    connect.textContent = "Connected";
  } else if (directKey) {
    pill.textContent = "API key active";
    pill.className = "status-pill connected";
    connect.textContent = "Connect Pollinations";
  } else {
    pill.textContent = "Not connected";
    pill.className = "status-pill";
    connect.textContent = "Connect Pollinations";
  }
}

function saveState() {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
    prompt: promptInput.value,
    model: modelSelect.value,
    size: aspectRatio.value,
    engine: $("engine-select").value,
    style: styleSelect.value,
    negative: negativePrompt.value,
    seed: seedInput.value
  }));
}

function loadState() {
  try {
    const s = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "{}");
    if (s.prompt) promptInput.value = s.prompt;
    if (s.model) modelSelect.value = s.model;
    if (s.size) aspectRatio.value = s.size;
    if (s.engine) $("engine-select").value = s.engine;
    if (s.style) styleSelect.value = s.style;
    if (s.negative) negativePrompt.value = s.negative;
    if (s.seed) seedInput.value = s.seed;
  } catch {}
  updateCount();
}

function updateCount() {
  $("char-count").textContent = `${promptInput.value.length} / 2000`;
}

function buildPrompt() {
  let p = promptInput.value.trim();
  const style = styleSelect.value;
  if (style !== "none") p += `, ${style} style`;
  if (negativePrompt.value.trim()) p += ` --no ${negativePrompt.value.trim()}`;
  return p;
}

function currentKey() {
  return accessToken || directKey;
}

async function sha256Base64Url(value) {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomString(bytes = 32) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return btoa(String.fromCharCode(...arr))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function connectPollinations() {
  // The publishable App Key belongs here after you create an App Key at enter.pollinations.ai.
  const clientId = localStorage.getItem("pollinations_app_key") || prompt("Paste your Pollinations App Key (pk_...)");
  if (!clientId || !clientId.startsWith("pk_")) {
    notify("A Pollinations App Key (pk_...) is required for BYOP.", "error");
    return;
  }
  localStorage.setItem("pollinations_app_key", clientId);

  pkceVerifier = randomString(48);
  oauthState = randomString(24);
  sessionStorage.setItem("pkce_verifier", pkceVerifier);
  sessionStorage.setItem("oauth_state", oauthState);

  const challenge = await sha256Base64Url(pkceVerifier);
  const redirectUri = location.origin + location.pathname;
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "usage",
    state: oauthState,
    code_challenge: challenge,
    code_challenge_method: "S256",
    expiry: "7",
    budget: "5"
  });
  location.href = `https://enter.pollinations.ai/authorize?${params.toString()}`;
}

async function handleOAuthCallback() {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const state = params.get("state");
  if (!code) return;

  const expectedState = sessionStorage.getItem("oauth_state");
  const verifier = sessionStorage.getItem("pkce_verifier");
  const clientId = localStorage.getItem("pollinations_app_key");
  if (!state || state !== expectedState || !verifier || !clientId) {
    notify("OAuth security check failed.", "error");
    return;
  }

  try {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      redirect_uri: location.origin + location.pathname,
      code_verifier: verifier
    });
    const res = await fetch("https://enter.pollinations.ai/api/oauth/token", {
      method: "POST",
      headers: {"Content-Type": "application/x-www-form-urlencoded"},
      body
    });
    const data = await res.json();
    if (!res.ok || !data.access_token) throw new Error(data.error_description || data.error || "Authorization failed");

    accessToken = data.access_token;
    sessionStorage.setItem("pollinations_access_token", accessToken);
    sessionStorage.removeItem("pkce_verifier");
    sessionStorage.removeItem("oauth_state");
    history.replaceState({}, document.title, location.pathname);
    setAuthStatus();
    notify("Pollinations connected successfully.", "ok");
  } catch (err) {
    notify(err.message, "error");
  }
}

async function requestCurrent(prompt, key, width, height, seed) {
  const params = new URLSearchParams({
    model: modelSelect.value,
    width, height, seed, nologo: "true"
  });
  const url = `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?${params}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`Current API ${res.status}`);
  return await res.blob();
}

async function requestLegacy(prompt, key, width, height, seed) {
  const params = new URLSearchParams({
    width, height, seed, nologo: "true"
  });
  if (modelSelect.value) params.set("model", modelSelect.value);

  // The legacy endpoint is kept as a compatibility path for projects
  // that still use image.pollinations.ai.
  if (key) params.set("key", key);

  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?${params}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Legacy API ${res.status}`);
  return await res.blob();
}

async function generateImage() {
  const prompt = buildPrompt();
  if (!promptInput.value.trim()) {
    notify("Enter a prompt first.", "error");
    promptInput.focus();
    return;
  }

  const key = currentKey();
  if (!key) {
    notify("Connect Pollinations or add an API key first.", "error");
    return;
  }

  const [width, height] = aspectRatio.value.split("x");
  const seed = seedInput.value.trim() || Math.floor(Math.random() * 1000000000);
  const engine = $("engine-select").value;

  setLoading(true);
  saveState();

  try {
    let blob;
    if (engine === "current") {
      blob = await requestCurrent(prompt, key, width, height, seed);
    } else if (engine === "legacy") {
      blob = await requestLegacy(prompt, key, width, height, seed);
    } else {
      // Auto: prefer the current authenticated API, then try the legacy
      // image.pollinations.ai endpoint for compatibility.
      try {
        blob = await requestCurrent(prompt, key, width, height, seed);
      } catch (currentError) {
        blob = await requestLegacy(prompt, key, width, height, seed);
      }
    }

    if (lastObjectUrl) URL.revokeObjectURL(lastObjectUrl);
    lastObjectUrl = URL.createObjectURL(blob);
    lastImageUrl = lastObjectUrl;
    generatedImage.src = lastObjectUrl;
    generatedImage.classList.remove("hidden");
    placeholder.classList.add("hidden");
    actionButtons.classList.remove("hidden");
    addHistory(lastObjectUrl, promptInput.value.trim());
    notify("Image generated successfully.", "ok");
  } catch (err) {
    notify(`Generation failed: ${err.message || "unknown error"}`, "error");
  } finally {
    setLoading(false);
  }
}

function addHistory(url, prompt) {
  const items = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
  items.unshift({ url, prompt, time: Date.now() });
  // Object URLs do not survive a page reload, so history is kept only for the current session.
  localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 5).map(x => ({prompt:x.prompt,time:x.time}))));
  renderHistory();
}

function renderHistory() {
  const box = $("history");
  const items = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
  box.innerHTML = "";
  // Current-page thumbnails are added from memory below.
  if (!window.sessionHistory) window.sessionHistory = [];
  window.sessionHistory.slice(0,5).forEach(item => {
    const div = document.createElement("div");
    div.className = "history-item";
    const img = document.createElement("img");
    img.src = item.url;
    img.alt = item.prompt;
    div.title = item.prompt;
    div.onclick = () => {
      generatedImage.src = item.url;
      generatedImage.classList.remove("hidden");
      placeholder.classList.add("hidden");
      actionButtons.classList.remove("hidden");
    };
    div.appendChild(img);
    box.appendChild(div);
  });
}

const originalAddHistory = addHistory;
addHistory = function(url, prompt) {
  if (!window.sessionHistory) window.sessionHistory = [];
  window.sessionHistory.unshift({url, prompt});
  window.sessionHistory = window.sessionHistory.slice(0,5);
  originalAddHistory(url, prompt);
};

$("connect-btn").addEventListener("click", connectPollinations);
$("key-mode-btn").addEventListener("click", () => $("key-box").classList.toggle("hidden"));

$("save-key-btn").addEventListener("click", () => {
  const key = $("api-key").value.trim();
  if (!key || !/^(sk_|pk_)/.test(key)) {
    notify("Enter a valid Pollinations key.", "error");
    return;
  }
  directKey = key;
  sessionStorage.setItem("pollinations_direct_key", directKey);
  $("api-key").value = "";
  $("key-box").classList.add("hidden");
  setAuthStatus();
  notify("API key activated for this session.", "ok");
});

$("clear-key-btn").addEventListener("click", () => {
  directKey = "";
  sessionStorage.removeItem("pollinations_direct_key");
  setAuthStatus();
});

$("random-btn").addEventListener("click", () => {
  promptInput.value = samples[Math.floor(Math.random() * samples.length)];
  updateCount();
  saveState();
});

document.querySelectorAll(".quick-prompts button").forEach(btn => {
  btn.addEventListener("click", () => {
    promptInput.value = btn.dataset.prompt;
    updateCount();
    saveState();
  });
});

promptInput.addEventListener("input", () => { updateCount(); saveState(); });
[modelSelect, aspectRatio, $("engine-select"), styleSelect, negativePrompt, seedInput].forEach(el => el.addEventListener("change", saveState));

generateBtn.addEventListener("click", generateImage);
$("regenerate-btn").addEventListener("click", generateImage);

$("download-btn").addEventListener("click", () => {
  if (!lastImageUrl) return;
  const a = document.createElement("a");
  a.href = lastImageUrl;
  a.download = `ai-image-${Date.now()}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
});

$("copy-prompt-btn").addEventListener("click", async () => {
  if (!promptInput.value.trim()) return notify("Nothing to copy.", "error");
  await navigator.clipboard.writeText(promptInput.value.trim());
  notify("Prompt copied.", "ok");
});

$("fullscreen-btn").addEventListener("click", () => {
  if (generatedImage.classList.contains("hidden")) return;
  if (document.fullscreenElement) document.exitFullscreen();
  else generatedImage.requestFullscreen?.();
});

$("clear-history-btn").addEventListener("click", () => {
  localStorage.removeItem(HISTORY_KEY);
  window.sessionHistory = [];
  renderHistory();
});

document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") generateImage();
});

(async function init() {
  await handleOAuthCallback();
  loadState();
  setAuthStatus();
  window.sessionHistory = [];
  renderHistory();
})();
