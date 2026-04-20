const STORAGE_KEY = "proxy_manager_state";

const DEFAULT_STATE = {
  profiles: [],
  activeProfileId: null,
  isEnabled: false
};

const PROFILE_TYPES = new Set(["http", "socks5"]);

let cachedState = cloneDefaultState();
const authPendingRequestIds = new Set();

function cloneDefaultState() {
  return {
    profiles: [],
    activeProfileId: null,
    isEnabled: false
  };
}

function normalizePort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Port must be an integer from 1 to 65535.");
  }
  return port;
}

function normalizeProfileType(value) {
  const rawType = String(value ?? "http").trim().toLowerCase();
  if (rawType === "https") {
    return "http";
  }
  if (!PROFILE_TYPES.has(rawType)) {
    throw new Error("Protocol must be http or socks5.");
  }
  return rawType;
}

function parseProxyLine(rawLine) {
  const line = String(rawLine ?? "").trim();
  const parts = line.split(":");

  if (parts.length !== 2 && parts.length !== 4) {
    throw new Error("Use format host:port or host:port:user:pass");
  }

  const host = parts[0].trim();
  const portText = parts[1].trim();

  if (!host || !portText) {
    throw new Error("Use format host:port or host:port:user:pass");
  }

  let username = "";
  let password = "";

  if (parts.length === 4) {
    username = parts[2].trim();
    password = parts[3].trim();
    if (!username || !password) {
      throw new Error("Use full auth format host:port:user:pass");
    }
  }

  return {
    host,
    port: normalizePort(portText),
    username,
    password
  };
}

function sanitizeProfile(rawProfile) {
  if (!rawProfile || typeof rawProfile !== "object") {
    throw new Error("Profile data is missing.");
  }

  let parsedProfile;

  if (rawProfile.proxyLine !== undefined) {
    parsedProfile = parseProxyLine(rawProfile.proxyLine);
  } else {
    const host = String(rawProfile.host ?? "").trim();
    if (!host) {
      throw new Error("Invalid profile data.");
    }

    const username = String(rawProfile.username ?? "").trim();
    const password = String(rawProfile.password ?? "").trim();

    parsedProfile = {
      host,
      port: normalizePort(rawProfile.port),
      username,
      password
    };
  }

  const defaultName = `${parsedProfile.host}:${parsedProfile.port}`;
  const name = String(rawProfile.name ?? defaultName).trim() || defaultName;
  const type = normalizeProfileType(rawProfile.type);

  return {
    id: rawProfile.id ? String(rawProfile.id) : null,
    ...parsedProfile,
    name,
    type,
    proxyLine:
      parsedProfile.username && parsedProfile.password
        ? `${parsedProfile.host}:${parsedProfile.port}:${parsedProfile.username}:${parsedProfile.password}`
        : `${parsedProfile.host}:${parsedProfile.port}`
  };
}

function sanitizeState(rawState) {
  if (!rawState || typeof rawState !== "object") {
    return cloneDefaultState();
  }

  const profiles = Array.isArray(rawState.profiles) ? rawState.profiles : [];
  const sanitizedProfiles = [];

  for (const profile of profiles) {
    try {
      const cleanProfile = sanitizeProfile(profile);
      sanitizedProfiles.push({
        ...cleanProfile,
        id: cleanProfile.id ?? createId()
      });
    } catch (_error) {
      // Skip invalid profiles from storage.
    }
  }

  const activeProfileId =
    rawState.activeProfileId !== null && rawState.activeProfileId !== undefined
      ? String(rawState.activeProfileId)
      : null;

  const cleanState = {
    profiles: sanitizedProfiles,
    activeProfileId,
    isEnabled: Boolean(rawState.isEnabled)
  };

  ensureActiveProfile(cleanState);
  return cleanState;
}

function ensureActiveProfile(state) {
  if (state.profiles.length === 0) {
    state.activeProfileId = null;
    state.isEnabled = false;
    return;
  }

  const hasActive = state.profiles.some((profile) => profile.id === state.activeProfileId);
  if (!hasActive) {
    state.activeProfileId = state.profiles[0].id;
  }
}

