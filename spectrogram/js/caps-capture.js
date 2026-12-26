(() => {
  "use strict";

  const SCHOOL_URL = "https://clkbwhyqpuiegwnpcntn.supabase.co";
  const SCHOOL_PUBLISHABLE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNsa2J3aHlxcHVpZWd3bnBjbnRuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI2MDE5NTIsImV4cCI6MjEwODE3Nzk1Mn0.ZqWG7CyS75sTS6NZanVFIJxhQINiz_9yLebwCoz8s0w";
  const RELAY_URL = SCHOOL_URL + "/functions/v1/caps-relay";
  const MAX_WIDTH = 1280;
  let authorizedSession = null;
  let busy = false;
  let pendingCapture = null;
  let panelMinimized = false;

  const panel = document.createElement("section");
  panel.id = "capsCapturePanel";
  panel.style.cssText = "display:none;position:fixed;z-index:150;top:auto;left:auto;right:16px;bottom:calc(9.4rem + 12px);width:min(310px,calc(100vw - 24px));padding:12px 14px;background:rgba(8,19,33,.96);border:1px solid rgba(217,182,107,.65);border-radius:12px;color:#f4f6fa;font:12px/1.45 Arial,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);backdrop-filter:blur(8px)";
  panel.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px"><div style="display:flex;align-items:center;gap:8px"><span style="color:#d9b66b;font-weight:800;letter-spacing:1px">CAPS</span><span style="color:#aab7c8;font-size:10px">CAPTURA SINCRONIZADA</span></div><button id="capsCaptureHide" type="button" aria-label="Ocultar Captura Sincronizada" title="Ocultar" style="border:1px solid rgba(255,255,255,.2);border-radius:6px;background:rgba(255,255,255,.08);color:#f4f6fa;padding:4px 8px;font-size:11px;cursor:pointer">OCULTAR −</button></div><div id="capsCountdown" aria-live="assertive" style="display:none;text-align:center;color:#f4c96b;font-size:42px;font-weight:800;line-height:1.2;padding:8px 0">3</div><button id="capsCaptureButton" type="button" style="width:100%;border:0;border-radius:7px;background:#d9b66b;color:#101827;padding:11px 10px;font-weight:800;font-size:11px;letter-spacing:.6px;cursor:pointer">CAPTURAR MUESTRA · 1.2 s</button><div id="capsCaptureStatus" role="status" aria-live="polite" style="min-height:18px;margin-top:8px;color:#b8c6d5;font-size:11px">Audio original y procesado se conservarán juntos en CAPS.</div><div id="capsReview" style="display:none;margin-top:10px;padding-top:10px;border-top:1px solid rgba(255,255,255,.14)"><div style="font-size:11px;font-weight:700;color:#f4f6fa;margin-bottom:6px">REVISA TU PRONUNCIACIÓN</div><div style="font-size:9px;color:#aab7c8;letter-spacing:1px;margin:0 0 3px">AUDIO ORIGINAL</div><audio id="capsPreviewAudio" controls preload="metadata" style="width:100%;height:34px;margin-bottom:7px"></audio><div style="font-size:9px;color:#aab7c8;letter-spacing:1px;margin:0 0 3px">AUDIO DEPURADO</div><audio id="capsProcessedPreviewAudio" controls preload="metadata" aria-label="Audio depurado" style="width:100%;height:34px;margin-bottom:9px"></audio><img id="capsProcessedSpectrogramPreview" alt="Espectrograma depurado" style="display:block;width:100%;height:auto;max-height:120px;object-fit:contain;margin:0 0 9px;border-radius:6px;background:#07111e"><div id="capsSegmentControls" style="margin:0 0 9px;padding:8px;border-radius:7px;background:rgba(255,255,255,.05);font-size:10px"><strong>SEGMENTO DE ANÁLISIS</strong><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px"><label>Inicio <input id="capsSegmentStart" type="range" min="0" max="1120" step="10" value="0" style="width:100%"></label><label>Fin <input id="capsSegmentEnd" type="range" min="80" max="1200" step="10" value="1200" style="width:100%"></label></div><div id="capsSegmentValue" style="color:#f4d38a;margin-top:4px">0–1200 ms · línea temporal completa conservada</div></div><div id="capsQuality" role="status" style="margin:0 0 9px;padding:8px;border-radius:7px;background:rgba(255,255,255,.06);font-size:10px;color:#cbd5e1">Comprobando calidad acústica…</div><div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px"><button id="capsTryAgain" type="button" style="border:1px solid #d9b66b;border-radius:7px;background:transparent;color:#f4d38a;padding:10px 4px;font-weight:800;font-size:10px;cursor:pointer">TRY AGAIN</button><button id="capsCancel" type="button" style="border:1px solid rgba(255,255,255,.3);border-radius:7px;background:rgba(255,255,255,.08);color:#e2e8f0;padding:10px 4px;font-weight:800;font-size:10px;cursor:pointer">CANCELAR</button><button id="capsSend" type="button" style="border:0;border-radius:7px;background:#4ca879;color:#071b13;padding:10px 4px;font-weight:800;font-size:10px;cursor:pointer">ENVIAR A CAPS</button></div></div>';
  document.body.appendChild(panel);

  const PHONEMES = {
    vocales: ["ɪ","e","æ","ʌ","ɒ","ʊ","ə","iː","ɑː","ɔː","uː","ɜː"],
    diptongos: ["eɪ","aɪ","ɔɪ","əʊ","aʊ","ɪə","eə","ʊə"],
    consonantes: ["p","b","t","d","k","ɡ","f","v","θ","ð","s","z","ʃ","ʒ","h","tʃ","dʒ","m","n","ŋ","l","ɹ","j","w"]
  };
  let selectedCategory = null;
  let selectedPhoneme = null;
  const phonemeModal = document.createElement("div");
  phonemeModal.id = "capsPhonemeModal";
  phonemeModal.setAttribute("role", "dialog");
  phonemeModal.setAttribute("aria-modal", "true");
  phonemeModal.setAttribute("aria-labelledby", "capsPhonemeTitle");
  phonemeModal.style.cssText = "display:none;position:fixed;inset:0;z-index:10000;align-items:center;justify-content:center;padding:16px;background:rgba(2,8,16,.82);backdrop-filter:blur(7px);font:14px/1.45 Arial,sans-serif";
  phonemeModal.innerHTML = '<div style="width:min(540px,100%);max-height:88vh;overflow:auto;padding:20px;background:#102239;border:1px solid rgba(217,182,107,.7);border-radius:14px;box-shadow:0 24px 80px rgba(0,0,0,.55);color:#f4f6fa"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px"><div><div style="color:#d9b66b;font-size:10px;font-weight:800;letter-spacing:2px">CAPS · MUESTRA DE ALUMNO</div><h2 id="capsPhonemeTitle" style="font-size:20px;margin:5px 0">Selecciona el fonema que vas a grabar</h2><p style="color:#aab7c8;font-size:12px;margin:0 0 16px">Primero elige una categoría y después un único fonema IPA británico.</p></div><button id="capsPhonemeClose" type="button" aria-label="Cerrar" style="border:1px solid rgba(255,255,255,.2);border-radius:7px;background:rgba(255,255,255,.07);color:#fff;padding:7px 10px;cursor:pointer">✕</button></div><div style="font-size:10px;color:#aab7c8;letter-spacing:1.5px;margin-bottom:8px">PASO 1 · CATEGORÍA</div><div id="capsPhonemeCategories" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px"><button data-category="vocales" type="button" style="border:1px solid rgba(255,255,255,.18);border-radius:7px;background:#172e49;color:#e8edf4;padding:12px 5px;font-size:10px;font-weight:800;cursor:pointer">VOCALES</button><button data-category="diptongos" type="button" style="border:1px solid rgba(255,255,255,.18);border-radius:7px;background:#172e49;color:#e8edf4;padding:12px 5px;font-size:10px;font-weight:800;cursor:pointer">DIPTONGOS</button><button data-category="consonantes" type="button" style="border:1px solid rgba(255,255,255,.18);border-radius:7px;background:#172e49;color:#e8edf4;padding:12px 5px;font-size:10px;font-weight:800;cursor:pointer">CONSONANTES</button></div><div style="font-size:10px;color:#aab7c8;letter-spacing:1.5px;margin:18px 0 8px">PASO 2 · FONEMA IPA</div><div id="capsPhonemeChoices" style="display:flex;flex-wrap:wrap;gap:8px;min-height:48px;padding:10px;border:1px solid rgba(255,255,255,.12);border-radius:8px;background:rgba(0,0,0,.14)"><span style="color:#aab7c8;font-size:12px">Selecciona primero una categoría.</span></div><div id="capsPhonemeSelected" aria-live="polite" style="margin-top:12px;padding:10px 12px;border:1px solid rgba(103,214,229,.25);border-radius:7px;background:rgba(103,214,229,.07);color:#67d6e5;font-size:12px">Todavía no has seleccionado un fonema.</div><div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:18px"><button id="capsPhonemeCancel" type="button" style="border:1px solid rgba(255,255,255,.22);border-radius:7px;background:transparent;color:#e8edf4;padding:11px 14px;font-size:10px;font-weight:800;cursor:pointer">CANCELAR</button><button id="capsPhonemeContinue" type="button" disabled style="border:0;border-radius:7px;background:#d9b66b;color:#101827;padding:11px 16px;font-size:10px;font-weight:900;cursor:pointer;opacity:.45">CONTINUAR A CAPTURA</button></div></div>';
  document.body.appendChild(phonemeModal);
  const phonemeChoices = phonemeModal.querySelector("#capsPhonemeChoices");
  const phonemeSelected = phonemeModal.querySelector("#capsPhonemeSelected");
  const phonemeContinue = phonemeModal.querySelector("#capsPhonemeContinue");
  function closePhonemeSelector(reset = false) {
    phonemeModal.style.display = "none";
    if (reset) { selectedCategory = null; selectedPhoneme = null; }
  }
  function renderPhonemeChoices(category) {
    selectedCategory = category;
    selectedPhoneme = null;
    phonemeContinue.disabled = true;
    phonemeContinue.style.opacity = ".45";
    phonemeSelected.textContent = "Todavía no has seleccionado un fonema.";
    phonemeModal.querySelectorAll("[data-category]").forEach(button => {
      const active = button.dataset.category === category;
      button.style.borderColor = active ? "#d9b66b" : "rgba(255,255,255,.18)";
      button.style.background = active ? "rgba(217,182,107,.18)" : "#172e49";
      button.style.color = active ? "#f4d38a" : "#e8edf4";
    });
    phonemeChoices.replaceChildren();
    PHONEMES[category].forEach(phoneme => {
      const choice = document.createElement("button");
      choice.type = "button";
      choice.textContent = phoneme;
      choice.style.cssText = "min-width:48px;border:1px solid rgba(255,255,255,.18);border-radius:7px;background:#091827;color:#f4f6fa;padding:10px 12px;font-size:19px;cursor:pointer";
      choice.addEventListener("click", () => {
        selectedPhoneme = phoneme;
        phonemeChoices.querySelectorAll("button").forEach(item => {
          const active = item === choice;
          item.style.borderColor = active ? "#d9b66b" : "rgba(255,255,255,.18)";
          item.style.background = active ? "rgba(217,182,107,.2)" : "#091827";
          item.style.color = active ? "#f5d58d" : "#f4f6fa";
        });
        phonemeSelected.textContent = "Fonema seleccionado: /" + phoneme + "/";
        phonemeContinue.disabled = false;
        phonemeContinue.style.opacity = "1";
      });
      phonemeChoices.appendChild(choice);
    });
  }
  function openPhonemeSelector() {
    if (busy) return;
    selectedCategory = null;
    selectedPhoneme = null;
    phonemeModal.querySelectorAll("[data-category]").forEach(button => {
      button.style.borderColor = "rgba(255,255,255,.18)";
      button.style.background = "#172e49";
      button.style.color = "#e8edf4";
    });
    phonemeChoices.innerHTML = '<span style="color:#aab7c8;font-size:12px">Selecciona primero una categoría.</span>';
    phonemeSelected.textContent = "Todavía no has seleccionado un fonema.";
    phonemeContinue.disabled = true;
    phonemeContinue.style.opacity = ".45";
    phonemeModal.style.display = "flex";
  }
  phonemeModal.querySelectorAll("[data-category]").forEach(button => {
    button.addEventListener("click", () => renderPhonemeChoices(button.dataset.category));
  });
  phonemeModal.querySelector("#capsPhonemeClose").addEventListener("click", () => closePhonemeSelector(true));
  phonemeModal.querySelector("#capsPhonemeCancel").addEventListener("click", () => closePhonemeSelector(true));
  phonemeContinue.addEventListener("click", () => {
    if (!selectedCategory || !selectedPhoneme) return;
    closePhonemeSelector(false);
    captureForReview();
  });

  const reopen = document.createElement("button");
  reopen.id = "capsCaptureReopen";
  reopen.type = "button";
  reopen.textContent = "CAPS  ·  CAPTURA SINCRONIZADA  ↗";
  reopen.setAttribute("aria-label", "Mostrar Captura Sincronizada");
  reopen.style.cssText = "display:none;position:fixed;z-index:150;right:16px;bottom:calc(9.4rem + 12px);max-width:calc(100vw - 24px);border:1px solid rgba(217,182,107,.75);border-radius:999px;padding:10px 13px;background:rgba(8,19,33,.96);color:#f4f6fa;font:700 10px Arial,sans-serif;letter-spacing:.3px;box-shadow:0 6px 20px rgba(0,0,0,.3);cursor:pointer";
  document.body.appendChild(reopen);

  const button = panel.querySelector("#capsCaptureButton");
  const hideButton = panel.querySelector("#capsCaptureHide");
  const status = panel.querySelector("#capsCaptureStatus");
  const countdown = panel.querySelector("#capsCountdown");
  const review = panel.querySelector("#capsReview");
  const previewAudio = panel.querySelector("#capsPreviewAudio");
  const processedPreviewAudio = panel.querySelector("#capsProcessedPreviewAudio");
  const processedSpectrogramPreview = panel.querySelector("#capsProcessedSpectrogramPreview");
  const segmentStartInput = panel.querySelector("#capsSegmentStart");
  const segmentEndInput = panel.querySelector("#capsSegmentEnd");
  const segmentValue = panel.querySelector("#capsSegmentValue");
  let segmentProcessingBusy = false;
  const tryAgainButton = panel.querySelector("#capsTryAgain");
  const cancelButton = panel.querySelector("#capsCancel");
  const sendButton = panel.querySelector("#capsSend");
  const qualityNode = panel.querySelector("#capsQuality");
  let previewUrl = null;
  let processedPreviewUrl = null;
  let processedSpectrogramUrl = null;

  function setPanelVisibility(visible) {
    panel.style.display = visible ? "block" : "none";
    reopen.style.display = visible || !authorizedSession ? "none" : "block";
  }
  hideButton.addEventListener("click", () => {
    panelMinimized = true;
    setPanelVisibility(false);
  });
  reopen.addEventListener("click", () => {
    panelMinimized = false;
    setPanelVisibility(true);
  });

  function setStatus(text, error = false) {
    status.replaceChildren(document.createTextNode(text));
    status.style.color = error ? "#ff9b9b" : "#b8c6d5";
  }
  function showTransferProgress() {
    status.replaceChildren();
    status.style.color = "#f4d38a";
    status.style.display = "flex";
    status.style.alignItems = "center";
    status.style.gap = "9px";
    const spinner = document.createElement("span");
    spinner.setAttribute("aria-hidden", "true");
    spinner.style.cssText = "display:inline-block;flex:0 0 17px;width:17px;height:17px;border:2px solid rgba(244,211,138,.25);border-top-color:#f4d38a;border-radius:50%;animation:capsTransferSpin .75s linear infinite";
    const message = document.createElement("span");
    message.textContent = "Enviando muestra a CAPS…";
    status.append(spinner, message);
  }
  function showTransferSuccess(recordId) {
    status.replaceChildren();
    status.style.color = "#8ee0ad";
    status.style.display = "block";
    const heading = document.createElement("div");
    heading.style.cssText = "font-weight:800;color:#8ee0ad;margin-bottom:3px";
    heading.textContent = "✓ Muestra guardada en CAPS";
    const identifier = document.createElement("div");
    identifier.style.cssText = "font-size:10px;color:#c5d8ce;overflow-wrap:anywhere";
    identifier.textContent = "ID CAPS: " + recordId;
    status.append(heading, identifier);
  }
  if (!document.getElementById("capsTransferAnimation")) {
    const style = document.createElement("style");
    style.id = "capsTransferAnimation";
    style.textContent = "@keyframes capsTransferSpin{to{transform:rotate(360deg)}}";
    document.head.appendChild(style);
  }
  function setBusy(value, label) {
    busy = value;
    button.disabled = value;
    button.style.opacity = value ? ".65" : "1";
    button.style.cursor = value ? "wait" : "pointer";
    if (label) button.textContent = label;
  }
  function showReview(show) {
    review.style.display = show ? "block" : "none";
    button.style.display = show ? "none" : "block";
  }
  function renderQualityReport(report, processing) {
    if (!qualityNode || !report) return;
    const labels = { accepted: "ACEPTADA", recoverable: "RECUPERABLE", repeat: "REPETIR" };
    const colors = { accepted: "#8ee0ad", recoverable: "#f4d38a", repeat: "#ff9b9b" };
    qualityNode.replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = "CONTROL DE CALIDAD · " + (labels[report.status] || "REVISAR");
    heading.style.color = colors[report.status] || "#cbd5e1";
    const detail = document.createElement("div");
    detail.style.marginTop = "4px";
    detail.textContent = "Voz activa: " + Math.round(report.activeVoiceRatio * 100) + "% · S/R estimada: " + report.estimatedSnrDb + " dB · Saturación: " + (report.clippingRatio * 100).toFixed(3) + "%";
    const reasons = document.createElement("div");
    reasons.style.marginTop = "4px";
    reasons.textContent = (report.reasons || []).join(" ");
    const noise = document.createElement("div");
    noise.style.marginTop = "4px";
    noise.textContent = processing?.noiseReduction?.applied ? "Reducción conservadora de ruido aplicada (máximo 3 dB)." : "Reducción de ruido no aplicada: no se detectó un piso independiente; se evita atenuar posibles rasgos fonéticos.";
    qualityNode.append(heading, detail, reasons, noise);
  }
  function updateSegmentLabel() {
    const start = Number(segmentStartInput.value), end = Number(segmentEndInput.value);
    segmentValue.textContent = start + "–" + end + " ms · línea temporal completa conservada";
  }
  async function reprocessSelectedSegment() {
    if (!pendingCapture || segmentProcessingBusy) return;
    segmentProcessingBusy = true;
    segmentStartInput.disabled = true; segmentEndInput.disabled = true;
    try {
      const calibration = pendingCapture.processingMetadata?.spectrogram || {};
      const cleaned = await window.CAPSAudioCleaner.processAudio(pendingCapture.audioBlob, {
        fftSize: calibration.fftSize || 2048,
        minimumFrequencyHz: calibration.minimumFrequencyHz || 20,
        maximumFrequencyHz: calibration.maximumFrequencyHz || 20000,
        segmentStartMs: Number(segmentStartInput.value),
        segmentEndMs: Number(segmentEndInput.value)
      });
      pendingCapture.processedAudioBlob = cleaned.processedAudio;
      pendingCapture.processedImageBlob = cleaned.processedSpectrogram;
      pendingCapture.quality = cleaned.quality;
      pendingCapture.processingMetadata = cleaned.metadata;
      if (processedPreviewUrl) URL.revokeObjectURL(processedPreviewUrl);
      if (processedSpectrogramUrl) URL.revokeObjectURL(processedSpectrogramUrl);
      processedPreviewUrl = URL.createObjectURL(cleaned.processedAudio);
      processedSpectrogramUrl = URL.createObjectURL(cleaned.processedSpectrogram);
      processedPreviewAudio.src = processedPreviewUrl;
      processedSpectrogramPreview.src = processedSpectrogramUrl;
      renderQualityReport(cleaned.quality, cleaned.metadata);
      sendButton.disabled = cleaned.quality.status === "repeat";
      sendButton.textContent = cleaned.quality.status === "repeat" ? "REPETIR MUESTRA" : "ENVIAR A CAPS";
      setStatus("Segmento actualizado. La captura completa permanece intacta y alineada.");
    } catch (error) {
      setStatus(error?.message || "No se pudo analizar el segmento seleccionado.", true);
    } finally {
      segmentProcessingBusy = false;
      segmentStartInput.disabled = false; segmentEndInput.disabled = false;
    }
  }
  segmentStartInput.addEventListener("input", () => {
    if (Number(segmentStartInput.value) > Number(segmentEndInput.value) - 80) segmentEndInput.value = String(Number(segmentStartInput.value) + 80);
    updateSegmentLabel();
  });
  segmentEndInput.addEventListener("input", () => {
    if (Number(segmentEndInput.value) < Number(segmentStartInput.value) + 80) segmentStartInput.value = String(Number(segmentEndInput.value) - 80);
    updateSegmentLabel();
  });
  segmentStartInput.addEventListener("change", reprocessSelectedSegment);
  segmentEndInput.addEventListener("change", reprocessSelectedSegment);
  function clearPreview() {
    previewAudio.pause();
    previewAudio.removeAttribute("src");
    previewAudio.load();
    processedPreviewAudio.pause();
    processedPreviewAudio.removeAttribute("src");
    processedPreviewAudio.load();
    processedSpectrogramPreview.removeAttribute("src");
    if (processedSpectrogramUrl) URL.revokeObjectURL(processedSpectrogramUrl);
    processedSpectrogramUrl = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (processedPreviewUrl) URL.revokeObjectURL(processedPreviewUrl);
    previewUrl = null; processedPreviewUrl = null;
  }
  async function runCountdown() {
    countdown.style.display = "block";
    for (let n = 3; n >= 1; n--) {
      countdown.textContent = String(n);
      setStatus("Prepárate… la captura comenzará al terminar la cuenta regresiva.");
      await new Promise(resolve => window.setTimeout(resolve, 1000));
    }
    countdown.textContent = "¡YA!";
    setStatus("Capturando audio y espectrograma durante 1,2 segundos…");
    await new Promise(resolve => window.setTimeout(resolve, 180));
    countdown.style.display = "none";
  }
  async function captureForReview() {
    if (busy) return;
    if (!selectedCategory || !selectedPhoneme) { openPhonemeSelector(); return; }
    try {
      if (!(await profileIsComplete())) return;
    } catch (error) {
      setStatus(error?.message || "Could not verify your technical profile.", true);
      return;
    }
    setBusy(true, "PREPARANDO…");
    showReview(false);
    try {
      await freshStudentToken();
      pendingCapture = await recordPairedSample();
      segmentStartInput.value = "0"; segmentEndInput.value = "1200"; updateSegmentLabel();
      renderQualityReport(pendingCapture.quality, pendingCapture.processingMetadata);
      clearPreview();
      previewUrl = URL.createObjectURL(pendingCapture.audioBlob);
      previewAudio.src = previewUrl;
      processedPreviewUrl = URL.createObjectURL(pendingCapture.processedAudioBlob);
      processedPreviewAudio.src = processedPreviewUrl;
      processedSpectrogramUrl = URL.createObjectURL(pendingCapture.processedImageBlob);
      processedSpectrogramPreview.src = processedSpectrogramUrl;
      sendButton.disabled = pendingCapture.quality.status === "repeat";
      sendButton.textContent = pendingCapture.quality.status === "repeat" ? "REPETIR MUESTRA" : "ENVIAR A CAPS";
      showReview(true);
      setBusy(false, "CAPTURAR MUESTRA · 1.2 s");
      setStatus("Muestra lista. Escúchala y decide si deseas repetirla o enviarla a CAPS.");
    } catch (error) {
      pendingCapture = null;
      showReview(false);
      setBusy(false, "VOLVER A INTENTAR · 1.2 s");
      setStatus(error?.message || "No se pudo completar la captura.", true);
    }
  }
  function parentClient() {
    try {
      if (window.parent === window || window.parent.location.origin !== window.location.origin) return null;
      return window.parent.supabaseExam || null;
    } catch (_) { return null; }
  }
  async function syncStudentAccess() {
    const client = parentClient();
    if (!client?.auth?.getSession) {
      panel.style.display = "none";
      reopen.style.display = "none";
      authorizedSession = null;
      return;
    }
    try {
      const { data, error } = await client.auth.getSession();
      const session = !error ? data?.session : null;
      const role = session?.user?.app_metadata?.role;
      if (session?.access_token && role === "student") {
        authorizedSession = session;
        setPanelVisibility(!panelMinimized);
      } else {
        authorizedSession = null;
        panel.style.display = "none";
        reopen.style.display = "none";
      }
    } catch (_) {
      authorizedSession = null;
      panel.style.display = "none";
      reopen.style.display = "none";
    }
  }
  async function freshStudentToken() {
    const client = parentClient();
    if (!client?.auth?.getSession) throw new Error("No se encontró la sesión segura del portal escolar.");
    const { data, error } = await client.auth.getSession();
    if (error || !data?.session?.access_token || data.session.user?.app_metadata?.role !== "student") {
      throw new Error("Tu sesión de alumno venció. Ingresa nuevamente al portal.");
    }
    authorizedSession = data.session;
    return data.session.access_token;
  }
  async function profileIsComplete() {
    const token = await freshStudentToken();
    const response = await fetch(RELAY_URL, {
      method: "POST",
      headers: {
        "apikey": SCHOOL_PUBLISHABLE_KEY,
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ action: "profile_get" }),
      cache: "no-store",
      credentials: "omit"
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result?.ok !== true) {
      throw new Error(result?.error || "Could not verify your Student Technical Profile. Try again.");
    }
    if (result.complete === true) {
      setStatus("Audio e imagen se enviarán juntos a CAPS.");
      return true;
    }
    setStatus("Complete your Student Technical Profile before recording your voice.", true);
    try {
      window.parent.postMessage({ type: "caps:profile-required" }, window.location.origin);
    } catch (_) {}
    return false;
  }

  function clearSpectrogramHistory(spec) {
    const view = spec?.analyserView;
    const gl = view?.gl;
    if (!gl || !view.texture || !view.freqByteData?.length) throw new Error("No se pudo preparar el espectrograma para la captura.");
    const zeros = new Uint8Array(view.freqByteData.length * view.TEXTURE_HEIGHT);
    gl.bindTexture(gl.TEXTURE_2D, view.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.ALPHA, view.freqByteData.length, view.TEXTURE_HEIGHT, 0, gl.ALPHA, gl.UNSIGNED_BYTE, zeros);
    view.yoffset = 0;
  }
  function canvasToPngBlob() {
    const source = document.getElementById("spectrogram");
    if (!source || !source.width || !source.height) return Promise.reject(new Error("El espectrograma todavía no está listo."));
    const scale = Math.min(1, MAX_WIDTH / source.width);
    const output = document.createElement("canvas");
    output.width = Math.max(1, Math.round(source.width * scale));
    output.height = Math.max(1, Math.round(source.height * scale));
    const context = output.getContext("2d");
    if (!context) return Promise.reject(new Error("No se pudo preparar la imagen PNG."));
    try {
      context.drawImage(source, 0, 0, output.width, output.height);
    } catch (_) {
      return Promise.reject(new Error("El navegador no permitió exportar el espectrograma."));
    }
    return new Promise((resolve, reject) => {
      output.toBlob(blob => blob ? resolve(blob) : reject(new Error("No se pudo generar la imagen del espectrograma.")), "image/png");
    });
  }
  function createCaptureId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
      const r = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
      return (c === "x" ? r : (r & 3 | 8)).toString(16);
    });
  }
  function selectAudioMime() {
    if (!window.MediaRecorder) throw new Error("Este navegador no admite grabación de audio.");
    const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
    return candidates.find(type => MediaRecorder.isTypeSupported(type)) || "";
  }
  async function recordPairedSample() {
    if (window.isIOS) throw new Error("La captura de micrófono todavía no está disponible en iPhone o iPad.");
    const spec = window.schoolSpectrogram;
    if (!spec?.player || !spec?.analyserView) throw new Error("El laboratorio de fonética todavía está iniciándose.");
    if (spec.player.stream) spec.player.stream.getTracks().forEach(track => track.stop());
    if (spec.player.input) {
      try { spec.player.input.disconnect(); } catch (_) {}
      spec.player.input = null;
    }
    spec.player.stream = null;
    spec.stopRender();

    const stream = await spec.live();
    if (!stream || !stream.getAudioTracks().length) throw new Error("No se pudo activar el micrófono. Revisa los permisos del navegador.");
    let recorder = null;
    try {
      clearSpectrogramHistory(spec);
      const mimeType = selectAudioMime();
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks = [];
      const audioReady = new Promise((resolve, reject) => {
        recorder.addEventListener("dataavailable", event => {
          if (event.data && event.data.size) chunks.push(event.data);
        });
        recorder.addEventListener("error", () => reject(new Error("La grabación de audio tuvo un problema.")), { once: true });
        recorder.addEventListener("stop", () => {
          const type = recorder.mimeType || mimeType || "audio/webm";
          const blob = new Blob(chunks, { type });
          if (!blob.size) reject(new Error("El navegador no generó el archivo de audio."));
          else resolve(blob);
        }, { once: true });
      });

      await runCountdown();
      const capturedAt = new Date().toISOString();
      recorder.start();
      spec.startRender();
      const frameIntervalsMs = [];
      let lastFrameTimestamp = null;
      let frameObserverActive = true;
      const observeAnalysisFrame = timestamp => {
        if (lastFrameTimestamp !== null) frameIntervalsMs.push(timestamp - lastFrameTimestamp);
        lastFrameTimestamp = timestamp;
        if (frameObserverActive) window.requestAnimationFrame(observeAnalysisFrame);
      };
      window.requestAnimationFrame(observeAnalysisFrame);
      setStatus("Grabando voz y generando el espectrograma…");
      const imageReady = new Promise((resolve, reject) => {
        window.setTimeout(() => {
          frameObserverActive = false;
          spec.stopRender();
          let pngPromise;
          try { pngPromise = canvasToPngBlob(); } catch (error) { pngPromise = Promise.reject(error); }
          try { recorder.stop(); } catch (error) { reject(error); return; }
          pngPromise.then(resolve, reject);
        }, 1200);
      });
      const [audioBlob, imageBlob] = await Promise.all([audioReady, imageReady]);
      if (!window.CAPSAudioCleaner?.processAudio) throw new Error("El depurador acústico no está disponible. Actualiza el laboratorio e inténtalo nuevamente.");
      const cleaned = await window.CAPSAudioCleaner.processAudio(audioBlob, { fftSize: spec.analyserView?.analyser?.fftSize ?? 2048, minimumFrequencyHz: spec.freqStart ?? 20, maximumFrequencyHz: spec.freqEnd ?? 20000 });
      const canvas = document.getElementById("spectrogram");
      const analyser = spec.analyserView?.analyser;
      const sortedIntervals = frameIntervalsMs.filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
      const medianFrameIntervalMs = sortedIntervals.length
        ? sortedIntervals[Math.floor(sortedIntervals.length / 2)]
        : null;
      const sampleRateHz = spec.player.context?.sampleRate ?? null;
      const estimatedHopLengthSamples = sampleRateHz && medianFrameIntervalMs
        ? Math.round(sampleRateHz * medianFrameIntervalMs / 1000)
        : null;
      return {
        captureId: createCaptureId(),
        durationMs: 1200,
        audioBlob,
        imageBlob,
        processedAudioBlob: cleaned.processedAudio,
        processedImageBlob: cleaned.processedSpectrogram,
        quality: cleaned.quality,
        processingMetadata: cleaned.metadata,
        category: selectedCategory,
        phoneme: selectedPhoneme,
        capturedAt,
        technicalMetadata: {
          sampleRateHz,
          fftSize: analyser?.fftSize ?? null,
          windowSizeSamples: analyser?.fftSize ?? null,
          frequencyBinCount: analyser?.frequencyBinCount ?? null,
          smoothingTimeConstant: analyser?.smoothingTimeConstant ?? null,
          windowFunction: "Web Audio AnalyserNode default Blackman window",
          hopLengthSamples: null,
          estimatedHopLengthSamples,
          medianFrameIntervalMs: medianFrameIntervalMs === null ? null : Math.round(medianFrameIntervalMs * 100) / 100,
          observedFrameRateHz: medianFrameIntervalMs ? Math.round(100000 / medianFrameIntervalMs) / 100 : null,
          hopLengthMethod: "No fixed hop; estimate from observed requestAnimationFrame interval",
          frequencyScale: "logarithmic",
          minimumFrequencyHz: spec.freqStart ?? 20,
          maximumFrequencyHz: spec.freqEnd ?? 20000,
          spectrogramCanvasWidthPx: canvas?.width ?? null,
          spectrogramCanvasHeightPx: canvas?.height ?? null,
          exportedImageWidthPx: Math.min(canvas?.width ?? 0, MAX_WIDTH),
          exportedImageHeightPx: canvas?.width ? Math.round(canvas.height * Math.min(1, MAX_WIDTH / canvas.width)) : null,
          analysisUpdateMethod: "requestAnimationFrame",
          captureDurationMs: 1200
        }
      };
    } finally {
      spec.stopRender();
      if (recorder && recorder.state !== "inactive") {
        try { recorder.stop(); } catch (_) {}
      }
      try { if (spec.player.input) spec.player.input.disconnect(); } catch (_) {}
      spec.player.input = null;
      if (stream) stream.getTracks().forEach(track => track.stop());
      spec.player.stream = null;
      if (spec.player.filterGain) spec.player.filterGain.gain.value = 1;
    }
  }
  async function sendPendingCapture() {
    if (!pendingCapture) throw new Error("No hay una muestra pendiente para enviar.");
    if (!(await profileIsComplete())) throw new Error("Complete your Student Technical Profile before sending a sample.");
    const token = await freshStudentToken();
    const form = new FormData();
    form.append("capture_id", pendingCapture.captureId);
    form.append("duration_ms", "1200");
    form.append("category", pendingCapture.category);
    form.append("phoneme", pendingCapture.phoneme);
    form.append("captured_at", pendingCapture.capturedAt);
    form.append("technical_metadata", JSON.stringify(pendingCapture.technicalMetadata));
    form.append("audio", pendingCapture.audioBlob, "voice-recording");
    form.append("spectrogram", pendingCapture.imageBlob, "spectrogram_original.png");
    form.append("processed_audio", pendingCapture.processedAudioBlob, "audio_procesado.wav");
    form.append("processed_spectrogram", pendingCapture.processedImageBlob, "espectrograma_procesado.png");
    form.append("processing_metadata", JSON.stringify(pendingCapture.processingMetadata));
    const response = await fetch(RELAY_URL, {
      method: "POST",
      headers: {
        "apikey": SCHOOL_PUBLISHABLE_KEY,
        "Authorization": "Bearer " + token
      },
      body: form,
      cache: "no-store",
      credentials: "omit"
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result?.ok !== true || !result?.research_id) {
      throw new Error(result?.error || "CAPS no confirmó el almacenamiento de ambos archivos.");
    }
    return result;
  }

  button.addEventListener("click", async () => {
    if (busy) return;
    try {
      if (await profileIsComplete()) openPhonemeSelector();
    } catch (error) {
      setStatus(error?.message || "Could not verify your technical profile.", true);
    }
  });

  cancelButton.addEventListener("click", () => {
    if (busy) return;
    pendingCapture = null;
    selectedCategory = null;
    selectedPhoneme = null;
    clearPreview();
    showReview(false);
    setStatus("Captura cancelada. No se envió ninguna muestra a CAPS.");
  });

  tryAgainButton.addEventListener("click", () => {
    if (busy) return;
    pendingCapture = null;
    clearPreview();
    showReview(false);
    setStatus("Nuevo intento: prepárate para la cuenta regresiva.");
    captureForReview();
  });

  sendButton.addEventListener("click", async () => {
    if (busy || !pendingCapture) return;
    setBusy(true, "ENVIANDO A CAPS…");
    sendButton.disabled = true;
    tryAgainButton.disabled = true;
    cancelButton.disabled = true;
    sendButton.textContent = "ENVIANDO…";
    showTransferProgress();
    try {
      const result = await sendPendingCapture();
      pendingCapture = null;
      selectedCategory = null;
      selectedPhoneme = null;
      clearPreview();
      showReview(false);
      setBusy(false, "CAPTURAR MUESTRA · 1.2 s");
      showTransferSuccess(result.research_id);
    } catch (error) {
      setBusy(false, "CAPTURAR MUESTRA · 1.2 s");
      setStatus(error?.message || "No se pudo confirmar el envío. Conservamos la muestra para que puedas intentarlo nuevamente.", true);
    } finally {
      sendButton.disabled = pendingCapture?.quality?.status === "repeat";
      tryAgainButton.disabled = false;
      cancelButton.disabled = false;
      sendButton.textContent = "ENVIAR A CAPS";
    }
  });

  window.addEventListener("message", event => {
    if (event.origin !== window.location.origin || event.source !== window.parent || event.data?.type !== "caps:profile-saved") return;
    profileIsComplete().catch(error => setStatus(error?.message || "Could not verify your technical profile.", true));
  });

  syncStudentAccess();
  window.setInterval(syncStudentAccess, 1500);
  window.addEventListener("focus", syncStudentAccess);
})();