const state = {
  mediaRecorder: null,
  chunks: [],
  recordings: JSON.parse(localStorage.getItem("fartRecordings") || "[]"),
  timerId: null,
  timerQueue: [],
  activeQueue: [],
  timerStartedAt: null
};

const presets = [
  { name: "Pieni tuuppaus", type: "short", duration: 0.42, base: 72, desc: "Lyhyt ja hiljainen" },
  { name: "Klassinen", type: "classic", duration: 1.05, base: 58, desc: "Täyteläinen" },
  { name: "Pitkä murina", type: "long", duration: 2.1, base: 44, desc: "Syvä ja pitkä" },
  { name: "Lörinä", type: "bubbly", duration: 1.35, base: 90, desc: "Kupliva" },
  { name: "Pikainen", type: "short", duration: 0.28, base: 105, desc: "Terävä" },
  { name: "Jätti", type: "classic", duration: 1.8, base: 38, desc: "Voimakas" }
];

const presetGrid = document.querySelector("#presetGrid");
const recordingList = document.querySelector("#recordingList");
const recordingCount = document.querySelector("#recordingCount");
const recordButton = document.querySelector("#recordButton");
const recordVisual = document.querySelector("#recordVisual");
const recordStatus = document.querySelector("#recordStatus");
const timerQueue = document.querySelector("#timerQueue");
const timerButton = document.querySelector("#timerButton");
const timerStatus = document.querySelector("#timerStatus");

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("PieruStudio", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("recordings");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveRecordingBlob(id, blob) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("recordings", "readwrite").objectStore("recordings").put(blob, id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function getRecordingBlob(id) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function deleteRecordingBlob(id) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("recordings", "readwrite").objectStore("recordings").delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function currentOptions() {
  const presetsOptions = presets.map((p, i) => `<option value="preset:${i}">${p.name}</option>`).join("");
  const recordingOptions = state.recordings.map((r, i) => `<option value="recording:${i}">${r.name}</option>`).join("");
  return presetsOptions + recordingOptions;
}

function renderTimerQueue() {
  timerQueue.innerHTML = state.timerQueue.map((row, index) => `
    <div class="timer-row" data-row="${index}">
      <div class="timer-row-top">
        <span>${index === 0 ? "Ensimmäinen ääni" : `Ääni ${index + 1} · viive edellisestä`}</span>
        ${state.timerQueue.length > 1 ? `<button class="queue-remove" type="button" data-remove="${index}" aria-label="Poista ääni">×</button>` : ""}
      </div>
      <select data-sound="${index}" aria-label="Ääni ${index + 1}">${currentOptions()}</select>
      <div class="timer-delay">
        <label>Min<input data-minutes="${index}" type="number" min="0" max="999" value="${row.minutes}" /></label>
        <label>Sek<input data-seconds="${index}" type="number" min="0" max="59" value="${row.seconds}" /></label>
      </div>
    </div>
  `).join("");
  state.timerQueue.forEach((row, index) => {
    const select = timerQueue.querySelector(`[data-sound="${index}"]`);
    select.value = row.sound;
  });
}

function synthPreset(preset) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const now = ctx.currentTime;
  const duration = preset.duration;
  const oscillator = ctx.createOscillator();
  const oscillator2 = ctx.createOscillator();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  oscillator.type = preset.type === "bubbly" ? "triangle" : "sawtooth";
  oscillator2.type = "sine";
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(preset.type === "bubbly" ? 520 : 280, now);
  filter.frequency.exponentialRampToValueAtTime(preset.type === "bubbly" ? 180 : 80, now + duration);

  oscillator.frequency.setValueAtTime(preset.base, now);
  oscillator.frequency.linearRampToValueAtTime(preset.base * 1.55, now + duration * .28);
  oscillator.frequency.exponentialRampToValueAtTime(Math.max(35, preset.base * .62), now + duration);
  oscillator2.frequency.setValueAtTime(preset.base * .5, now);

  gain.gain.setValueAtTime(.0001, now);
  gain.gain.exponentialRampToValueAtTime(.34, now + .025);
  gain.gain.setValueAtTime(.34, now + Math.max(.05, duration - .12));
  gain.gain.exponentialRampToValueAtTime(.0001, now + duration);

  oscillator.connect(filter);
  oscillator2.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(now);
  oscillator2.start(now);
  oscillator.stop(now + duration);
  oscillator2.stop(now + duration);
  oscillator2.onended = () => ctx.close();
}

function renderPresets() {
  presetGrid.innerHTML = presets.map((preset, index) => `
    <button class="preset" data-index="${index}">
      <strong>${preset.name}</strong>
      <small>${preset.desc} · ${preset.duration.toFixed(1)} s</small>
    </button>
  `).join("");
  presetGrid.querySelectorAll(".preset").forEach(button => {
    button.addEventListener("click", () => synthPreset(presets[Number(button.dataset.index)]));
  });
}

async function playRecording(recording) {
  let source = recording.path;
  if (source?.startsWith("idb:")) {
    source = await getRecordingBlob(source.slice(4));
  }
  if (!source) return;
  const url = typeof source === "string" ? source : URL.createObjectURL(source);
  const audio = new Audio(url);
  await audio.play();
}

function renderRecordings() {
  recordingCount.textContent = state.recordings.length;
  if (!state.recordings.length) {
    recordingList.innerHTML = `<p class="empty">Ei vielä nauhoituksia</p>`;
  } else {
    recordingList.innerHTML = state.recordings.map((recording, index) => `
      <div class="recording-row">
        <button class="icon-button" data-play="${index}" title="Soita">▶</button>
        <span class="recording-name">${escapeHtml(recording.name)}</span>
        <button class="delete-button" data-delete="${index}" title="Poista">×</button>
      </div>
    `).join("");
  }

  recordingList.querySelectorAll("[data-play]").forEach(button => {
    button.addEventListener("click", () => playRecording(state.recordings[Number(button.dataset.play)]));
  });
  recordingList.querySelectorAll("[data-delete]").forEach(button => {
    button.addEventListener("click", () => {
      const index = Number(button.dataset.delete);
      const recording = state.recordings[index];
      if (recording?.path?.startsWith("idb:")) deleteRecordingBlob(recording.path.slice(4));
      state.recordings.splice(index, 1);
      localStorage.setItem("fartRecordings", JSON.stringify(state.recordings));
      renderRecordings();
    });
  });
  renderTimerQueue();
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
}

recordButton.addEventListener("click", async () => {
  if (state.mediaRecorder && state.mediaRecorder.state === "recording") {
    state.mediaRecorder.stop();
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.chunks = [];
    state.mediaRecorder = new MediaRecorder(stream);
    state.mediaRecorder.ondataavailable = event => {
      if (event.data.size) state.chunks.push(event.data);
    };
    state.mediaRecorder.onstop = async () => {
      stream.getTracks().forEach(track => track.stop());
      recordButton.classList.remove("recording");
      recordVisual.classList.remove("recording");
      recordStatus.textContent = "Tallennetaan";
      recordButton.querySelector("b").textContent = "Nauhoita";

      const blob = new Blob(state.chunks, { type: "audio/webm" });
      let name = `Pieru ${state.recordings.length + 1}`;
      let path;
      if (window.fartApp?.saveRecording) {
        const base64 = await blobToBase64(blob);
        path = await window.fartApp.saveRecording(name, base64);
      } else {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        await saveRecordingBlob(id, blob);
        path = `idb:${id}`;
      }
      state.recordings.unshift({ name, path, createdAt: Date.now() });
      localStorage.setItem("fartRecordings", JSON.stringify(state.recordings));
      recordStatus.textContent = "Valmis";
      renderRecordings();
    };
    state.mediaRecorder.start();
    recordButton.classList.add("recording");
    recordVisual.classList.add("recording");
    recordStatus.textContent = "Nauhoitetaan";
    recordButton.querySelector("b").textContent = "Pysäytä";
  } catch (error) {
    recordStatus.textContent = "Mikrofonivirhe";
    const android = /Android/i.test(navigator.userAgent);
    const reason = error?.name === "NotAllowedError"
      ? "Android ei myöntänyt mikrofonilupaa."
      : error?.name === "NotFoundError"
        ? "Puhelimesta ei löytynyt mikrofonia."
        : "Mikrofonin käyttö epäonnistui.";
    alert(android
      ? `${reason} Avaa Androidin Sovellusasetukset → Pieru Studio → Luvat → Mikrofoni ja valitse Salli.`
      : "Mikrofonia ei voitu käyttää. Tarkista selaimen ja tietokoneen mikrofonilupa.");
  }
});

document.querySelector("#folderButton").addEventListener("click", () => {
  if (window.fartApp?.openRecordingsFolder) window.fartApp.openRecordingsFolder();
  else alert("Nauhoitukset tallentuvat tämän Android-selaimen PWA-tallennustilaan.");
});

document.querySelector("#addTimerRow").addEventListener("click", () => {
  state.timerQueue.push({ sound: "preset:0", minutes: 0, seconds: 10 });
  renderTimerQueue();
});

timerQueue.addEventListener("click", event => {
  const removeButton = event.target.closest("[data-remove]");
  if (!removeButton) return;
  state.timerQueue.splice(Number(removeButton.dataset.remove), 1);
  renderTimerQueue();
});

timerQueue.addEventListener("change", event => {
  const target = event.target;
  const index = Number(target.dataset.sound ?? target.dataset.minutes ?? target.dataset.seconds);
  if (!Number.isInteger(index) || !state.timerQueue[index]) return;
  if (target.dataset.sound !== undefined) state.timerQueue[index].sound = target.value;
  if (target.dataset.minutes !== undefined) state.timerQueue[index].minutes = Math.min(999, Math.max(0, Number(target.value) || 0));
  if (target.dataset.seconds !== undefined) state.timerQueue[index].seconds = Math.min(59, Math.max(0, Number(target.value) || 0));
});

timerButton.addEventListener("click", () => {
  if (state.timerId) {
    clearInterval(state.timerId);
    state.timerId = null;
    state.timerStartedAt = null;
    timerButton.textContent = "Käynnistä äänijono";
    timerStatus.textContent = "Ajastus peruutettu";
    return;
  }

  const queue = [...timerQueue.querySelectorAll(".timer-row")].map((element, index) => ({
    sound: element.querySelector(`[data-sound="${index}"]`).value,
    delay: (
      Number(element.querySelector(`[data-minutes="${index}"]`).value) * 60 +
      Number(element.querySelector(`[data-seconds="${index}"]`).value)
    ) * 1000
  }));
  if (!queue.length || queue.some(item => item.delay <= 0)) {
    timerStatus.textContent = "Aseta jokaiselle äänelle vähintään 1 sekunti";
    return;
  }

  let elapsed = 0;
  state.activeQueue = queue.map(item => {
    elapsed += item.delay;
    return { ...item, at: elapsed, played: false };
  });
  state.timerStartedAt = Date.now();
  timerButton.textContent = "Peruuta äänijono";

  const update = () => {
    const elapsedNow = Date.now() - state.timerStartedAt;
    state.activeQueue.forEach(item => {
      if (!item.played && elapsedNow >= item.at) {
        item.played = true;
        playSelectedSound(item.sound);
      }
    });
    const next = state.activeQueue.find(item => !item.played);
    if (!next) {
      clearInterval(state.timerId);
      state.timerId = null;
      state.timerStartedAt = null;
      timerButton.textContent = "Käynnistä äänijono";
      timerStatus.textContent = "Äänijono valmis!";
      return;
    }
    const total = Math.ceil((next.at - elapsedNow) / 1000);
    timerStatus.textContent = `Ääni ${state.activeQueue.indexOf(next) + 1} · ${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  };

  update();
  state.timerId = setInterval(update, 250);
});

function playSelectedSound(value) {
  if (value.startsWith("preset:")) {
    synthPreset(presets[Number(value.split(":")[1])]);
  } else if (value.startsWith("recording:")) {
    playRecording(state.recordings[Number(value.split(":")[1])]).catch(error => {
      timerStatus.textContent = `Äänen toisto epäonnistui: ${error.message}`;
    });
  }
}

state.timerQueue = [{ sound: "preset:0", minutes: 1, seconds: 0 }];
renderPresets();
renderRecordings();
