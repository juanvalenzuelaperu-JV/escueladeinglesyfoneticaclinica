(() => {
  "use strict";
  const VERSION = "1.0.0";
  const FRAME_MS = 20;
  const MAX_GATE_REDUCTION_DB = 3;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const percentile = (values, p) => {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
  };
  function rms(data, start, end) {
    let sum = 0;
    for (let i = start; i < end; i++) sum += data[i] * data[i];
    return Math.sqrt(sum / Math.max(1, end - start));
  }
  function removeDc(data) {
    let mean = 0;
    for (let i = 0; i < data.length; i++) mean += data[i];
    mean /= Math.max(1, data.length);
    const out = new Float32Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data[i] - mean;
    return { data: out, dcOffset: mean };
  }
  function softNoiseReduction(data, sampleRate) {
    const frame = Math.max(1, Math.round(sampleRate * FRAME_MS / 1000));
    const levels = [];
    for (let start = 0; start < data.length; start += frame) {
      levels.push(rms(data, start, Math.min(data.length, start + frame)));
    }
    const noiseFloor = percentile(levels, 0.12);
    const peakFrameLevel = Math.max(0, ...levels);
    const threshold = Math.max(0.0005, noiseFloor * 1.9);
    const confidentNoiseFloor = peakFrameLevel > 0 && noiseFloor < peakFrameLevel * 0.18;
    if (!confidentNoiseFloor) return { data: new Float32Array(data), noiseFloor, threshold, maxReductionDb: 0, applied: false };
    const maxReduction = Math.pow(10, -MAX_GATE_REDUCTION_DB / 20);
    const out = new Float32Array(data.length);
    let gain = 1;
    const attack = Math.exp(-1 / Math.max(1, sampleRate * 0.008));
    const release = Math.exp(-1 / Math.max(1, sampleRate * 0.060));
    for (let start = 0; start < data.length; start += frame) {
      const end = Math.min(data.length, start + frame);
      const level = rms(data, start, end);
      const target = level < threshold ? maxReduction : 1;
      const coefficient = target < gain ? attack : release;
      for (let i = start; i < end; i++) {
        gain = target + coefficient * (gain - target);
        out[i] = data[i] * gain;
      }
    }
    return { data: out, noiseFloor, threshold, maxReductionDb: MAX_GATE_REDUCTION_DB, applied: true };
  }
  function qualityReport(data, sampleRate, noiseFloor, segmentStartMs = 0, segmentEndMs = data.length / sampleRate * 1000) {
    const startIndex = clamp(Math.floor(segmentStartMs * sampleRate / 1000), 0, Math.max(0, data.length - 1));
    const endIndex = clamp(Math.ceil(segmentEndMs * sampleRate / 1000), startIndex + 1, data.length);
    data = data.subarray(startIndex, endIndex);
    const frame = Math.max(1, Math.round(sampleRate * FRAME_MS / 1000));
    const levels = [];
    let clipped = 0;
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a >= 0.999) clipped++;
      if (a > peak) peak = a;
    }
    for (let start = 0; start < data.length; start += frame) levels.push(rms(data, start, Math.min(data.length, start + frame)));
    const activeThreshold = Math.max(0.003, noiseFloor * 2.5);
    const activeRatio = levels.filter(v => v >= activeThreshold).length / Math.max(1, levels.length);
    const clippingRatio = clipped / Math.max(1, data.length);
    const snrEstimateDb = 20 * Math.log10(Math.max(1e-6, percentile(levels, 0.85)) / Math.max(1e-6, noiseFloor));
    const reasons = [];
    let status = "accepted";
    if (peak < 0.008) {
      status = "repeat";
      reasons.push("La señal contiene muy poca voz útil o el nivel es demasiado bajo.");
    }
    if (clippingRatio > 0.002 || peak >= 0.999) {
      status = "repeat";
      reasons.push("Se detectó saturación o recorte de señal.");
    }
    if (status !== "repeat" && (snrEstimateDb < 8 || activeRatio < 0.03)) {
      status = "recoverable";
      reasons.push("Hay ruido o actividad de voz limitada; revisa el segmento antes de usarlo.");
    }
    if (!reasons.length) reasons.push("No se detectaron problemas importantes en esta comprobación inicial.");
    return {
      status, peak: Number(peak.toFixed(5)), clippingRatio: Number(clippingRatio.toFixed(6)),
      activeVoiceRatio: Number(activeRatio.toFixed(3)), estimatedSnrDb: Number(snrEstimateDb.toFixed(1)),
      noiseFloorRms: Number(noiseFloor.toFixed(6)), reasons
    };
  }
  function wavBlob(data, sampleRate) {
    const buffer = new ArrayBuffer(44 + data.length * 2);
    const view = new DataView(buffer);
    const write = (offset, value) => {
      for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
    };
    write(0, "RIFF"); view.setUint32(4, 36 + data.length * 2, true); write(8, "WAVE");
    write(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    write(36, "data"); view.setUint32(40, data.length * 2, true);
    for (let i = 0; i < data.length; i++) {
      const sample = clamp(data[i], -1, 1);
      view.setInt16(44 + i * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
    }
    return new Blob([buffer], { type: "audio/wav" });
  }
  function fft(real, imag) {
    const n = real.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [real[i], real[j]] = [real[j], real[i]];
        [imag[i], imag[j]] = [imag[j], imag[i]];
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const angle = -2 * Math.PI / len;
      const wr0 = Math.cos(angle), wi0 = Math.sin(angle);
      for (let i = 0; i < n; i += len) {
        let wr = 1, wi = 0;
        for (let j = 0; j < len / 2; j++) {
          const uR = real[i + j], uI = imag[i + j];
          const vR = real[i + j + len / 2] * wr - imag[i + j + len / 2] * wi;
          const vI = real[i + j + len / 2] * wi + imag[i + j + len / 2] * wr;
          real[i + j] = uR + vR; imag[i + j] = uI + vI;
          real[i + j + len / 2] = uR - vR; imag[i + j + len / 2] = uI - vI;
          const nextWr = wr * wr0 - wi * wi0;
          wi = wr * wi0 + wi * wr0; wr = nextWr;
        }
      }
    }
  }
  function spectrogramPng(data, sampleRate, settings = {}) {
    const n = Number.isInteger(settings.fftSize) && settings.fftSize >= 1024 && settings.fftSize <= 8192 ? settings.fftSize : 2048;
    const hop = Math.floor(n / 4), bins = n / 2;
    const minFrequency = clamp(Number(settings.minimumFrequencyHz) || 20, 10, sampleRate / 4);
    const maxFrequency = clamp(Number(settings.maximumFrequencyHz) || 20000, minFrequency + 1, sampleRate / 2);
    const frames = Math.max(1, Math.ceil(Math.max(0, data.length - n) / hop) + 1);
    const canvas = document.createElement("canvas");
    canvas.width = frames; canvas.height = bins;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const pixels = ctx.createImageData(frames, bins);
    const real = new Float64Array(n), imag = new Float64Array(n);
    const magnitudes = new Float64Array(bins);
    const dbValues = [];
    for (let x = 0; x < frames; x++) {
      const start = x * hop;
      for (let i = 0; i < n; i++) {
        const sample = start + i < data.length ? data[start + i] : 0;
        const phase = 2 * Math.PI * i / (n - 1);
        real[i] = sample * (0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase));
        imag[i] = 0;
      }
      fft(real, imag);
      for (let b = 0; b < bins; b++) {
        const mag = Math.sqrt(real[b] * real[b] + imag[b] * imag[b]) / n;
        magnitudes[b] = 20 * Math.log10(Math.max(1e-7, mag));
        dbValues.push(magnitudes[b]);
      }
      for (let y = 0; y < bins; y++) {
        const position = 1 - y / Math.max(1, bins - 1);
        const frequency = minFrequency * Math.pow(maxFrequency / minFrequency, position);
        const bin = clamp(Math.round(frequency * n / sampleRate), 1, bins - 1);
        const db = magnitudes[bin];
        const normalized = clamp((db + 90) / 75, 0, 1);
        const index = (y * frames + x) * 4;
        const shade = Math.round(255 * Math.pow(normalized, 0.78));
        pixels.data[index] = shade;
        pixels.data[index + 1] = Math.round(shade * 0.92);
        pixels.data[index + 2] = Math.round(shade * 0.72);
        pixels.data[index + 3] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    const output = document.createElement("canvas");
    output.width = 1200; output.height = 512;
    const out = output.getContext("2d");
    out.fillStyle = "#07111e"; out.fillRect(0, 0, output.width, output.height);
    out.imageSmoothingEnabled = true;
    out.drawImage(canvas, 0, 0, output.width, output.height);
    return new Promise((resolve, reject) => output.toBlob(blob => blob ? resolve(blob) : reject(new Error("No se pudo generar el espectrograma procesado.")), "image/png"));
  }
  function wavFloat32Blob(data, sampleRate) {
    const buffer = new ArrayBuffer(44 + data.length * 4);
    const view = new DataView(buffer);
    const write = (offset, value) => {
      for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
    };
    write(0, "RIFF"); view.setUint32(4, 36 + data.length * 4, true); write(8, "WAVE");
    write(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 3, true);
    view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 32, true);
    write(36, "data"); view.setUint32(40, data.length * 4, true);
    for (let i = 0; i < data.length; i++) view.setFloat32(44 + i * 4, data[i], true);
    return new Blob([buffer], { type: "audio/wav" });
  }
  function suggestVoiceSegment(data, sampleRate) {
    const frame = Math.max(1, Math.round(sampleRate * FRAME_MS / 1000));
    const levels = [];
    for (let start = 0; start < data.length; start += frame) {
      levels.push(rms(data, start, Math.min(data.length, start + frame)));
    }
    const peak = Math.max(0, ...levels);
    const floor = percentile(levels, 0.12);
    const threshold = Math.max(0.0025, floor * 2.2, peak * 0.06);
    const active = [];
    levels.forEach((level, index) => { if (level >= threshold) active.push(index); });
    if (!active.length) return { startMs: 0, endMs: data.length / sampleRate * 1000, detected: false, thresholdRms: threshold };
    const durationMs = data.length / sampleRate * 1000;
    const startMs = clamp(active[0] * frame / sampleRate * 1000 - 35, 0, durationMs);
    const endMs = clamp((active[active.length - 1] + 1) * frame / sampleRate * 1000 + 50, 0, durationMs);
    if (endMs - startMs < 60) return { startMs: 0, endMs: durationMs, detected: false, thresholdRms: threshold };
    return { startMs, endMs, detected: true, thresholdRms: threshold };
  }
  async function processAudio(blob, settings = {}) {
    // The capture is not filtered or denoised. Only the selected time interval is retained.
    const isBlobLike = blob && typeof blob === "object" && Number.isFinite(Number(blob.size)) && Number(blob.size) > 0 && typeof blob.arrayBuffer === "function";
    if (!isBlobLike) throw new Error("No se recibió audio válido para delimitar.");
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error("Este navegador no permite analizar audio.");
    const context = new AudioContextClass();
    try {
      const decoded = await context.decodeAudioData(await blob.arrayBuffer());
      const sampleRate = decoded.sampleRate;
      const source = decoded.getChannelData(0);
      const mono = new Float32Array(source.length);
      mono.set(source);
      const sourceDurationMs = decoded.duration * 1000;
      const suggested = suggestVoiceSegment(mono, sampleRate);
      const hasManualStart = Number.isFinite(Number(settings.segmentStartMs));
      const hasManualEnd = Number.isFinite(Number(settings.segmentEndMs));
      const requestedStart = hasManualStart && hasManualEnd ? Number(settings.segmentStartMs) : suggested.startMs;
      const requestedEnd = hasManualStart && hasManualEnd ? Number(settings.segmentEndMs) : suggested.endMs;
      const startMs = clamp(requestedStart, 0, Math.max(0, sourceDurationMs - 20));
      const endMs = clamp(requestedEnd, startMs + 20, sourceDurationMs);
      const startIndex = clamp(Math.floor(startMs * sampleRate / 1000), 0, Math.max(0, mono.length - 1));
      const endIndex = clamp(Math.ceil(endMs * sampleRate / 1000), startIndex + 1, mono.length);
      const selected = mono.slice(startIndex, endIndex);
      const actualStartMs = startIndex / sampleRate * 1000;
      const actualEndMs = endIndex / sampleRate * 1000;
      const durationMs = Math.round(selected.length / sampleRate * 1000);
      const levels = [];
      const frame = Math.max(1, Math.round(sampleRate * FRAME_MS / 1000));
      for (let start = 0; start < selected.length; start += frame) {
        levels.push(rms(selected, start, Math.min(selected.length, start + frame)));
      }
      const noiseFloor = percentile(levels, 0.12);
      const quality = qualityReport(selected, sampleRate, noiseFloor, 0, durationMs);
      const selectedAudio = wavFloat32Blob(selected, sampleRate);
      const minFreq = clamp(Number(settings.minimumFrequencyHz) || 20, 10, sampleRate / 4);
      const maxFreq = clamp(Number(settings.maximumFrequencyHz) || 20000, minFreq + 1, sampleRate / 2);
      const spectrogramSettings = { fftSize: settings.fftSize, minimumFrequencyHz: minFreq, maximumFrequencyHz: maxFreq };
      const selectedSpectrogram = await spectrogramPng(selected, sampleRate, spectrogramSettings);
      return {
        processedAudio: selectedAudio,
        processedSpectrogram: selectedSpectrogram,
        quality,
        metadata: {
          engine: "CAPS voice-segment selector",
          version: VERSION,
          sampleRateHz: sampleRate,
          channelsOriginal: decoded.numberOfChannels,
          sourceDurationMs: Math.round(sourceDurationMs),
          durationMs,
          suggestedSegment: {
            startMs: Math.round(suggested.startMs),
            endMs: Math.round(suggested.endMs),
            detected: suggested.detected
          },
          selectedSegment: {
            startMs: Math.round(actualStartMs),
            endMs: Math.round(actualEndMs),
            durationMs,
            fullTimelinePreserved: false
          },
          signalTreatment: {
            temporalTrimOnly: true,
            dcOffsetRemoved: false,
            noiseReductionApplied: false,
            filteringApplied: false,
            frequencyBinsRemoved: false,
            sourceAudioStoredSeparately: false
          },
          spectrogram: {
            method: "Blackman-window STFT of the selected, unfiltered voice segment",
            fftSize: spectrogramSettings.fftSize || 2048,
            hopLengthSamples: Math.floor((spectrogramSettings.fftSize || 2048) / 4),
            frequencyScale: "logarithmic",
            minimumFrequencyHz: minFreq,
            maximumFrequencyHz: maxFreq,
            widthPx: 1200,
            heightPx: 512
          },
          quality,
          fidelity: {
            voiceSignalFiltered: false,
            dcOffsetRemoved: false,
            noiseReductionApplied: false,
            arbitraryFrequencyBinRemoval: false,
            temporalTrimOnly: true,
            unselectedCaptureDiscarded: true
          }
        }
      };
    } finally {
      await context.close().catch(() => {});
    }
  }
  window.CAPSAudioCleaner = Object.freeze({ version: VERSION, processAudio });
})();