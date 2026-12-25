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
  panel.innerHTML = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px"><div style="display:flex;align-items:center;gap:8px"><span style="color:#d9b66b;font-weight:800;letter-spacing:1px">CAPS</span><span style="color:#aab7c8;font-size:10px">CAPTURA SINCRONIZADA</span></div><button id="capsCaptureHide" type="button" aria-label="Ocultar Captura Sincronizada" title="Ocultar" style="border:1px solid rgba(255,255,255,.2);border-radius:6px;background:rgba(255,255,255,.08);color:#f4f6fa;padding:4px 8px;font-size:11px;cursor:pointer">OCULTAR −</button></div><button id="capsCaptureButton" type="button" style="width:100%;border:0;border-radius:7px;background:#d9b66b;color:#101827;padding:11px 10px;font-weight:800;font-size:11px;letter-spacing:.6px;cursor:pointer">CAPTURAR VOZ · 1.5 s</button><div id="capsCaptureStatus" role="status" aria-live="polite" style="min-height:18px;margin-top:8px;color:#b8c6d5;font-size:11px">Audio e imagen se enviarán juntos a CAPS.</div>';
  document.body.appendChild(panel);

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
    status.textContent = text;
    status.style.color = error ? "#ff9b9b" : "#b8c6d5";
  }
  function setBusy(value, label) {
    busy = value;
    button.disabled = value;
    button.style.opacity = value ? ".65" : "1";
    button.style.cursor = value ? "wait" : "pointer";
    if (label) button.textContent = label;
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

      recorder.start();
      spec.startRender();
      setStatus("Grabando voz y generando el espectrograma…");
      const imageReady = new Promise((resolve, reject) => {
        window.setTimeout(() => {
          spec.stopRender();
          let pngPromise;
          try { pngPromise = canvasToPngBlob(); } catch (error) { pngPromise = Promise.reject(error); }
          try { recorder.stop(); } catch (error) { reject(error); return; }
          pngPromise.then(resolve, reject);
        }, 1500);
      });
      const [audioBlob, imageBlob] = await Promise.all([audioReady, imageReady]);
      return {
        captureId: createCaptureId(),
        durationMs: 1500,
        audioBlob,
        imageBlob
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
    const token = await freshStudentToken();
    const form = new FormData();
    form.append("capture_id", pendingCapture.captureId);
    form.append("duration_ms", "1500");
    form.append("audio", pendingCapture.audioBlob, "voice-recording");
    form.append("spectrogram", pendingCapture.imageBlob, "spectrogram.png");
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
    setBusy(true, pendingCapture ? "REENVIANDO MUESTRA…" : "PREPARANDO MICRÓFONO…");
    try {
      if (!pendingCapture) {
        await freshStudentToken();
        pendingCapture = await recordPairedSample();
      }
      setBusy(true, "ENVIANDO A CAPS…");
      const result = await sendPendingCapture();
      pendingCapture = null;
      setBusy(false, "CAPTURAR OTRA MUESTRA · 1.5 s");
      setStatus("Muestra guardada en CAPS · ID " + result.research_id.slice(0, 8));
    } catch (error) {
      setBusy(false, pendingCapture ? "REINTENTAR ENVÍO" : "VOLVER A INTENTAR · 1.5 s");
      setStatus(error?.message || "No se pudo completar la captura.", true);
    }
  });

  syncStudentAccess();
  window.setInterval(syncStudentAccess, 1500);
  window.addEventListener("focus", syncStudentAccess);
})();