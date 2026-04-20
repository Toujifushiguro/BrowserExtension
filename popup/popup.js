let extensionState = {
  profiles: [],
  activeProfileId: null,
  isEnabled: false
};

const elements = {
  enabledToggle: document.getElementById("enabled-toggle"),
  activeProfile: document.getElementById("active-profile"),
  profilesList: document.getElementById("profiles-list"),
  form: document.getElementById("profile-form"),
  formTitle: document.getElementById("form-title"),
  profileId: document.getElementById("profile-id"),
  profileName: document.getElementById("profile-name"),
  profileType: document.getElementById("profile-type"),
  proxyLine: document.getElementById("proxy-line"),
  cancelEdit: document.getElementById("cancel-edit"),
  status: document.getElementById("status")
};

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle("error", isError);
}

async function sendMessage(payload) {
  const response = await browser.runtime.sendMessage(payload);
  if (!response || !response.ok) {
    const message = response && response.error ? response.error : "Unknown extension error.";
    throw new Error(message);
  }
  return response.state;
}

function renderActiveProfileSelect() {
  const select = elements.activeProfile;
  select.innerHTML = "";

  if (extensionState.profiles.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No profiles";
    select.appendChild(option);
    select.disabled = true;
    return;
  }

  select.disabled = false;
  for (const profile of extensionState.profiles) {
    const option = document.createElement("option");
    option.value = profile.id;
    option.textContent = `${profile.name} (${String(profile.type).toUpperCase()})`;
    if (profile.id === extensionState.activeProfileId) {
      option.selected = true;
    }
    select.appendChild(option);
  }
}

function toProxyLine(profile) {
  if (profile.username && profile.password) {
    return `${profile.host}:${profile.port}:${profile.username}:${profile.password}`;
  }
  return `${profile.host}:${profile.port}`;
}

function getProfileDescription(profile) {
  const base = `${String(profile.type).toUpperCase()} ${profile.host}:${profile.port}`;
  if (!profile.username) {
    return base;
  }
  return `${base}:${profile.username}:******`;
}

function renderProfiles() {
  const container = elements.profilesList;
  container.innerHTML = "";

  if (extensionState.profiles.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No profiles yet.";
    container.appendChild(empty);
    return;
  }

  for (const profile of extensionState.profiles) {
    const item = document.createElement("article");
    item.className = "profile-item";
    item.dataset.profileId = profile.id;

    const top = document.createElement("div");
    top.className = "profile-top";

    const name = document.createElement("div");
    name.className = "profile-name";
    name.textContent = profile.name;

    const active = document.createElement("span");
    active.textContent = profile.id === extensionState.activeProfileId ? "Active" : "";

    top.appendChild(name);
    top.appendChild(active);

    const meta = document.createElement("div");
    meta.className = "profile-meta";
    meta.textContent = getProfileDescription(profile);

    const actions = document.createElement("div");
    actions.className = "profile-actions";

    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.textContent = "Edit";
    editButton.dataset.action = "edit";

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "danger";
    deleteButton.textContent = "Delete";
    deleteButton.dataset.action = "delete";

    actions.appendChild(editButton);
    actions.appendChild(deleteButton);

    item.appendChild(top);
    item.appendChild(meta);
    item.appendChild(actions);
    container.appendChild(item);
  }
}

function renderState() {
  elements.enabledToggle.checked = extensionState.isEnabled;
  renderActiveProfileSelect();
  renderProfiles();
}

function resetForm() {
  elements.formTitle.textContent = "Add profile";
  elements.profileId.value = "";
  elements.profileName.value = "";
  elements.profileType.value = "http";
  elements.proxyLine.value = "";
}

function fillFormForProfile(profileId) {
  const profile = extensionState.profiles.find((item) => item.id === profileId);
  if (!profile) {
    setStatus("Profile not found.", true);
    return;
  }

  elements.formTitle.textContent = "Edit profile";
  elements.profileId.value = profile.id;
  elements.profileName.value = profile.name;
  elements.profileType.value = profile.type === "socks5" ? "socks5" : "http";
  elements.proxyLine.value = toProxyLine(profile);
}

async function reloadState() {
  extensionState = await sendMessage({ type: "getState" });
  renderState();
}

async function onToggleEnabled() {
  try {
    extensionState = await sendMessage({
      type: "toggleEnabled",
      enabled: elements.enabledToggle.checked
    });
    renderState();
    setStatus(extensionState.isEnabled ? "Proxy enabled." : "Proxy disabled.");
  } catch (error) {
    elements.enabledToggle.checked = !elements.enabledToggle.checked;
    setStatus(error instanceof Error ? error.message : "Cannot toggle proxy.", true);
  }
}

async function onActiveProfileChange() {
  const profileId = elements.activeProfile.value;
  if (!profileId) {
    return;
  }

  try {
    extensionState = await sendMessage({
      type: "setActiveProfile",
      profileId
    });
    renderState();
    setStatus("Active profile updated.");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Cannot change active profile.", true);
  }
}

function getFormProfilePayload() {
  const id = elements.profileId.value.trim();
  const name = elements.profileName.value.trim();
  const type = elements.profileType.value;
  const proxyLine = elements.proxyLine.value.trim();

  return {
    id: id || null,
    name,
    type,
    proxyLine
  };
}

async function onSaveProfile(event) {
  event.preventDefault();

  try {
    extensionState = await sendMessage({
      type: "saveProfile",
      profile: getFormProfilePayload()
    });
    renderState();
    resetForm();
    setStatus("Profile saved.");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Cannot save profile.", true);
  }
}

async function onProfilesAction(event) {
  const target = event.target;
  if (!(target instanceof HTMLButtonElement)) {
    return;
  }

  const action = target.dataset.action;
  if (!action) {
    return;
  }

  const profileItem = target.closest(".profile-item");
  const profileId = profileItem ? profileItem.dataset.profileId : "";
  if (!profileId) {
    return;
  }

  if (action === "edit") {
    fillFormForProfile(profileId);
    return;
  }

  if (action !== "delete") {
    return;
  }

  const confirmDelete = window.confirm("Delete this profile?");
  if (!confirmDelete) {
    return;
  }

  try {
    extensionState = await sendMessage({
      type: "deleteProfile",
      profileId
    });
    renderState();

    if (elements.profileId.value === profileId) {
      resetForm();
    }

    setStatus("Profile deleted.");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Cannot delete profile.", true);
  }
}

function bindEvents() {
  elements.enabledToggle.addEventListener("change", onToggleEnabled);
  elements.activeProfile.addEventListener("change", onActiveProfileChange);
  elements.form.addEventListener("submit", onSaveProfile);
  elements.profilesList.addEventListener("click", onProfilesAction);
  elements.cancelEdit.addEventListener("click", () => {
    resetForm();
    setStatus("Edit cancelled.");
  });
}

async function init() {
  bindEvents();
  resetForm();

  try {
    await reloadState();
    setStatus("Ready.");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Cannot load extension state.", true);
  }
}

void init();
