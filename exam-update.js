(function () {
  "use strict";

  const SUPPORTED = new Set(["final_exam", "readers", "online_workbook"]);
  const getState = () => typeof state !== "undefined" ? state : null;
  const byId = id => document.getElementById(id);

  function groupIds(exam) {
    return Array.isArray(exam.grupoIds) ? exam.grupoIds.map(String) : (exam.grupoId ? [String(exam.grupoId)] : []);
  }

  function setHidden(el, hidden) {
    if (!el) return;
    if (hidden) {
      if (el.dataset.jvUpdateDisplay === undefined) el.dataset.jvUpdateDisplay = el.style.display || "";
      el.style.display = "none";
    } else if (el.dataset.jvUpdateDisplay !== undefined) {
      el.style.display = el.dataset.jvUpdateDisplay;
      delete el.dataset.jvUpdateDisplay;
    }
  }

  function resetMode(clear = true) {
    const form = byId("admNewExamForm");
    window.jvAdminEditingPublishedExamId = null;
    if (clear && form) {
      form.reset();
      byId("admExamPreguntas")?.replaceChildren();
      const cover = byId("admReaderCover");
      const preview = byId("admReaderCoverPreview");
      const text = byId("admReaderText");
      if (cover) { cover.value = ""; cover.dataset.persistedUrl = ""; }
      if (preview) { preview.replaceChildren(); preview.dataset.persistedUrl = ""; }
      if (text) text.value = "";
    }
    setHidden(byId("admExamGroupsCheckboxes")?.closest(".campo"), false);
    setHidden(byId("admExamEventWrap"), false);
    setHidden(byId("admExamIntentos")?.closest(".campo"), false);
    const typeField = document.querySelector('input[name="admExamTipo"]')?.closest(".campo");
    setHidden(typeField, false);
    const eventSelect = byId("admExamEventSelect");
    if (eventSelect) eventSelect.disabled = false;
    const draft = byId("admExamDraftControls");
    if (draft) draft.style.display = "";
    const submit = form?.querySelector('button[type="submit"]');
    if (submit) submit.textContent = "📤 Publicar examen";
    const heading = form?.closest(".admin-form")?.querySelector("h4");
    if (heading) heading.textContent = "➕ Crear nuevo examen";
    const intro = form?.closest(".admin-form")?.querySelector(":scope > p");
    if (intro) intro.textContent = "Preguntas de marcación múltiple con audio opcional (≤ 2 MB o URL).";
    const banner = byId("admPublishedUpdateBanner");
    if (banner) banner.hidden = true;
    const readerPanel = byId("admReadersEditor");
    if (readerPanel) readerPanel.style.display = "none";
    const readerBody = byId("admReaderPanelBody");
    const readerToggle = byId("admReaderPanelToggle");
    if (readerBody) readerBody.hidden = true;
    if (readerToggle) readerToggle.textContent = "📗 Contenido del Reader · Mostrar";
    window.jvAdminCurrentExamDraftId = null;
    window.jvUpdateDraftControls?.();
    if (typeof refreshAdminExamGroups === "function") refreshAdminExamGroups();
    if (typeof refreshExamEventsDropdown === "function") refreshExamEventsDropdown();
  }

  function ensureBanner(form) {
    let banner = byId("admPublishedUpdateBanner");
    if (banner) return banner;
    banner = document.createElement("div");
    banner.id = "admPublishedUpdateBanner";
    banner.className = "campo completo";
    banner.hidden = true;
    banner.style.cssText = "padding:13px 15px;border:1px solid #93c5fd;border-left:4px solid #2563eb;border-radius:10px;background:#eff6ff;color:#1e3a8a;";
    banner.innerHTML = '<strong>Estás actualizando esta publicación.</strong><p style="font-size:.82rem;margin:4px 0 10px;">Se conservarán el identificador, los grupos, la fecha, la visibilidad y el historial. Los alumnos que aún no hayan entregado recibirán los cambios mientras continúan; las entregas finalizadas permanecerán intactas.</p><button type="button" class="btn btn-mini btn-slate" id="admCancelPublishedUpdate">Cancelar actualización</button>';
    form.prepend(banner);
    banner.querySelector("#admCancelPublishedUpdate")?.addEventListener("click", () => resetMode(true));
    return banner;
  }

  async function openForUpdate(examId) {
    const current = getState();
    const exam = (current?.exams || []).find(item => String(item.id) === String(examId));
    if (!exam) throw new Error("No se encontró el examen publicado.");
    if (!SUPPORTED.has(exam.tipoExamen || "final_exam")) throw new Error("Este tipo de evaluación no admite actualización desde este editor.");
    if (document.querySelectorAll("#admExamPreguntas .qblock").length &&
        !window.jvAdminEditingPublishedExamId &&
        !confirm("El editor contiene otro contenido. ¿Deseas reemplazarlo para actualizar esta publicación?")) return;

    document.querySelector('[data-adm-exam-tab="manual"]')?.click();
    document.querySelector("#admManualCreatePanel [data-inner-mode='create']")?.click();
    window.jvRestoreManualExamEditor?.();

    const form = byId("admNewExamForm");
    if (!form) throw new Error("No se encontró el editor de exámenes.");
    const banner = ensureBanner(form);
    form.reset();
    byId("admExamPreguntas")?.replaceChildren();
    window.jvAdminCurrentExamDraftId = null;
    window.jvAdminEditingPublishedExamId = String(exam.id);

    const type = exam.tipoExamen || "final_exam";
    const radio = document.querySelector('input[name="admExamTipo"][value="' + type + '"]');
    if (radio) { radio.checked = true; radio.dispatchEvent(new Event("change", { bubbles: true })); }

    const ids = groupIds(exam);
    document.querySelectorAll("#admExamGroupsCheckboxes input[type='checkbox']").forEach(cb => {
      cb.checked = ids.includes(String(cb.value));
    });
    if (typeof updateExamGroupsInfo === "function") updateExamGroupsInfo();
    if (typeof refreshExamEventsDropdown === "function") refreshExamEventsDropdown();

    const eventSelect = byId("admExamEventSelect");
    if (eventSelect) {
      const option = [...eventSelect.options].find(item => item.value === "__nueva_para_grupos__");
      if (option) eventSelect.value = option.value;
      eventSelect.disabled = true;
    }

    const name = byId("admExamNombre");
    if (name) { name.value = exam.nombre || ""; name.setAttribute("readonly", ""); }
    const desc = byId("admExamDesc");
    if (desc) desc.value = exam.descripcion || "";
    const end = byId("admExamFechaFin");
    if (end) end.value = exam.fechaFin || "";
    const attempts = byId("admExamIntentos");
    if (attempts) attempts.value = String(exam.intentosPermitidos || 1);

    const cover = byId("admReaderCover");
    const coverPreview = byId("admReaderCoverPreview");
    if (cover) { cover.value = ""; cover.dataset.persistedUrl = exam.readerCover || ""; }
    if (coverPreview) {
      coverPreview.dataset.persistedUrl = exam.readerCover || "";
      coverPreview.replaceChildren();
      if (exam.readerCover) {
        const img = document.createElement("img");
        img.src = exam.readerCover; img.alt = "Portada del Reader";
        img.style.cssText = "display:block;max-width:180px;max-height:240px;object-fit:contain;border-radius:8px;";
        coverPreview.appendChild(img);
      }
    }
    const readerText = byId("admReaderText");
    if (readerText) { readerText.value = exam.readerText || ""; readerText.dispatchEvent(new Event("input", { bubbles: true })); }
    const readerPanel = byId("admReadersEditor");
    if (readerPanel) readerPanel.style.display = type === "readers" ? "block" : "none";
    const readerBody = byId("admReaderPanelBody");
    const readerToggle = byId("admReaderPanelToggle");
    if (readerBody) readerBody.hidden = type !== "readers";
    if (readerToggle) readerToggle.textContent = type === "readers" ? "📗 Contenido del Reader · Ocultar" : "📗 Contenido del Reader · Mostrar";

    for (const q of (exam.preguntas || [])) {
      if (typeof addAdminExamQuestion !== "function") throw new Error("El constructor de preguntas no está disponible.");
      addAdminExamQuestion();
      const block = document.querySelector("#admExamPreguntas .qblock:last-child");
      if (!block) throw new Error("No se pudo crear un bloque de pregunta.");
      const count = Math.max(2, (q.opciones || []).length || 4);
      while (block._audioAlternativas.length > count) block.querySelector(".q-quitar-alternativa:last-of-type")?.click();
      while (block._audioAlternativas.length < count) block.querySelector(".q-agregar-alternativa")?.click();
      block._textoAlternativas = (q.opciones || Array(count).fill("")).slice();
      block._audioAlternativas = Array(count).fill(null);
      block._audioUrlsAlternativas = (q.opcionesAudio || []).slice(0, count);
      while (block._audioUrlsAlternativas.length < count) block._audioUrlsAlternativas.push(null);
      block._imagenFilesAlternativas = Array(count).fill(null);
      block._imagenUrlsAlternativas = (q.opcionesImagenes || []).slice(0, count);
      while (block._imagenUrlsAlternativas.length < count) block._imagenUrlsAlternativas.push(null);
      block._renderAlternativas?.();
      block.querySelector(".q-enunciado").value = q.enunciado || "";
      block.querySelector(".q-contexto").value = q.contexto || "";
      block.querySelector(".q-correcta").value = String(Math.min(Number(q.correcta || 0), count - 1));
      block._audioPreguntaBlob = null; block._audioPreguntaUrl = q.audioPregunta || null;
      block._imagenPreguntaFile = null; block._imagenPreguntaUrl = q.imagenPregunta || null;
      const image = block.querySelector(".q-pregunta-img-preview");
      const removeImage = block.querySelector(".q-pregunta-img-remove");
      if (image && q.imagenPregunta) { image.src = q.imagenPregunta; image.style.display = "block"; if (removeImage) removeImage.style.display = "inline-block"; }
      const audio = block.querySelector(".q-pregunta-audio-preview");
      const removeAudio = block.querySelector(".q-pregunta-audio-remove");
      if (audio && q.audioPregunta) { audio.src = q.audioPregunta; audio.style.display = "block"; if (removeAudio) removeAudio.style.display = "inline-block"; }
      const context = block.querySelector(".q-contexto-img-preview");
      if (context && q.contextoImagen) {
        context.dataset.importedImageUrl = q.contextoImagen;
        context.dataset.importedImageSource = "Supabase Storage";
        context.replaceChildren();
        const img = document.createElement("img"); img.src = q.contextoImagen; img.alt = "Imagen de contexto";
        img.style.cssText = "max-width:180px;max-height:120px;object-fit:contain;";
        context.appendChild(img); context.style.display = "block";
      }
      block._renderAlternativas?.();
    }

    setHidden(byId("admExamGroupsCheckboxes")?.closest(".campo"), true);
    setHidden(byId("admExamEventWrap"), true);
    setHidden(byId("admExamIntentos")?.closest(".campo"), true);
    setHidden(radio?.closest(".campo"), true);
    const submit = form.querySelector('button[type="submit"]');
    if (submit) submit.textContent = "Actualizar publicación";
    const heading = form.closest(".admin-form")?.querySelector("h4");
    if (heading) heading.textContent = "✏️ Actualizar examen publicado";
    const intro = form.closest(".admin-form")?.querySelector(":scope > p");
    if (intro) intro.textContent = "Corrige preguntas, alternativas, respuestas correctas, imágenes y audios. La publicación conservará su identidad.";
    banner.hidden = false;
    byId("admExamFinishedPanel") && (byId("admExamFinishedPanel").hidden = true);
    window.jvAdminExamCreationFinished = false;
    window.jvUpdateDraftControls?.();
    const draftControls = byId("admExamDraftControls");
    if (draftControls) draftControls.style.display = "none";
    byId("admExamQuestionSection")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function saveUpdate(form) {
    const button = form.querySelector('button[type="submit"]');
    if (button?.disabled) return;
    const examId = String(window.jvAdminEditingPublishedExamId || "");
    if (!examId) return;
    if (button) { button.disabled = true; button.textContent = "⏳ Actualizando publicación..."; }
    try {
      if (typeof jvCollectAdminExamDraft !== "function") throw new Error("El recolector de preguntas no está disponible.");
      const draft = await jvCollectAdminExamDraft();
      if (!Array.isArray(draft.preguntas) || !draft.preguntas.length) throw new Error("Agrega al menos una pregunta.");
      if (draft.tipoExamen === "readers" && (!draft.readerCover || !String(draft.readerText || "").trim())) {
        throw new Error("Readers necesita conservar una portada y un texto de lectura.");
      }
      const client = await jvGetAdminDraftClient();
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      const session = sessionData?.session;
      if (sessionError || !session?.access_token || session.user?.id !== ADMIN_AUTH_USER_ID) {
        throw new Error("La sesión administrativa venció. Vuelve a ingresar.");
      }
      const response = await fetch(SUPABASE_URL + "/functions/v1/exam-attempt", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": SUPABASE_ANON_KEY,
          "Authorization": "Bearer " + session.access_token
        },
        body: JSON.stringify({
          action: "admin_update_published_exam",
          examId,
          preguntas: draft.preguntas,
          descripcion: draft.descripcion || null,
          readerCover: draft.readerCover || null,
          readerText: draft.readerText || null
        }),
        cache: "no-store"
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result?.error) throw new Error(result?.error || "Supabase no confirmó la actualización.");
      state = await window.loadState();
      resetMode(true);
      if (typeof window.renderAdminExams === "function") window.renderAdminExams();
      if (typeof window.jvRenderExamLibrary === "function") window.jvRenderExamLibrary();
      alert("✅ Publicación actualizada. Los alumnos que aún no han entregado recibirán la versión corregida; las entregas y calificaciones ya registradas permanecen intactas.");
    } catch (error) {
      console.error("Error al actualizar la publicación:", error);
      alert(error.message || "No se pudo actualizar la publicación.");
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = window.jvAdminEditingPublishedExamId ? "Actualizar publicación" : "📤 Publicar examen";
      }
    }
  }

  function install() {
    const originalRender = window.renderAdminExams;
    if (typeof originalRender === "function" && !originalRender.__jvUpdateWrapped) {
      const wrapped = function () {
        const result = originalRender.apply(this, arguments);
        const list = byId("admExamsLista");
        if (!list) return result;
        list.querySelectorAll("[data-edit-exam]").forEach(edit => {
          const examId = edit.dataset.editExam;
          const exam = (getState()?.exams || []).find(item => String(item.id) === String(examId));
          if (!exam || !SUPPORTED.has(exam.tipoExamen || "final_exam")) return;
          const actions = edit.closest(".exam-link-card")?.querySelector(".exam-link-actions");
          if (!actions || actions.querySelector("[data-update-publication]")) return;
          const button = document.createElement("button");
          button.type = "button";
          button.className = "btn btn-mini btn-talento";
          button.textContent = "Actualizar publicación";
          button.dataset.updatePublication = String(exam.id);
          actions.insertBefore(button, edit);
        });
        return result;
      };
      wrapped.__jvUpdateWrapped = true;
      window.renderAdminExams = wrapped;
    }

    document.addEventListener("click", event => {
      const button = event.target.closest("[data-update-publication]");
      if (!button) return;
      event.preventDefault();
      openForUpdate(button.dataset.updatePublication).catch(error => {
        console.error("No se pudo abrir el editor de actualización:", error);
        if (window.jvAdminEditingPublishedExamId) resetMode(true);
        alert(error.message || "No se pudo abrir el editor.");
      });
    }, true);

    document.addEventListener("submit", event => {
      const form = event.target;
      if (form?.id !== "admNewExamForm" || !window.jvAdminEditingPublishedExamId) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      saveUpdate(form);
    }, true);

    window.jvCancelPublishedExamUpdate = () => resetMode(true);
    if (typeof window.renderAdminExams === "function" && getState()) window.renderAdminExams();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install, { once: true });
  else install();
})();