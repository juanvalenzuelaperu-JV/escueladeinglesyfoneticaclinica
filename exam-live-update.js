(function () {
  "use strict";

  const TYPES = new Set(["final_exam", "readers", "online_workbook"]);
  const INTERVAL = 8000;
  let timer = null;
  let checking = false;

  function runnerIsOpen() {
    const runner = document.getElementById("studentExamRunner");
    const form = document.getElementById("runnerFormA");
    return !!(runner && runner.classList.contains("visible") &&
      form && form.dataset.enviando !== "1" &&
      typeof testActual !== "undefined" && testActual &&
      TYPES.has(testActual.tipoExamen || "final_exam") &&
      typeof currentStudentCode !== "undefined" && currentStudentCode);
  }

  function captureAnswers(exam) {
    const answers = {};
    (exam?.preguntas || []).forEach((question, index) => {
      const selected = document.querySelector(`input[name="rp${index}"]:checked`);
      if (!selected) return;
      const choice = Number(selected.value);
      const optionCount = Array.isArray(question.opciones) ? question.opciones.length : 0;
      if (Number.isInteger(choice) && choice >= 0 && choice < optionCount) answers[String(index)] = choice;
    });
    return answers;
  }

  function currentQuestionIndex() {
    const items = [...document.querySelectorAll("#runnerPreguntasA .pregunta")];
    const visible = items.findIndex(item => item.style.display !== "none");
    return Math.max(0, visible);
  }

  async function refreshIfChanged() {
    if (checking || !runnerIsOpen() || typeof window.loadState !== "function") return;
    checking = true;
    try {
      const examId = String(testActual.id);
      const previousVersion = String(testActual.updatedAt || "");
      const preservedIndex = currentQuestionIndex();
      const answers = captureAnswers(testActual);
      const existingDraft = state.examDrafts?.[examId]?.[currentStudentCode] || null;
      let attemptNumber = Number(existingDraft?.intento || 0);
      if (!attemptNumber) {
        try {
          const stored = JSON.parse(localStorage.getItem(`jv_draft_${currentStudentCode}_${examId}`) || "null");
          attemptNumber = Number(stored?.intento || 0);
        } catch (_) {}
      }
      if (!attemptNumber && typeof obtenerSiguienteIntento === "function") {
        attemptNumber = Number(obtenerSiguienteIntento(examId) || 1);
      }
      const latestState = await window.loadState();
      const latestExam = (latestState?.exams || []).find(item => String(item.id) === examId);
      if (!latestExam || !Array.isArray(latestExam.preguntas) ||
          !latestExam.preguntas.length || !TYPES.has(latestExam.tipoExamen || "final_exam")) return;

      const nextVersion = String(latestExam.updatedAt || "");
      if (!nextVersion || nextVersion === previousVersion) return;

      // Actualizar el estado oficial y reconstruir el examen con las respuestas
      // que sigan siendo compatibles con la nueva estructura de preguntas.
      state = latestState;
      const nextAnswers = {};
      for (const [key, value] of Object.entries(answers)) {
        const index = Number(key);
        const question = latestExam.preguntas[index];
        if (question && Number.isInteger(value) && value < (question.opciones || []).length) {
          nextAnswers[String(index)] = value;
        }
      }
      if (!state.examDrafts) state.examDrafts = {};
      if (!state.examDrafts[examId]) state.examDrafts[examId] = {};
      const draft = { answers: nextAnswers, intento: attemptNumber || 1, updatedAt: Date.now() };
      state.examDrafts[examId][currentStudentCode] = draft;
      try {
        localStorage.setItem(`jv_draft_${currentStudentCode}_${examId}`, JSON.stringify(draft));
      } catch (_) {}

      if (typeof window.iniciarExamen === "function") {
        window.iniciarExamen(examId);
        // El editor de examen vuelve a dibujar las preguntas; recuperar solo
        // las respuestas compatibles con las preguntas que siguen existiendo.
        for (const [key, value] of Object.entries(nextAnswers)) {
          const input = document.querySelector(`input[name="rp${key}"][value="${value}"]`);
          if (input) input.checked = true;
        }
        const nextButton = document.querySelector("#runnerPreguntasA .jv-examen-siguiente");
        for (let i = 0; i < Math.min(preservedIndex, latestExam.preguntas.length - 1); i++) {
          if (!nextButton || nextButton.disabled || nextButton.style.display === "none") break;
          nextButton.click();
        }
        document.getElementById("runnerPreguntasA")?.dispatchEvent(new Event("change", { bubbles: true }));
        const notify = document.createElement("div");
        notify.id = "jvLiveExamUpdateNotice";
        notify.textContent = "🔄 Coordinación actualizó el examen. Las preguntas ya están actualizadas.";
        notify.style.cssText = "margin:0 0 10px;padding:8px 11px;border:1px solid #93c5fd;border-radius:9px;background:#eff6ff;color:#1e40af;font-size:.78rem;font-weight:650;";
        document.getElementById("runnerPreguntasA")?.prepend(notify);
      }
      console.info("Examen actualizado en vivo:", examId, nextVersion);
    } catch (error) {
      console.warn("No se pudo comprobar la actualización en vivo del examen:", error);
    } finally {
      checking = false;
    }
  }

  window.jvRefreshExamLiveNow = refreshIfChanged;

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await refreshIfChanged();
      schedule();
    }, INTERVAL);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshIfChanged();
  });
  schedule();
})();