function createId() {
  const randomPart = Math.random().toString(16).slice(2, 10);
  return `${Date.now()}-${randomPart}`;
}

async function readState() {
  const storage = await browser.storage.local.get(STORAGE_KEY);
  const rawState = storage[STORAGE_KEY] ?? DEFAULT_STATE;
  return sanitizeState(rawState);
}

async function writeState(state) {
  await browser.storage.local.set({ [STORAGE_KEY]: sanitizeState(state) });
}

function getActiveProfile(state) {
  if (!state.activeProfileId) {
    return null;
  }
  return state.profiles.find((profile) => profile.id === state.activeProfileId) ?? null;
}

function hasAuthCredentials(profile) {
  return Boolean(profile.username) && Boolean(profile.password);
}

function toBase64Utf8(value) {
  const text = String(value);
  const bytes = new TextEncoder().encode(text);
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function createProxyInfo(profile) {
  if (profile.type === "socks5") {
    const socksProxy = {
      type: "socks",
      host: profile.host,
      port: profile.port,
      proxyDNS: true
    };

    if (hasAuthCredentials(profile)) {
      socksProxy.username = profile.username;
      socksProxy.password = profile.password;
    }

    return socksProxy;
  }

  const httpProxy = {
    type: "http",
    host: profile.host,
    port: profile.port
  };

  if (hasAuthCredentials(profile)) {
    const authValue = `${profile.username}:${profile.password}`;
    httpProxy.proxyAuthorizationHeader = `Basic ${toBase64Utf8(authValue)}`;
  }

  return httpProxy;
}

function handleProxyRequest(_details) {
  if (!cachedState.isEnabled) {
    return { type: "direct" };
  }

  const activeProfile = getActiveProfile(cachedState);
  if (!activeProfile) {
    return { type: "direct" };
  }

  return createProxyInfo(activeProfile);
}

function syncProxyListener(state) {
  const activeProfile = getActiveProfile(state);
  const shouldListen = Boolean(state.isEnabled && activeProfile);
  const hasListener = browser.proxy.onRequest.hasListener(handleProxyRequest);

  if (shouldListen && !hasListener) {
    browser.proxy.onRequest.addListener(handleProxyRequest, { urls: ["<all_urls>"] });
    return;
  }

  if (!shouldListen && hasListener) {
    browser.proxy.onRequest.removeListener(handleProxyRequest);
  }
}

async function clearLegacyProxySettings() {
  try {
    await browser.proxy.settings.clear({});
  } catch (_error) {
    // Ignore clear errors from previous versions/configs.
  }
}

async function applyProxyState(state) {
  syncProxyListener(state);

  if (!state.isEnabled || !getActiveProfile(state)) {
    await clearLegacyProxySettings();
    return;
  }

  await clearLegacyProxySettings();
}

function updateCachedState(state) {
  cachedState = sanitizeState(state);
}

async function withStateMutations(mutator) {
  const state = await readState();
  const previousState = sanitizeState(state);
  mutator(state);
  ensureActiveProfile(state);
  updateCachedState(state);
  try {
    await applyProxyState(state);
  } catch (error) {
    updateCachedState(previousState);
    throw error;
  }
  await writeState(state);
  return state;
}

async function getCurrentState() {
  const state = await readState();
  updateCachedState(state);
  await writeState(state);
  return state;
}

function handleProxyAuthRequired(details) {
  if (!details || !details.isProxy) {
    return {};
  }

  if (!cachedState.isEnabled) {
    return {};
  }

  const activeProfile = getActiveProfile(cachedState);
  if (!activeProfile) {
    return {};
  }

  if (activeProfile.type !== "http" || !hasAuthCredentials(activeProfile)) {
    return {};
  }

  if (details.proxyInfo) {
    const sameHost = details.proxyInfo.host === activeProfile.host;
    const samePort = details.proxyInfo.port === activeProfile.port;
    if (!sameHost || !samePort) {
      return {};
    }
  }

  if (authPendingRequestIds.has(details.requestId)) {
    return { cancel: true };
  }

  authPendingRequestIds.add(details.requestId);

  return {
    authCredentials: {
      username: activeProfile.username,
      password: activeProfile.password
    }
  };
}

function clearAuthRequest(details) {
  if (!details || !details.requestId) {
    return;
  }
  authPendingRequestIds.delete(details.requestId);
}

function handleProxyError(error) {
  console.error("Proxy API error:", error);
}

async function handleMessage(message) {
  const type = message && typeof message.type === "string" ? message.type : "";

  if (type === "getState") {
    const state = await getCurrentState();
    return { ok: true, state };
  }

  if (type === "toggleEnabled") {
    const enabled = Boolean(message.enabled);
    const state = await withStateMutations((draft) => {
      draft.isEnabled = enabled;
    });
    return { ok: true, state };
  }

  if (type === "setActiveProfile") {
    const profileId = String(message.profileId ?? "").trim();
    if (!profileId) {
      throw new Error("Profile ID is required.");
    }

    const state = await withStateMutations((draft) => {
      const exists = draft.profiles.some((profile) => profile.id === profileId);
      if (!exists) {
        throw new Error("Selected profile does not exist.");
      }
      draft.activeProfileId = profileId;
    });
    return { ok: true, state };
  }

  if (type === "saveProfile") {
    const cleanProfile = sanitizeProfile(message.profile);

    const state = await withStateMutations((draft) => {
      if (cleanProfile.id) {
        const index = draft.profiles.findIndex((profile) => profile.id === cleanProfile.id);
        if (index === -1) {
          throw new Error("Cannot edit profile: profile not found.");
        }
        draft.profiles[index] = cleanProfile;
      } else {
        const id = createId();
        draft.profiles.push({ ...cleanProfile, id });
        cleanProfile.id = id;
      }

      if (!draft.activeProfileId) {
        draft.activeProfileId = cleanProfile.id;
      }
    });

    return { ok: true, state };
  }

  if (type === "deleteProfile") {
    const profileId = String(message.profileId ?? "").trim();
    if (!profileId) {
      throw new Error("Profile ID is required.");
    }

    const state = await withStateMutations((draft) => {
      draft.profiles = draft.profiles.filter((profile) => profile.id !== profileId);
      if (draft.activeProfileId === profileId) {
        draft.activeProfileId = draft.profiles.length > 0 ? draft.profiles[0].id : null;
      }
    });
    return { ok: true, state };
  }

  throw new Error(`Unknown message type: ${type}`);
}

browser.runtime.onMessage.addListener(async (message) => {
  try {
    return await handleMessage(message);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Unknown error"
    };
  }
});

async function restoreProxyState() {
  const state = await getCurrentState();
  try {
    await applyProxyState(state);
  } catch (_error) {
    // Skip apply errors on startup; user can grant permission and toggle again.
  }
}

browser.runtime.onStartup.addListener(async () => {
  await restoreProxyState();
});

browser.runtime.onInstalled.addListener(async () => {
  await restoreProxyState();
});

if (!browser.webRequest.onAuthRequired.hasListener(handleProxyAuthRequired)) {
  browser.webRequest.onAuthRequired.addListener(
    handleProxyAuthRequired,
    { urls: ["<all_urls>"] },
    ["blocking"]
  );
}

if (!browser.webRequest.onCompleted.hasListener(clearAuthRequest)) {
  browser.webRequest.onCompleted.addListener(clearAuthRequest, { urls: ["<all_urls>"] });
}

if (!browser.webRequest.onErrorOccurred.hasListener(clearAuthRequest)) {
  browser.webRequest.onErrorOccurred.addListener(clearAuthRequest, { urls: ["<all_urls>"] });
}

if (!browser.proxy.onError.hasListener(handleProxyError)) {
  browser.proxy.onError.addListener(handleProxyError);
}
